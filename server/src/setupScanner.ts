import { EventEmitter } from 'node:events';
import { analyze as coreAnalyze } from '@sm/core';
import type { Candle, SetupItem, Timeframe } from '@sm/shared';
import type { KlineEvent } from './binance/stream.ts';

/** What the scanner needs from the chart feed (reference-counted pairs and their candles). */
export interface ScanFeed {
  load(symbol: string, tf: Timeframe): Promise<unknown>;
  release(symbol: string, tf: Timeframe): void;
  candles(symbol: string, tf: Timeframe): readonly Candle[];
  on(event: 'bar', cb: (e: KlineEvent) => void): unknown;
  on(event: 'reset', cb: (symbol: string, tf: Timeframe) => void): unknown;
}

export interface ScanConfig {
  tf: Timeframe;
  /** Level touch tolerance, percent of the price. */
  tol: number;
  /** Calculated setup stop, percent of the price. */
  stop: number;
}

export interface ScanResult {
  tf: Timeframe;
  items: SetupItem[];
}

export interface ScannerDeps {
  feed: ScanFeed;
  analyze?: typeof coreAnalyze;
  /** A coin that left the list is released after this long (it may come back across the volume threshold). */
  graceMs?: number;
  /** A failed load is tried again after this long. */
  retryMs?: number;
}

const STRONG_TFS: Timeframe[] = ['4h', '1d'];

/**
 * Breakout setups of every listed coin on the grid timeframe. Holds feed references on (tf, 4h, 1d) per coin and
 * loads coins one at a time (REST weight). A coin is recomputed after its closed bars or a history reset, at most
 * once per tick, one coin per event-loop turn, and `update` is emitted with all items when anything changed.
 */
export class SetupScanner extends EventEmitter<{ update: [ScanResult]; error: [unknown] }> {
  private cfg: ScanConfig = { tf: '5m', tol: 0.05, stop: 0.2 };
  private symbols: string[] = [];
  /** Pairs this scanner holds per coin. */
  private readonly held = new Map<string, Set<Timeframe>>();
  private readonly items = new Map<string, SetupItem[]>();
  private readonly leaving = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly dirty = new Set<string>();
  private flushing = false;
  private chain: Promise<void> = Promise.resolve();
  private readonly analyze: typeof coreAnalyze;
  private readonly graceMs: number;
  private readonly retryMs: number;

  constructor(private readonly deps: ScannerDeps) {
    super();
    this.analyze = deps.analyze ?? coreAnalyze;
    this.graceMs = deps.graceMs ?? 60_000;
    this.retryMs = deps.retryMs ?? 30_000;
    deps.feed.on('bar', (e: KlineEvent) => {
      if (e.candle.closed && this.held.get(e.symbol)?.has(e.tf)) this.markDirty(e.symbol);
    });
    deps.feed.on('reset', (symbol: string, tf: Timeframe) => {
      if (this.held.get(symbol)?.has(tf)) this.markDirty(symbol);
    });
  }

  get current(): ScanResult {
    return { tf: this.cfg.tf, items: this.symbols.flatMap((s) => this.items.get(s) ?? []) };
  }

  /** New settings: a new timeframe swaps only the working pair of each coin; tolerance or stop only recompute. */
  configure(cfg: ScanConfig): void {
    const prev = this.cfg;
    if (cfg.tf === prev.tf && cfg.tol === prev.tol && cfg.stop === prev.stop) return;
    this.cfg = { ...cfg };
    if (cfg.tf !== prev.tf) {
      this.items.clear();
      this.emit('update', this.current);
      for (const s of this.held.keys()) this.releaseExtra(s);
      for (const s of this.symbols) this.queueLoad(s);
      return;
    }
    for (const s of this.held.keys()) this.markDirty(s);
  }

  /** The coin list changed: coins that left are released after a grace period, new ones are loaded. */
  setSymbols(symbols: readonly string[]): void {
    const next = [...new Set(symbols)];
    const removed = this.symbols.filter((s) => !next.includes(s));
    this.symbols = next;
    let changed = false;
    for (const s of removed) {
      changed = this.items.delete(s) || changed;
      this.leaving.set(s, setTimeout(() => {
        this.leaving.delete(s);
        if (!this.symbols.includes(s)) this.releaseCoin(s);
      }, this.graceMs));
    }
    for (const s of next) {
      const t = this.leaving.get(s);
      if (t) {
        clearTimeout(t);
        this.leaving.delete(s);
        this.markDirty(s);
      } else if (!this.held.has(s)) this.queueLoad(s);
    }
    if (changed) this.emit('update', this.current);
  }

  private wanted(): Timeframe[] {
    return [...new Set<Timeframe>([this.cfg.tf, ...STRONG_TFS])];
  }

  /** Loads the pairs a coin is missing for the current timeframe (queued: one coin at a time). */
  private queueLoad(symbol: string): void {
    this.chain = this.chain.then(async () => {
      if (!this.symbols.includes(symbol)) return;
      const tf = this.cfg.tf;
      const have = this.held.get(symbol) ?? new Set<Timeframe>();
      this.held.set(symbol, have);
      try {
        for (const p of this.wanted()) {
          if (have.has(p)) continue;
          if (tf !== this.cfg.tf || !this.symbols.includes(symbol)) break;
          await this.deps.feed.load(symbol, p);
          have.add(p);
        }
      } catch (err) {
        this.emit('error', err);
        setTimeout(() => this.queueLoad(symbol), this.retryMs);
        return;
      }
      // The coin left the list or the timeframe changed while loading.
      if (!this.symbols.includes(symbol) && !this.leaving.has(symbol)) return this.releaseCoin(symbol);
      if (tf !== this.cfg.tf) return this.releaseExtra(symbol);
      this.markDirty(symbol);
    });
  }

  /** Releases the pairs not needed for the current timeframe. */
  private releaseExtra(symbol: string): void {
    const have = this.held.get(symbol);
    if (!have) return;
    const keep = this.wanted();
    for (const p of [...have]) {
      if (keep.includes(p)) continue;
      this.deps.feed.release(symbol, p);
      have.delete(p);
    }
  }

  private releaseCoin(symbol: string): void {
    for (const p of this.held.get(symbol) ?? []) this.deps.feed.release(symbol, p);
    this.held.delete(symbol);
  }

  private markDirty(symbol: string): void {
    this.dirty.add(symbol);
    if (this.flushing) return;
    this.flushing = true;
    setImmediate(() => this.flush(false));
  }

  /** Recomputes one dirty coin per event-loop turn; emits once when the batch is done and anything changed. */
  private flush(changed: boolean): void {
    const [symbol] = this.dirty;
    if (symbol === undefined) {
      this.flushing = false;
      if (changed) this.emit('update', this.current);
      return;
    }
    this.dirty.delete(symbol);
    const ready = this.symbols.includes(symbol) && this.wanted().every((p) => this.held.get(symbol)?.has(p));
    const c = ready ? this.recompute(symbol) : false;
    setImmediate(() => this.flush(changed || c));
  }

  /** Recomputes one coin; true when its items changed. */
  private recompute(symbol: string): boolean {
    const { feed } = this.deps;
    const tf = this.cfg.tf;
    let next: SetupItem[];
    try {
      const m = this.analyze(feed.candles(symbol, tf), tf, undefined, {
        daily: feed.candles(symbol, '1d'),
        h4: feed.candles(symbol, '4h'),
        tolPct: this.cfg.tol,
        stopPct: this.cfg.stop,
      });
      next = m.setups.map((s) => ({ symbol, dir: s.dir, status: s.status }));
    } catch (err) {
      this.emit('error', err);
      return false;
    }
    const prev = this.items.get(symbol) ?? [];
    this.items.set(symbol, next);
    return JSON.stringify(prev) !== JSON.stringify(next);
  }
}

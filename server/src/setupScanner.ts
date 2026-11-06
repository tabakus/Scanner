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

/**
 * Breakout setups of every listed coin on the grid timeframe: holds feed references on (tf, 4h, 1d) per coin,
 * recomputes a coin on each of its closed bars and emits `update` with all items when anything changed.
 * Coins are loaded one at a time so the REST weight is spread out.
 */
export class SetupScanner extends EventEmitter<{ update: [ScanResult]; error: [unknown] }> {
  private cfg: ScanConfig = { tf: '5m', tol: 0.05, stop: 0.2 };
  private symbols: string[] = [];
  /** Pairs this scanner holds per coin. */
  private readonly held = new Map<string, Timeframe[]>();
  private readonly items = new Map<string, SetupItem[]>();
  private chain: Promise<void> = Promise.resolve();
  private readonly analyze: typeof coreAnalyze;

  constructor(private readonly deps: { feed: ScanFeed; analyze?: typeof coreAnalyze }) {
    super();
    this.analyze = deps.analyze ?? coreAnalyze;
    deps.feed.on('bar', (e) => this.onBar(e));
  }

  get current(): ScanResult {
    return { tf: this.cfg.tf, items: this.symbols.flatMap((s) => this.items.get(s) ?? []) };
  }

  /** New timeframe or settings: a new timeframe reloads every coin, new settings only recompute. */
  configure(cfg: ScanConfig): void {
    const prev = this.cfg;
    if (cfg.tf === prev.tf && cfg.tol === prev.tol && cfg.stop === prev.stop) return;
    this.cfg = { ...cfg };
    if (cfg.tf !== prev.tf) {
      for (const s of [...this.held.keys()]) this.releaseCoin(s);
      this.items.clear();
      this.emit('update', this.current);
      for (const s of this.symbols) this.queueLoad(s);
      return;
    }
    let changed = false;
    for (const s of this.held.keys()) changed = this.recompute(s) || changed;
    if (changed) this.emit('update', this.current);
  }

  /** The coin list changed: coins that left are released, new ones are loaded. */
  setSymbols(symbols: readonly string[]): void {
    const next = [...new Set(symbols)];
    const removed = this.symbols.filter((s) => !next.includes(s));
    const added = next.filter((s) => !this.symbols.includes(s));
    this.symbols = next;
    let changed = false;
    for (const s of removed) {
      this.releaseCoin(s);
      changed = this.items.delete(s) || changed;
    }
    for (const s of added) this.queueLoad(s);
    if (changed) this.emit('update', this.current);
  }

  private pairs(tf: Timeframe): Timeframe[] {
    return [...new Set<Timeframe>([tf, '4h', '1d'])];
  }

  private queueLoad(symbol: string): void {
    this.chain = this.chain.then(async () => {
      if (!this.symbols.includes(symbol) || this.held.has(symbol)) return;
      const tf = this.cfg.tf;
      const done: Timeframe[] = [];
      try {
        for (const p of this.pairs(tf)) {
          await this.deps.feed.load(symbol, p);
          done.push(p);
        }
      } catch (err) {
        for (const p of done) this.deps.feed.release(symbol, p);
        this.emit('error', err);
        return;
      }
      // The coin left the list or the timeframe changed while loading.
      if (!this.symbols.includes(symbol) || tf !== this.cfg.tf) {
        for (const p of done) this.deps.feed.release(symbol, p);
        return;
      }
      this.held.set(symbol, done);
      if (this.recompute(symbol)) this.emit('update', this.current);
    });
  }

  private releaseCoin(symbol: string): void {
    for (const p of this.held.get(symbol) ?? []) this.deps.feed.release(symbol, p);
    this.held.delete(symbol);
  }

  private onBar(e: KlineEvent): void {
    if (!e.candle.closed || !this.held.get(e.symbol)?.includes(e.tf)) return;
    if (this.recompute(e.symbol)) this.emit('update', this.current);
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

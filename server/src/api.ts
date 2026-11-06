import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import websocket from '@fastify/websocket';
import { analyze as coreAnalyze } from '@sm/core';
import {
  isTimeframe,
  type ClientMsg,
  type ConnStatus,
  type ScreenerRow,
  type ServerMsg,
  type Timeframe,
} from '@sm/shared';
import type { ChartFeed } from './chartFeed.ts';
import type { KlineEvent } from './binance/stream.ts';
import type { ScanConfig, ScanResult } from './setupScanner.ts';
import type { StatusTracker } from './status.ts';

/** Screener rows go to each browser at most this often. */
const SCREENER_THROTTLE_MS = 2000;
/** `/api/candles` limit: default and maximum. */
const DEFAULT_CANDLES = 300;
const MAX_CANDLES = 1500;
/** Grid cards one browser may stream at once. */
const MAX_MINIS = 24;
/** Level touch tolerance accepted from the chart, percent of the price. */
const TOL_DEFAULT = 0.05;
const TOL_MIN = 0.01;
const TOL_MAX = 0.5;
/** Calculated setup stop accepted from the chart, percent of the price. */
const STOP_DEFAULT = 0.2;
const STOP_MIN = 0.05;
const STOP_MAX = 2;

export interface ApiDeps {
  feed: ChartFeed;
  status: Pick<StatusTracker, 'current' | 'on' | 'off'>;
  symbols: () => ReadonlySet<string>;
  screener?: ScreenerSource;
  /** Minimum gap between screener messages to one browser (default 2 s). */
  screenerThrottleMs?: number;
  /** Markup builder (the core one by default; tests pass a spy). */
  analyze?: typeof coreAnalyze;
  /** Breakout setups of the listed coins on the grid timeframe. */
  scanner?: ScannerSource;
}

/** What the API needs from the screener. */
/** What the API needs from the setup scanner. */
export interface ScannerSource {
  readonly current: ScanResult;
  configure(cfg: ScanConfig): void;
  on(event: 'update', cb: (r: ScanResult) => void): unknown;
  off(event: 'update', cb: (r: ScanResult) => void): unknown;
}

export interface ScreenerSource {
  readonly rows: ScreenerRow[];
  on(event: 'update', cb: (rows: ScreenerRow[]) => void): unknown;
  off(event: 'update', cb: (rows: ScreenerRow[]) => void): unknown;
}

interface ChartKey {
  symbol: string;
  tf: Timeframe;
  /** Level touch tolerance, percent of the price. */
  tol: number;
  /** Calculated setup stop, percent of the price. */
  stop: number;
}

/** Touch tolerance from a request: a number in 0.01–0.5, otherwise the default 0.05. */
export function clampTol(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= TOL_MIN && n <= TOL_MAX ? n : TOL_DEFAULT;
}

/** Setup stop from a request: a number in 0.05–2, otherwise the default 0.2. */
export function clampStop(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= STOP_MIN && n <= STOP_MAX ? n : STOP_DEFAULT;
}

export function buildApi(deps: ApiDeps, opts: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(opts);
  app.register(websocket);
  const { feed } = deps;
  const analyze = deps.analyze ?? coreAnalyze;

  /** Normalises and validates a chart request; returns an error message or the key. */
  const parse = (symbol: unknown, tf: unknown, tol?: unknown, stop?: unknown): ChartKey | string => {
    if (!isTimeframe(tf)) return `unknown timeframe: ${String(tf)}`;
    const s = typeof symbol === 'string' ? symbol.toUpperCase() : '';
    if (!deps.symbols().has(s)) return `unknown symbol: ${String(symbol)}`;
    return { symbol: s, tf, tol: clampTol(tol), stop: clampStop(stop) };
  };

  /** Feed pairs a chart needs: its timeframe plus 4h and 1d for the strong levels. */
  const pairsOf = (k: ChartKey): Timeframe[] => [...new Set([k.tf, '4h' as const, '1d' as const])].filter(
    (tf) => !(k.tf === '1d' && tf === '4h'),
  );
  const load = async (k: ChartKey) => {
    const done: Timeframe[] = [];
    try {
      for (const tf of pairsOf(k)) {
        await feed.load(k.symbol, tf);
        done.push(tf);
      }
    } catch (err) {
      for (const tf of done) feed.release(k.symbol, tf);
      throw err;
    }
  };
  const release = (k: ChartKey) => {
    for (const tf of pairsOf(k)) feed.release(k.symbol, tf);
  };
  const markupOf = (k: ChartKey) => ({
    markup: analyze(feed.candles(k.symbol, k.tf), k.tf, undefined, {
      daily: feed.candles(k.symbol, '1d'),
      h4: feed.candles(k.symbol, '4h'),
      tolPct: k.tol,
      stopPct: k.stop,
    }),
  });

  app.get('/api/chart', async (req, reply) => {
    const q = req.query as { symbol?: string; tf?: string; tol?: string; stop?: string };
    const k = parse(q.symbol, q.tf, q.tol, q.stop);
    if (typeof k === 'string') return reply.code(400).send({ error: k });
    await load(k);
    try {
      return { symbol: k.symbol, tf: k.tf, candles: feed.candles(k.symbol, k.tf), ...markupOf(k) };
    } finally {
      release(k);
    }
  });

  // History of one grid card: candles only, no HTF, daily candles or markup.
  app.get('/api/candles', async (req, reply) => {
    const q = req.query as { symbol?: string; tf?: string; limit?: string };
    const k = parse(q.symbol, q.tf);
    if (typeof k === 'string') return reply.code(400).send({ error: k });
    const limit = Math.min(MAX_CANDLES, Math.max(1, Math.floor(Number(q.limit)) || DEFAULT_CANDLES));
    const candles = await feed.load(k.symbol, k.tf);
    feed.release(k.symbol, k.tf);
    return { symbol: k.symbol, tf: k.tf, candles: candles.slice(-limit) };
  });

  app.get('/api/screener', async () => ({ rows: deps.screener?.rows ?? [] }));

  app.register(async (scope) => {
    scope.get('/ws', { websocket: true }, (socket) => {
      const send = (msg: ServerMsg) => socket.send(JSON.stringify(msg));
      let current: ChartKey | null = null;
      /** Settles when `current` has taken all its feed references (or failed to). */
      let ready: Promise<boolean> = Promise.resolve(false);

      /** Grid cards on screen, by `symbol:tf`, and whether each one's feed reference was taken. */
      const minis = new Map<string, Promise<boolean>>();
      const miniKey = (symbol: string, tf: Timeframe) => `${symbol}:${tf}`;

      const onBar = (e: KlineEvent) => {
        const k = current;
        const chartBar = !!k && e.symbol === k.symbol && e.tf === k.tf;
        if (chartBar || minis.has(miniKey(e.symbol, e.tf))) send({ type: 'bar', symbol: e.symbol, tf: e.tf, candle: e.candle });
        if (k && e.symbol === k.symbol && e.candle.closed && pairsOf(k).includes(e.tf)) {
          send({ type: 'markup', symbol: k.symbol, tf: k.tf, ...markupOf(k) });
        }
      };
      const onReset = (symbol: string, tf: Timeframe) => {
        const k = current;
        if (k && symbol === k.symbol && pairsOf(k).includes(tf)) send({ type: 'reset', symbol, tf: k.tf });
        else if (minis.has(miniKey(symbol, tf))) send({ type: 'reset', symbol, tf });
      };
      /** Replaces the grid set: takes feed references for new pairs, releases those that left. */
      const setMinis = (raw: unknown) => {
        const next = new Map<string, { symbol: string; tf: Timeframe }>();
        for (const p of Array.isArray(raw) ? raw : []) {
          if (next.size >= MAX_MINIS) break;
          const k = parse(p?.symbol, p?.tf);
          if (typeof k !== 'string') next.set(miniKey(k.symbol, k.tf), k);
        }
        for (const [key, ready] of minis) {
          if (next.has(key)) continue;
          minis.delete(key);
          const [symbol, tf] = key.split(':') as [string, Timeframe];
          void ready.then((loaded) => loaded && feed.release(symbol, tf));
        }
        for (const [key, p] of next) {
          if (minis.has(key)) continue;
          const ready: Promise<boolean> = feed.load(p.symbol, p.tf).then(
            () => true,
            (err) => {
              app.log.warn({ err, ...p }, 'mini chart subscribe failed');
              // Forget the failed pair, so the next set the browser sends retries it.
              if (minis.get(key) === ready) minis.delete(key);
              return false;
            },
          );
          minis.set(key, ready);
        }
      };
      const onStatus = (status: ConnStatus) => send({ type: 'status', status });
      /** Releases the current chart once its load settles, so refs taken mid-load are not leaked. */
      const unsubscribe = () => {
        const k = current;
        current = null;
        if (k) void ready.then((loaded) => loaded && release(k));
      };

      // Screener rows: first update right away, then at most one per SCREENER_THROTTLE_MS with the latest rows.
      let lastScreener = 0;
      let pendingRows: ScreenerRow[] | null = null;
      let screenerTimer: ReturnType<typeof setTimeout> | null = null;
      const sendScreener = (rows: ScreenerRow[]) => {
        lastScreener = Date.now();
        send({ type: 'screener', rows });
      };
      const onScreener = (rows: ScreenerRow[]) => {
        const wait = lastScreener + (deps.screenerThrottleMs ?? SCREENER_THROTTLE_MS) - Date.now();
        if (wait <= 0 && !screenerTimer) return sendScreener(rows);
        pendingRows = rows;
        screenerTimer ??= setTimeout(() => {
          screenerTimer = null;
          if (pendingRows) sendScreener(pendingRows);
          pendingRows = null;
        }, Math.max(wait, 0));
      };
      const onSetups = (r: ScanResult) => send({ type: 'setups', ...r });
      if (deps.scanner) {
        deps.scanner.on('update', onSetups);
        onSetups(deps.scanner.current);
      }
      if (deps.screener) {
        deps.screener.on('update', onScreener);
        sendScreener(deps.screener.rows);
      }

      feed.on('bar', onBar);
      feed.on('reset', onReset);
      deps.status.on('change', onStatus);
      send({ type: 'status', status: deps.status.current });

      socket.on('message', async (raw: unknown) => {
        let msg: ClientMsg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg.type === 'unsubscribeChart') return unsubscribe();
        if (msg.type === 'subscribeMinis') return setMinis(msg.pairs);
        if (msg.type === 'gridScan') {
          if (isTimeframe(msg.tf)) deps.scanner?.configure({ tf: msg.tf, tol: clampTol(msg.tol), stop: clampStop(msg.stop) });
          return;
        }
        if (msg.type !== 'subscribeChart') return;
        const k = parse(msg.symbol, msg.tf, msg.tol, msg.stop);
        if (typeof k === 'string') return;
        unsubscribe();
        current = k;
        ready = load(k).then(
          () => true,
          (err) => {
            app.log.warn({ err, ...k }, 'chart subscribe failed');
            if (current === k) current = null;
            return false;
          },
        );
      });

      socket.on('close', () => {
        unsubscribe();
        setMinis([]);
        if (screenerTimer) clearTimeout(screenerTimer);
        deps.screener?.off('update', onScreener);
        deps.scanner?.off('update', onSetups);
        feed.off('bar', onBar);
        feed.off('reset', onReset);
        deps.status.off('change', onStatus);
      });
    });
  });

  return app;
}

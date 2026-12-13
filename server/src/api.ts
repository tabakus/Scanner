import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import websocket from '@fastify/websocket';
import {
  isTimeframe,
  type ClientMsg,
  type ConnStatus,
  type Derivatives,
  type BookTrade,
  type ScreenerRow,
  type ServerMsg,
  type Timeframe,
} from '@sm/shared';
import type { ChartFeed } from './chartFeed.ts';
import type { KlineEvent } from './binance/stream.ts';
import type { StatusTracker } from './status.ts';

/** Screener rows go to each browser at most this often. */
const SCREENER_THROTTLE_MS = 2000;
/** `/api/candles` limit: default and maximum. */
const DEFAULT_CANDLES = 300;
const MAX_CANDLES = 1500;
/** Grid cards one browser may stream at once. */
const MAX_MINIS = 24;

export interface ApiDeps {
  feed: ChartFeed;
  status: Pick<StatusTracker, 'current' | 'on' | 'off'>;
  symbols: () => ReadonlySet<string>;
  screener?: ScreenerSource;
  /** Minimum gap between screener messages to one browser (default 2 s). */
  screenerThrottleMs?: number;
  /** Futures positioning for the chart analysis. */
  derivatives?: { get(symbol: string): Promise<Derivatives> };
  /** 5m bars with open interest for the liquidation map. */
  liq?: { get(symbol: string): Promise<unknown[]> };
  /** Live order book and trades for the «Стакан» panel. */
  book?: BookSource;
}

/** What the API needs from the order book feed. */
export interface BookSource {
  subscribe(symbol: string): void;
  unsubscribe(symbol: string): void;
  on(event: 'book', cb: (m: { symbol: string; tick: number; bids: [number, number][]; asks: [number, number][] }) => void): unknown;
  on(event: 'trades', cb: (symbol: string, trades: BookTrade[]) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(event: 'book' | 'trades', cb: (...args: any[]) => void): unknown;
}

/** What the API needs from the screener. */
export interface ScreenerSource {
  readonly rows: ScreenerRow[];
  on(event: 'update', cb: (rows: ScreenerRow[]) => void): unknown;
  off(event: 'update', cb: (rows: ScreenerRow[]) => void): unknown;
}

interface ChartKey {
  symbol: string;
  tf: Timeframe;
}

export function buildApi(deps: ApiDeps, opts: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(opts);
  app.register(websocket);
  const { feed } = deps;

  /** Normalises and validates a chart request; returns an error message or the key. */
  const parse = (symbol: unknown, tf: unknown): ChartKey | string => {
    if (!isTimeframe(tf)) return `unknown timeframe: ${String(tf)}`;
    const s = typeof symbol === 'string' ? symbol.toUpperCase() : '';
    if (!deps.symbols().has(s)) return `unknown symbol: ${String(symbol)}`;
    return { symbol: s, tf };
  };

  app.get('/api/chart', async (req, reply) => {
    const q = req.query as { symbol?: string; tf?: string };
    const k = parse(q.symbol, q.tf);
    if (typeof k === 'string') return reply.code(400).send({ error: k });
    const candles = await feed.load(k.symbol, k.tf);
    feed.release(k.symbol, k.tf);
    return { symbol: k.symbol, tf: k.tf, candles };
  });

  // Open interest, funding and long/short ratio for the technical analysis panel.
  app.get('/api/derivatives', async (req, reply) => {
    const q = req.query as { symbol?: string };
    const k = parse(q.symbol, '1m');
    if (typeof k === 'string') return reply.code(400).send({ error: k });
    if (!deps.derivatives) return reply.code(503).send({ error: 'нет источника деривативов' });
    return deps.derivatives.get(k.symbol);
  });

  app.get('/api/liqmap', async (req, reply) => {
    const q = req.query as { symbol?: string };
    const s = typeof q.symbol === 'string' ? q.symbol.toUpperCase() : '';
    if (!deps.symbols().has(s)) return reply.code(400).send({ error: `unknown symbol: ${String(q.symbol)}` });
    if (!deps.liq) return reply.code(503).send({ error: 'нет источника открытого интереса' });
    return { symbol: s, bars: await deps.liq.get(s) };
  });

  // History of one grid card (the last `limit` candles).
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
      /** Settles when `current` has taken its feed reference (or failed to). */
      let ready: Promise<boolean> = Promise.resolve(false);

      /** Grid cards on screen, by `symbol:tf`, and whether each one's feed reference was taken. */
      const minis = new Map<string, Promise<boolean>>();
      const miniKey = (symbol: string, tf: Timeframe) => `${symbol}:${tf}`;

      const onBar = (e: KlineEvent) => {
        const k = current;
        const chartBar = !!k && e.symbol === k.symbol && e.tf === k.tf;
        if (chartBar || minis.has(miniKey(e.symbol, e.tf))) send({ type: 'bar', symbol: e.symbol, tf: e.tf, candle: e.candle });
      };
      const onReset = (symbol: string, tf: Timeframe) => {
        const k = current;
        if ((k && symbol === k.symbol && tf === k.tf) || minis.has(miniKey(symbol, tf))) send({ type: 'reset', symbol, tf });
      };
      /** Replaces the grid set: takes feed references for new pairs, releases those that left. */
      const setMinis = (raw: unknown) => {
        const next = new Map<string, ChartKey>();
        for (const p of Array.isArray(raw) ? raw : []) {
          if (next.size >= MAX_MINIS) break;
          const k = parse(p?.symbol, p?.tf);
          if (typeof k !== 'string') next.set(miniKey(k.symbol, k.tf), k);
        }
        for (const [key, loaded] of minis) {
          if (next.has(key)) continue;
          minis.delete(key);
          const [symbol, tf] = key.split(':') as [string, Timeframe];
          void loaded.then((ok) => ok && feed.release(symbol, tf));
        }
        for (const [key, p] of next) {
          if (minis.has(key)) continue;
          const loaded: Promise<boolean> = feed.load(p.symbol, p.tf).then(
            () => true,
            (err) => {
              app.log.warn({ err, ...p }, 'mini chart subscribe failed');
              // Forget the failed pair, so the next set the browser sends retries it.
              if (minis.get(key) === loaded) minis.delete(key);
              return false;
            },
          );
          minis.set(key, loaded);
        }
      };
      const onStatus = (status: ConnStatus) => send({ type: 'status', status });
      /** Releases the current chart once its load settles, so refs taken mid-load are not leaked. */
      const unsubscribe = () => {
        const k = current;
        current = null;
        if (k) void ready.then((ok) => ok && feed.release(k.symbol, k.tf));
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
      if (deps.screener) {
        deps.screener.on('update', onScreener);
        sendScreener(deps.screener.rows);
      }

      // The order book panel: one coin per browser.
      let bookSymbol: string | null = null;
      const onBook = (m: { symbol: string; tick: number; bids: [number, number][]; asks: [number, number][] }) => {
        if (m.symbol === bookSymbol) send({ type: 'book', ...m });
      };
      const onTrades = (symbol: string, trades: BookTrade[]) => {
        if (symbol === bookSymbol) send({ type: 'trades', symbol, trades });
      };
      const setBook = (symbol: string | null) => {
        if (symbol === bookSymbol) return;
        if (bookSymbol) deps.book?.unsubscribe(bookSymbol);
        bookSymbol = symbol;
        if (symbol) deps.book?.subscribe(symbol);
      };
      deps.book?.on('book', onBook);
      deps.book?.on('trades', onTrades);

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
        if (msg.type === 'unsubscribeBook') return setBook(null);
        if (msg.type === 'subscribeBook') {
          const s = typeof msg.symbol === 'string' ? msg.symbol.toUpperCase() : '';
          if (deps.symbols().has(s)) setBook(s);
          return;
        }
        if (msg.type !== 'subscribeChart') return;
        const k = parse(msg.symbol, msg.tf);
        if (typeof k === 'string') return;
        unsubscribe();
        current = k;
        ready = feed.load(k.symbol, k.tf).then(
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
        setBook(null);
        deps.book?.off('book', onBook);
        deps.book?.off('trades', onTrades);
        if (screenerTimer) clearTimeout(screenerTimer);
        deps.screener?.off('update', onScreener);
        feed.off('bar', onBar);
        feed.off('reset', onReset);
        deps.status.off('change', onStatus);
      });
    });
  });

  return app;
}

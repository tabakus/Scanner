import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import websocket from '@fastify/websocket';
import { analyze } from '@sm/core';
import {
  isHigherTf,
  isTimeframe,
  type ClientMsg,
  type ConnStatus,
  type ScreenerRow,
  type ServerMsg,
  type Timeframe,
} from '@sm/shared';
import type { ChartFeed } from './chartFeed.ts';
import type { KlineEvent } from './binance/stream.ts';
import type { StatusTracker } from './status.ts';

/** Screener rows go to each browser at most this often. */
const SCREENER_THROTTLE_MS = 2000;

export interface ApiDeps {
  feed: ChartFeed;
  status: Pick<StatusTracker, 'current' | 'on' | 'off'>;
  symbols: () => ReadonlySet<string>;
  screener?: ScreenerSource;
  /** Minimum gap between screener messages to one browser (default 2 s). */
  screenerThrottleMs?: number;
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
  /** Only set when strictly higher than `tf`. */
  htf?: Timeframe;
}

export function buildApi(deps: ApiDeps, opts: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(opts);
  app.register(websocket);
  const { feed } = deps;

  /** Normalises and validates a chart request; returns an error message or the key. */
  const parse = (symbol: unknown, tf: unknown, htf: unknown): ChartKey | string => {
    if (!isTimeframe(tf)) return `unknown timeframe: ${String(tf)}`;
    if (htf !== undefined && !isTimeframe(htf)) return `unknown timeframe: ${String(htf)}`;
    const s = typeof symbol === 'string' ? symbol.toUpperCase() : '';
    if (!deps.symbols().has(s)) return `unknown symbol: ${String(symbol)}`;
    return { symbol: s, tf, htf: htf && isHigherTf(htf as Timeframe, tf) ? (htf as Timeframe) : undefined };
  };

  /** Feed pairs a chart needs: its timeframe, the HTF, and daily candles for previous day/week/month levels. */
  const pairsOf = (k: ChartKey): Timeframe[] => [...new Set([k.tf, ...(k.htf ? [k.htf] : []), '1d' as const])];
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
  const markupOf = (k: ChartKey) => {
    const htf = k.htf ? { candles: feed.candles(k.symbol, k.htf), tf: k.htf } : undefined;
    return {
      markup: analyze(feed.candles(k.symbol, k.tf), k.tf, undefined, { daily: feed.candles(k.symbol, '1d'), htf }),
      ...(htf ? { htfMarkup: analyze(htf.candles, htf.tf) } : {}),
    };
  };

  app.get('/api/chart', async (req, reply) => {
    const q = req.query as { symbol?: string; tf?: string; htf?: string };
    const k = parse(q.symbol, q.tf, q.htf);
    if (typeof k === 'string') return reply.code(400).send({ error: k });
    await load(k);
    try {
      return { symbol: k.symbol, tf: k.tf, candles: feed.candles(k.symbol, k.tf), ...(k.htf ? { htf: k.htf } : {}), ...markupOf(k) };
    } finally {
      release(k);
    }
  });

  app.get('/api/screener', async () => ({ rows: deps.screener?.rows ?? [] }));

  app.register(async (scope) => {
    scope.get('/ws', { websocket: true }, (socket) => {
      const send = (msg: ServerMsg) => socket.send(JSON.stringify(msg));
      let current: ChartKey | null = null;
      /** Settles when `current` has taken all its feed references (or failed to). */
      let ready: Promise<boolean> = Promise.resolve(false);

      const onBar = (e: KlineEvent) => {
        const k = current;
        if (!k || e.symbol !== k.symbol) return;
        if (e.tf === k.tf) send({ type: 'bar', symbol: e.symbol, tf: e.tf, candle: e.candle });
        if (e.candle.closed && pairsOf(k).includes(e.tf)) {
          send({ type: 'markup', symbol: k.symbol, tf: k.tf, ...markupOf(k) });
        }
      };
      const onReset = (symbol: string, tf: Timeframe) => {
        const k = current;
        if (k && symbol === k.symbol && pairsOf(k).includes(tf)) send({ type: 'reset', symbol, tf: k.tf });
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
        if (msg.type !== 'subscribeChart') return;
        const k = parse(msg.symbol, msg.tf, msg.htf);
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

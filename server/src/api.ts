import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import websocket from '@fastify/websocket';
import { isTimeframe, type ClientMsg, type ConnStatus, type ServerMsg, type Timeframe } from '@sm/shared';
import type { ChartFeed } from './chartFeed.ts';
import type { KlineEvent } from './binance/stream.ts';
import type { StatusTracker } from './status.ts';

export interface ApiDeps {
  feed: ChartFeed;
  status: Pick<StatusTracker, 'current' | 'on' | 'off'>;
  symbols: () => Set<string>;
}

export function buildApi(deps: ApiDeps, opts: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(opts);
  app.register(websocket);

  const validate = (symbol: unknown, tf: unknown): string | null => {
    if (!isTimeframe(tf)) return `unknown timeframe: ${String(tf)}`;
    if (typeof symbol !== 'string' || !deps.symbols().has(symbol)) return `unknown symbol: ${String(symbol)}`;
    return null;
  };

  app.get('/api/chart', async (req, reply) => {
    const q = req.query as { symbol?: string; tf?: string };
    const symbol = q.symbol?.toUpperCase();
    const error = validate(symbol, q.tf);
    if (error) return reply.code(400).send({ error });
    const tf = q.tf as Timeframe;
    const candles = await deps.feed.load(symbol!, tf);
    deps.feed.release(symbol!, tf);
    return { symbol, tf, candles };
  });

  app.register(async (scope) => {
    scope.get('/ws', { websocket: true }, (socket) => {
      const send = (msg: ServerMsg) => socket.send(JSON.stringify(msg));
      let current: { symbol: string; tf: Timeframe } | null = null;

      const onBar = (e: KlineEvent) => {
        if (current && e.symbol === current.symbol && e.tf === current.tf) {
          send({ type: 'bar', symbol: e.symbol, tf: e.tf, candle: e.candle });
        }
      };
      const onStatus = (status: ConnStatus) => send({ type: 'status', status });
      const unsubscribe = () => {
        if (current) deps.feed.release(current.symbol, current.tf);
        current = null;
      };

      deps.feed.on('bar', onBar);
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
        const symbol = String(msg.symbol).toUpperCase();
        if (validate(symbol, msg.tf)) return;
        unsubscribe();
        current = { symbol, tf: msg.tf };
        try {
          await deps.feed.load(symbol, msg.tf);
        } catch (err) {
          app.log.warn({ err, symbol, tf: msg.tf }, 'chart subscribe failed');
          if (current?.symbol === symbol && current.tf === msg.tf) current = null;
        }
      });

      socket.on('close', () => {
        unsubscribe();
        deps.feed.off('bar', onBar);
        deps.status.off('change', onStatus);
      });
    });
  });

  return app;
}

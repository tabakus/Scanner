import { buildApi } from './api.ts';
import { BinanceRest } from './binance/rest.ts';
import { BinanceStream } from './binance/stream.ts';
import { ChartFeed } from './chartFeed.ts';
import { StatusTracker } from './status.ts';
import { CandleStore } from './store/candleStore.ts';

const PORT = 8787;

const logger = {
  level: 'info',
  transport: {
    targets: [
      { target: 'pino/file', options: { destination: 1 } },
      {
        target: 'pino-roll',
        options: { file: 'logs/server', extension: '.log', frequency: 'daily', limit: { count: 7 }, mkdir: true },
      },
    ],
  },
};

const rest = new BinanceRest();
const stream = new BinanceStream();
/** Charts keep the full 1500-bar REST history; the screener (stage 3) gets its own store with default capacities. */
const CHART_CAPACITY = 1500;
const store = new CandleStore({
  '1m': CHART_CAPACITY, '5m': CHART_CAPACITY, '15m': CHART_CAPACITY,
  '1h': CHART_CAPACITY, '4h': CHART_CAPACITY, '1d': CHART_CAPACITY,
});
const feed = new ChartFeed({ rest, stream, store });
const status = new StatusTracker(stream, rest);

const symbols = new Set(await rest.fetchSymbols());
const app = buildApi({ feed, status, symbols: () => symbols }, { logger });

feed.on('error', (err) => app.log.error({ err }, 'chart feed error'));
stream.on('down', () => app.log.warn('Binance stream down, still retrying'));
stream.on('reconnected', () => app.log.info('Binance stream reconnected'));
setInterval(() => status.refresh(), 1000).unref();

stream.start();
await app.listen({ port: PORT, host: '127.0.0.1' });
app.log.info(`${symbols.size} USDT perpetual symbols loaded`);

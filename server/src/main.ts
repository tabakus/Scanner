import { buildApi } from './api.ts';
import { BinanceRest } from './binance/rest.ts';
import { BinanceStream } from './binance/stream.ts';
import { ChartFeed } from './chartFeed.ts';
import { Screener } from './screener.ts';
import { StatusTracker } from './status.ts';
import { CandleStore } from './store/candleStore.ts';
import { BookFeed } from './orderBook.ts';
import WebSocket from 'ws';
import { DerivativesSource } from './derivatives.ts';
import { LiqData } from './liqData.ts';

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
/** Charts keep the full 1500-bar REST history. */
const CHART_CAPACITY = 1500;
const store = new CandleStore({
  '1m': CHART_CAPACITY, '5m': CHART_CAPACITY, '7m': CHART_CAPACITY, '15m': CHART_CAPACITY,
  '1h': CHART_CAPACITY, '4h': CHART_CAPACITY, '1d': CHART_CAPACITY, '1w': CHART_CAPACITY,
});
const feed = new ChartFeed({ rest, stream, store });
const status = new StatusTracker(stream, rest);

const symbols = new Set(await rest.fetchSymbols());
const screener = new Screener({ rest });
// Order book and trade tape for the «Стакан» panel, opened only for coins a browser looks at.
const book = new BookFeed({ openSocket: (url) => new WebSocket(url), fetchJson: (path) => rest.fetchJson(path) });
// The screener refreshes exchange info hourly, so new listings become openable without a restart.
const app = buildApi({ feed, status, symbols: () => (screener.tradable.size ? screener.tradable : symbols), screener, derivatives: new DerivativesSource((path) => rest.fetchJson(path)), liq: new LiqData((path) => rest.fetchJson(path)), book }, { logger });

feed.on('error', (err) => app.log.error({ err }, 'chart feed error'));
screener.on('error', (err) => app.log.warn({ err }, 'screener error'));
stream.on('down', () => app.log.warn('Binance stream down, still retrying'));
stream.on('reconnected', () => app.log.info('Binance stream reconnected'));
setInterval(() => status.refresh(), 1000).unref();

stream.start();
await app.listen({ port: PORT, host: '127.0.0.1' });
app.log.info(`${symbols.size} USDT perpetual symbols loaded`);
// The first list arrives after one ticker request; the server is usable meanwhile.
screener.start().then(
  () => app.log.info(`screener: ${screener.rows.length} tradable coins`),
  (err) => app.log.error({ err }, 'screener start failed'),
);

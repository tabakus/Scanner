/**
 * Saves real closed candles from Binance as test fixtures for `core`.
 * Usage: npm run snapshot -w server -- BTCUSDT 15m 1500
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isTimeframe } from '@sm/shared';
import { BinanceRest } from '../src/binance/rest.ts';

const [symbolArg, tf, limitArg = '1500'] = process.argv.slice(2);
if (!symbolArg || !isTimeframe(tf)) {
  console.error('usage: snapshot <SYMBOL> <1m|5m|15m|1h|4h|1d> [limit<=1500]');
  process.exit(2);
}
const symbol = symbolArg.toUpperCase();
const limit = Math.min(Number(limitArg), 1500);

const candles = (await new BinanceRest().fetchKlines(symbol, tf, { limit })).filter((c) => c.closed);
const dir = fileURLToPath(new URL('../../core/test/fixtures/real/', import.meta.url));
await mkdir(dir, { recursive: true });
const file = `${dir}${symbol}-${tf}.json`;
await writeFile(file, JSON.stringify(candles));
console.log(`${candles.length} closed candles → ${file}`);

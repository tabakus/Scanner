/**
 * How often the «ИИ» lean was right: replays analyzeAll on closed history and scores the move that followed.
 * Usage: npx tsx tester/ta-accuracy.mts [tf=1h] [days=365] [step=4]
 * Data: Binance USDT-M klines (public), cached in tester/data/ta. Derivatives have no history here, so that module is silent.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Candle } from '@sm/shared';
import { analyzeAll } from '../web/src/ta/index.ts';
import { atr } from '../web/src/ta/swings.ts';

export const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'LTC', 'BCH', 'TRX', 'NEAR', 'ATOM',
  'UNI', 'FIL', 'ETC', 'XLM', 'AAVE', 'SUI', 'APT', 'ARB', 'OP', 'INJ', 'TIA', 'SEI', 'WLD', '1000PEPE', 'ENA'].map((s) => s + 'USDT');
const MS: Record<string, number> = { '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5, '1w': 6048e5 };
const HIGHER: Record<string, string> = { '15m': '4h', '1h': '4h', '4h': '1d', '1d': '1w' };
/** The chart shows 500 bars; the analysis sees the same window. */
const WINDOW = 500;
export const END = Date.UTC(2026, 11, 1);

export async function klines(symbol: string, tf: string, from: number, to: number): Promise<Candle[]> {
  const file = `tester/data/ta/${symbol}_${tf}_${from}_${to}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const out: Candle[] = [];
  for (let t = from; t < to; ) {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${tf}&startTime=${t}&endTime=${to - 1}&limit=1500`);
    if (r.status === 429 || r.status === 418) { await new Promise((ok) => setTimeout(ok, 30_000)); continue; }
    if (!r.ok) throw new Error(`${symbol} ${tf}: ${r.status}`);
    const rows = (await r.json()) as (string | number)[][];
    if (!rows.length) break;
    for (const k of rows) out.push({ time: +k[0]!, open: +k[1]!, high: +k[2]!, low: +k[3]!, close: +k[4]!, volume: +k[5]!, closed: true });
    t = +rows.at(-1)![0]! + MS[tf]!;
    await new Promise((ok) => setTimeout(ok, 250));
  }
  writeFileSync(file, JSON.stringify(out));
  return out;
}

export interface Sample {
  coin: string;
  time: number;
  score: number;
  percent: number;
  lean: number;
  modules: Record<string, number>;
  /** Forward close-to-close moves in ATR and in percent, per horizon. */
  fwdAtr: number[];
  fwdPct: number[];
}

export const HORIZONS = [4, 12, 24];

export async function collect(tf: string, days: number, step: number): Promise<Sample[]> {
  const ms = MS[tf]!;
  const hi = HIGHER[tf]!;
  const from = END - days * 864e5;
  const warm = WINDOW * ms;
  const samples: Sample[] = [];
  for (const coin of COINS) {
    let c: Candle[], h: Candle[];
    try {
      c = await klines(coin, tf, from - warm, END);
      h = await klines(coin, hi, from - warm * 2 - 200 * MS[hi]!, END);
    } catch (e) {
      console.error(String(e));
      continue;
    }
    const a = atr(c);
    let hj = 0;
    const t0 = Date.now();
    for (let i = WINDOW; i < c.length - Math.max(...HORIZONS); i += step) {
      const now = c[i]!.time + ms; // the moment bar i closes
      while (hj < h.length && h[hj]!.time + MS[hi]! <= now) hj++;
      const pic = analyzeAll({ candles: c.slice(i + 1 - WINDOW, i + 1), higher: h.slice(Math.max(0, hj - WINDOW), hj), derivatives: null });
      const close = c[i]!.close;
      samples.push({
        coin, time: c[i]!.time, score: pic.bias, percent: pic.percent,
        lean: pic.label === 'вверх' ? 1 : pic.label === 'вниз' ? -1 : 0,
        modules: Object.fromEntries(pic.modules.map((m) => [m.id, m.bias * m.confidence])),
        fwdAtr: HORIZONS.map((n) => (c[i + n]!.close - close) / a[i]!),
        fwdPct: HORIZONS.map((n) => ((c[i + n]!.close - close) / close) * 100),
      });
    }
    console.error(`${coin} ${tf}: ${c.length} свечей, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
  }
  return samples;
}

if (import.meta.url.endsWith(process.argv[1]!.replace(/\\/g, '/').split('/').pop()!)) {
  const [tf = '1h', days = '365', step = '4'] = process.argv.slice(2);
  const s = await collect(tf, +days, +step);
  writeFileSync(`tester/data/ta/samples_${tf}_${days}.json`, JSON.stringify(s));
  console.error(`сохранено ${s.length} точек`);
}

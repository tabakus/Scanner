import { readdirSync, readFileSync } from 'node:fs';
import type { Candle, Markup, Timeframe } from '@sm/shared';
import { analyze } from '../src/index.ts';
import { bars } from './helpers.ts';

const FIXTURES = new URL('./fixtures/real/', import.meta.url);
const load = (name: string): Candle[] => JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8'));

function allNumbers(x: unknown, out: number[] = []): number[] {
  if (typeof x === 'number') out.push(x);
  else if (Array.isArray(x)) x.forEach((v) => allNumbers(v, out));
  else if (x && typeof x === 'object') Object.values(x).forEach((v) => allNumbers(v, out));
  return out;
}

test('handles short history', () => {
  for (const n of [0, 5, 20]) {
    const candles = bars(Array.from({ length: n }, (_, i) => [10 + (i % 3), 12 + (i % 5), 9 - (i % 2), 11]));
    const m = analyze(candles, '1m');
    expect(m.fib).toBeNull();
    for (const k of ['swings', 'liquidity', 'levels'] as const) {
      expect(Array.isArray(m[k])).toBe(true);
    }
  }
});

test('no NaN on flat candles', () => {
  const m = analyze(bars(Array.from({ length: 300 }, () => [100, 100, 100, 100])), '1m');
  expect(allNumbers(m).every(Number.isFinite)).toBe(true);
});

test('ignores unclosed candle', () => {
  const candles = load('BTCUSDT-15m.json').slice(0, 600);
  const unclosed: Candle = { ...candles[599], time: candles[599].time + 900_000, high: 1e9, closed: false };
  expect(analyze([...candles, unclosed], '15m')).toEqual(analyze(candles, '15m'));
});

test('does not repaint history', () => {
  const candles = load('BTCUSDT-15m.json');
  for (const n of [800, 900, 1000]) {
    const a = analyze(candles.slice(0, n), '15m');
    const b = analyze(candles.slice(0, n + 50), '15m');
    const key = (x: object) => JSON.stringify(x);
    const bSwings = new Set(b.swings.map(key));
    for (const s of a.swings) expect(bSwings.has(key(s))).toBe(true);
  }
});

const DAY = 86_400_000;
/** Daily candles with a clear reversal high at `peak` (a strong level above the price). */
function reversalDaily(peak: number): Candle[] {
  const rows: Array<[number, number]> = [[0.95, 0.93], [0.97, 0.95], [0.99, 0.97], [1, 0.98], [0.98, 0.96], [0.96, 0.94], [0.94, 0.92], [0.93, 0.91], [0.95, 0.93]];
  return rows.map(([h, l], i) => ({ time: i * DAY, open: (h + l) / 2 * peak, high: h * peak, low: l * peak, close: (h + l) / 2 * peak, volume: 1, closed: true }));
}

test('working levels: at most 2 per side, strength at least 3', () => {
  for (const [file, tf] of [['BTCUSDT-15m.json', '15m'], ['ETHUSDT-5m.json', '5m'], ['SOLUSDT-1h.json', '1h']] as const) {
    const candles = load(file);
    const m = analyze(candles, tf);
    const close = candles[candles.length - 1].close;
    expect(m.levels.filter((l) => l.price > close).length).toBeLessThanOrEqual(2);
    expect(m.levels.filter((l) => l.price <= close).length).toBeLessThanOrEqual(2);
    for (const l of m.levels) {
      expect(l.strong).toBe(false);
      expect(l.strength).toBeGreaterThanOrEqual(3);
      if (l.compression) expect(l.compressionPoints!.length).toBeGreaterThanOrEqual(2);
    }
  }
});

test('levels come from 1d, 4h and the working timeframe', () => {
  const candles = load('BTCUSDT-15m.json');
  const close = candles[candles.length - 1].close;
  const m = analyze(candles, '15m', undefined, { daily: reversalDaily(close * 1.01), h4: reversalDaily(close * 1.03) });
  const strong = m.levels.filter((l) => l.strong);
  expect(strong.some((l) => l.tags[0] === 'D' && Math.abs(l.price - close * 1.01) < close * 1e-6)).toBe(true);
  expect(strong.some((l) => l.tags[0] === '4h')).toBe(true);
});

test('4h chart takes strong levels from 1d only', () => {
  const candles = load('XRPUSDT-4h.json');
  const close = candles[candles.length - 1].close;
  const m = analyze(candles, '4h', undefined, { daily: reversalDaily(close * 1.01), h4: reversalDaily(close * 1.03) });
  expect(m.levels.some((l) => l.strong && l.tags[0] === 'D')).toBe(true);
  expect(m.levels.some((l) => l.strong && l.tags[0] === '4h')).toBe(false);
});

test('analyze without daily or 4h candles', () => {
  const candles = load('BTCUSDT-15m.json');
  for (const ctx of [{}, { daily: [], h4: [] }, { daily: reversalDaily(1).slice(0, 2) }]) {
    expect(analyze(candles, '15m', undefined, ctx).levels.some((l) => l.strong)).toBe(false);
  }
});

test('tolPct changes the levels', () => {
  const candles = load('BTCUSDT-15m.json');
  const a = analyze(candles, '15m', undefined, { tolPct: 0.01 }).levels;
  const b = analyze(candles, '15m', undefined, { tolPct: 0.3 }).levels;
  expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
});

test('XRP 4h regression: no squeeze after price undercut the rising lows', () => {
  const m = analyze(load('XRPUSDT-4h.json'), '4h');
  expect(m.levels.filter((l) => l.compression)).toEqual([]);
});

test('smoke on real fixtures', () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.json'));
  expect(files.length).toBeGreaterThanOrEqual(3);
  for (const f of files) {
    const tf = f.replace('.json', '').split('-')[1] as Timeframe;
    const candles = load(f);
    const m: Markup = analyze(candles, tf);
    expect(m.swings.length).toBeGreaterThan(0);
    expect(allNumbers(m).every(Number.isFinite)).toBe(true);
    const first = candles[0].time;
    const last = candles[candles.length - 1].time;
    for (const t of m.swings.map((s) => s.time)) {
      expect(t).toBeGreaterThanOrEqual(first);
      expect(t).toBeLessThanOrEqual(last);
    }
    expect(m.swings.every((s) => !('index' in s))).toBe(true);
  }
});

/** A reversal high at 100, two later touches of it, then small bars squeezing up to it. */
function breakoutChart(): Candle[] {
  const rows: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 16; i++) rows.push(i % 2 ? [90, 91.5, 89.5, 91] : [91, 91.6, 89.6, 90]);
  for (const c of [92, 94, 96, 98]) rows.push([c - 1.5, c + 0.5, c - 2, c]);
  rows.push([98, 100, 97.5, 98.5]); // reversal high 100
  for (const c of [96.5, 94.5, 93, 92.5, 93.5, 95, 96.5, 98]) rows.push([c + 1, c + 1.5, c - 0.5, c]);
  rows.push([98, 99.98, 97.8, 98.6]); // touch
  for (const c of [97, 96, 95.5, 96.5, 97.5]) rows.push([c + 1, c + 1.2, c - 0.5, c]);
  rows.push([97.5, 100.03, 97.4, 98.8]); // touch
  for (const c of [98, 98.2, 98.4, 98.6, 98.8, 99, 99.2, 99.4, 99.6, 99.75]) rows.push([c - 0.2, c + 0.15, c - 0.25, c]);
  return bars(rows, 300_000);
}

test('analyze returns setups (none on flat data)', () => {
  expect(analyze(bars(Array.from({ length: 300 }, () => [100, 100, 100, 100])), '1m').setups).toEqual([]);
  const m = analyze(breakoutChart(), '5m', undefined, { stopPct: 0.5 });
  expect(m.setups).toHaveLength(1);
  expect(m.setups[0].dir).toBe('up');
  expect(m.setups[0].level).toBeCloseTo(100, 1);
});

test('stopPct changes the setup risk', () => {
  const [a] = analyze(breakoutChart(), '5m', undefined, { stopPct: 0.5 }).setups;
  const [b] = analyze(breakoutChart(), '5m', undefined, { stopPct: 0.4 }).setups;
  expect(a.risk).not.toBeCloseTo(b.risk);
});

test('setups on real fixtures are finite', () => {
  for (const [file, tf] of [['BTCUSDT-15m.json', '15m'], ['ETHUSDT-5m.json', '5m'], ['SOLUSDT-1h.json', '1h'], ['XRPUSDT-4h.json', '4h']] as const) {
    const m = analyze(load(file), tf);
    expect(allNumbers(m.setups).every(Number.isFinite)).toBe(true);
    expect(m.setups.length).toBeLessThanOrEqual(2);
  }
});

test('a triggered up setup survives the retest that turns its level into a mirror support', () => {
  const extra = (rows: Array<[number, number, number, number]>) => [...breakoutChart(), ...bars(rows, 300_000).map((c, k) => ({ ...c, time: breakoutChart().at(-1)!.time + (k + 1) * 300_000 }))];
  const c = extra([[99.75, 100.4, 99.7, 100.3], [100.3, 100.9, 100.25, 100.8], [100.8, 100.85, 100.6, 100.7], [100.7, 100.75, 100.0, 100.5]]);
  const setups = analyze(c, '5m', undefined, { stopPct: 0.5 }).setups;
  expect(setups.find((s) => s.dir === 'up')).toMatchObject({ status: 'triggered' });
});

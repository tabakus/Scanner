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
    for (const k of ['swings', 'breaks', 'orderBlocks', 'fvgs', 'liquidity', 'levels'] as const) {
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
    const bBreaks = new Set(b.breaks.map(key));
    for (const s of a.swings) expect(bSwings.has(key(s))).toBe(true);
    for (const br of a.breaks) expect(bBreaks.has(key(br))).toBe(true);
    for (const z of [...a.orderBlocks, ...a.fvgs]) {
      const same = [...b.orderBlocks, ...b.fvgs].find(
        (y) => y.kind === z.kind && y.dir === z.dir && y.startTime === z.startTime,
      );
      if (!same) continue;
      if (z.kind === 'OB') expect([same.top, same.bottom]).toEqual([z.top, z.bottom]);
      else if (z.dir === 'bull') expect(same.bottom).toBe(z.bottom);
      else expect(same.top).toBe(z.top);
    }
  }
});

test('levels are unbroken breakout levels near the price: at most 2 per side', () => {
  for (const [file, tf] of [['BTCUSDT-15m.json', '15m'], ['ETHUSDT-5m.json', '5m'], ['SOLUSDT-1h.json', '1h']] as const) {
    const candles = load(file);
    const m = analyze(candles, tf);
    const close = candles[candles.length - 1].close;
    expect(m.levels.filter((l) => l.side === 'resistance').length).toBeLessThanOrEqual(2);
    expect(m.levels.filter((l) => l.side === 'support').length).toBeLessThanOrEqual(2);
    for (const l of m.levels) {
      expect(l.side === 'resistance' ? l.price > close : l.price <= close).toBe(true);
      expect(l.touches).toBeGreaterThanOrEqual(3);
      expect(l.tags[0]).toBe('×' + l.touches);
      if (l.compression) expect(l.compressionPoints!.length).toBeGreaterThanOrEqual(2);
    }
  }
});

test('daily extreme at a breakout level adds its tag', () => {
  const candles = load('BTCUSDT-15m.json');
  const [level] = analyze(candles, '15m').levels;
  expect(level).toBeDefined();
  const DAY = 86_400_000;
  const today = Math.floor(candles[candles.length - 1].time / DAY) * DAY;
  const daily: Candle[] = [
    { time: today - DAY, open: level.price, high: level.price, low: level.price, close: level.price, volume: 1, closed: true },
    { time: today, open: level.price, high: level.price, low: level.price, close: level.price, volume: 1, closed: false },
  ];
  const tagged = analyze(candles, '15m', undefined, { daily }).levels.find((l) => l.price === level.price);
  expect(tagged?.tags).toEqual(expect.arrayContaining(['PDH']));
});

test('XRP 4h regression: no squeeze after price undercut the rising lows', () => {
  const m = analyze(load('XRPUSDT-4h.json'), '4h');
  expect(m.levels.filter((l) => l.compression)).toEqual([]);
});

test('structure-break signal on real data is null or consistent', () => {
  for (const [file, tf] of [['BTCUSDT-15m.json', '15m'], ['ETHUSDT-5m.json', '5m'], ['SOLUSDT-1h.json', '1h'], ['XRPUSDT-4h.json', '4h']] as const) {
    const candles = load(file);
    const s = analyze(candles, tf, undefined, { htf: { candles, tf } }).signal;
    expect(s === null || typeof s === 'object').toBe(true);
    if (!s) continue;
    const sign = s.dir === 'bull' ? 1 : -1;
    expect((s.entry.bottom - s.stop) * sign).toBeGreaterThan(0);
    expect((s.tp1 - s.entry.top) * sign).toBeGreaterThan(0);
    expect(s.rr1).toBeGreaterThanOrEqual(2);
  }
});

test('smoke on real fixtures', () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.json'));
  expect(files.length).toBeGreaterThanOrEqual(3);
  for (const f of files) {
    const tf = f.replace('.json', '').split('-')[1] as Timeframe;
    const candles = load(f);
    const m: Markup = analyze(candles, tf);
    expect(m.breaks.length).toBeGreaterThan(0);
    expect(allNumbers(m).every(Number.isFinite)).toBe(true);
    const first = candles[0].time;
    const last = candles[candles.length - 1].time;
    for (const t of [...m.swings.map((s) => s.time), ...m.breaks.map((b) => b.breakTime)]) {
      expect(t).toBeGreaterThanOrEqual(first);
      expect(t).toBeLessThanOrEqual(last);
    }
    expect(m.breaks.every((b) => !('breakIndex' in b))).toBe(true);
  }
});

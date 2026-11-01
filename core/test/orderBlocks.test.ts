import { findOrderBlocks } from '../src/orderBlocks.ts';
import { detectStructure } from '../src/structure.ts';
import { findSwings } from '../src/swings.ts';
import type { IndexedBreak } from '../src/structure.ts';
import { bars } from './helpers.ts';

type Row = [number, number, number, number];
const OPTS = { zone: 'wick' as const, maxPerSide: 5 };

function blocks(rows: Row[], opts: { zone: 'wick' | 'body'; maxPerSide: number } = OPTS) {
  const candles = bars(rows);
  const { breaks } = detectStructure(candles, findSwings(candles, 1, 'internal'), 1, { breakBy: 'close' });
  return findOrderBlocks(candles, breaks, opts);
}

// Swing high 5 (idx 1), origin low 2 (idx 2), last bearish candle idx 4, break at idx 5.
const SETUP: Row[] = [
  [1.5, 2, 1, 1.5],
  [3, 5, 3, 4],
  [3.5, 4, 2, 2.5],
  [2.5, 3.5, 2.2, 3.2],
  [3.2, 3.4, 2.6, 2.8],
  [2.8, 6, 2.8, 5.8],
];

test('picks last bearish candle before bullish break', () => {
  expect(blocks(SETUP)).toEqual([
    { kind: 'OB', dir: 'bull', top: 3.4, bottom: 2.6, startTime: 240_000, status: 'active' },
  ]);
});

test('falls back to origin candle when no opposite candle', () => {
  const rows: Row[] = [[1.5, 2, 1, 1.5], [3, 5, 3, 4], [3, 4, 2, 3], [3, 4.5, 2.5, 4], [4, 7, 4, 6]];
  expect(blocks(rows)).toEqual([
    { kind: 'OB', dir: 'bull', top: 4, bottom: 2, startTime: 120_000, status: 'active' },
  ]);
});

test('body zone uses open/close', () => {
  const [ob] = blocks(SETUP, { zone: 'body', maxPerSide: 5 });
  expect([ob.top, ob.bottom]).toEqual([3.2, 2.8]);
});

test('marks tested then broken', () => {
  const tested = blocks([...SETUP, [5.8, 6.2, 5, 6], [6, 6.1, 3.3, 3.5]]);
  expect(tested.map((z) => z.status)).toEqual(['tested']);
  const broken = blocks([...SETUP, [5.8, 6.2, 5, 6], [6, 6.1, 3.3, 3.5], [3.5, 3.6, 2.4, 2.5]]);
  expect(broken).toEqual([]);
});

test('keeps at most 5 per side', () => {
  const rows: Row[] = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? [2, 3, 1, 1.5] : [1.5, 3, 1, 2.5]));
  const candles = bars(rows);
  const breaks: IndexedBreak[] = [1, 3, 5, 7, 9, 11, 13].map((b) => ({
    type: 'BOS', dir: 'bull', scope: 'internal', price: 3, swingTime: 0, breakTime: candles[b].time,
    swingIndex: b - 1, breakIndex: b,
  }));
  const zones = findOrderBlocks(candles, breaks, OPTS);
  expect(zones.map((z) => z.startTime / 60_000)).toEqual([4, 6, 8, 10, 12]);
});

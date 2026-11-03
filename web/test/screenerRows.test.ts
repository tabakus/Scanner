import type { ScreenerRow, Setup } from '@sm/shared';
import { newSetupKeys, setupBadge, visibleRows } from '../src/ui/screenerRows.ts';

function row(symbol: string, over: Partial<ScreenerRow> = {}): ScreenerRow {
  return {
    symbol, status: 'ready', score: 50, inPlay: false, price: 1, rvol15: 1, chg1h: 0, atrPct5m: 1,
    oiChg15: 0, oiChg1h: 0, funding: 0, level: null, setups: [], ...over,
  };
}
const SQ: Setup = { kind: 'squeeze', tf: '15m', dir: 'bull', price: 1, time: 1 };
const BY_SCORE = { key: 'score' as const, desc: true };

test('in-play tab shows score >= 70 only', () => {
  const rows = [row('A', { score: 80, inPlay: true }), row('B', { score: 60 })];
  expect(visibleRows(rows, 'inPlay', new Set(), BY_SCORE).map((r) => r.symbol)).toEqual(['A']);
});

test('setups tab shows rows with setups', () => {
  const rows = [row('A'), row('B', { setups: [SQ] })];
  expect(visibleRows(rows, 'setups', new Set(), BY_SCORE).map((r) => r.symbol)).toEqual(['B']);
});

test('watchlist tab shows starred symbols', () => {
  const rows = [row('A'), row('B')];
  expect(visibleRows(rows, 'watchlist', new Set(['B']), BY_SCORE).map((r) => r.symbol)).toEqual(['B']);
});

test('rows with setups come first', () => {
  const rows = [row('A', { score: 90 }), row('B', { score: 10, setups: [SQ] })];
  expect(visibleRows(rows, 'all', new Set(), BY_SCORE).map((r) => r.symbol)).toEqual(['B', 'A']);
});

test('sorts by key and keeps loading rows last', () => {
  const rows = [row('A', { rvol15: 1 }), row('L', { status: 'loading', score: null, rvol15: null }), row('B', { rvol15: 3 })];
  expect(visibleRows(rows, 'all', new Set(), { key: 'rvol15', desc: true }).map((r) => r.symbol)).toEqual(['B', 'A', 'L']);
  expect(visibleRows(rows, 'all', new Set(), { key: 'rvol15', desc: false }).map((r) => r.symbol)).toEqual(['A', 'B', 'L']);
});

test('sorts by symbol ascending', () => {
  const rows = [row('ETHUSDT'), row('BTCUSDT')];
  expect(visibleRows(rows, 'all', new Set(), { key: 'symbol', desc: false }).map((r) => r.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
});

test('setup badges', () => {
  expect(setupBadge(SQ)).toBe('△15m');
  expect(setupBadge({ ...SQ, dir: 'bear', tf: '1h' })).toBe('▽1h');
  expect(setupBadge({ ...SQ, kind: 'breakout' })).toBe('⇑15m');
  expect(setupBadge({ ...SQ, kind: 'breakout', dir: 'bear' })).toBe('⇓15m');
  expect(setupBadge({ ...SQ, kind: 'break', grade: 'A' })).toBe('▲A 15m');
  expect(setupBadge({ ...SQ, kind: 'break', dir: 'bear', grade: 'B', tf: '1h' })).toBe('▼B 1h');
});

test('newSetupKeys lists setups not seen before', () => {
  const before = [row('A', { setups: [SQ] })];
  const after = [row('A', { setups: [SQ, { ...SQ, kind: 'break', grade: 'A' }] }), row('B', { setups: [SQ] })];
  expect(newSetupKeys(before, after)).toEqual(new Set(['A', 'B']));
  expect(newSetupKeys(after, after)).toEqual(new Set());
});

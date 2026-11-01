import { findFvgs } from '../src/fvg.ts';
import { bars } from './helpers.ts';

type Row = [number, number, number, number];
const ATR1 = (n: number) => new Array<number>(n).fill(1);
const run = (rows: Row[], atrValue = 1) => findFvgs(bars(rows), new Array(rows.length).fill(atrValue), { minAtr: 0.1 });

// high[0] = 10, low[2] = 11 → bullish gap [10, 11]
const BULL: Row[] = [[9.5, 10, 9, 9.8], [9.8, 12, 9.8, 11.8], [11.8, 12.5, 11, 12.2]];

test('detects bullish gap', () => {
  expect(run(BULL)).toEqual([{ kind: 'FVG', dir: 'bull', top: 11, bottom: 10, startTime: 60_000, status: 'active' }]);
});

test('detects bearish gap', () => {
  const rows: Row[] = [[10.5, 11, 10, 10.2], [10.2, 10.2, 8, 8.2], [8.2, 9, 7.5, 7.8]];
  expect(run(rows)).toEqual([{ kind: 'FVG', dir: 'bear', top: 10, bottom: 9, startTime: 60_000, status: 'active' }]);
});

test('skips gap smaller than 0.1 ATR', () => {
  expect(run(BULL, 20)).toEqual([]);
});

test('skips gap while ATR is undefined', () => {
  expect(findFvgs(bars(BULL), [NaN, NaN, NaN], { minAtr: 0.1 })).toEqual([]);
});

test('partial fill shrinks zone', () => {
  const zones = run([...BULL, [12.2, 12.4, 10.6, 12]]);
  expect(zones).toEqual([{ kind: 'FVG', dir: 'bull', top: 10.6, bottom: 10, startTime: 60_000, status: 'tested' }]);
});

test('full fill removes zone', () => {
  expect(findFvgs(bars([...BULL, [12.2, 12.4, 9.9, 10.5]]), ATR1(4), { minAtr: 0.1 })).toEqual([]);
});

import { liqBands, money } from '../../src/chart/liqLayer.ts';

test('history with rising open interest gives short bands above the price and long bands below', () => {
  const rows: [number, number, number, number, number, number][] = [
    [0, 100, 100, 100, 100, 1000],
    [300_000, 100, 100, 100, 100, 1100],
  ];
  const bands = liqBands(rows);
  const shorts = bands.filter((b) => b.side === 'shorts');
  const longs = bands.filter((b) => b.side === 'longs');
  expect(shorts.every((b) => b.lo > 100)).toBe(true);
  expect(longs.every((b) => b.hi < 100)).toBe(true);
  expect(shorts.reduce((s, b) => s + b.qty, 0)).toBeCloseTo(100, 6);
  // Heaviest first.
  expect(shorts[0]!.qty).toBeGreaterThanOrEqual(shorts.at(-1)!.qty);
});

test('no history, no bands', () => {
  expect(liqBands([])).toEqual([]);
});

test('money is written in thousands, millions and billions', () => {
  expect(money(12_300_000)).toBe('$12.3 млн');
  expect(money(2_500_000_000)).toBe('$2.5 млрд');
  expect(money(45_000)).toBe('$45 тыс');
});

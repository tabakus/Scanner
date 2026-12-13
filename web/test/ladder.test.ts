import { bigThreshold, buildLadder, centerPrice, decimalsOf, densities, formatUsd, stepOf } from '../src/book/ladder.ts';

const book = {
  bids: [[100, 2], [99.9, 1], [99.5, 4]] as [number, number][],
  asks: [[100.1, 3], [100.2, 1], [101, 5]] as [number, number][],
};

test('step is tick × multiplier without float noise', () => {
  expect(stepOf(0.1, 1)).toBe(0.1);
  expect(stepOf(0.1, 5)).toBe(0.5);
  expect(stepOf(0.0001, 10)).toBe(0.001);
  expect(stepOf(0.01, 3)).toBe(0.03);
});

test('decimals follow the step', () => {
  expect(decimalsOf(0.1)).toBe(1);
  expect(decimalsOf(0.0005)).toBe(4);
  expect(decimalsOf(10)).toBe(0);
});

test('the ladder runs from the top price down; each row holds the dollars of its side', () => {
  const rows = buildLadder(book, 0.1, 100, 5);
  expect(rows.map((r) => r.price)).toEqual([100.2, 100.1, 100, 99.9, 99.8]);
  expect(rows.map((r) => [r.ask, r.bid])).toEqual([
    [100.2 * 1, 0],
    [100.1 * 3, 0],
    [0, 100 * 2],
    [0, 99.9 * 1],
    [0, 0],
  ]);
});

test('a coarser step sums the levels: bids into the bucket below, asks into the one above', () => {
  const rows = buildLadder(book, 0.5, 100, 4);
  expect(rows.map((r) => r.price)).toEqual([101, 100.5, 100, 99.5]);
  const at = (p: number) => rows.find((r) => r.price === p)!;
  expect(at(100.5).ask).toBeCloseTo(100.1 * 3 + 100.2 * 1);
  expect(at(101).ask).toBeCloseTo(101 * 5);
  expect(at(100).bid).toBeCloseTo(100 * 2);
  expect(at(99.5).bid).toBeCloseTo(99.9 * 1 + 99.5 * 4);
});

test('the centre is the best bid rounded down to the step', () => {
  expect(centerPrice(book, 0.1)).toBe(100);
  expect(centerPrice({ bids: [[99.94, 1]], asks: [] }, 0.5)).toBe(99.5);
  expect(centerPrice({ bids: [], asks: [] }, 0.1)).toBeNull();
});

test('a density is 5 medians of the non-empty levels', () => {
  expect(bigThreshold([0, 10, 20, 30, 0])).toBe(100);
  expect(bigThreshold([0, 0])).toBe(Infinity);
});

test('dollars print short', () => {
  expect(formatUsd(0)).toBe('');
  expect(formatUsd(512.4)).toBe('512');
  expect(formatUsd(12_345)).toBe('12.3K');
  expect(formatUsd(123_456)).toBe('123K');
  expect(formatUsd(1_234_567)).toBe('1.23M');
});

describe('densities for the chart', () => {
  // Thin levels of $100 around a 10 000 bid and a 30 000 ask.
  const thin = (from: number, n: number, dir: 1 | -1): [number, number][] =>
    Array.from({ length: n }, (_, i) => [from + dir * i, 100 / (from + dir * i)]);
  const sides = {
    bids: [[100, 100], ...thin(99, 20, -1), [70, 1000 / 70]] as [number, number][],
    asks: [[101, 1], ...thin(102, 20, 1), [130, 2000 / 130]] as [number, number][],
  };

  test('only levels of 5 medians and more stand out, biggest first on each side', () => {
    const d = densities(sides, 1, 6);
    expect(d.map((x) => [x.side, x.price, Math.round(x.usd)])).toEqual([
      ['ask', 100 + 30, 2000],
      ['bid', 100, 10_000],
      ['bid', 70, 1000],
    ]);
  });

  test('levels in one bucket add up: bids down, asks up', () => {
    const d = densities({ bids: [[99.9, 50], [99.1, 50], ...thin(90, 30, -1)], asks: [] }, 1, 6);
    expect(d[0]).toMatchObject({ side: 'bid', price: 99 });
    expect(d[0]!.usd).toBeCloseTo(99.9 * 50 + 99.1 * 50);
  });

  test('perSide caps each side', () => {
    const many = { bids: [...thin(50, 40, -1), [60, 100], [61, 100], [62, 100]] as [number, number][], asks: [] };
    expect(densities(many, 1, 2).map((x) => x.price)).toEqual([62, 61]);
  });
});

test('an even thick book still shows its big orders on a coarse chart row', () => {
  // 200 levels of $100 and two orders of $1000 inside 10-wide rows: summed rows are all alike, the orders are not.
  const bids: [number, number][] = Array.from({ length: 200 }, (_, i) => [1000 - i, 100 / (1000 - i)]);
  bids.push([955.5, 1000 / 955.5], [901.5, 1000 / 901.5]);
  const d = densities({ bids, asks: [] }, 10, 6);
  expect(d.map((x) => x.price)).toEqual([950, 900]);
  expect(d[0]!.usd).toBeCloseTo(1000);
});

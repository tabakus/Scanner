import { isTimeframe, tfToMs } from '../src/index.ts';

test('tfToMs', () => {
  expect(tfToMs('1m')).toBe(60_000);
  expect(tfToMs('15m')).toBe(900_000);
  expect(tfToMs('1d')).toBe(86_400_000);
});

test('isTimeframe', () => {
  expect(isTimeframe('4h')).toBe(true);
  expect(isTimeframe('2h')).toBe(false);
});


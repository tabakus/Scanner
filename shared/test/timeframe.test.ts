import { autoHtf, isTimeframe, tfToMs } from '../src/index.ts';

test('tfToMs', () => {
  expect(tfToMs('1m')).toBe(60_000);
  expect(tfToMs('15m')).toBe(900_000);
  expect(tfToMs('1d')).toBe(86_400_000);
});

test('isTimeframe', () => {
  expect(isTimeframe('4h')).toBe(true);
  expect(isTimeframe('2h')).toBe(false);
});

test('autoHtf picks the context timeframe', () => {
  expect(autoHtf('1m')).toBe('15m');
  expect(autoHtf('5m')).toBe('1h');
  expect(autoHtf('15m')).toBe('4h');
  expect(autoHtf('1h')).toBe('1d');
  expect(autoHtf('4h')).toBe('1d');
  expect(autoHtf('1d')).toBeUndefined();
});

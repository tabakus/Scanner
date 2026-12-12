import { candleLeft, fmtLeft, fmtLeftSec } from '../src/ui/candleTimer.ts';

const MIN = 60_000;
const H = 60 * MIN;

test('time left in the current candle, also when the next candle has not arrived yet', () => {
  expect(candleLeft(0, 15 * MIN, 4 * MIN)).toBe(11 * MIN);
  // The last known candle closed 2 minutes ago: the next one ends 13 minutes from now.
  expect(candleLeft(0, 15 * MIN, 17 * MIN)).toBe(13 * MIN);
});

test('written without seconds: days and hours, hours and minutes, minutes', () => {
  expect(fmtLeft(2 * 24 * H + 5 * H + 30 * MIN)).toBe('2д 05ч');
  expect(fmtLeft(3 * H + 7 * MIN + 40_000)).toBe('3ч 07м');
  expect(fmtLeft(12 * MIN + 59_000)).toBe('12м');
  expect(fmtLeft(40_000)).toBe('<1м');
});

test('with seconds, clock style: minutes, hours, days', () => {
  expect(fmtLeftSec(65_000)).toBe('01:05');
  expect(fmtLeftSec(3 * 3_600_000 + 7 * 60_000 + 9_400)).toBe('3:07:09');
  expect(fmtLeftSec(2 * 86_400_000 + 5 * 3_600_000 + 4_000)).toBe('2д 05:00:04');
  expect(fmtLeftSec(400)).toBe('00:00');
});

import { expect, test } from 'vitest';
import { fmtFundingRate, fundingLevel, fundingText } from '../src/ui/funding.ts';

test('the rate is shown in percent with a sign and four decimals', () => {
  expect(fmtFundingRate(0.00004954)).toBe('+0.0050%');
  expect(fmtFundingRate(-0.000839)).toBe('−0.0839%');
  expect(fmtFundingRate(0)).toBe('0.0000%');
});

test('a rate far from the usual 0.01% is marked', () => {
  expect(fundingLevel(0.0001)).toBe('normal');
  expect(fundingLevel(0.0005)).toBe('high');
  expect(fundingLevel(-0.0003)).toBe('negative-high');
  expect(fundingLevel(-0.00005)).toBe('negative');
});

test('the badge shows the rate and the clock to the next payment', () => {
  const next = 1_000_000_000;
  expect(fundingText({ funding: 0.0001, nextFunding: next }, next - (3 * 3600 + 7 * 60 + 9) * 1000)).toBe('Фандинг +0.0100% · 3:07:09');
  expect(fundingText({ funding: 0.0001, nextFunding: next }, next - 65_000)).toBe('Фандинг +0.0100% · 01:05');
});

test('a passed or unknown payment time shows only the rate; no rate shows nothing', () => {
  expect(fundingText({ funding: 0.0001, nextFunding: 5 }, 10)).toBe('Фандинг +0.0100% · 00:00');
  expect(fundingText({ funding: 0.0001, nextFunding: null }, 10)).toBe('Фандинг +0.0100%');
  expect(fundingText({ funding: null, nextFunding: 50 }, 10)).toBe('');
});

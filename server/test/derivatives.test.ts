import { expect, test } from 'vitest';
import { DerivativesSource } from '../src/derivatives.ts';

function fake(fail: string[] = []) {
  const calls: string[] = [];
  const json = async (path: string): Promise<unknown> => {
    calls.push(path);
    if (fail.some((f) => path.includes(f))) throw new Error('400');
    if (path.includes('openInterestHist')) return Array.from({ length: 25 }, (_, i) => ({ sumOpenInterestValue: String(1000 + i * 10) }));
    if (path.includes('premiumIndex')) return { lastFundingRate: '0.0001', nextFundingTime: 1797206400000 };
    if (path.includes('globalLongShortAccountRatio')) return [{ longShortRatio: '1.8' }];
    throw new Error(path);
  };
  return { json, calls };
}

test('collects open interest, its 24 h change, funding and the long/short ratio', async () => {
  const src = new DerivativesSource(fake().json);
  expect(await src.get('BTCUSDT')).toEqual({ oi: 1240, oiChange24h: 0.24, funding: 0.0001, nextFunding: 1797206400000, lsAccounts: 1.8 });
});

test('a failing source leaves only its own field empty', async () => {
  const src = new DerivativesSource(fake(['openInterestHist']).json);
  expect(await src.get('NEWUSDT')).toEqual({ oi: null, oiChange24h: null, funding: 0.0001, nextFunding: 1797206400000, lsAccounts: 1.8 });
});

test('a repeat within 60 s does not go to Binance again', async () => {
  let now = 0;
  const f = fake();
  const src = new DerivativesSource(f.json, () => now);
  await src.get('BTCUSDT');
  now = 59_000;
  await src.get('BTCUSDT');
  expect(f.calls).toHaveLength(3);
  now = 61_000;
  await src.get('BTCUSDT');
  expect(f.calls).toHaveLength(6);
});

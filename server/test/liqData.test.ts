import { expect, test } from 'vitest';
import { LIQ_BARS, LiqData } from '../src/liqData.ts';

const M5 = 300_000;
/** Fake Binance: 5m klines and 5m open interest (timestamp = end of period) up to `now`. */
function fake(now: number) {
  const calls: string[] = [];
  const json = async (path: string): Promise<unknown> => {
    calls.push(path);
    const q = new URLSearchParams(path.split('?')[1]);
    const start = Number(q.get('startTime') ?? 0);
    const limit = Number(q.get('limit'));
    const end = Math.min(now, Number(q.get('endTime') ?? now));
    const out: unknown[] = [];
    if (path.startsWith('/fapi/v1/klines')) {
      for (let t = Math.ceil(start / M5) * M5; t + M5 <= now && t <= end && out.length < limit; t += M5) {
        out.push([t, '10', '11', '9', '10.5', '1', t + M5 - 1, '0', 0, '0.5']);
      }
      return out;
    }
    if (path.startsWith('/futures/data/openInterestHist')) {
      for (let t = Math.ceil(start / M5) * M5; t <= end && out.length < limit; t += M5) out.push({ timestamp: t, sumOpenInterest: String(t / M5) });
      return out;
    }
    throw new Error(path);
  };
  return { json, calls };
}

test('29 days of closed 5m bars, each with the open interest at its start', async () => {
  const now = 100 * 86_400_000;
  const f = fake(now);
  const bars = await new LiqData(f.json, () => now).get('BTCUSDT');
  expect(bars).toHaveLength(LIQ_BARS);
  const [t, o, h, l, c, oi] = bars[5]!;
  expect([o, h, l, c]).toEqual([10, 11, 9, 10.5]);
  expect(oi).toBe(t! / M5);
  expect(bars.at(-1)![0]).toBe(now - M5);
});

test('a later request only fetches the new tail', async () => {
  let now = 100 * 86_400_000;
  const f = fake(now);
  const src = new LiqData((p) => fake(now).json(p).then((x) => (f.calls.push(p), x)), () => now);
  await src.get('BTCUSDT');
  const first = f.calls.length;
  now += 10 * M5;
  const bars = await src.get('BTCUSDT');
  expect(f.calls.length - first).toBe(2);
  expect(bars.at(-1)![0]).toBe(now - M5);
  expect(bars).toHaveLength(LIQ_BARS);
});

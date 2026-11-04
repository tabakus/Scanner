import type { MiniPair } from '@sm/shared';
import { MiniSubscriptions } from '../src/grid/miniSubscriptions.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const p = (symbol: string, tf: MiniPair['tf'] = '5m'): MiniPair => ({ symbol, tf });
const keys = (pairs: MiniPair[]) => pairs.map((x) => `${x.symbol}:${x.tf}`).sort();

function make() {
  const send = vi.fn<(pairs: MiniPair[]) => void>();
  return { send, subs: new MiniSubscriptions(send) };
}

test('debounces sends to one per 300 ms', async () => {
  const { send, subs } = make();
  subs.setVisible('A', p('AUSDT'), true);
  subs.setVisible('B', p('BUSDT'), true);
  subs.setVisible('C', p('CUSDT'), true);
  await vi.advanceTimersByTimeAsync(299);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(keys(send.mock.calls[0][0])).toEqual(['AUSDT:5m', 'BUSDT:5m', 'CUSDT:5m']);
});

test('keeps a hidden card for 60 s', async () => {
  const { send, subs } = make();
  subs.setVisible('A', p('AUSDT'), true);
  await vi.advanceTimersByTimeAsync(300);
  subs.setVisible('A', p('AUSDT'), false);
  await vi.advanceTimersByTimeAsync(59_999);
  expect(keys(subs.pairs())).toEqual(['AUSDT:5m']);
  await vi.advanceTimersByTimeAsync(1);
  expect(subs.pairs()).toEqual([]);
  await vi.advanceTimersByTimeAsync(300);
  expect(send.mock.calls.at(-1)![0]).toEqual([]);
});

test('re-showing within 60 s does not resend', async () => {
  const { send, subs } = make();
  subs.setVisible('A', p('AUSDT'), true);
  await vi.advanceTimersByTimeAsync(300);
  subs.setVisible('A', p('AUSDT'), false);
  await vi.advanceTimersByTimeAsync(10_000);
  subs.setVisible('A', p('AUSDT'), true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(keys(subs.pairs())).toEqual(['AUSDT:5m']);
});

test("changing a card's timeframe replaces its pair at once", async () => {
  const { send, subs } = make();
  subs.setVisible('A', p('AUSDT', '5m'), true);
  subs.setVisible('A', p('AUSDT', '1h'), true);
  expect(keys(subs.pairs())).toEqual(['AUSDT:1h']);
  await vi.advanceTimersByTimeAsync(300);
  expect(keys(send.mock.calls[0][0])).toEqual(['AUSDT:1h']);
});

test('remove and clear drop pairs without delay', async () => {
  const { send, subs } = make();
  subs.setVisible('A', p('AUSDT'), true);
  subs.setVisible('B', p('BUSDT'), true);
  await vi.advanceTimersByTimeAsync(300);
  subs.remove('A');
  expect(keys(subs.pairs())).toEqual(['BUSDT:5m']);
  subs.clear();
  expect(subs.pairs()).toEqual([]);
  expect(send).toHaveBeenLastCalledWith([]);
  const calls = send.mock.calls.length;
  subs.clear();
  expect(send).toHaveBeenCalledTimes(calls);
});

test('caps at 24 pairs, visible ones first', async () => {
  const { send, subs } = make();
  subs.setVisible('H', p('HIDDENUSDT'), true);
  subs.setVisible('H', p('HIDDENUSDT'), false);
  for (let i = 0; i < 30; i++) subs.setVisible(`K${i}`, p(`K${i}USDT`), true);
  await vi.advanceTimersByTimeAsync(300);
  const sent = send.mock.calls.at(-1)![0];
  expect(sent).toHaveLength(24);
  expect(sent.some((x) => x.symbol === 'HIDDENUSDT')).toBe(false);
});

test('reports pairs that entered the sent set, after sending', async () => {
  const send = vi.fn<(pairs: MiniPair[]) => void>();
  const entered: string[][] = [];
  const subs = new MiniSubscriptions(send, { onEnter: (pairs) => entered.push(keys(pairs)) });
  subs.setVisible('A', p('AUSDT'), true);
  expect(entered).toEqual([]);
  await vi.advanceTimersByTimeAsync(300);
  expect(send).toHaveBeenCalledTimes(1);
  expect(entered).toEqual([['AUSDT:5m']]);
  subs.setVisible('A', p('AUSDT', '1h'), true);
  await vi.advanceTimersByTimeAsync(300);
  expect(entered.at(-1)).toEqual(['AUSDT:1h']);
});

test('a pair re-entering after it was dropped is reported again', async () => {
  const entered: string[][] = [];
  const subs = new MiniSubscriptions(() => {}, { onEnter: (pairs) => entered.push(keys(pairs)) });
  subs.setVisible('A', p('AUSDT'), true);
  await vi.advanceTimersByTimeAsync(300);
  subs.setVisible('A', p('AUSDT'), false);
  await vi.advanceTimersByTimeAsync(60_300);
  subs.setVisible('A', p('AUSDT'), true);
  await vi.advanceTimersByTimeAsync(300);
  expect(entered).toEqual([['AUSDT:5m'], ['AUSDT:5m']]);
  subs.clear();
  subs.setVisible('A', p('AUSDT'), true);
  await vi.advanceTimersByTimeAsync(300);
  expect(entered).toHaveLength(3);
});

test('over the cap, scrolling back re-sends the cards that were cut', async () => {
  const send = vi.fn<(pairs: MiniPair[]) => void>();
  const subs = new MiniSubscriptions(send);
  for (let i = 0; i < 24; i++) subs.setVisible(`T${i}`, p(`T${i}USDT`), true);
  await vi.advanceTimersByTimeAsync(300);
  for (let i = 0; i < 24; i++) subs.setVisible(`T${i}`, p(`T${i}USDT`), false);
  for (let i = 0; i < 24; i++) subs.setVisible(`B${i}`, p(`B${i}USDT`), true);
  await vi.advanceTimersByTimeAsync(300);
  expect(send.mock.calls.at(-1)![0].every((x) => x.symbol.startsWith('B'))).toBe(true);
  for (let i = 0; i < 24; i++) subs.setVisible(`B${i}`, p(`B${i}USDT`), false);
  for (let i = 0; i < 24; i++) subs.setVisible(`T${i}`, p(`T${i}USDT`), true);
  await vi.advanceTimersByTimeAsync(300);
  expect(send.mock.calls.at(-1)![0].every((x) => x.symbol.startsWith('T'))).toBe(true);
});

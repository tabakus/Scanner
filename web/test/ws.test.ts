import { ServerSocket } from '../src/ws.ts';

class FakeWs {
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  send(d: string) {
    this.sent.push(d);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('notifies reconnect listeners on reopen but not on first open', async () => {
  const sockets: FakeWs[] = [];
  const s = new ServerSocket('ws://x/ws', () => {
    const f = new FakeWs();
    sockets.push(f);
    return f as unknown as WebSocket;
  });
  const reconnect = vi.fn();
  s.onReconnect(reconnect);
  sockets[0].open();
  expect(reconnect).not.toHaveBeenCalled();
  s.send({ type: 'subscribeChart', symbol: 'BTCUSDT', tf: '1m' });
  sockets[0].drop();
  await vi.advanceTimersByTimeAsync(1000);
  sockets[1].open();
  expect(reconnect).toHaveBeenCalledTimes(1);
  expect(sockets[1].sent.map((m) => JSON.parse(m).type)).toEqual(['subscribeChart']);
});

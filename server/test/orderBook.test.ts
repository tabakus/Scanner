import { BookFeed, LocalBook, type BookMsg, type DepthEvent, type TradeRow } from '../src/orderBook.ts';

const ev = (U: number, u: number, pu: number, b: [string, string][] = [], a: [string, string][] = []): DepthEvent => ({ U, u, pu, b, a });
const snapshot = { lastUpdateId: 100, bids: [['99', '1'], ['98', '2']] as [string, string][], asks: [['101', '3'], ['102', '4']] as [string, string][] };

test('snapshot gives the best levels: bids down, asks up', () => {
  const book = new LocalBook();
  book.snapshot(snapshot);
  expect(book.top(10)).toEqual({ bids: [[99, 1], [98, 2]], asks: [[101, 3], [102, 4]] });
});

test('events before the snapshot are dropped; the first one must span it', () => {
  const book = new LocalBook();
  book.snapshot(snapshot);
  expect(book.apply(ev(80, 95, 79, [['99', '7']]))).toBe('ok');
  expect(book.top(1).bids).toEqual([[99, 1]]);
  expect(book.apply(ev(98, 105, 97, [['99', '5']], [['101', '0']]))).toBe('ok');
  expect(book.top(1)).toEqual({ bids: [[99, 5]], asks: [[102, 4]] });
});

test('a first event that starts after the snapshot is a gap', () => {
  const book = new LocalBook();
  book.snapshot(snapshot);
  expect(book.apply(ev(110, 120, 109))).toBe('gap');
});

test('later events must chain by pu, otherwise a gap', () => {
  const book = new LocalBook();
  book.snapshot(snapshot);
  book.apply(ev(98, 105, 97));
  expect(book.apply(ev(106, 110, 105, [['100', '1']]))).toBe('ok');
  expect(book.top(1).bids).toEqual([[100, 1]]);
  expect(book.apply(ev(115, 120, 112))).toBe('gap');
});

test('quantity 0 removes a level; top(n) is limited', () => {
  const book = new LocalBook();
  book.snapshot(snapshot);
  book.apply(ev(98, 105, 97, [['98', '0'], ['97', '1'], ['96', '1']]));
  expect(book.top(2).bids).toEqual([[99, 1], [97, 1]]);
});

describe('BookFeed', () => {
  class FakeSocket {
    handlers: Record<string, ((d?: unknown) => void)[]> = {};
    closed = false;
    constructor(readonly url: string) {}
    on(e: string, cb: (d?: unknown) => void) {
      (this.handlers[e] ??= []).push(cb);
    }
    send(d: unknown) {
      for (const cb of this.handlers.message ?? []) cb(JSON.stringify(d));
    }
    close() {
      this.closed = true;
    }
  }
  const info = { symbols: [{ symbol: 'BTCUSDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.10' }] }] };

  function setup() {
    const sockets: FakeSocket[] = [];
    const paths: string[] = [];
    let snapId = 100;
    const feed = new BookFeed(
      {
        openSocket: (url) => {
          const s = new FakeSocket(url);
          sockets.push(s);
          return s;
        },
        fetchJson: async <T,>(path: string) => {
          paths.push(path);
          if (path.includes('exchangeInfo')) return info as T;
          return { ...snapshot, lastUpdateId: snapId } as T;
        },
      },
      { autoFlush: false },
    );
    const books: BookMsg[] = [];
    const trades: TradeRow[][] = [];
    feed.on('book', (m: BookMsg) => books.push(m));
    feed.on('trades', (_s: string, t: TradeRow[]) => trades.push(t));
    return { feed, sockets, paths, books, trades, setSnapId: (id: number) => (snapId = id) };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  test('one connection pair per coin; the book goes out with the tick size', async () => {
    const f = setup();
    f.feed.subscribe('BTCUSDT');
    f.feed.subscribe('BTCUSDT');
    expect(f.sockets.map((s) => s.url)).toEqual([
      'wss://fstream.binance.com/public/ws/btcusdt@depth@100ms',
      'wss://fstream.binance.com/market/ws/btcusdt@aggTrade',
    ]);
    await tick();
    f.feed.flush();
    expect(f.books).toEqual([{ symbol: 'BTCUSDT', tick: 0.1, bids: [[99, 1], [98, 2]], asks: [[101, 3], [102, 4]] }]);
    f.feed.flush();
    expect(f.books).toHaveLength(1);
  });

  test('events arriving before the snapshot are replayed; a gap loads a new snapshot', async () => {
    const f = setup();
    f.feed.subscribe('BTCUSDT');
    f.sockets[0]!.send(ev(98, 105, 97, [['99', '9']]));
    await tick();
    f.feed.flush();
    expect(f.books.at(-1)!.bids[0]).toEqual([99, 9]);
    const depthCalls = () => f.paths.filter((p) => p.includes('depth')).length;
    expect(depthCalls()).toBe(1);
    f.sockets[0]!.send(ev(200, 210, 199));
    await tick();
    expect(depthCalls()).toBe(2);
  });

  test('trades go out in batches with the aggressor side', async () => {
    const f = setup();
    f.feed.subscribe('BTCUSDT');
    f.sockets[1]!.send({ p: '100.5', q: '2', m: false, T: 5 });
    f.sockets[1]!.send({ p: '100.4', q: '1', m: true, T: 6 });
    f.feed.flush();
    expect(f.trades).toEqual([[{ p: 100.5, q: 2, buy: true, t: 5 }, { p: 100.4, q: 1, buy: false, t: 6 }]]);
  });

  test('the last unsubscribe closes the connections', () => {
    const f = setup();
    f.feed.subscribe('BTCUSDT');
    f.feed.subscribe('BTCUSDT');
    f.feed.unsubscribe('BTCUSDT');
    expect(f.sockets.every((s) => !s.closed)).toBe(true);
    f.feed.unsubscribe('BTCUSDT');
    expect(f.sockets.every((s) => s.closed)).toBe(true);
  });
});

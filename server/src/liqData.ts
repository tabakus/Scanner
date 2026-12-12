/** History behind the chart's liquidation map: 29 days of 5m bars with Binance open interest. */
const M5 = 300_000;
/** Binance keeps 5m open interest for about 30 days and rejects a start older than that, so 29 days. */
export const LIQ_BARS = 29 * 288;
/** A cached answer is reused for this long; after that only the new tail is fetched. */
export const LIQ_TTL_MS = 60_000;

/** [openTime, open, high, low, close, open interest at the bar's start]. */
export type LiqBarRow = [number, number, number, number, number, number];

type RawKline = [number, string, string, string, string, string, number, ...unknown[]];

interface Entry {
  at: number;
  bars: LiqBarRow[];
  oi: Map<number, number>;
}

export class LiqData {
  private readonly cache = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<LiqBarRow[]>>();

  constructor(
    private readonly json: (path: string) => Promise<unknown>,
    private readonly now: () => number = Date.now,
  ) {}

  get(symbol: string): Promise<LiqBarRow[]> {
    const hit = this.cache.get(symbol);
    if (hit && this.now() - hit.at < LIQ_TTL_MS) return Promise.resolve(hit.bars);
    let p = this.pending.get(symbol);
    if (!p) {
      p = this.load(symbol, hit).finally(() => this.pending.delete(symbol));
      this.pending.set(symbol, p);
    }
    return p;
  }

  private async load(symbol: string, old: Entry | undefined): Promise<LiqBarRow[]> {
    const now = this.now();
    const from = old?.bars.length ? old.bars.at(-1)![0] + M5 : Math.floor(now / M5) * M5 - LIQ_BARS * M5;
    const [klines, oiRows] = await Promise.all([this.pages<RawKline>(`/fapi/v1/klines?symbol=${symbol}&interval=5m`, from, 1500),
      // Open interest is kept only for the last month by Binance; without it the map just stays empty.
      this.pages<{ timestamp: number; sumOpenInterest: string }>(`/futures/data/openInterestHist?symbol=${symbol}&period=5m`, from, 500).catch(() => [])]);
    const oi = old?.oi ?? new Map<number, number>();
    for (const r of oiRows) oi.set(r.timestamp, Number(r.sumOpenInterest));
    const bars = old ? [...old.bars] : [];
    let prev = bars.at(-1)?.[5] ?? 0;
    for (const k of klines) {
      if (k[6] >= now) continue; // still open
      // The open interest stamped at the bar's start, so the map never uses the bar's own close.
      const v = oi.get(k[0]) ?? prev;
      prev = v;
      bars.push([k[0], Number(k[1]), Number(k[2]), Number(k[3]), Number(k[4]), v]);
    }
    const kept = bars.slice(-LIQ_BARS);
    const first = kept[0]?.[0] ?? 0;
    for (const t of oi.keys()) if (t < first) oi.delete(t);
    this.cache.set(symbol, { at: now, bars: kept, oi });
    return kept;
  }

  /** Windows of `limit` bars from `from` to now; both ends are sent (openInterestHist ignores a lone startTime). */
  private async pages<T>(path: string, from: number, limit: number): Promise<T[]> {
    const out: T[] = [];
    const now = this.now();
    for (let start = from; start <= now; start += limit * M5) {
      out.push(...((await this.json(`${path}&startTime=${start}&endTime=${start + limit * M5 - 1}&limit=${limit}`)) as T[]));
    }
    return out;
  }
}

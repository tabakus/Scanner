import type { Candle, ServerMsg, Timeframe } from '@sm/shared';
import { mergeBar } from './bars.ts';

export interface ChartControllerDeps {
  fetchChart: (symbol: string, tf: Timeframe) => Promise<{ candles: Candle[] }>;
  view: { setData(candles: Candle[]): void; update(bar: Candle): void };
  subscribe: (symbol: string, tf: Timeframe) => void;
}

/** Keeps the chart in sync with the selected symbol/timeframe; drops stale responses and foreign bars. */
export class ChartController {
  private requestNo = 0;
  private current: { symbol: string; tf: Timeframe } | null = null;
  private candles: Candle[] = [];
  private loaded = false;

  constructor(private readonly deps: ChartControllerDeps) {}

  async openChart(symbol: string, tf: Timeframe): Promise<void> {
    const no = ++this.requestNo;
    this.current = { symbol, tf };
    this.loaded = false;
    this.deps.subscribe(symbol, tf);
    const { candles } = await this.deps.fetchChart(symbol, tf);
    if (no !== this.requestNo) return;
    this.candles = candles;
    this.loaded = true;
    this.deps.view.setData(candles);
  }

  onBar(msg: ServerMsg & { type: 'bar' }): void {
    if (!this.loaded || !this.current) return;
    if (msg.symbol !== this.current.symbol || msg.tf !== this.current.tf) return;
    const next = mergeBar(this.candles, msg.candle);
    if (next === this.candles) return;
    this.candles = next;
    this.deps.view.update(msg.candle);
  }
}

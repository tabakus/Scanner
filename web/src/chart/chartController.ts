import type { Candle, Markup, ServerMsg, Timeframe } from '@sm/shared';
import { mergeBar } from './bars.ts';

export interface ChartData {
  candles: Candle[];
  markup?: Markup;
  htfMarkup?: Markup;
}

export interface ChartControllerDeps {
  fetchChart: (symbol: string, tf: Timeframe, htf?: Timeframe) => Promise<ChartData>;
  view: {
    setData(candles: Candle[]): void;
    update(bar: Candle): void;
    setMarkup(markup: Markup | undefined, htfMarkup: Markup | undefined): void;
  };
  subscribe: (symbol: string, tf: Timeframe, htf?: Timeframe) => void;
}

/** Keeps the chart in sync with the selected symbol/timeframe; drops stale responses and foreign updates. */
export class ChartController {
  private requestNo = 0;
  private current: { symbol: string; tf: Timeframe } | null = null;
  private lastShown: { symbol: string; tf: Timeframe } | null = null;
  private candles: Candle[] = [];
  private loaded = false;

  constructor(private readonly deps: ChartControllerDeps) {}

  /** The chart last asked for (possibly still loading). */
  get requested(): { symbol: string; tf: Timeframe } | null {
    return this.current;
  }

  /** The chart whose data is on screen. */
  get shown(): { symbol: string; tf: Timeframe } | null {
    return this.lastShown;
  }

  async openChart(symbol: string, tf: Timeframe, htf?: Timeframe): Promise<void> {
    const no = ++this.requestNo;
    this.current = { symbol, tf };
    this.loaded = false;
    this.deps.subscribe(symbol, tf, htf);
    const data = await this.deps.fetchChart(symbol, tf, htf);
    if (no !== this.requestNo) return;
    this.candles = data.candles;
    this.loaded = true;
    this.lastShown = { symbol, tf };
    this.deps.view.setData(data.candles);
    this.deps.view.setMarkup(data.markup, data.htfMarkup);
  }

  onBar(msg: ServerMsg & { type: 'bar' }): void {
    if (!this.isCurrent(msg)) return;
    const next = mergeBar(this.candles, msg.candle);
    if (next === this.candles) return;
    this.candles = next;
    this.deps.view.update(msg.candle);
  }

  onMarkup(msg: ServerMsg & { type: 'markup' }): void {
    if (this.isCurrent(msg)) this.deps.view.setMarkup(msg.markup, msg.htfMarkup);
  }

  private isCurrent(msg: { symbol: string; tf: Timeframe }): boolean {
    return this.loaded && !!this.current && msg.symbol === this.current.symbol && msg.tf === this.current.tf;
  }
}

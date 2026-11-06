import type { Candle, Markup, ServerMsg, Timeframe } from '@sm/shared';
import { mergeBar } from './bars.ts';

export interface ChartData {
  candles: Candle[];
  markup?: Markup;
}

export interface ChartControllerDeps {
  fetchChart: (symbol: string, tf: Timeframe, tol: number, stop: number) => Promise<ChartData>;
  view: {
    setData(candles: Candle[]): void;
    update(bar: Candle): void;
    setMarkup(markup: Markup | undefined): void;
  };
  subscribe: (symbol: string, tf: Timeframe, tol: number, stop: number) => void;
  /** Current level touch tolerance, percent of the price. */
  tol: () => number;
  /** Current calculated setup stop, percent of the price. */
  stop: () => number;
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

  /** Resolves true when this chart was applied, false when a later request superseded it (even on error). */
  async openChart(symbol: string, tf: Timeframe): Promise<boolean> {
    const tol = this.deps.tol();
    const stop = this.deps.stop();
    const no = ++this.requestNo;
    this.current = { symbol, tf };
    this.loaded = false;
    this.deps.subscribe(symbol, tf, tol, stop);
    let data: ChartData;
    try {
      data = await this.deps.fetchChart(symbol, tf, tol, stop);
    } catch (err) {
      if (no !== this.requestNo) return false;
      throw err;
    }
    if (no !== this.requestNo) return false;
    this.candles = data.candles;
    this.loaded = true;
    this.lastShown = { symbol, tf };
    this.deps.view.setData(data.candles);
    this.deps.view.setMarkup(data.markup);
    return true;
  }

  onBar(msg: ServerMsg & { type: 'bar' }): void {
    if (!this.isCurrent(msg)) return;
    const next = mergeBar(this.candles, msg.candle);
    if (next === this.candles) return;
    this.candles = next;
    this.deps.view.update(msg.candle);
  }

  onMarkup(msg: ServerMsg & { type: 'markup' }): void {
    if (this.isCurrent(msg)) this.deps.view.setMarkup(msg.markup);
  }

  private isCurrent(msg: { symbol: string; tf: Timeframe }): boolean {
    return this.loaded && !!this.current && msg.symbol === this.current.symbol && msg.tf === this.current.tf;
  }
}

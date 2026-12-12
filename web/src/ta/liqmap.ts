/**
 * A rough liquidation map from open interest alone, the way public heatmaps estimate it:
 * every rise in open interest opens longs and shorts at the bar's typical price, spread over typical leverages;
 * each lot sits at its liquidation price until the price trades through it or open interest falls.
 */
export interface LiqBar {
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface LiqOptions {
  /** Relative width of one price bin. */
  bin?: number;
  /** [leverage, share of new positions]. */
  levers?: [number, number][];
  /** Maintenance margin as a fraction of the price. */
  mm?: number;
}

export const LIQ_DEFAULTS: Required<LiqOptions> = {
  bin: 0.001,
  levers: [[10, 0.3], [25, 0.3], [50, 0.25], [100, 0.15]],
  mm: 0.005,
};

export interface Cluster {
  price: number;
  qty: number;
}

export class LiqMap {
  private readonly o: Required<LiqOptions>;
  private readonly lnBin: number;
  private readonly longs = new Map<number, number>();
  private readonly shorts = new Map<number, number>();
  /** Stored quantities are multiplied by this; proportional closing only changes the scale. */
  private scale = 1;
  private oi: number | null = null;

  constructor(o: LiqOptions = {}) {
    this.o = { ...LIQ_DEFAULTS, ...o };
    this.lnBin = Math.log(1 + this.o.bin);
  }

  private idx(p: number): number {
    return Math.round(Math.log(p) / this.lnBin);
  }

  private price(i: number): number {
    return Math.exp(i * this.lnBin);
  }

  /**
   * One closed bar and the open interest at its close. `longShare` (0..1) tilts the new lots toward the
   * aggressive side; 0.5 opens equal longs and shorts.
   */
  step(b: LiqBar, oi: number, longShare = 0.5): void {
    // Lots the bar traded through are liquidated.
    for (let i = this.idx(b.low); i <= this.idx(b.high); i++) {
      this.longs.delete(i);
      this.shorts.delete(i);
    }
    if (this.oi !== null && oi > 0) {
      const d = oi - this.oi;
      if (d < 0 && this.oi > 0) {
        this.scale *= oi / this.oi;
        if (this.scale < 1e-6) this.rescale();
      } else if (d > 0) {
        const p = (b.high + b.low + b.close) / 3;
        for (const [lev, w] of this.o.levers) {
          this.add(this.longs, p * (1 - 1 / lev + this.o.mm), d * w * 2 * longShare);
          this.add(this.shorts, p * (1 + 1 / lev - this.o.mm), d * w * 2 * (1 - longShare));
        }
      }
    }
    if (oi > 0) this.oi = oi;
  }

  private add(side: Map<number, number>, p: number, q: number): void {
    const i = this.idx(p);
    side.set(i, (side.get(i) ?? 0) + q / this.scale);
  }

  private rescale(): void {
    for (const side of [this.longs, this.shorts]) for (const [k, v] of side) side.set(k, v * this.scale);
    this.scale = 1;
  }

  /** Long and short liquidations waiting between two prices. */
  totals(lo: number, hi: number): { longs: number; shorts: number } {
    const a = this.idx(lo);
    const z = this.idx(hi);
    let longs = 0;
    let shorts = 0;
    for (const [k, v] of this.longs) if (k >= a && k <= z) longs += v;
    for (const [k, v] of this.shorts) if (k >= a && k <= z) shorts += v;
    return { longs: longs * this.scale, shorts: shorts * this.scale };
  }

  /** Heaviest bands of relative width `width` within ±span of the price: short liquidations above, long below. */
  clusters(price: number, span: number, width: number): { above: Cluster[]; below: Cluster[] } {
    const lw = Math.log(1 + width);
    const fold = (side: Map<number, number>, up: boolean) => {
      const bands = new Map<number, number>();
      for (const [k, v] of side) {
        const p = this.price(k);
        if (up ? p <= price || p > price * (1 + span) : p >= price || p < price * (1 - span)) continue;
        const b = Math.floor(Math.abs(Math.log(p / price)) / lw);
        bands.set(b, (bands.get(b) ?? 0) + v * this.scale);
      }
      return [...bands]
        .map(([b, qty]) => ({ price: price * Math.exp((up ? 1 : -1) * (b + 0.5) * lw), qty }))
        .sort((x, y) => y.qty - x.qty);
    };
    return { above: fold(this.shorts, true), below: fold(this.longs, false) };
  }
}

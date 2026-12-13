import type { Derivatives } from '@sm/shared';
import { fetchDerivatives } from '../api.ts';
import { fmtLeftSec } from './candleTimer.ts';

/** The rate is fetched again this often; the server caches it for 60 s. */
const REFRESH_MS = 60_000;
/** After a payment the server may still return the old time for up to a minute, so it is asked more often. */
const AFTER_PAYMENT_MS = 10_000;
/** 0.01% per period is the usual base rate; three times that or more is a strong skew. */
const HIGH = 0.0003;

/** «+0.0050%», «−0.0839%». */
export function fmtFundingRate(rate: number): string {
  const sign = rate > 0 ? '+' : rate < 0 ? '−' : '';
  return `${sign}${Math.abs(rate * 100).toFixed(4)}%`;
}

export type FundingLevel = 'normal' | 'high' | 'negative' | 'negative-high';

export function fundingLevel(rate: number): FundingLevel {
  if (rate < 0) return rate <= -HIGH ? 'negative-high' : 'negative';
  return rate >= HIGH ? 'high' : 'normal';
}

/** «Фандинг +0.0100% · 3:07:09»; empty when the rate is unknown. */
export function fundingText(d: Pick<Derivatives, 'funding' | 'nextFunding'>, now: number): string {
  if (d.funding === null) return '';
  const rate = `Фандинг ${fmtFundingRate(d.funding)}`;
  return d.nextFunding === null ? rate : `${rate} · ${fmtLeftSec(Math.max(0, d.nextFunding - now))}`;
}

/** Funding rate of the open coin and the countdown to its next payment, in the chart header. */
export class FundingBadge {
  readonly el: HTMLSpanElement;
  private readonly label = document.createElement('span');
  private readonly rate = document.createElement('b');
  private readonly clock = document.createElement('span');
  private symbol: string | null = null;
  private data: Derivatives | null = null;
  private loadedAt = 0;
  private request = 0;
  private loading = false;

  constructor(private readonly now: () => number = Date.now) {
    this.el = document.createElement('span');
    this.el.className = 'funding';
    this.el.title = 'Ставка фандинга на ближайшую выплату и время до неё (Binance)';
    this.el.hidden = true;
    this.label.className = 'funding-label';
    this.rate.className = 'funding-rate';
    this.clock.className = 'funding-clock';
    this.el.append(this.label, this.rate, this.clock);
    setInterval(() => this.tick(), 1000);
  }

  /** null hides the badge (the grid is shown). */
  setSymbol(symbol: string | null): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.data = null;
    this.render();
    if (symbol) void this.load();
  }

  private async load(): Promise<void> {
    const symbol = this.symbol;
    if (!symbol) return;
    const id = ++this.request;
    this.loading = true;
    const d = await fetchDerivatives(symbol);
    if (id !== this.request) return; // another coin was opened meanwhile
    this.loading = false;
    this.loadedAt = this.now();
    if (d) this.data = d;
    this.render();
  }

  private tick(): void {
    if (!this.symbol || this.loading) {
      this.render();
      return;
    }
    const age = this.now() - this.loadedAt;
    const paid = this.data?.nextFunding != null && this.data.nextFunding <= this.now();
    if (age >= REFRESH_MS || (paid && age >= AFTER_PAYMENT_MS)) void this.load();
    else this.render();
  }

  private render(): void {
    const d = this.symbol ? this.data : null;
    const text = d ? fundingText(d, this.now()) : '';
    this.el.hidden = !text;
    if (!d || d.funding === null) return;
    this.el.dataset.level = fundingLevel(d.funding);
    // Label, the rate in bold and the clock, so the rate stands out.
    this.label.textContent = 'Фандинг';
    this.rate.textContent = fmtFundingRate(d.funding);
    this.clock.textContent = d.nextFunding === null ? '' : fmtLeftSec(Math.max(0, d.nextFunding - this.now()));
    this.clock.hidden = d.nextFunding === null;
  }
}

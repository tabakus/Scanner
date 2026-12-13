import { LineSeries, LineStyle, LineType, type IChartApi, type ISeriesApi, type LineData, type WhitespaceData } from 'lightweight-charts';
import type { Candle } from '@sm/shared';
import { fetchCandles } from '../api.ts';
import { dailyTrend, trendChannels, type DailyTrend, type DayChannels, type TrendSystem } from '../ta/dailyTrend.ts';
import { toChartTime } from './bars.ts';

/** Daily candles are fetched again this often (a new day closes once in 24 h). */
const REFRESH_MS = 5 * 60_000;
const DAYS = 300;
const DAY = 86_400_000;
const LINES_KEY = 'sm.trendLines';

/** The channel lines: name in the legend, colour, style. */
const LINES: { key: 'hi20' | 'lo20' | 'hi55' | 'exit10'; title: string; color: string; style: LineStyle }[] = [
  { key: 'hi20', title: 'макс. 20 дн.', color: '#26a69a', style: LineStyle.Solid },
  { key: 'lo20', title: 'мин. 20 дн.', color: '#ef5350', style: LineStyle.Solid },
  { key: 'hi55', title: 'макс. 55 дн.', color: '#42a5f5', style: LineStyle.Dashed },
  { key: 'exit10', title: 'выход D20', color: '#ff9800', style: LineStyle.Dotted },
];

function fmtPrice(p: number): string {
  if (p >= 1000) return Math.round(p).toLocaleString('ru-RU');
  return String(Number(p.toPrecision(5)));
}

function fmtDate(t: number): string {
  const d = new Date(t);
  return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Points of one channel line: one per chart candle, each taking the levels of its UTC day. Switched off it is empty:
 * a hidden series still adds its times to the shared time scale, so times left from another timeframe would push the
 * candles apart (one 1h candle stretched over a scale of 1m points).
 */
export function trendLineData(
  candles: readonly Candle[], channels: ReadonlyMap<number, DayChannels>, key: (typeof LINES)[number]['key'], on: boolean,
): (LineData | WhitespaceData)[] {
  if (!on) return [];
  return candles.map((c) => {
    const time = toChartTime(c.time);
    const v = channels.get(Math.floor(c.time / DAY) * DAY)?.[key];
    return v === null || v === undefined ? { time } : { time, value: v };
  });
}

function el(tag: string, cls: string, text = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

/**
 * Plate «Тренд (дневки)» at the top right of the chart: the daily Donchian trend of the pair (D20 long/short and
 * D55 long, the only direction rule that passed our history check), when it started and the close that ends it.
 * The same for every chart timeframe: a background for intraday trades, not an entry signal. The «ТРЕНД» button shows the
 * channels themselves as step lines (they change at 00:00 UTC): 20-day high and low, 55-day high, and the 10-day exit
 * of the D20 position.
 */
export class TrendBadge {
  readonly toggleButton: HTMLButtonElement;
  private linesOn = (() => {
    try {
      return localStorage.getItem(LINES_KEY) === '1';
    } catch {
      return false;
    }
  })();
  private readonly series: ISeriesApi<'Line'>[];
  private channels = new Map<number, DayChannels>();
  private candles: readonly Candle[] = [];
  private readonly panel: HTMLElement;
  private symbol = '';
  private seq = 0;
  private trend: DailyTrend | null = null;
  private price: number | null = null;
  private timer: ReturnType<typeof setInterval>;

  constructor(private readonly chart: IChartApi, side: HTMLElement) {
    this.series = LINES.map((l) =>
      chart.addSeries(LineSeries, {
        color: l.color,
        lineWidth: 1,
        lineStyle: l.style,
        lineType: LineType.WithSteps,
        title: l.title,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        // Far levels must not squeeze the candles: the price scale follows the candles only.
        autoscaleInfoProvider: () => null,
        visible: false,
      }),
    );
    this.toggleButton = document.createElement('button');
    this.toggleButton.type = 'button';
    this.toggleButton.textContent = 'ТРЕНД';
    this.toggleButton.title =
      'Линии тренда по дневкам: зелёная — максимум 20 дней (закрытие выше — лонг D20), красная — минимум 20 дней (закрытие ниже — шорт D20 и выход D55), ' +
      'синяя пунктирная — максимум 55 дней (вход D55), оранжевая точечная — выход из текущей позиции D20 (10 дней).';
    this.toggleButton.addEventListener('click', () => this.setLines(!this.linesOn));
    this.panel = el('div', 'ta-panel trend-panel');
    this.panel.title =
      'Тренд по дневным свечам, правила проверенной стратегии: D20 — пробой 20-дневного максимума (минимума), выход по 10-дневному; ' +
      'D55 — пробой 55-дневного максимума, выход по 20-дневному минимуму. На 2020–2026 такой тренд держался неделями (+17%/год, Шарп 1,0). ' +
      'Решается по закрытию дня (00:00 UTC). Ориентир на дни и недели, не сигнал для входа на минутках.';
    this.panel.hidden = true;
    side.prepend(this.panel);
    this.timer = setInterval(() => void this.load(), REFRESH_MS);
    this.markButton();
  }

  private setLines(on: boolean): void {
    this.linesOn = on;
    try {
      localStorage.setItem(LINES_KEY, on ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    this.markButton();
    this.draw();
  }

  private markButton(): void {
    this.toggleButton.classList.toggle('active', this.linesOn);
    this.toggleButton.setAttribute('aria-pressed', String(this.linesOn));
  }

  /** The level lines at the chart's own candle times; switched off they are emptied, not only hidden. */
  private draw(): void {
    LINES.forEach((l, i) => {
      this.series[i].applyOptions({ visible: this.linesOn });
      this.series[i].setData(trendLineData(this.candles, this.channels, l.key, this.linesOn));
    });
  }

  setChart(symbol: string): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.trend = null;
    this.price = null;
    this.channels = new Map();
    this.render();
    this.draw();
    void this.load();
  }

  /** Last price of the chart, to warn when it is beyond the level today. */
  setCandles(candles: readonly Candle[]): void {
    this.candles = candles;
    this.price = candles.at(-1)?.close ?? null;
    this.render();
    this.draw();
  }

  onBar(bar: Candle): void {
    this.price = bar.close;
    this.render();
    const last = this.candles.at(-1);
    if (last && bar.time > last.time) {
      this.candles = [...this.candles, bar];
      if (this.linesOn) this.draw();
    }
  }

  destroy(): void {
    clearInterval(this.timer);
    this.panel.remove();
    for (const s of this.series) this.chart.removeSeries(s);
  }

  private async load(): Promise<void> {
    if (!this.symbol) return;
    const seq = ++this.seq;
    try {
      const days = await fetchCandles(this.symbol, '1d', DAYS);
      if (seq !== this.seq) return;
      this.trend = dailyTrend(days, Date.now());
      this.channels = new Map(trendChannels(days).map((d) => [d.time, d]));
      this.draw();
    } catch {
      if (seq === this.seq) this.trend = null;
    }
    this.render();
  }

  private line(name: string, s: TrendSystem): HTMLElement {
    if (s.pos === 0 || s.exit === null) return el('div', 'ta-line', `${name}: вне рынка`);
    const side = s.pos === 1 ? 'лонг' : 'шорт';
    const since = s.since === null ? '' : ` с ${fmtDate(s.since)}`;
    const where = s.pos === 1 ? 'ниже' : 'выше';
    const div = el('div', 'ta-line', `${name}: ${side}${since} · закончится при закрытии дня ${where} ${fmtPrice(s.exit)}`);
    // The price is already past the level today: the day's close decides.
    const past = this.price !== null && (s.pos === 1 ? this.price < s.exit : this.price > s.exit);
    if (past) div.append(el('span', 'trend-warn', ' — сейчас цена за уровнем'));
    return div;
  }

  private render(): void {
    const t = this.trend;
    this.panel.hidden = !t || t.close === null;
    if (!t) return;
    const cls = t.label.startsWith('вверх') ? 'up' : t.label === 'вниз' ? 'down' : 'flat';
    const arrow = cls === 'up' ? '↑ ' : cls === 'down' ? '↓ ' : '';
    this.panel.replaceChildren(
      el('div', `ta-head ${cls}`, `Тренд (дневки): ${arrow}${t.label}`),
      this.line('D20', t.d20),
      this.line('D55', t.d55),
    );
  }
}

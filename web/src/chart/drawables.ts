import type { BreakoutSetup, Level, Markup } from '@sm/shared';

export type LayerId = 'fib' | 'breakout';

/** The optional layers; breakout levels, squeezes and liquidity are always on. */
export const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'fib', label: 'Фибо' },
  { id: 'breakout', label: 'Пробой' },
];

export const DEFAULT_LAYERS: ReadonlySet<LayerId> = new Set(['fib', 'breakout']);

export interface Point {
  time: number;
  price: number;
}

/** Something to draw on the chart. `t2 = null` extends to the right edge. Times in ms. */
export type Drawable =
  | { kind: 'rect'; t1: number; t2: number | null; top: number; bottom: number; color: string; label?: string; tooltip: string }
  | {
      kind: 'segment'; t1: number; t2: number | null; price: number; color: string;
      dash?: boolean; width?: number; label?: string; tooltip: string;
      /** Where the label goes: at the line's start or (default) its end. */
      labelAt?: 'start' | 'end';
    }
  | {
      kind: 'polygon'; points: Point[]; color: string; label?: string; tooltip: string;
      /** A path drawn as a solid line over the fill (the converging side of a squeeze). */
      edge?: Point[]; outline?: string;
    }
  | { kind: 'arrow'; t1: number; p1: number; t2: number; p2: number; color: string; label?: string; tooltip: string }
  | { kind: 'marker'; time: number; position: 'above' | 'below'; text: string; color: string; tooltip: string };

export interface DrawContext {
  /** Last price, to pick what is nearest above and below. */
  price: number;
  /** Open time of the last candle and the bar duration, to place right-edge marks. */
  lastTime: number;
  tfMs: number;
}

type RGB = [number, number, number];
const RESIST: RGB = [239, 154, 154];
const SUPPORT: RGB = [128, 203, 196];
const GOLD: RGB = [255, 213, 79];
const SQUEEZE: RGB = [79, 195, 247];
const LIQ: RGB = [179, 157, 219];
const BUY: RGB = [38, 166, 154];
const SELL: RGB = [239, 83, 80];

const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${+a.toFixed(4)})`;
const fmtPrice = (p: number) => String(Number(p.toPrecision(6)));

/** How far right a squeeze may be projected toward its level. */
const SQUEEZE_PROJECTION_BARS = 20;
/** Right-edge liquidity ticks start this many bars back. */
const LIQ_TICK_BARS = 15;
const LIQ_PER_SIDE = 2;
/** The correction arrow ends this many bars past the last candle. */
const ARROW_BARS = 5;
const FIB_SHOWN = [0, 0.382, 0.5, 0.618, 1];
/** Line widths of strong (1d/4h) and working levels. */
const STRONG_WIDTH = 2.5;
const WORKING_WIDTH = 1.25;

/** Level label: `D · излом · ×3 · ЛП 2` for a strong level, `излом · ×3` for a working one (ЛП only when > 0). */
export function levelLabel(l: Level): string {
  const parts = [...(l.strong ? [l.tags[0]] : []), l.kind, `×${l.touches}`];
  if (l.falseBreaks > 0) parts.push(`ЛП ${l.falseBreaks}`);
  return parts.join(' · ');
}

function levelTooltip(l: Level): string {
  const extra = (l.strong ? l.tags.slice(1) : l.tags).filter((t) => t !== l.kind);
  return [
    `${l.strong ? 'Сильный' : 'Рабочий'} уровень · ${l.side === 'resistance' ? 'сопротивление' : 'поддержка'} ${fmtPrice(l.price)}`,
    [l.kind, ...extra].join(', '),
    `ТФ ${l.source}`,
    `касания ${l.touches}, почти ${l.nearTouches}, ложные пробои ${l.falseBreaks}`,
    `сила ${l.strength.toFixed(1)}`,
  ].join(' · ');
}

/**
 * Chart drawables for a breakout trader: levels with their squeeze wedges, resting liquidity, and the last
 * impulse's Fibonacci with the expected correction (when toggled).
 */
export function markupToDrawables(m: Markup, layers: ReadonlySet<LayerId>, ctx: DrawContext): Drawable[] {
  const out: Drawable[] = [];

  if (layers.has('fib') && m.fib) {
    const f = m.fib;
    const bull = f.to.price > f.from.price;
    out.push({
      kind: 'rect', t1: f.to.time, t2: null, top: f.correction.top, bottom: f.correction.bottom, color: rgba(GOLD, 0.1),
      tooltip: `Зона ожидаемой коррекции 0.382–0.618 · ${fmtPrice(f.correction.bottom)}–${fmtPrice(f.correction.top)}`,
    });
    for (const r of FIB_SHOWN) {
      const price = f.to.price - (f.to.price - f.from.price) * r;
      out.push({
        kind: 'segment', t1: f.from.time, t2: null, price, color: rgba(GOLD, r === 0 || r === 1 ? 0.6 : 0.45),
        dash: r !== 0 && r !== 1, label: `${r} · ${fmtPrice(price)}`, labelAt: 'start', tooltip: `Фибо ${r} · ${fmtPrice(price)}`,
      });
    }
    const target = f.retest ?? (bull ? f.correction.bottom : f.correction.top);
    const label = `коррекция до ${fmtPrice(target)}${f.retest !== undefined ? ' · ретест' : ''}`;
    out.push({
      kind: 'arrow', t1: f.to.time, p1: f.to.price, t2: ctx.lastTime + ARROW_BARS * ctx.tfMs, p2: target,
      color: rgba(GOLD, 0.9), label, tooltip: `Ожидаемая коррекция импульса ${fmtPrice(f.from.price)} → ${fmtPrice(f.to.price)}: ${label}`,
    });
  }

  if (layers.has('breakout')) for (const s of m.setups) out.push(...setupDrawables(s));

  for (const l of m.levels) {
    const wedge = squeezeWedge(l, ctx);
    if (wedge) out.push(wedge);
  }

  for (const l of m.levels) {
    const rgb = l.side === 'resistance' ? RESIST : SUPPORT;
    out.push({
      kind: 'segment', t1: l.firstTime, t2: null, price: l.price, color: rgba(rgb, l.compression ? 1 : 0.75),
      width: l.strong ? STRONG_WIDTH : WORKING_WIDTH, label: levelLabel(l), tooltip: levelTooltip(l),
    });
  }

  const tol = ctx.price * 0.0005;
  const resting = m.liquidity.filter(
    (p) => (p.kind === 'EQH' || p.kind === 'EQL') && p.status === 'open' && !m.levels.some((l) => Math.abs(l.price - p.price) <= tol),
  );
  const nearest = (side: (price: number) => boolean) =>
    resting.filter((p) => side(p.price)).sort((a, b) => Math.abs(a.price - ctx.price) - Math.abs(b.price - ctx.price)).slice(0, LIQ_PER_SIDE);
  for (const p of [...nearest((x) => x > ctx.price), ...nearest((x) => x <= ctx.price)]) {
    out.push({
      kind: 'segment', t1: ctx.lastTime - LIQ_TICK_BARS * ctx.tfMs, t2: null, price: p.price, color: rgba(LIQ, 0.8),
      dash: true, label: '$$', tooltip: `Скопление ликвидности (${p.kind}, ${p.times.length} касания) · ${fmtPrice(p.price)}`,
    });
  }
  return out;
}

/**
 * The squeeze as a filled triangle: from the first touch of the level, along the rising lows (falling highs)
 * to where that line meets the level (projected at most SQUEEZE_PROJECTION_BARS ahead), back along the level.
 */
function squeezeWedge(l: Level, ctx: DrawContext): Drawable | null {
  const pts = l.compressionPoints;
  if (!l.compression || !pts || pts.length < 2) return null;
  const [a, b] = [pts[pts.length - 2], pts[pts.length - 1]];
  const slope = (b.price - a.price) / (b.time - a.time);
  const cap = ctx.lastTime + SQUEEZE_PROJECTION_BARS * ctx.tfMs;
  const tHit = slope !== 0 ? b.time + (l.price - b.price) / slope : cap;
  const tApex = Math.min(Math.max(tHit, b.time), cap);
  const apex = { time: tApex, price: tApex === tHit ? l.price : b.price + slope * (tApex - b.time) };
  const edge: Point[] = [...pts.map((p) => ({ time: p.time, price: p.price })), apex];
  const start = { time: l.compressionStart ?? pts[0].time, price: l.price };
  const points: Point[] = [start, ...edge];
  if (apex.price !== l.price) points.push({ time: tApex, price: l.price });
  return {
    kind: 'polygon', points, edge, color: rgba(SQUEEZE, 0.2), outline: rgba(SQUEEZE, 0.85), label: 'поджатие',
    tooltip: `Поджатие к уровню ${fmtPrice(l.price)}: ${
      l.side === 'resistance' ? 'максимумы на уровне, минимумы растут' : 'минимумы на уровне, максимумы падают'
    }`,
  };
}

/** The drawable under the cursor (last drawn wins); segments within 4 px. Only rects and segments are hit-tested. */
export function hitTest(d: readonly Drawable[], time: number, price: number, pricePerPixel: number): Drawable | undefined {
  for (let i = d.length - 1; i >= 0; i--) {
    const x = d[i];
    if (x.kind !== 'rect' && x.kind !== 'segment') continue;
    if (time < x.t1 || (x.t2 !== null && time > x.t2)) continue;
    if (x.kind === 'rect' ? price >= x.bottom && price <= x.top : Math.abs(price - x.price) <= 4 * pricePerPixel) return x;
  }
  return undefined;
}

/** A breakout setup: a marker on the bar where it came together, the entry, stop and take lines to the right edge. */
function setupDrawables(s: BreakoutSetup): Drawable[] {
  const up = s.dir === 'up';
  const rgb = up ? BUY : SELL;
  const why = [
    `Пробой ${up ? 'вверх' : 'вниз'} уровня ${fmtPrice(s.level)}${s.strong ? ' (сильный)' : ''}`,
    `${s.technicalStop ? 'технический' : 'расчётный'} стоп, риск ${fmtPrice(s.risk)}`,
    ...s.reasons,
  ].join(' · ');
  const entryLabel = `${s.status === 'triggered' ? 'сработал · ' : ''}вход ${fmtPrice(s.entry)} · 1:3`;
  return [
    { kind: 'marker', time: s.time, position: up ? 'below' : 'above', text: `Пробой ${up ? '↑' : '↓'}`, color: rgba(rgb, 1), tooltip: why },
    { kind: 'segment', t1: s.time, t2: null, price: s.entry, color: rgba(rgb, 0.95), width: 1.5, label: entryLabel, tooltip: why },
    { kind: 'segment', t1: s.time, t2: null, price: s.stop, color: rgba(SELL, 0.9), dash: true, label: `SL ${fmtPrice(s.stop)}`, tooltip: `Стоп · ${why}` },
    { kind: 'segment', t1: s.time, t2: null, price: s.take, color: rgba(BUY, 0.9), dash: true, label: `TP ${fmtPrice(s.take)}`, tooltip: `Тейк 1:3 · ${why}` },
  ];
}

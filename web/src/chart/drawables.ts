import type { Level, Markup, Zone } from '@sm/shared';

export type LayerId = 'fib' | 'signal' | 'ob' | 'fvg';

/** The optional layers; breakout levels, squeezes, liquidity and reversal zones are always on. */
export const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'fib', label: 'Фибо' },
  { id: 'signal', label: 'Слом' },
  { id: 'ob', label: 'OB' },
  { id: 'fvg', label: 'FVG' },
];

export const DEFAULT_LAYERS: ReadonlySet<LayerId> = new Set(['fib', 'signal']);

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
const GREEN: RGB = [38, 166, 154];
const RED: RGB = [239, 83, 80];
const BLUE: RGB = [66, 165, 245];
const ORANGE: RGB = [255, 167, 38];
const RESIST: RGB = [239, 154, 154];
const SUPPORT: RGB = [128, 203, 196];
const GOLD: RGB = [255, 213, 79];
const SQUEEZE: RGB = [79, 195, 247];
const LIQ: RGB = [179, 157, 219];
const REVERSAL: RGB = [149, 117, 205];

const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${+a.toFixed(4)})`;
const fmtTime = (t: number) =>
  new Date(t).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtPrice = (p: number) => String(Number(p.toPrecision(6)));

/** How far right a squeeze may be projected toward its level. */
const SQUEEZE_PROJECTION_BARS = 20;
/** Right-edge liquidity ticks start this many bars back. */
const LIQ_TICK_BARS = 15;
const LIQ_PER_SIDE = 2;
/** The correction arrow ends this many bars past the last candle. */
const ARROW_BARS = 5;
const FIB_SHOWN = [0, 0.382, 0.5, 0.618, 1];
/** Signal SL/TP lines start this many bars back from the last candle. */
const SIGNAL_LINE_BARS = 12;

/**
 * Chart drawables for a breakout trader: levels with their squeeze wedges, resting liquidity, the last
 * impulse's Fibonacci with the expected correction, reversal zones from the HTF, and OB/FVG when toggled.
 */
export function markupToDrawables(
  m: Markup,
  htf: Markup | undefined,
  layers: ReadonlySet<LayerId>,
  ctx: DrawContext,
): Drawable[] {
  const out: Drawable[] = [];

  const zone = (z: Zone, rgb: RGB, prefix: string, alpha: number) => {
    out.push({
      kind: 'rect', t1: z.startTime, t2: z.endTime ?? null, top: z.top, bottom: z.bottom,
      color: rgba(rgb, (z.status === 'tested' ? 0.1 : 0.2) * alpha),
      ...(prefix ? { label: `${prefix}${z.kind}` } : {}),
      tooltip: `${prefix}${z.kind} ${z.dir} · ${fmtTime(z.startTime)} · ${z.status}`,
    });
  };
  for (const [mk, prefix, alpha] of [[m, '', 1], [htf, 'HTF ', 0.5]] as const) {
    if (!mk) continue;
    if (layers.has('fvg')) for (const z of mk.fvgs) zone(z, z.dir === 'bull' ? BLUE : ORANGE, prefix, alpha);
    if (layers.has('ob')) for (const z of mk.orderBlocks) zone(z, z.dir === 'bull' ? GREEN : RED, prefix, alpha);
  }

  // Reversal zones: the nearest unbroken (HTF) order block above and below the price.
  const blocks = (htf ?? m).orderBlocks.filter((z) => z.status !== 'broken');
  const above = blocks.filter((z) => z.bottom > ctx.price).sort((a, b) => a.bottom - b.bottom)[0];
  const below = blocks.filter((z) => z.top < ctx.price).sort((a, b) => b.top - a.top)[0];
  for (const z of [above, below]) {
    if (!z) continue;
    out.push({
      kind: 'rect', t1: z.startTime, t2: null, top: z.top, bottom: z.bottom, color: rgba(REVERSAL, 0.12),
      label: 'разворот', tooltip: `Зона разворота (${htf ? 'OB старшего ТФ' : 'OB'}) · ${fmtTime(z.startTime)}`,
    });
  }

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

  if (layers.has('signal') && m.signal) out.push(...signalDrawables(m.signal, ctx));

  for (const l of m.levels) {
    const wedge = squeezeWedge(l, ctx);
    if (wedge) out.push(wedge);
  }

  for (const l of m.levels) {
    const rgb = l.side === 'resistance' ? RESIST : SUPPORT;
    const label = l.tags.join(' · ');
    out.push({
      kind: 'segment', t1: l.firstTime, t2: null, price: l.price, color: rgba(rgb, l.compression ? 1 : 0.75),
      width: 1 + Math.min(l.touches, 5) / 2, label,
      tooltip: `Уровень пробоя · ${l.side === 'resistance' ? 'сопротивление' : 'поддержка'} ${fmtPrice(l.price)} · ${label}`,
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

/** A structure-break setup: a badge at the break, the entry zone, and short SL/TP lines at the right edge. */
function signalDrawables(s: NonNullable<Markup['signal']>, ctx: DrawContext): Drawable[] {
  const bull = s.dir === 'bull';
  const rgb = bull ? GREEN : RED;
  const t1 = ctx.lastTime - SIGNAL_LINE_BARS * ctx.tfMs;
  const why = s.reasons.join(', ');
  const rr = (x: number) => '1:' + x.toFixed(1);
  return [
    {
      kind: 'marker', time: s.breakTime, position: bull ? 'below' : 'above',
      text: (bull ? '▲' : '▼') + ' Слом · ' + s.grade, color: rgba(rgb, 1),
      tooltip: 'Слом структуры ' + (bull ? 'вверх' : 'вниз') + ' (' + s.grade + '): ' + why,
    },
    {
      kind: 'rect', t1: s.entry.startTime, t2: null, top: s.entry.top, bottom: s.entry.bottom, color: rgba(rgb, 0.15),
      label: 'вход ' + s.entry.kind,
      tooltip: 'Вход ' + fmtPrice(s.entry.bottom) + '–' + fmtPrice(s.entry.top) + (s.status === 'active' ? ' · цена в зоне' : ' · ждём отката') + ' · ' + why,
    },
    {
      kind: 'segment', t1, t2: null, price: s.stop, color: rgba(RED, 0.9), dash: true, label: 'SL ' + fmtPrice(s.stop),
      tooltip: 'Стоп за снятием ликвидности ' + fmtPrice(s.sweep.price),
    },
    {
      kind: 'segment', t1, t2: null, price: s.tp1, color: rgba(GREEN, 0.9), dash: true,
      label: 'TP1 ' + fmtPrice(s.tp1) + ' · ' + rr(s.rr1), tooltip: 'TP1: ближайшая ликвидность · риск/прибыль ' + rr(s.rr1),
    },
    {
      kind: 'segment', t1, t2: null, price: s.tp2, color: rgba(GREEN, 0.9), dash: true,
      label: 'TP2 ' + fmtPrice(s.tp2) + ' · ' + rr(s.rr2), tooltip: 'TP2: следующая ликвидность · риск/прибыль ' + rr(s.rr2),
    },
  ];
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

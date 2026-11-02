import { correctionZone, FIB_RATIOS, retracement, type Markup, type Zone } from '@sm/shared';

export type LayerId =
  | 'levels' | 'compression' | 'liquidity' | 'reversal' | 'correction'
  | 'fib' | 'ob' | 'fvg' | 'sweeps';

export const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'levels', label: 'Уровни' },
  { id: 'compression', label: 'Поджатие' },
  { id: 'liquidity', label: 'Ликвидность' },
  { id: 'reversal', label: 'Разворот' },
  { id: 'correction', label: 'Коррекция' },
  { id: 'fib', label: 'Фибо' },
  { id: 'ob', label: 'OB' },
  { id: 'fvg', label: 'FVG' },
  { id: 'sweeps', label: 'Снятия $' },
];

/** A clean breakout view: key levels, squeezes, resting liquidity, reversal zones and the expected pullback. */
export const DEFAULT_LAYERS: ReadonlySet<LayerId> = new Set(['levels', 'compression', 'liquidity', 'reversal', 'correction']);

/** Something to draw on the chart. `t2 = null` extends to the right edge. Times in ms. */
export type Drawable =
  | { kind: 'rect'; t1: number; t2: number | null; top: number; bottom: number; color: string; label?: string; tooltip: string }
  | {
      kind: 'segment'; t1: number; t2: number | null; price: number; color: string;
      dash?: boolean; width?: number; label?: string; tooltip: string;
    }
  | { kind: 'line'; t1: number; p1: number; t2: number; p2: number; color: string; dash?: boolean; tooltip: string }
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
const SQUEEZE: RGB = [240, 185, 11];
const LIQ: RGB = [179, 157, 219];
const REVERSAL: RGB = [149, 117, 205];

const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${+a.toFixed(4)})`;

const fmtTime = (t: number) =>
  new Date(t).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtPrice = (p: number) => String(Number(p.toPrecision(6)));

/** How far right a squeeze line may be projected toward its level. */
const SQUEEZE_PROJECTION_BARS = 20;
/** Right-edge liquidity ticks start this many bars back. */
const LIQ_TICK_BARS = 15;
const LIQ_PER_SIDE = 2;

/**
 * Converts markup into drawables for the enabled layers. `htf` supplies reversal zones (and HTF OB/FVG
 * when those layers are on); HTF levels are already merged into the key levels by the server.
 */
export function markupToDrawables(
  m: Markup,
  htf: Markup | undefined,
  layers: ReadonlySet<LayerId>,
  ctx: DrawContext,
): Drawable[] {
  const out: Drawable[] = [];
  const on = (id: LayerId) => layers.has(id);

  if (on('fib') && m.fib) {
    const f = m.fib;
    out.push({
      kind: 'rect', t1: f.from.time, t2: null, top: Math.max(...f.ote), bottom: Math.min(...f.ote),
      color: rgba(GOLD, 0.1), tooltip: `OTE · ${fmtTime(f.from.time)}`,
    });
    for (const l of f.levels) {
      out.push({
        kind: 'segment', t1: f.from.time, t2: null, price: l.price, color: rgba(GOLD, 0.5),
        label: String(l.ratio), tooltip: `Фибо ${l.ratio}`,
      });
    }
  }

  if (on('correction') && m.fib) {
    const f = m.fib;
    out.push({
      kind: 'rect', t1: f.to.time, t2: null, top: f.correction.top, bottom: f.correction.bottom,
      color: rgba(GOLD, 0.1), label: 'коррекция 0.382–0.618',
      tooltip: `Ожидаемая коррекция импульса · ${fmtPrice(f.correction.bottom)}–${fmtPrice(f.correction.top)}`,
    });
    if (f.retest !== undefined) {
      out.push({
        kind: 'segment', t1: f.to.time, t2: null, price: f.retest, color: rgba(GOLD, 0.9), dash: true,
        label: 'ретест', tooltip: `Ретест пробитого уровня ${fmtPrice(f.retest)}`,
      });
    }
  }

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
    if (on('fvg')) for (const z of mk.fvgs) zone(z, z.dir === 'bull' ? BLUE : ORANGE, prefix, alpha);
    if (on('ob')) for (const z of mk.orderBlocks) zone(z, z.dir === 'bull' ? GREEN : RED, prefix, alpha);
  }

  if (on('reversal')) {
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
  }

  if (on('compression')) {
    for (const l of m.levels) {
      const pts = l.compressionPoints;
      if (!l.compression || !pts || pts.length < 2) continue;
      const color = rgba(SQUEEZE, 0.8);
      const tooltip = `Поджатие к уровню ${fmtPrice(l.price)}`;
      for (let i = 1; i < pts.length; i++) {
        out.push({ kind: 'line', t1: pts[i - 1].time, p1: pts[i - 1].price, t2: pts[i].time, p2: pts[i].price, color, dash: true, tooltip });
      }
      // Project the squeeze line along its last slope until it meets the level.
      const [a, b] = [pts[pts.length - 2], pts[pts.length - 1]];
      const slope = (b.price - a.price) / (b.time - a.time);
      const cap = ctx.lastTime + SQUEEZE_PROJECTION_BARS * ctx.tfMs;
      const tHit = slope !== 0 ? b.time + (l.price - b.price) / slope : cap;
      const t2 = Math.min(Math.max(tHit, b.time), cap);
      out.push({ kind: 'line', t1: b.time, p1: b.price, t2, p2: b.price + slope * (t2 - b.time), color, dash: true, tooltip });
    }
  }

  if (on('levels')) {
    for (const l of m.levels) {
      const rgb = l.side === 'resistance' ? RESIST : SUPPORT;
      const side = l.side === 'resistance' ? 'сопротивление' : 'поддержка';
      const squeeze = l.compression ? (l.side === 'resistance' ? ' · ⇡ поджатие' : ' · ⇣ поджатие') : '';
      const label = l.tags.join(' · ') + squeeze;
      out.push({
        kind: 'segment', t1: l.firstTime, t2: null, price: l.price, color: rgba(rgb, l.compression ? 1 : 0.7),
        width: 1 + Math.min(l.tags.length, 4) / 2, label,
        tooltip: `Ключевой уровень · ${side} · ${label} · ${fmtTime(l.lastTouchTime)}`,
      });
      if (l.breakout) {
        const b = l.breakout;
        out.push({
          kind: 'marker', time: b.time, position: b.dir === 'bull' ? 'below' : 'above',
          text: b.false ? '✕' : b.dir === 'bull' ? '⇑' : '⇓', color: b.false ? '#f0b90b' : rgba(rgb, 1),
          tooltip: `${b.false ? 'Ложный пробой' : 'Пробой'} · ${fmtTime(b.time)}`,
        });
      }
    }
  }

  if (on('liquidity')) {
    const tol = ctx.price * 0.0005;
    const resting = m.liquidity.filter(
      (p) => (p.kind === 'EQH' || p.kind === 'EQL') && p.status === 'open'
        && !m.levels.some((l) => Math.abs(l.price - p.price) <= tol),
    );
    const nearest = (side: (price: number) => boolean) =>
      resting.filter((p) => side(p.price)).sort((a, b) => Math.abs(a.price - ctx.price) - Math.abs(b.price - ctx.price)).slice(0, LIQ_PER_SIDE);
    for (const p of [...nearest((x) => x > ctx.price), ...nearest((x) => x <= ctx.price)]) {
      out.push({
        kind: 'segment', t1: ctx.lastTime - LIQ_TICK_BARS * ctx.tfMs, t2: null, price: p.price, color: rgba(LIQ, 0.8),
        dash: true, label: '$$', tooltip: `Ликвидность ${p.kind} · ${p.times.length} касания · ${fmtPrice(p.price)}`,
      });
    }
  }

  if (on('sweeps')) {
    for (const p of m.liquidity) {
      if (p.sweptTime === undefined) continue;
      const upper = p.kind === 'EQH' || p.kind === 'PDH' || p.kind === 'PWH';
      out.push({
        kind: 'marker', time: p.sweptTime, position: upper ? 'above' : 'below', text: '$',
        color: rgba(LIQ, 1), tooltip: `Снятие ${p.kind} · ${fmtTime(p.sweptTime)}`,
      });
    }
  }
  return out;
}

/** A hand-drawn Fibonacci grid from point `a` (impulse start) to `b` (impulse end) with the expected pullback zone. */
export function manualFibDrawables(a: { time: number; price: number }, b: { time: number; price: number }): Drawable[] {
  const t1 = Math.min(a.time, b.time);
  const zone = correctionZone(a.price, b.price);
  const out: Drawable[] = [{
    kind: 'rect', t1: a.time, t2: null, top: zone.top, bottom: zone.bottom, color: rgba(GOLD, 0.12), label: 'коррекция',
    tooltip: `Ожидаемая коррекция · ${fmtPrice(zone.bottom)}–${fmtPrice(zone.top)}`,
  }];
  for (const r of [0, ...FIB_RATIOS, 1]) {
    const price = retracement(a.price, b.price, r);
    out.push({
      kind: 'segment', t1, t2: null, price, color: rgba(GOLD, r === 0 || r === 1 ? 0.9 : 0.6),
      label: `${r} · ${fmtPrice(price)}`, tooltip: `Фибо ${r} · ${fmtPrice(price)}`,
    });
  }
  return out;
}

/** The drawable under the cursor (last drawn wins); segments within 4 px. Lines and markers are not hit-tested. */
export function hitTest(d: readonly Drawable[], time: number, price: number, pricePerPixel: number): Drawable | undefined {
  for (let i = d.length - 1; i >= 0; i--) {
    const x = d[i];
    if (x.kind === 'marker' || x.kind === 'line') continue;
    if (time < x.t1 || (x.t2 !== null && time > x.t2)) continue;
    if (x.kind === 'rect' ? price >= x.bottom && price <= x.top : Math.abs(price - x.price) <= 4 * pricePerPixel) return x;
  }
  return undefined;
}

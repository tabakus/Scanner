import type { Markup, Zone } from '@sm/shared';

export type LayerId = 'levels' | 'structure' | 'structureInternal' | 'ob' | 'fvg' | 'liquidity' | 'fib';

export const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'levels', label: 'Уровни' },
  { id: 'structure', label: 'BOS/CHoCH' },
  { id: 'structureInternal', label: 'Внутр. BOS' },
  { id: 'ob', label: 'OB' },
  { id: 'fvg', label: 'FVG' },
  { id: 'liquidity', label: 'Снятия $' },
  { id: 'fib', label: 'Фибо' },
];

/** Layers on by default: everything except the noisy internal structure. */
export const DEFAULT_LAYERS: ReadonlySet<LayerId> = new Set(
  LAYERS.map((l) => l.id).filter((id) => id !== 'structureInternal'),
);

/** Something to draw on the chart. `t2 = null` extends to the right edge. Times in ms. */
export type Drawable =
  | { kind: 'rect'; t1: number; t2: number | null; top: number; bottom: number; color: string; label?: string; tooltip: string }
  | {
      kind: 'segment'; t1: number; t2: number | null; price: number; color: string;
      dash?: boolean; width?: number; label?: string; tooltip: string;
    }
  | { kind: 'marker'; time: number; position: 'above' | 'below'; text: string; color: string; tooltip: string };

type RGB = [number, number, number];
const GREEN: RGB = [38, 166, 154];
const RED: RGB = [239, 83, 80];
const BLUE: RGB = [66, 165, 245];
const ORANGE: RGB = [255, 167, 38];
const RESIST: RGB = [239, 154, 154];
const SUPPORT: RGB = [128, 203, 196];
const GOLD: RGB = [255, 213, 79];
const BAND: RGB = [240, 185, 11];
const LIQ: RGB = [179, 157, 219];

const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${+a.toFixed(4)})`;

const fmtTime = (t: number) =>
  new Date(t).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * Converts markup into drawables for the enabled layers. HTF markup: OB/FVG only, half opacity
 * (HTF levels are already merged into the key levels by the server).
 */
export function markupToDrawables(m: Markup, layers: ReadonlySet<LayerId>, opts: { htf: boolean }): Drawable[] {
  const out: Drawable[] = [];
  const alpha = opts.htf ? 0.5 : 1;
  const prefix = opts.htf ? 'HTF ' : '';
  const on = (id: LayerId) => layers.has(id) && (!opts.htf || id === 'ob' || id === 'fvg');

  if (on('fib') && m.fib) {
    const f = m.fib;
    out.push({
      kind: 'rect', t1: f.from.time, t2: null, top: Math.max(...f.ote), bottom: Math.min(...f.ote),
      color: rgba(GOLD, 0.12), tooltip: `OTE · ${fmtTime(f.from.time)}`,
    });
    for (const l of f.levels) {
      out.push({
        kind: 'segment', t1: f.from.time, t2: null, price: l.price, color: rgba(GOLD, 0.6),
        label: String(l.ratio), tooltip: `Фибо ${l.ratio}`,
      });
    }
  }

  const zone = (z: Zone, rgb: RGB) => {
    out.push({
      kind: 'rect', t1: z.startTime, t2: z.endTime ?? null, top: z.top, bottom: z.bottom,
      color: rgba(rgb, (z.status === 'tested' ? (z.kind === 'OB' ? 0.12 : 0.1) : z.kind === 'OB' ? 0.25 : 0.2) * alpha),
      ...(opts.htf ? { label: `${prefix}${z.kind}` } : {}),
      tooltip: `${prefix}${z.kind} ${z.dir} · ${fmtTime(z.startTime)} · ${z.status}`,
    });
  };
  if (on('fvg')) for (const z of m.fvgs) zone(z, z.dir === 'bull' ? BLUE : ORANGE);
  if (on('ob')) for (const z of m.orderBlocks) zone(z, z.dir === 'bull' ? GREEN : RED);

  if (on('levels')) {
    for (const l of m.levels) {
      const rgb = l.side === 'resistance' ? RESIST : SUPPORT;
      const side = l.side === 'resistance' ? 'сопротивление' : 'поддержка';
      const label = l.tags.join(' · ');
      out.push({
        kind: 'segment', t1: l.firstTime, t2: null, price: l.price, color: rgba(rgb, alpha),
        width: 1 + Math.min(l.tags.length, 4) / 2, label,
        tooltip: `Ключевой уровень · ${side} · ${label} · ${fmtTime(l.lastTouchTime)}`,
      });
      if (l.compression) {
        out.push({
          kind: 'rect', t1: l.lastTouchTime, t2: null, top: l.price * 1.0005, bottom: l.price * 0.9995,
          color: rgba(BAND, 0.18 * alpha), ...(opts.htf ? { label: `${prefix}поджатие` } : {}),
          tooltip: `${prefix}Поджатие к уровню ${l.price}`,
        });
      }
      if (l.breakout && !opts.htf) {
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
    // Resting pools are drawn as key levels; this layer only marks where liquidity was taken.
    for (const p of m.liquidity) {
      if (p.sweptTime !== undefined) {
        const upper = p.kind === 'EQH' || p.kind === 'PDH' || p.kind === 'PWH';
        out.push({
          kind: 'marker', time: p.sweptTime, position: upper ? 'above' : 'below', text: '$',
          color: rgba(LIQ, 1), tooltip: `Снятие ${p.kind} · ${fmtTime(p.sweptTime)}`,
        });
      }
    }
  }

  if (on('structure') || on('structureInternal')) {
    for (const b of m.breaks) {
      if (!on(b.scope === 'internal' ? 'structureInternal' : 'structure')) continue;
      out.push({
        kind: 'segment', t1: b.swingTime, t2: b.breakTime, price: b.price, color: rgba(b.dir === 'bull' ? GREEN : RED, 1),
        dash: b.scope === 'internal', label: b.type,
        tooltip: `${b.type} ${b.dir} · ${b.scope === 'internal' ? 'внутренняя' : 'внешняя'} · ${fmtTime(b.breakTime)}`,
      });
    }
  }
  return out;
}

/** The drawable under the cursor (last drawn wins); segments within 4 px. Markers are not hit-tested. */
export function hitTest(d: readonly Drawable[], time: number, price: number, pricePerPixel: number): Drawable | undefined {
  for (let i = d.length - 1; i >= 0; i--) {
    const x = d[i];
    if (x.kind === 'marker') continue;
    if (time < x.t1 || (x.t2 !== null && time > x.t2)) continue;
    if (x.kind === 'rect' ? price >= x.bottom && price <= x.top : Math.abs(price - x.price) <= 4 * pricePerPixel) return x;
  }
  return undefined;
}

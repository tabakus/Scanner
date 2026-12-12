import { clamp, type MergedZone, type ModuleView, type Picture, type Zone } from './types.ts';

/** How much each module counts in the lean. One table, so it is easy to retune. */
export const WEIGHTS: Record<string, number> = {
  structure: 1.5,
  trend: 1.2,
  levels: 1.2,
  liquidity: 1.2,
  profile: 1.0,
  orderblocks: 1.0,
  divergence: 0.8,
  fib: 0.8,
  volume: 0.8,
  derivatives: 0.6,
  waves: 0.4,
};

/** Zones closer than this many ATR are one. */
const MERGE_ATR = 0.3;
const PER_SIDE = 2;
/** No zone on the chart is wider than this many ATR. */
const MAX_WIDTH_ATR = 1.5;
/** Zones farther than this many ATR from the price are out of reach. */
const REACH_ATR = 12;
const NO_LEAN = 0.1;
/** The lean is called strong from this percent on, medium from MEDIUM_PERCENT. */
export const STRONG_PERCENT = 60;
const MEDIUM_PERCENT = 56;

interface Acc {
  from: number;
  to: number;
  strength: number;
  labels: string[];
}

function merge(zones: Zone[], gap: number, maxWidth: number): Acc[] {
  const out: Acc[] = [];
  for (const z of [...zones].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    // Merging stops once the zone would grow too wide, so touching zones do not chain into one band.
    if (last && z.from <= last.to + gap && Math.max(last.to, z.to) - last.from <= maxWidth) {
      last.to = Math.max(last.to, z.to);
      last.strength += z.weight;
      if (!last.labels.includes(z.label)) last.labels.push(z.label);
    } else out.push({ from: z.from, to: z.to, strength: z.weight, labels: [z.label] });
  }
  return out;
}

/** Folds the modules into one picture: the lean, up to two zones per side, scenarios and the invalidation line. */
export function combine(modules: ModuleView[], at: { close: number; atr: number }): Picture {
  const wsum = modules.reduce((s, m) => s + (WEIGHTS[m.id] ?? 1), 0) || 1;
  const score = clamp(modules.reduce((s, m) => s + m.bias * m.confidence * (WEIGHTS[m.id] ?? 1), 0) / wsum, -1, 1);
  const lean = Math.abs(score) >= NO_LEAN ? Math.sign(score) : 0;

  const maxWidth = MAX_WIDTH_ATR * at.atr;
  const zones = modules
    .flatMap((m) => m.zones)
    .filter((z) => Number.isFinite(z.from) && Number.isFinite(z.to))
    // A zone the price is inside is where we are, not where we go.
    .filter((z) => !(z.from < at.close && z.to > at.close))
    .filter((z) => Math.min(Math.abs(z.from - at.close), Math.abs(z.to - at.close)) <= REACH_ATR * at.atr)
    // A very wide zone keeps only its part nearest the price.
    .map((z) => (z.to - z.from <= maxWidth ? z : z.from >= at.close ? { ...z, to: z.from + maxWidth } : { ...z, from: z.to - maxWidth }));
  const all = merge(zones, MERGE_ATR * at.atr, maxWidth);
  const side = (a: Acc): MergedZone['side'] => ((a.from + a.to) / 2 >= at.close ? 'above' : 'below');
  const pick = (s: MergedZone['side']) =>
    all
      .filter((a) => side(a) === s)
      .sort((a, b) => b.strength - a.strength)
      .slice(0, PER_SIDE)
      .sort((a, b) => a.from - b.from)
      .map((a): MergedZone => ({ from: a.from, to: a.to, side: s, strength: a.strength, label: a.labels.slice(0, 3).join(' + ') }));
  const above = pick('above');
  const below = pick('below');
  const strongest = (zs: MergedZone[]) => [...zs].sort((a, b) => b.strength - a.strength)[0];
  const up = strongest(above);
  const dn = strongest(below);

  let main: Picture['main'] = null;
  let alt: Picture['alt'] = null;
  let invalidation: number | null = null;
  if (lean !== 0) {
    const toward = lean > 0 ? up : dn;
    const against = lean > 0 ? dn : up;
    main = toward ? { to: lean > 0 ? toward.from : toward.to } : null;
    alt = against ? { to: lean > 0 ? against.to : against.from } : null;
    const candidates: number[] = [];
    // Far edge of the nearest opposite zone.
    const nearestAgainst = lean > 0 ? below.at(-1) : above[0];
    if (nearestAgainst) candidates.push(lean > 0 ? nearestAgainst.from : nearestAgainst.to);
    const swing = modules.find((m) => m.id === 'structure')?.invalidation;
    if (swing !== undefined && (lean > 0 ? swing < at.close : swing > at.close)) candidates.push(swing);
    if (candidates.length) invalidation = candidates.sort((a, b) => Math.abs(a - at.close) - Math.abs(b - at.close))[0]!;
  }
  const percent = lean === 0 ? 50 : clamp(Math.round(50 + 50 * Math.abs(score)), 50, 80);
  return {
    bias: score,
    percent,
    label: lean > 0 ? 'вверх' : lean < 0 ? 'вниз' : 'нет перевеса',
    // On live coins the percent mostly stays within 50–62: the words follow that range.
    strength: percent >= STRONG_PERCENT ? 'сильный' : percent >= MEDIUM_PERCENT ? 'средний' : 'слабый',
    zones: [...below, ...above],
    main,
    alt,
    invalidation,
    modules,
  };
}

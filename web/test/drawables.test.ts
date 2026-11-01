import type { Level, Markup, Zone } from '@sm/shared';
import { DEFAULT_LAYERS, hitTest, markupToDrawables, type Drawable, type LayerId } from '../src/chart/drawables.ts';

const ALL = new Set<LayerId>(['levels', 'structure', 'structureInternal', 'ob', 'fvg', 'liquidity', 'fib']);

const empty = (): Markup => ({ swings: [], breaks: [], orderBlocks: [], fvgs: [], liquidity: [], levels: [], fib: null });

const ob = (over: Partial<Zone> = {}): Zone => ({
  kind: 'OB', dir: 'bull', top: 10, bottom: 9, startTime: 1000, status: 'active', ...over,
});
const level = (touches: number, over: Partial<Level> = {}): Level => ({
  price: 100, side: 'resistance', touches, strength: touches, firstTime: 0, lastTouchTime: 500, compression: false, tags: ['×' + touches], ...over,
});

test('maps order block to rect with end', () => {
  const m = { ...empty(), orderBlocks: [ob({ endTime: 5000 })] };
  const [d] = markupToDrawables(m, ALL, { htf: false });
  expect(d).toMatchObject({ kind: 'rect', t1: 1000, t2: 5000, top: 10, bottom: 9, color: 'rgba(38,166,154,0.25)' });
  expect(d.tooltip).toMatch(/^OB bull/);
});

test('tested order block is paler and open block extends to edge', () => {
  const [d] = markupToDrawables({ ...empty(), orderBlocks: [ob({ status: 'tested' })] }, ALL, { htf: false });
  expect(d).toMatchObject({ t2: null, color: 'rgba(38,166,154,0.12)' });
});

test('omits disabled layers', () => {
  const m = { ...empty(), orderBlocks: [ob()], levels: [level(3)] };
  const out = markupToDrawables(m, new Set<LayerId>(['levels']), { htf: false });
  expect(out.every((d) => d.kind === 'segment')).toBe(true);
  expect(out).toHaveLength(1);
});

test('level label lists its tags and width grows with the number of tags', () => {
  const out = [['×3'], ['PDH', '×4'], ['PWH', 'EQH', 'Max', '×5']].map((tags) => {
    const [d] = markupToDrawables({ ...empty(), levels: [level(3, { tags })] }, ALL, { htf: false });
    return d.kind === 'segment' ? [d.width, d.label] : null;
  });
  expect(out).toEqual([[1.5, '×3'], [2, 'PDH · ×4'], [3, 'PWH · EQH · Max · ×5']]);
});

test('compression adds a band and breakout adds a marker', () => {
  const m = { ...empty(), levels: [level(3, { compression: true, breakout: { time: 900, dir: 'bull', false: true } })] };
  const out = markupToDrawables(m, ALL, { htf: false });
  expect(out.map((d) => d.kind)).toEqual(['segment', 'rect', 'marker']);
  const band = out[1] as Extract<Drawable, { kind: 'rect' }>;
  expect(band.top).toBeCloseTo(100.05, 10);
  expect(band.bottom).toBeCloseTo(99.95, 10);
  expect(out[2]).toMatchObject({ kind: 'marker', time: 900, text: '✕' });
});

test('htf drawables are prefixed and only for ob/fvg (levels are merged into key levels)', () => {
  const m: Markup = {
    ...empty(),
    orderBlocks: [ob()],
    fvgs: [{ ...ob(), kind: 'FVG' }],
    levels: [level(3, { breakout: { time: 1, dir: 'bull', false: false } })],
    breaks: [{ type: 'BOS', dir: 'bull', scope: 'external', price: 1, swingTime: 0, breakTime: 1 }],
    liquidity: [{ kind: 'EQH', price: 1, times: [0, 1], status: 'open' }],
  };
  const out = markupToDrawables(m, ALL, { htf: true });
  expect(out).toHaveLength(2);
  for (const d of out) expect(d.kind !== 'marker' && d.label?.startsWith('HTF ')).toBe(true);
  const htfOb = out.find((d) => d.kind === 'rect' && d.label === 'HTF OB') as Extract<Drawable, { kind: 'rect' }>;
  expect(htfOb.color).toBe('rgba(38,166,154,0.125)');
});

test('liquidity layer draws only sweep markers', () => {
  const m: Markup = { ...empty(), liquidity: [
    { kind: 'PDL', price: 5, times: [0], status: 'swept', sweptTime: 700 },
    { kind: 'EQH', price: 9, times: [0, 1], status: 'open' },
  ] };
  const out = markupToDrawables(m, ALL, { htf: false });
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ kind: 'marker', time: 700, text: '$', position: 'below' });
});

test('internal structure needs its own layer and is off by default', () => {
  const m: Markup = { ...empty(), breaks: [
    { type: 'BOS', dir: 'bull', scope: 'internal', price: 3, swingTime: 10, breakTime: 20 },
    { type: 'BOS', dir: 'bull', scope: 'external', price: 4, swingTime: 10, breakTime: 30 },
  ] };
  const ext = markupToDrawables(m, new Set<LayerId>(['structure']), { htf: false });
  expect(ext.map((d) => d.kind === 'segment' && d.price)).toEqual([4]);
  expect(DEFAULT_LAYERS.has('structureInternal')).toBe(false);
  expect(DEFAULT_LAYERS.has('structure')).toBe(true);
});

test('structure break maps to dashed segment for internal scope', () => {
  const m: Markup = { ...empty(), breaks: [{ type: 'CHoCH', dir: 'bear', scope: 'internal', price: 3, swingTime: 10, breakTime: 20 }] };
  expect(markupToDrawables(m, ALL, { htf: false })[0]).toMatchObject({
    kind: 'segment', t1: 10, t2: 20, price: 3, dash: true, label: 'CHoCH',
  });
});

test('fib grid maps to OTE band and level lines', () => {
  const m: Markup = {
    ...empty(),
    fib: { from: { time: 0, price: 100 }, to: { time: 10, price: 200 }, levels: [{ ratio: 0.5, price: 150 }], ote: [138, 121], equilibrium: 150 },
  };
  const out = markupToDrawables(m, ALL, { htf: false });
  expect(out[0]).toMatchObject({ kind: 'rect', t1: 0, t2: null, top: 138, bottom: 121 });
  expect(out[1]).toMatchObject({ kind: 'segment', price: 150, label: '0.5' });
});

const RECT: Drawable = { kind: 'rect', t1: 100, t2: 200, top: 10, bottom: 5, color: 'x', tooltip: 'rect' };
const SEG: Drawable = { kind: 'segment', t1: 0, t2: null, price: 20, color: 'x', tooltip: 'seg' };

test('hitTest finds rect under cursor', () => {
  expect(hitTest([RECT, SEG], 150, 7, 0.1)).toBe(RECT);
});

test('hitTest finds segment within 4 px', () => {
  expect(hitTest([RECT, SEG], 5000, 20.35, 0.1)).toBe(SEG);
  expect(hitTest([RECT, SEG], 5000, 20.45, 0.1)).toBeUndefined();
});

test('hitTest returns undefined outside', () => {
  expect(hitTest([RECT], 250, 7, 0.1)).toBeUndefined();
  expect(hitTest([RECT], 150, 11, 0.1)).toBeUndefined();
});

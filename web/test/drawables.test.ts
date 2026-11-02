import type { Level, LiquidityPool, Markup, Zone } from '@sm/shared';
import {
  DEFAULT_LAYERS,
  hitTest,
  manualFibDrawables,
  markupToDrawables,
  type Drawable,
  type LayerId,
} from '../src/chart/drawables.ts';

const ALL = new Set<LayerId>(['levels', 'compression', 'liquidity', 'reversal', 'correction', 'fib', 'ob', 'fvg', 'sweeps']);
const only = (...ids: LayerId[]) => new Set<LayerId>(ids);
const CTX = { price: 100, lastTime: 10_000, tfMs: 100 };

const empty = (): Markup => ({ swings: [], breaks: [], orderBlocks: [], fvgs: [], liquidity: [], levels: [], fib: null });
const level = (over: Partial<Level> = {}): Level => ({
  price: 110, side: 'resistance', touches: 3, strength: 3, firstTime: 0, lastTouchTime: 500, compression: false,
  tags: ['PDH', '×3'], ...over,
});
const ob = (over: Partial<Zone> = {}): Zone => ({
  kind: 'OB', dir: 'bear', top: 120, bottom: 115, startTime: 1000, status: 'active', ...over,
});
const pool = (over: Partial<LiquidityPool> = {}): LiquidityPool => ({
  kind: 'EQH', price: 105, times: [100, 200], status: 'open', ...over,
});
const draw = (m: Markup, layers: ReadonlySet<LayerId>, htf?: Markup) => markupToDrawables(m, htf, layers, CTX);
const of = <K extends Drawable['kind']>(d: Drawable[], kind: K) => d.filter((x): x is Extract<Drawable, { kind: K }> => x.kind === kind);

test('default layers: levels, compression, liquidity, reversal zones and correction; no structure', () => {
  expect([...DEFAULT_LAYERS].sort()).toEqual(['compression', 'correction', 'levels', 'liquidity', 'reversal']);
});

test('level label lists its tags; compression adds a squeeze mark and brightens the line', () => {
  const [plain] = of(draw({ ...empty(), levels: [level()] }, only('levels')), 'segment');
  const [squeezed] = of(draw({ ...empty(), levels: [level({ compression: true })] }, only('levels')), 'segment');
  expect(plain).toMatchObject({ label: 'PDH · ×3', width: 2, color: 'rgba(239,154,154,0.7)' });
  expect(squeezed).toMatchObject({ label: 'PDH · ×3 · ⇡ поджатие', color: 'rgba(239,154,154,1)' });
  const [support] = of(draw({ ...empty(), levels: [level({ side: 'support', price: 90, compression: true })] }, only('levels')), 'segment');
  expect(support.label).toBe('PDH · ×3 · ⇣ поджатие');
});

test('compression is drawn as a dotted line through the squeeze points, extended to the level', () => {
  const l = level({
    price: 110, compression: true,
    compressionPoints: [{ time: 7000, price: 104 }, { time: 8000, price: 106 }, { time: 9000, price: 108 }],
  });
  const lines = of(draw({ ...empty(), levels: [l] }, only('compression')), 'line');
  expect(lines.map((x) => [x.t1, x.p1, x.t2, x.p2])).toEqual([
    [7000, 104, 8000, 106],
    [8000, 106, 9000, 108],
    [9000, 108, 10_000, 110],
  ]);
  expect(lines.every((x) => x.dash)).toBe(true);
});

test('compression extension is capped 20 bars past the last candle', () => {
  const l = level({
    price: 200, compression: true,
    compressionPoints: [{ time: 7000, price: 100 }, { time: 8000, price: 101 }, { time: 9000, price: 102 }],
  });
  const last = of(draw({ ...empty(), levels: [l] }, only('compression')), 'line').at(-1)!;
  expect(last.t2).toBe(CTX.lastTime + 20 * CTX.tfMs);
  expect(last.p2).toBeCloseTo(102 + (12_000 - 9000) / 1000, 10);
});

test('liquidity: open equal highs/lows near price as short $$ ticks at the right edge', () => {
  const m = { ...empty(), liquidity: [
    pool({ price: 105 }), pool({ price: 107 }), pool({ price: 109 }),
    pool({ kind: 'EQL', price: 95 }),
    pool({ price: 103, status: 'swept', sweptTime: 900 }),
    pool({ kind: 'PDH', price: 104 }),
  ] };
  const ticks = of(draw(m, only('liquidity')), 'segment');
  expect(ticks.map((t) => t.price).sort((a, b) => a - b)).toEqual([95, 105, 107]);
  expect(ticks.every((t) => t.t1 === CTX.lastTime - 15 * CTX.tfMs && t.t2 === null && t.label === '$$')).toBe(true);
});

test('liquidity tick is skipped when a drawn key level already sits there', () => {
  const m = { ...empty(), levels: [level({ price: 105, tags: ['PWH', 'EQH'] })], liquidity: [pool({ price: 105 })] };
  expect(of(draw(m, only('liquidity')), 'segment')).toEqual([]);
});

test('reversal zones: nearest unbroken HTF order block above and below price', () => {
  const htf = { ...empty(), orderBlocks: [
    ob({ top: 120, bottom: 115 }), ob({ top: 130, bottom: 125, startTime: 2000 }),
    ob({ dir: 'bull', top: 92, bottom: 90, startTime: 3000 }), ob({ dir: 'bull', top: 80, bottom: 78, startTime: 4000 }),
  ] };
  const rects = of(draw(empty(), only('reversal'), htf), 'rect');
  expect(rects.map((r) => [r.bottom, r.top, r.label])).toEqual([[115, 120, 'разворот'], [90, 92, 'разворот']]);
});

test('reversal zones fall back to working-timeframe order blocks without HTF', () => {
  const rects = of(draw({ ...empty(), orderBlocks: [ob()] }, only('reversal')), 'rect');
  expect(rects).toHaveLength(1);
});

test('correction layer shows the expected pullback zone and the retest level', () => {
  const m: Markup = { ...empty(), fib: {
    from: { time: 0, price: 100 }, to: { time: 5000, price: 200 }, levels: [], ote: [138, 121], equilibrium: 150,
    correction: { top: 161.8, bottom: 138.2 }, retest: 150,
  } };
  const out = draw(m, only('correction'));
  expect(of(out, 'rect')[0]).toMatchObject({ t1: 5000, t2: null, top: 161.8, bottom: 138.2, label: 'коррекция 0.382–0.618' });
  expect(of(out, 'segment')[0]).toMatchObject({ price: 150, label: 'ретест', dash: true });
});

test('full fib grid and working-timeframe zones only when their layers are on', () => {
  const m: Markup = { ...empty(), orderBlocks: [ob()], fvgs: [{ ...ob(), kind: 'FVG' }], fib: {
    from: { time: 0, price: 100 }, to: { time: 10, price: 200 }, levels: [{ ratio: 0.5, price: 150 }], ote: [138, 121],
    equilibrium: 150, correction: { top: 161.8, bottom: 138.2 },
  } };
  expect(draw(m, DEFAULT_LAYERS).some((d) => d.kind === 'segment' && d.label === '0.5')).toBe(false);
  expect(draw(m, only('fib')).some((d) => d.kind === 'segment' && d.label === '0.5')).toBe(true);
  expect(of(draw(m, only('ob', 'fvg')), 'rect')).toHaveLength(2);
});

test('sweep markers only on the sweeps layer', () => {
  const m = { ...empty(), liquidity: [pool({ kind: 'PDL', price: 5, status: 'swept', sweptTime: 700 })] };
  expect(of(draw(m, DEFAULT_LAYERS), 'marker')).toEqual([]);
  expect(of(draw(m, only('sweeps')), 'marker')[0]).toMatchObject({ time: 700, text: '$', position: 'below' });
});

test('breakout markers stay on levels', () => {
  const m = { ...empty(), levels: [level({ breakout: { time: 900, dir: 'bull', false: true } })] };
  expect(of(draw(m, only('levels')), 'marker')[0]).toMatchObject({ time: 900, text: '✕' });
});

test('manual fib grid: lines for 0..1, the correction zone and price labels', () => {
  const out = manualFibDrawables({ time: 0, price: 100 }, { time: 1000, price: 200 });
  const lines = of(out, 'segment');
  expect(lines.map((l) => l.label?.split(' ')[0])).toEqual(['0', '0.236', '0.382', '0.5', '0.618', '0.705', '0.786', '1']);
  expect(lines[0].price).toBe(200);
  expect(lines[7].price).toBe(100);
  expect(lines[4].label).toBe('0.618 · 138.2');
  const [zone] = of(out, 'rect');
  expect(zone).toMatchObject({ t1: 0, t2: null, label: 'коррекция' });
  expect(zone.top).toBeCloseTo(161.8, 10);
  expect(zone.bottom).toBeCloseTo(138.2, 10);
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

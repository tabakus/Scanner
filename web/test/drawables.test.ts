import type { BreakSignal, FibGrid, Level, LiquidityPool, Markup, Zone } from '@sm/shared';
import { DEFAULT_LAYERS, LAYERS, hitTest, markupToDrawables, type Drawable, type LayerId } from '../src/chart/drawables.ts';

const CTX = { price: 100, lastTime: 10_000, tfMs: 100 };
const NONE = new Set<LayerId>();

const empty = (): Markup => ({ swings: [], breaks: [], orderBlocks: [], fvgs: [], liquidity: [], levels: [], fib: null });
const level = (over: Partial<Level> = {}): Level => ({
  price: 110, side: 'resistance', touches: 4, strength: 8, firstTime: 0, lastTouchTime: 500, compression: false,
  tags: ['×4'], ...over,
});
const ob = (over: Partial<Zone> = {}): Zone => ({
  kind: 'OB', dir: 'bear', top: 120, bottom: 115, startTime: 1000, status: 'active', ...over,
});
const pool = (over: Partial<LiquidityPool> = {}): LiquidityPool => ({
  kind: 'EQH', price: 105, times: [100, 200], status: 'open', ...over,
});
const fib = (over: Partial<FibGrid> = {}): FibGrid => ({
  from: { time: 0, price: 100 }, to: { time: 5000, price: 200 },
  levels: [0.236, 0.382, 0.5, 0.618, 0.705, 0.786].map((ratio) => ({ ratio, price: 200 - 100 * ratio })),
  ote: [138, 121], equilibrium: 150, correction: { top: 161.8, bottom: 138.2 }, ...over,
});
const draw = (m: Markup, layers: ReadonlySet<LayerId> = NONE, htf?: Markup) => markupToDrawables(m, htf, layers, CTX);
const of = <K extends Drawable['kind']>(d: Drawable[], kind: K) => d.filter((x): x is Extract<Drawable, { kind: K }> => x.kind === kind);

const FIB = new Set<LayerId>(['fib']);

test('Fibonacci, structure break, OB and FVG are toggles; Fibonacci and the break signal are on by default', () => {
  expect(LAYERS.map((l) => l.id)).toEqual(['fib', 'signal', 'ob', 'fvg']);
  expect([...DEFAULT_LAYERS]).toEqual(['fib', 'signal']);
});

const SIGNAL: BreakSignal = {
  dir: 'bull', grade: 'A', status: 'waiting', breakTime: 7000, breakPrice: 17.5,
  sweep: { time: 6000, price: 14.8 }, entry: { kind: 'FVG', top: 18.3, bottom: 17.4, startTime: 7000 },
  stop: 14.6, tp1: 26, tp2: 30, rr1: 2.508, rr2: 3.738, reasons: ['снятие ликвидности', 'импульс 2.4 ATR', 'FVG'],
};

test('structure-break signal: badge, entry zone and short SL/TP lines at the right edge', () => {
  const out = draw({ ...empty(), signal: SIGNAL }, new Set<LayerId>(['signal']));
  expect(of(out, 'marker')).toEqual([expect.objectContaining({ time: 7000, position: 'below', text: '▲ Слом · A' })]);
  const [zone] = of(out, 'rect');
  expect(zone).toMatchObject({ t1: 7000, t2: null, top: 18.3, bottom: 17.4, label: 'вход FVG' });
  expect(zone.tooltip).toContain('снятие ликвидности');
  const lines = of(out, 'segment');
  expect(lines.map((l) => l.label)).toEqual(['SL 14.6', 'TP1 26 · 1:2.5', 'TP2 30 · 1:3.7']);
  expect(lines.every((l) => l.t1 === CTX.lastTime - 12 * CTX.tfMs && l.t2 === null)).toBe(true);
});

test('bearish signal badge points down above the candle', () => {
  const out = draw({ ...empty(), signal: { ...SIGNAL, dir: 'bear', grade: 'B' } }, new Set<LayerId>(['signal']));
  expect(of(out, 'marker')[0]).toMatchObject({ position: 'above', text: '▼ Слом · B' });
});

test('structure-break signal hidden when its toggle is off', () => {
  expect(draw({ ...empty(), signal: SIGNAL }, NONE)).toEqual([]);
});

test('Fibonacci is hidden when its toggle is off', () => {
  const out = draw({ ...empty(), fib: fib() }, NONE);
  expect(out.filter((d) => d.kind === 'arrow' || (d.kind === 'segment' && d.label?.includes(' · ')))).toEqual([]);
  expect(of(out, 'rect')).toEqual([]);
});

test('breakout level line: tags as label, brighter when squeezed', () => {
  const [plain] = of(draw({ ...empty(), levels: [level()] }), 'segment');
  const [squeezed] = of(draw({ ...empty(), levels: [level({ compression: true, tags: ['×4', 'поджатие'] })] }), 'segment');
  expect(plain).toMatchObject({ price: 110, label: '×4', t1: 0, t2: null, color: 'rgba(239,154,154,0.75)' });
  expect(squeezed).toMatchObject({ label: '×4 · поджатие', color: 'rgba(239,154,154,1)' });
});

test('squeeze is a filled triangle from the first touch of the level along the rising lows', () => {
  const l = level({
    price: 110, compression: true, tags: ['×4', 'поджатие'], compressionStart: 6000,
    compressionPoints: [{ time: 7000, price: 104 }, { time: 8000, price: 106 }, { time: 9000, price: 108 }],
  });
  const [wedge] = of(draw({ ...empty(), levels: [l] }), 'polygon');
  expect(wedge.points).toEqual([
    { time: 6000, price: 110 },
    { time: 7000, price: 104 }, { time: 8000, price: 106 }, { time: 9000, price: 108 },
    { time: 10_000, price: 110 },
  ]);
  expect(wedge.edge).toEqual(wedge.points.slice(1));
  expect(wedge.label).toBe('поджатие');
});

test('squeeze wedge projection is capped 20 bars past the last candle', () => {
  const l = level({
    price: 200, compression: true,
    compressionPoints: [{ time: 8000, price: 101 }, { time: 9000, price: 102 }],
  });
  const [wedge] = of(draw({ ...empty(), levels: [l] }), 'polygon');
  expect(wedge.points).toEqual([
    { time: 8000, price: 200 }, { time: 8000, price: 101 }, { time: 9000, price: 102 },
    { time: 12_000, price: 105 }, { time: 12_000, price: 200 },
  ]);
});

test('support squeeze: falling highs over the level', () => {
  const l = level({
    price: 90, side: 'support', compression: true,
    compressionPoints: [{ time: 8000, price: 96 }, { time: 9000, price: 93 }],
  });
  const [wedge] = of(draw({ ...empty(), levels: [l] }), 'polygon');
  expect(wedge.points.at(-1)).toEqual({ time: 10_000, price: 90 });
});

test('fib on the last impulse: 0, 0.382, 0.5, 0.618, 1 with prices, the correction zone and an arrow', () => {
  const out = draw({ ...empty(), fib: fib() }, FIB);
  expect(of(out, 'segment').map((s) => s.label)).toEqual(['0 · 200', '0.382 · 161.8', '0.5 · 150', '0.618 · 138.2', '1 · 100']);
  expect(of(out, 'segment').every((s) => s.labelAt === 'start')).toBe(true);
  expect(of(out, 'rect')[0]).toMatchObject({ t1: 5000, t2: null, top: 161.8, bottom: 138.2 });
  const [arrow] = of(out, 'arrow');
  expect(arrow).toMatchObject({ t1: 5000, p1: 200, t2: 10_500, label: 'коррекция до 138.2' });
  expect(arrow.p2).toBeCloseTo(138.2, 10);
});

test('correction arrow points at the retest level when there is one', () => {
  const [arrow] = of(draw({ ...empty(), fib: fib({ retest: 150 }) }, FIB), 'arrow');
  expect(arrow).toMatchObject({ p2: 150, label: 'коррекция до 150 · ретест' });
});

test('resting liquidity near price: short $$ ticks, skipped where a level already shows it', () => {
  const m = { ...empty(), levels: [level({ price: 107 })], liquidity: [
    pool({ price: 105 }), pool({ price: 107 }), pool({ price: 109 }), pool({ kind: 'EQL', price: 95 }),
    pool({ price: 103, status: 'swept', sweptTime: 900 }),
  ] };
  const ticks = of(draw(m), 'segment').filter((s) => s.label === '$$');
  expect(ticks.map((t) => t.price).sort((a, b) => a - b)).toEqual([95, 105, 109]);
  expect(ticks.every((t) => t.t1 === CTX.lastTime - 15 * CTX.tfMs && t.t2 === null)).toBe(true);
});

test('reversal zones: nearest unbroken HTF order block above and below price', () => {
  const htf = { ...empty(), orderBlocks: [
    ob({ top: 120, bottom: 115 }), ob({ top: 130, bottom: 125, startTime: 2000 }),
    ob({ dir: 'bull', top: 92, bottom: 90, startTime: 3000 }),
  ] };
  const rects = of(draw(empty(), NONE, htf), 'rect');
  expect(rects.map((r) => [r.bottom, r.top, r.label])).toEqual([[115, 120, 'разворот'], [90, 92, 'разворот']]);
});

test('order blocks and FVG only when toggled', () => {
  const m = { ...empty(), orderBlocks: [ob({ top: 50, bottom: 40 })], fvgs: [{ ...ob({ top: 60, bottom: 55 }), kind: 'FVG' as const }] };
  expect(of(draw(m), 'rect').filter((r) => r.label !== 'разворот')).toEqual([]);
  expect(of(draw(m, new Set<LayerId>(['ob', 'fvg'])), 'rect').filter((r) => r.label !== 'разворот')).toHaveLength(2);
});

const RECT: Drawable = { kind: 'rect', t1: 100, t2: 200, top: 10, bottom: 5, color: 'x', tooltip: 'rect' };
const SEG: Drawable = { kind: 'segment', t1: 0, t2: null, price: 20, color: 'x', tooltip: 'seg' };

test('hitTest finds rect under cursor and segment within 4 px', () => {
  expect(hitTest([RECT, SEG], 150, 7, 0.1)).toBe(RECT);
  expect(hitTest([RECT, SEG], 5000, 20.35, 0.1)).toBe(SEG);
  expect(hitTest([RECT, SEG], 5000, 20.45, 0.1)).toBeUndefined();
  expect(hitTest([RECT], 250, 7, 0.1)).toBeUndefined();
});

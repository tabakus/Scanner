import type { BreakoutSetup, FibGrid, Level, LiquidityPool, Markup } from '@sm/shared';
import { DEFAULT_LAYERS, LAYERS, hitTest, levelLabel, markupToDrawables, type Drawable, type LayerId } from '../src/chart/drawables.ts';

const CTX = { price: 100, lastTime: 10_000, tfMs: 100 };
const NONE = new Set<LayerId>();

const empty = (): Markup => ({ swings: [], liquidity: [], levels: [], fib: null, setups: [] });
const level = (over: Partial<Level> = {}): Level => ({
  price: 110, side: 'resistance', touches: 4, nearTouches: 0, falseBreaks: 0, strength: 8, firstTime: 0, lastTouchTime: 500,
  compression: false, kind: 'излом', source: '15m', strong: false, round: false, tags: [], ...over,
});
const pool = (over: Partial<LiquidityPool> = {}): LiquidityPool => ({
  kind: 'EQH', price: 105, times: [100, 200], status: 'open', ...over,
});
const fib = (over: Partial<FibGrid> = {}): FibGrid => ({
  from: { time: 0, price: 100 }, to: { time: 5000, price: 200 },
  levels: [0.236, 0.382, 0.5, 0.618, 0.705, 0.786].map((ratio) => ({ ratio, price: 200 - 100 * ratio })),
  ote: [138, 121], equilibrium: 150, correction: { top: 161.8, bottom: 138.2 }, ...over,
});
const draw = (m: Markup, layers: ReadonlySet<LayerId> = NONE) => markupToDrawables(m, layers, CTX);
const of = <K extends Drawable['kind']>(d: Drawable[], kind: K) => d.filter((x): x is Extract<Drawable, { kind: K }> => x.kind === kind);

const FIB = new Set<LayerId>(['fib']);

test('Fibonacci and breakout setups are toggles, both on by default', () => {
  expect(LAYERS.map((l) => [l.id, l.label])).toEqual([['fib', 'Фибо'], ['breakout', 'Пробой']]);
  expect([...DEFAULT_LAYERS]).toEqual(['fib', 'breakout']);
});

test('Fibonacci is hidden when its toggle is off', () => {
  const out = draw({ ...empty(), fib: fib() }, NONE);
  expect(out.filter((d) => d.kind === 'arrow' || (d.kind === 'segment' && d.label?.includes(' · ')))).toEqual([]);
  expect(of(out, 'rect')).toEqual([]);
});

test('strong level label and width', () => {
  const l = level({ strong: true, source: '1d', touches: 3, falseBreaks: 2, tags: ['D', 'исторический'] });
  expect(levelLabel(l)).toBe('D · излом · ×3 · ЛП 2');
  const [seg] = of(draw({ ...empty(), levels: [l] }), 'segment');
  expect(seg).toMatchObject({ price: 110, label: 'D · излом · ×3 · ЛП 2', width: 2.5, t1: 0, t2: null });
});

test('working level label has no timeframe prefix and is thinner', () => {
  const [seg] = of(draw({ ...empty(), levels: [level({ kind: 'лимитный', touches: 4, falseBreaks: 1 })] }), 'segment');
  expect(seg).toMatchObject({ label: 'лимитный · ×4 · ЛП 1', width: 1.25, color: 'rgba(239,154,154,0.75)' });
});

test('false breaks are omitted from the label when zero; a squeezed level is brighter', () => {
  const [seg] = of(draw({ ...empty(), levels: [level({ compression: true })] }), 'segment');
  expect(seg).toMatchObject({ label: 'излом · ×4', color: 'rgba(239,154,154,1)' });
});

test('tooltip lists kind, source, touches, near touches, false breaks and strength', () => {
  const l = level({ strong: true, source: '4h', touches: 3, nearTouches: 2, falseBreaks: 1, strength: 7.25, tags: ['4h', 'исторический', 'круглый'] });
  const [seg] = of(draw({ ...empty(), levels: [l] }), 'segment');
  for (const part of ['Сильный уровень', 'сопротивление 110', 'излом', 'исторический', 'круглый', 'ТФ 4h', 'касания 3', 'почти 2', 'ложные пробои 1', 'сила 7.3']) {
    expect(seg.tooltip).toContain(part);
  }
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

const RECT: Drawable = { kind: 'rect', t1: 100, t2: 200, top: 10, bottom: 5, color: 'x', tooltip: 'rect' };
const SEG: Drawable = { kind: 'segment', t1: 0, t2: null, price: 20, color: 'x', tooltip: 'seg' };

test('hitTest finds rect under cursor and segment within 4 px', () => {
  expect(hitTest([RECT, SEG], 150, 7, 0.1)).toBe(RECT);
  expect(hitTest([RECT, SEG], 5000, 20.35, 0.1)).toBe(SEG);
  expect(hitTest([RECT, SEG], 5000, 20.45, 0.1)).toBeUndefined();
  expect(hitTest([RECT], 250, 7, 0.1)).toBeUndefined();
});

const SETUP: BreakoutSetup = {
  dir: 'up', status: 'waiting', level: 100, levelKind: 'излом', strong: true, time: 7000, entry: 100.2, stop: 99.2,
  take: 103.2, risk: 1, technicalStop: false, reasons: ['поджатие (треугольник)', 'подход малыми барами'],
};
const BREAKOUT = new Set<LayerId>(['breakout']);

test('waiting setup: marker, entry, stop and take lines with labels', () => {
  const out = draw({ ...empty(), setups: [SETUP] }, BREAKOUT);
  expect(of(out, 'marker')).toEqual([expect.objectContaining({ time: 7000, position: 'below', text: 'Пробой ↑' })]);
  const lines = of(out, 'segment');
  expect(lines.map((l) => [l.price, l.label])).toEqual([[100.2, 'вход 100.2 · 1:3'], [99.2, 'SL 99.2'], [103.2, 'TP 103.2']]);
  expect(lines.every((l) => l.t1 === 7000 && l.t2 === null)).toBe(true);
  expect(lines[0].tooltip).toContain('поджатие (треугольник)');
});

test('triggered and down setups', () => {
  const out = draw({ ...empty(), setups: [{ ...SETUP, dir: 'down', status: 'triggered', entry: 99.8 }] }, BREAKOUT);
  expect(of(out, 'marker')[0]).toMatchObject({ position: 'above', text: 'Пробой ↓' });
  expect(of(out, 'segment')[0].label).toBe('сработал · вход 99.8 · 1:3');
});

test('setups are hidden when their toggle is off', () => {
  expect(draw({ ...empty(), setups: [SETUP] }, NONE)).toEqual([]);
});

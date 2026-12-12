import { expect, test } from 'vitest';
import { combine, WEIGHTS } from '../../src/ta/combine.ts';
import { analyzeAll } from '../../src/ta/index.ts';
import type { ModuleView, Zone } from '../../src/ta/types.ts';
import { fromCloses, input, line } from './helpers.ts';

const m = (id: string, bias: number, zones: Zone[] = [], extra: Partial<ModuleView> = {}): ModuleView => ({
  id, name: id, bias, confidence: Math.abs(bias), zones, notes: [], ...extra,
});
const z = (from: number, to: number, weight = 0.5, label = 'z'): Zone => ({ kind: 'level', from, to, weight, label });
const at = { close: 100, atr: 1 };

test('the lean follows the weighted formula of the spec', () => {
  const mods = [m('structure', 0.8), m('trend', 0.5), m('waves', -0.4)];
  const w = WEIGHTS;
  const score = (0.8 * 0.8 * w.structure! + 0.5 * 0.5 * w.trend! - 0.4 * 0.4 * w.waves!) / (w.structure! + w.trend! + w.waves!);
  const p = combine(mods, at);
  expect(p.bias).toBeCloseTo(score, 9);
  expect(p.label).toBe('вверх');
  expect(p.percent).toBe(Math.round(50 + 50 * score));
});

test('a small score is no lean and has no main scenario', () => {
  const p = combine([m('trend', 0.2, [z(105, 106)]), m('structure', -0.2, [z(94, 95)])], at);
  expect(p.label).toBe('нет перевеса');
  expect(p.main).toBeNull();
  expect(p.percent).toBe(50);
});

test('overlapping zones merge and name their sources', () => {
  const p = combine([m('structure', 0.9, [z(104, 105, 0.5, 'уровень')]), m('fib', 0.5, [z(104.8, 105.4, 0.6, 'Фибо 0,618')])], at);
  const top = p.zones.filter((x) => x.side === 'above');
  expect(top).toHaveLength(1);
  expect(top[0]!.label).toBe('уровень + Фибо 0,618');
  expect(top[0]!.strength).toBeCloseTo(1.1, 9);
});

test('only the two strongest zones on a side stay', () => {
  const zs = [z(102, 102.1, 0.2), z(104, 104.1, 0.9), z(106, 106.1, 0.3), z(108, 108.1, 0.8), z(110, 110.1, 0.1)];
  const p = combine([m('levels', 0.9, zs), m('structure', 0.9)], at);
  expect(p.zones.filter((x) => x.side === 'above').map((x) => x.from)).toEqual([104, 108]);
});

test('with every zone below, an up lean has no alternative but keeps its target empty', () => {
  const p = combine([m('structure', 0.9, [z(95, 96, 0.8)]), m('trend', 0.9)], at);
  expect(p.label).toBe('вверх');
  expect(p.main).toBeNull();
  expect(p.alt).toEqual({ to: 96 });
});

test('invalidation is the nearer of the opposite zone far edge and the structure swing', () => {
  const near = combine([m('structure', 0.9, [z(95, 96, 0.8)], { invalidation: 97 }), m('trend', 0.9, [z(105, 106)])], at);
  expect(near.invalidation).toBe(97);
  expect(near.main).toEqual({ to: 105 });
  const zoneFirst = combine([m('structure', 0.9, [z(98, 99, 0.8)], { invalidation: 94 }), m('trend', 0.9)], at);
  expect(zoneFirst.invalidation).toBe(98);
});

test('too few candles give no picture', () => {
  const p = analyzeAll(input(fromCloses(line(100, 110, 30))));
  expect(p.label).toBe('нет перевеса');
  expect(p.zones).toEqual([]);
  expect(p.note).toContain('мало свечей');
});

test('a real-looking series gives a finite picture with at most four zones', () => {
  const closes = Array.from({ length: 400 }, (_, i) => 100 + 10 * Math.sin(i / 15) + i * 0.05);
  const p = analyzeAll(input(fromCloses(closes)));
  expect(p.zones.length).toBeLessThanOrEqual(4);
  expect(Number.isFinite(p.bias)).toBe(true);
  for (const x of p.zones) expect(Number.isFinite(x.from) && Number.isFinite(x.to)).toBe(true);
  expect(p.modules).toHaveLength(Object.keys(WEIGHTS).length);
});

test('a chain of touching zones does not grow into one giant zone', () => {
  const chain = Array.from({ length: 12 }, (_, i) => z(101 + i * 0.5, 101.4 + i * 0.5, 0.3));
  const p = combine([m('levels', 0.9, chain), m('structure', 0.9)], at);
  for (const x of p.zones) expect(x.to - x.from).toBeLessThanOrEqual(1.5 + 1e-9);
});

test('a zone the price is inside is not a target, and far zones are ignored', () => {
  const p = combine([m('levels', 0.9, [z(99.5, 100.5, 1), z(130, 131, 1), z(103, 104, 0.2)]), m('structure', 0.9)], at);
  expect(p.zones.map((x) => x.from)).toEqual([103]);
});

test('a very wide zone is cut to its part nearest the price', () => {
  const p = combine([m('fib', 0.9, [z(102, 110, 0.7)]), m('structure', 0.9)], at);
  expect(p.zones[0]!.from).toBe(102);
  expect(p.zones[0]!.to).toBeCloseTo(103.5, 9);
});

test('strength words follow the percent: under 56 weak, 56–59 medium, 60 and up strong', () => {
  // One module: the score equals its bias, the percent is 50 + 50 × score.
  const word = (bias: number) => combine([m('structure', bias, [], { confidence: 1 })], at);
  expect([word(0.1), word(0.12), word(0.18), word(0.2), word(-0.3)].map((p) => `${p.percent} ${p.strength}`)).toEqual([
    '55 слабый', '56 средний', '59 средний', '60 сильный', '65 сильный',
  ]);
});

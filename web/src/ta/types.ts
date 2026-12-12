import type { Candle, Derivatives } from '@sm/shared';

export type { Derivatives };

export type ZoneKind = 'level' | 'history' | 'value' | 'poc' | 'void' | 'liquidity' | 'ob' | 'fvg' | 'fib' | 'round';

/** A price band a module thinks matters; from <= to. */
export interface Zone {
  kind: ZoneKind;
  from: number;
  to: number;
  /** 0..1 */
  weight: number;
  label: string;
}

/** What one analyst module says about the chart. */
export interface ModuleView {
  id: string;
  name: string;
  /** -1 (down) .. 1 (up) */
  bias: number;
  /** 0..1 */
  confidence: number;
  zones: Zone[];
  /** A price beyond which this module's view breaks (e.g. the protected swing). */
  invalidation?: number;
  /** 1–2 short reasons in Russian. */
  notes: string[];
}

export interface TaInput {
  /** Closed candles of the chart timeframe, oldest first. */
  candles: Candle[];
  /** Closed candles of the higher timeframe. */
  higher: Candle[];
  derivatives: Derivatives | null;
}

export interface MergedZone {
  from: number;
  to: number;
  side: 'above' | 'below';
  strength: number;
  label: string;
}

/** The combined picture drawn on the chart. */
export interface Picture {
  bias: number;
  percent: number;
  label: 'вверх' | 'вниз' | 'нет перевеса';
  strength: 'слабый' | 'средний' | 'сильный';
  zones: MergedZone[];
  main: { to: number } | null;
  alt: { to: number } | null;
  invalidation: number | null;
  modules: ModuleView[];
  /** Why there is no picture, e.g. too few candles. */
  note?: string;
}

/** A module that has nothing to say. */
export function silent(id: string, name: string, note?: string): ModuleView {
  return { id, name, bias: 0, confidence: 0, zones: [], notes: note ? [note] : [] };
}

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

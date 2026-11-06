import type { GerchikOpts } from './gerchik/findLevels.ts';
import type { SqueezeOpts } from './squeeze.ts';

export interface AnalysisSettings {
  atrPeriod: number;
  swingExternal: number;
  swingInternal: number;
  breakBy: 'close' | 'wick';
  eqTolAtr: number;
  /** Levels by the book; `tolPct` is the default touch tolerance (the chart may pass its own). */
  gerchik: GerchikOpts;
  squeeze: SqueezeOpts;
  /** Default calculated stop of breakout setups, percent of the price (the chart may pass its own). */
  setupStopPct: number;
  /** Swing size used to spot squeezes (finer than the internal structure so triangles show sooner). */
  squeezeSwingN: number;
  /** Expected pullback zone as retracement ratios of the impulse. */
  fibCorrection: [number, number];
  /** The auto Fibonacci is drawn on the latest impulse at least this many ATR tall. */
  fibMinImpulseAtr: number;
  fibRatios: number[];
  fibOte: [number, number];
}

export const DEFAULT_ANALYSIS: AnalysisSettings = {
  atrPeriod: 14,
  swingExternal: 10,
  swingInternal: 3,
  breakBy: 'close',
  eqTolAtr: 0.1,
  gerchik: { tolPct: 0.05, fractalN: 2, breakAwayAtr: 1.5, paranormalAtr: 2, nearMult: 3, atrPeriod: 14 },
  squeeze: { bars: 60, minSwings: 2, distAtr: 1.5, recentBars: 20, minTouches: 3 },
  setupStopPct: 0.2,
  squeezeSwingN: 2,
  fibCorrection: [0.382, 0.618],
  fibMinImpulseAtr: 3,
  fibRatios: [0.236, 0.382, 0.5, 0.618, 0.705, 0.786],
  fibOte: [0.62, 0.79],
};

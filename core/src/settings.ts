import type { BreakoutLevelOpts } from './breakoutLevels.ts';
import type { BreakSignalOpts } from './structureBreak.ts';

export interface AnalysisSettings {
  atrPeriod: number;
  swingExternal: number;
  swingInternal: number;
  breakBy: 'close' | 'wick';
  obZone: 'wick' | 'body';
  obMaxPerSide: number;
  fvgMinAtr: number;
  eqTolAtr: number;
  levels: {
    lookback: number;
    tolAtr: number;
    minTouches: number;
    compressionSwings: number;
    compressionAtrBars: number;
    compressionDistAtr: number;
    breakoutAtr: number;
    breakoutRvol: number;
    rvolPeriod: number;
    falseBreakBars: number;
  };
  breakoutLevels: BreakoutLevelOpts;
  breakSignal: BreakSignalOpts;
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
  obZone: 'wick',
  obMaxPerSide: 5,
  fvgMinAtr: 0.1,
  eqTolAtr: 0.1,
  levels: {
    lookback: 300,
    tolAtr: 0.25,
    minTouches: 3,
    compressionSwings: 3,
    compressionAtrBars: 20,
    compressionDistAtr: 1,
    breakoutAtr: 0.1,
    breakoutRvol: 2,
    rvolPeriod: 20,
    falseBreakBars: 3,
  },
  breakoutLevels: {
    lookback: 300, tolAtr: 0.25, minTouches: 3,
    squeezeBars: 60, squeezeMinSwings: 2, squeezeDistAtr: 1.5, squeezeTolAtr: 0.3, squeezeRecentBars: 20, squeezeMinTouches: 3,
    maxDistAtr: 4, maxPerSide: 2, minScore: 5, breakoutAtr: 0.1, boostAtr: 0.5,
  },
  breakSignal: {
    swingN: 3, sweepLookback: 100, displacementBodyAtr: 1.2, volumeRatio: 1.5,
    stopBufferAtr: 0.2, minRR: 2, maxAgeBars: 20, entryMinFvgAtr: 0.1,
  },
  squeezeSwingN: 2,
  fibCorrection: [0.382, 0.618],
  fibMinImpulseAtr: 3,
  fibRatios: [0.236, 0.382, 0.5, 0.618, 0.705, 0.786],
  fibOte: [0.62, 0.79],
};

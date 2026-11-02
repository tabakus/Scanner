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
  keyLevels: { mergeAtr: number; maxPerSide: number; strongOnly: boolean };
  /** Expected pullback zone as retracement ratios of the impulse. */
  fibCorrection: [number, number];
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
  keyLevels: { mergeAtr: 0.5, maxPerSide: 2, strongOnly: true },
  fibCorrection: [0.382, 0.618],
  fibRatios: [0.236, 0.382, 0.5, 0.618, 0.705, 0.786],
  fibOte: [0.62, 0.79],
};

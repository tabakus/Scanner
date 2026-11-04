import { tfToMs, type Candle, type Markup, type SwingPoint, type Timeframe } from '@sm/shared';
import { atr } from './atr.ts';
import { buildFib, findRetest } from './fib.ts';
import { findBreakoutLevels } from './breakoutLevels.ts';
import { periodExtremes } from './keyLevels.ts';
import { findLevels } from './levels.ts';
import { findLiquidity } from './liquidity.ts';
import { DEFAULT_ANALYSIS, type AnalysisSettings } from './settings.ts';
import { detectStructure } from './structure.ts';
import { findSwings, type IndexedSwing } from './swings.ts';

/** Extra data for key levels: daily candles (previous day/week/month extremes) and the higher timeframe. */
export interface AnalysisContext {
  daily?: readonly Candle[];
  htf?: { candles: readonly Candle[]; tf: Timeframe };
}

/** Chart markup from closed candles only (the forming candle is ignored): breakout levels, squeezes, liquidity, Fibonacci. */
export function analyze(
  candles: readonly Candle[],
  tf: Timeframe,
  s: AnalysisSettings = DEFAULT_ANALYSIS,
  ctx: AnalysisContext = {},
): Markup {
  const closed = candles.filter((c) => c.closed);
  const atrValues = atr(closed, s.atrPeriod);
  const extSwings = findSwings(closed, s.swingExternal, 'external');
  const intSwings = findSwings(closed, s.swingInternal, 'internal');
  // External structure only anchors the Fibonacci impulse; it is not part of the markup.
  const ext = detectStructure(closed, extSwings, s.swingExternal, { breakBy: s.breakBy });
  const liquidity = findLiquidity(closed, [...intSwings, ...extSwings], atrValues, { eqTolAtr: s.eqTolAtr, tfMs: tfToMs(tf) });

  const levels = findBreakoutLevels(closed, atrValues, intSwings, s.breakoutLevels, {
    pools: liquidity,
    extremes: periodExtremes(ctx.daily ?? []),
    htfLevels: ctx.htf ? htfClusters(ctx.htf.candles, s) : [],
  }, findSwings(closed, s.squeezeSwingN, 'internal'));
  const atrNow = atrValues[atrValues.length - 1];
  const minImpulse = Number.isFinite(atrNow) ? s.fibMinImpulseAtr * atrNow : 0;
  const fib = buildFib(closed, ext.breaks, s.fibRatios, s.fibOte, s.fibCorrection, minImpulse);
  // Retest target: any tested level the impulse broke through (breakout levels are unbroken by definition).
  const retest = fib ? findRetest(fib, findLevels(closed, intSwings, atrValues, s.levels)) : undefined;
  if (fib && retest !== undefined) fib.retest = retest;

  return {
    swings: [...extSwings, ...intSwings].sort((a, b) => a.time - b.time).map(stripSwing),
    liquidity,
    levels,
    fib,
  };
}

/** Multi-touch levels from the higher timeframe's external swings. */
function htfClusters(candles: readonly Candle[], s: AnalysisSettings) {
  const closed = candles.filter((c) => c.closed);
  return findLevels(closed, findSwings(closed, s.swingExternal, 'external'), atr(closed, s.atrPeriod), s.levels);
}

function stripSwing({ index: _index, ...s }: IndexedSwing): SwingPoint {
  return s;
}

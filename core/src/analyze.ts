import { tfToMs, type Candle, type Markup, type StructureBreak, type SwingPoint, type Timeframe } from '@sm/shared';
import { atr } from './atr.ts';
import { buildFib, findRetest } from './fib.ts';
import { findFvgs } from './fvg.ts';
import { findBreakoutLevels } from './breakoutLevels.ts';
import { periodExtremes } from './keyLevels.ts';
import { findLevels } from './levels.ts';
import { findLiquidity } from './liquidity.ts';
import { findOrderBlocks } from './orderBlocks.ts';
import { DEFAULT_ANALYSIS, type AnalysisSettings } from './settings.ts';
import { detectStructure, type IndexedBreak } from './structure.ts';
import { findBreakSignal } from './structureBreak.ts';
import { findSwings, type IndexedSwing } from './swings.ts';

/** Extra data for key levels: daily candles (previous day/week/month extremes) and the higher timeframe. */
export interface AnalysisContext {
  daily?: readonly Candle[];
  htf?: { candles: readonly Candle[]; tf: Timeframe };
}

/** Full chart markup from closed candles only; the forming candle is ignored. */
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
  const ext = detectStructure(closed, extSwings, s.swingExternal, { breakBy: s.breakBy });
  const int = detectStructure(closed, intSwings, s.swingInternal, { breakBy: s.breakBy });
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

  const signal = findBreakSignal(closed, atrValues, intSwings, { ...s.breakSignal, swingN: s.swingInternal }, {
    ...(ctx.htf ? htfContext(ctx.htf.candles, s) : {}),
    pools: liquidity,
  });

  return {
    swings: [...extSwings, ...intSwings].sort((a, b) => a.time - b.time).map(stripSwing),
    breaks: [...ext.breaks, ...int.breaks].sort((a, b) => a.breakTime - b.breakTime).map(stripBreak),
    orderBlocks: findOrderBlocks(closed, [...ext.breaks, ...int.breaks], { zone: s.obZone, maxPerSide: s.obMaxPerSide }),
    fvgs: findFvgs(closed, atrValues, { minAtr: s.fvgMinAtr }),
    liquidity,
    levels,
    fib,
    signal,
  };
}

/** Higher-timeframe trend (external structure) and its order blocks / FVGs for the structure-break signal. */
function htfContext(candles: readonly Candle[], s: AnalysisSettings) {
  const closed = candles.filter((c) => c.closed);
  const atrValues = atr(closed, s.atrPeriod);
  const swings = findSwings(closed, s.swingExternal, 'external');
  const { breaks, trend } = detectStructure(closed, swings, s.swingExternal, { breakBy: s.breakBy });
  return {
    htfTrend: trend,
    htfZones: [
      ...findOrderBlocks(closed, breaks, { zone: s.obZone, maxPerSide: s.obMaxPerSide }),
      ...findFvgs(closed, atrValues, { minAtr: s.fvgMinAtr }),
    ],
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

function stripBreak({ swingIndex: _s, breakIndex: _b, ...b }: IndexedBreak): StructureBreak {
  return b;
}

import { tfToMs, type Candle, type Markup, type SwingPoint, type Timeframe } from '@sm/shared';
import { atr } from './atr.ts';
import { buildFib, findRetest } from './fib.ts';
import { findBreakoutSetups } from './gerchik/breakoutSetup.ts';
import { findGerchikLevels } from './gerchik/findLevels.ts';
import { mergeStrong, selectLevels } from './gerchik/selectLevels.ts';
import { findLiquidity } from './liquidity.ts';
import { DEFAULT_ANALYSIS, type AnalysisSettings } from './settings.ts';
import { applySqueezes } from './squeeze.ts';
import { detectStructure } from './structure.ts';
import { findSwings, type IndexedSwing } from './swings.ts';

/** Higher-timeframe candles for the strong levels, and the touch tolerance (percent of the price). */
export interface AnalysisContext {
  daily?: readonly Candle[];
  h4?: readonly Candle[];
  tolPct?: number;
  /** Calculated stop of breakout setups, percent of the level price. */
  stopPct?: number;
}

/**
 * Chart markup from closed candles only (the forming candle is ignored): levels by the book (strong ones from
 * 1d/4h, working ones from this timeframe), squeezes into them, liquidity and the last impulse's Fibonacci.
 */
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

  const tolPct = ctx.tolPct ?? s.gerchik.tolPct;
  const opts = { ...s.gerchik, tolPct };
  const levelsOf = (c: readonly Candle[] | undefined, src: Timeframe) => findGerchikLevels((c ?? []).filter((x) => x.closed), src, opts).live;
  const working = findGerchikLevels(closed, tf, opts);
  const strong = tf === '1d' ? [] : tf === '4h' ? levelsOf(ctx.daily, '1d') : mergeStrong(levelsOf(ctx.daily, '1d'), levelsOf(ctx.h4, '4h'), tolPct);
  const last = closed[closed.length - 1];
  const atrNow = atrValues[atrValues.length - 1];
  const selected = last ? selectLevels(last.close, atrNow, strong, working.live, tolPct) : [];
  const levels = applySqueezes(closed, atrValues, findSwings(closed, s.squeezeSwingN, 'internal'), selected, s.squeeze, tolPct);

  const minImpulse = Number.isFinite(atrNow) ? s.fibMinImpulseAtr * atrNow : 0;
  const fib = buildFib(closed, ext.breaks, s.fibRatios, s.fibOte, s.fibCorrection, minImpulse);
  // Retest target: a level this impulse broke through.
  const retest = fib ? findRetest(fib, working.brokenPrices) : undefined;
  if (fib && retest !== undefined) fib.retest = retest;

  return {
    swings: [...extSwings, ...intSwings].sort((a, b) => a.time - b.time).map(stripSwing),
    liquidity,
    levels,
    fib,
    setups: findBreakoutSetups(closed, levels, working.broken, {
      stopPct: ctx.stopPct ?? s.setupStopPct, tolPct, daily: ctx.daily, atrPeriod: s.atrPeriod,
    }),
  };
}

function stripSwing({ index: _index, ...s }: IndexedSwing): SwingPoint {
  return s;
}

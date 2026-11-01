import { tfToMs, type Candle, type Markup, type StructureBreak, type SwingPoint, type Timeframe } from '@sm/shared';
import { atr } from './atr.ts';
import { buildFib } from './fib.ts';
import { findFvgs } from './fvg.ts';
import { findLevels } from './levels.ts';
import { findLiquidity } from './liquidity.ts';
import { findOrderBlocks } from './orderBlocks.ts';
import { DEFAULT_ANALYSIS, type AnalysisSettings } from './settings.ts';
import { detectStructure, type IndexedBreak } from './structure.ts';
import { findSwings, type IndexedSwing } from './swings.ts';

/** Full chart markup from closed candles only; the forming candle is ignored. */
export function analyze(candles: readonly Candle[], tf: Timeframe, s: AnalysisSettings = DEFAULT_ANALYSIS): Markup {
  const closed = candles.filter((c) => c.closed);
  const atrValues = atr(closed, s.atrPeriod);
  const extSwings = findSwings(closed, s.swingExternal, 'external');
  const intSwings = findSwings(closed, s.swingInternal, 'internal');
  const ext = detectStructure(closed, extSwings, s.swingExternal, { breakBy: s.breakBy });
  const int = detectStructure(closed, intSwings, s.swingInternal, { breakBy: s.breakBy });

  return {
    swings: [...extSwings, ...intSwings].sort((a, b) => a.time - b.time).map(stripSwing),
    breaks: [...ext.breaks, ...int.breaks].sort((a, b) => a.breakTime - b.breakTime).map(stripBreak),
    orderBlocks: findOrderBlocks(closed, [...ext.breaks, ...int.breaks], { zone: s.obZone, maxPerSide: s.obMaxPerSide }),
    fvgs: findFvgs(closed, atrValues, { minAtr: s.fvgMinAtr }),
    liquidity: findLiquidity(closed, [...intSwings, ...extSwings], atrValues, { eqTolAtr: s.eqTolAtr, tfMs: tfToMs(tf) }),
    levels: findLevels(closed, intSwings, atrValues, s.levels),
    fib: buildFib(closed, ext.breaks, s.fibRatios, s.fibOte),
  };
}

function stripSwing({ index: _index, ...s }: IndexedSwing): SwingPoint {
  return s;
}

function stripBreak({ swingIndex: _s, breakIndex: _b, ...b }: IndexedBreak): StructureBreak {
  return b;
}

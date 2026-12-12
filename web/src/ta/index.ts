import { combine } from './combine.ts';
import { atr } from './swings.ts';
import type { ModuleView, Picture, TaInput } from './types.ts';
import { analyze as trend } from './trend.ts';
import { analyze as structure } from './structure.ts';
import { analyze as levels } from './levels.ts';
import { analyze as profile } from './profile.ts';
import { analyze as liquidity } from './liquidity.ts';
import { analyze as orderblocks } from './orderblocks.ts';
import { analyze as divergence } from './divergence.ts';
import { analyze as fib } from './fib.ts';
import { analyze as waves } from './waves.ts';
import { analyze as volume } from './volume.ts';
import { analyze as derivatives } from './derivatives.ts';

export type { Picture, MergedZone, ModuleView } from './types.ts';

const MODULES = [structure, trend, levels, liquidity, profile, orderblocks, divergence, fib, volume, derivatives, waves];
export const MIN_CANDLES = 60;

/** Runs every analyst module on the chart and folds their views into one picture. */
export function analyzeAll(input: TaInput): Picture {
  const c = input.candles;
  if (c.length < MIN_CANDLES) {
    return {
      bias: 0, percent: 50, label: 'нет перевеса', strength: 'слабый', zones: [], main: null, alt: null, invalidation: null,
      modules: [], note: `мало свечей для анализа (нужно от ${MIN_CANDLES})`,
    };
  }
  const modules: ModuleView[] = MODULES.map((f) => f(input));
  const a = atr(c).at(-1)!;
  return combine(modules, { close: c.at(-1)!.close, atr: a > 0 ? a : Math.abs(c.at(-1)!.close) * 1e-3 });
}

import type { Timeframe } from '@sm/shared';

/** The timeframe whose levels and trend back the chart timeframe. */
export const HIGHER: Record<Timeframe, Timeframe> = { '1m': '15m', '5m': '1h', '7m': '1h', '15m': '4h', '1h': '4h', '4h': '1d', '1d': '1w', '1w': '1w' };

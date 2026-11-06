/** Chart markup produced by `core.analyze()`. Times are candle open times in ms. */
import type { Timeframe } from './timeframe.ts';

export type Dir = 'bull' | 'bear';
export type Scope = 'external' | 'internal';

export interface SwingPoint {
  time: number;
  price: number;
  kind: 'high' | 'low';
  scope: Scope;
}

/** BOS / CHoCH of the swing structure: used inside core to anchor the Fibonacci impulse, not drawn. */
export interface StructureBreak {
  type: 'BOS' | 'CHoCH';
  dir: Dir;
  scope: Scope;
  price: number;
  swingTime: number;
  breakTime: number;
}

export interface LiquidityPool {
  kind: 'EQH' | 'EQL' | 'PDH' | 'PDL' | 'PWH' | 'PWL';
  price: number;
  times: number[];
  status: 'open' | 'swept' | 'broken';
  sweptTime?: number;
}

/** Price level kinds from the book, strongest first. */
export type LevelKind = 'излом' | 'исторический' | 'зеркальный' | 'лимитный' | 'паранормальный';

export interface Level {
  price: number;
  side: 'resistance' | 'support';
  touches: number;
  /** 0–10 by the book's strength signs. */
  strength: number;
  firstTime: number;
  lastTouchTime: number;
  compression: boolean;
  /** Swing points of the squeeze (rising lows under resistance / falling highs over support). */
  compressionPoints?: { time: number; price: number }[];
  /** Time of the first touch of the level in the squeeze (where the triangle starts). */
  compressionStart?: number;
  /** Kind by the book (the strongest of the kinds found at this price; the others are in `tags`). */
  kind: LevelKind;
  /** Timeframe the level was found on. */
  source: Timeframe;
  /** Found on 1d/4h and shown on a lower chart. */
  strong: boolean;
  falseBreaks: number;
  nearTouches: number;
  round: boolean;
  /** Other kinds at this price, 'круглый', and for strong levels the source prefix first ('D' / '4h'). */
  tags: string[];
}

export interface FibGrid {
  from: { time: number; price: number };
  to: { time: number; price: number };
  levels: { ratio: number; price: number }[];
  /** Prices of the OTE zone bounds (0.62 and 0.79 retracement). */
  ote: [number, number];
  equilibrium: number;
  /** Expected pullback zone for a breakout trade: 0.382–0.618 of the impulse. */
  correction: { top: number; bottom: number };
  /** Price of a key level broken by this impulse that lies in the pullback range: the retest target. */
  retest?: number;
}

export interface Markup {
  swings: SwingPoint[];
  liquidity: LiquidityPool[];
  levels: Level[];
  fib: FibGrid | null;
  /** Breakout setups by the book (at most one per direction). */
  setups: BreakoutSetup[];
}

/** A breakout of a level being prepared by the book: the trade plan (analysis, not advice). */
export interface BreakoutSetup {
  dir: 'up' | 'down';
  /** waiting: entry not reached yet; triggered: price went through the entry, stop and take not hit yet. */
  status: 'waiting' | 'triggered';
  level: number;
  levelKind: LevelKind;
  strong: boolean;
  /** Open time of the bar where the setup came together. */
  time: number;
  entry: number;
  stop: number;
  take: number;
  risk: number;
  technicalStop: boolean;
  /** Conditions met and supporting signs, for the tooltip. */
  reasons: string[];
}

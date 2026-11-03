/** Chart markup produced by `core.analyze()`. Times are candle open times in ms. */

export type Dir = 'bull' | 'bear';
export type Scope = 'external' | 'internal';

export interface SwingPoint {
  time: number;
  price: number;
  kind: 'high' | 'low';
  scope: Scope;
}

export interface StructureBreak {
  type: 'BOS' | 'CHoCH';
  dir: Dir;
  scope: Scope;
  price: number;
  swingTime: number;
  breakTime: number;
}

export interface Zone {
  kind: 'OB' | 'FVG';
  dir: Dir;
  top: number;
  bottom: number;
  startTime: number;
  status: 'active' | 'tested' | 'broken' | 'filled';
  endTime?: number;
}

export interface LiquidityPool {
  kind: 'EQH' | 'EQL' | 'PDH' | 'PDL' | 'PWH' | 'PWL';
  price: number;
  times: number[];
  status: 'open' | 'swept' | 'broken';
  sweptTime?: number;
}

export interface Level {
  price: number;
  side: 'resistance' | 'support';
  touches: number;
  strength: number;
  firstTime: number;
  lastTouchTime: number;
  compression: boolean;
  /** Swing points of the squeeze (rising lows under resistance / falling highs over support). */
  compressionPoints?: { time: number; price: number }[];
  /** Time of the first touch of the level in the squeeze (where the triangle starts). */
  compressionStart?: number;
  breakout?: { time: number; dir: Dir; false: boolean };
  /** What makes this a key level, strongest first: 'PDH', 'PWL', 'PMH', 'Max', 'EQH', '×4', 'HTF ×3'… */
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
  breaks: StructureBreak[];
  orderBlocks: Zone[];
  fvgs: Zone[];
  liquidity: LiquidityPool[];
  levels: Level[];
  fib: FibGrid | null;
  /** The latest structure-break setup, if one is live. */
  signal?: BreakSignal | null;
}

/** A change-of-character setup ready to trade (see core/structureBreak.ts). */
export interface BreakSignal {
  dir: Dir;
  /** A: the new direction agrees with the higher timeframe trend; B: against it. */
  grade: 'A' | 'B';
  /** waiting: the pullback into the entry zone has not come yet; active: price is in the zone. */
  status: 'waiting' | 'active';
  breakTime: number;
  /** The internal swing that was closed through. */
  breakPrice: number;
  /** The extreme that took the liquidity. */
  sweep: { time: number; price: number };
  entry: { kind: 'FVG' | 'OB'; top: number; bottom: number; startTime: number };
  stop: number;
  tp1: number;
  tp2: number;
  /** Reward-to-risk from the middle of the entry zone. */
  rr1: number;
  rr2: number;
  /** Conditions that came together, for the tooltip. */
  reasons: string[];
}

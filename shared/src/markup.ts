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
}

export interface Markup {
  swings: SwingPoint[];
  breaks: StructureBreak[];
  orderBlocks: Zone[];
  fvgs: Zone[];
  liquidity: LiquidityPool[];
  levels: Level[];
  fib: FibGrid | null;
}

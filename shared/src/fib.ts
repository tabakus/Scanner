/** Fibonacci retracement helpers shared by the auto grid (core) and the manual grid (web). */

export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.705, 0.786] as const;

/** Expected pullback after a breakout impulse, as retracement ratios. */
export const FIB_CORRECTION: [number, number] = [0.382, 0.618];

/** Price retraced by `ratio` from the end of the move (`to`) back toward its start (`from`). */
export function retracement(from: number, to: number, ratio: number): number {
  return to - (to - from) * ratio;
}

/** The expected pullback zone of a move from `from` to `to`. */
export function correctionZone(from: number, to: number, ratios: [number, number] = FIB_CORRECTION) {
  const a = retracement(from, to, ratios[0]);
  const b = retracement(from, to, ratios[1]);
  return { top: Math.max(a, b), bottom: Math.min(a, b) };
}

import type { Candle } from '@sm/shared';

/**
 * NEXUS v2 (port of the user's TradingView indicator): reversals on any timeframe, windows set in hours.
 * 1) Grid: pump/dump over 24h → grid entry with adds, grid stop and trailing activation.
 * 2) Capitulation: after a dump a limit 25% under the signal close for 24h, target +9%, stop −15%.
 * 3) Waves v2: five waves down → wave 1 up above wave 4 → ABC → long on the break of B, stop under C, target 3R.
 */

export interface Nexus2Params {
  pumpPct: number;
  dumpPct: number;
  winH: number;
  adds: number[];
  stopPct: number;
  trailAct: number;
  holdH: number;
  capPct: number;
  capWait: number;
  capTP: number;
  capSL: number;
  zz: number;
  wRR: number;
  fEma: boolean;
  fVol: boolean;
  fFast: boolean;
  fRetr: boolean;
  /** Only the last this many signals of each kind are drawn. */
  maxDraw: number;
}

export const DEFAULTS2: Nexus2Params = {
  pumpPct: 25, dumpPct: 19.23, winH: 24, adds: [5, 12, 22, 35, 55], stopPct: 60, trailAct: 2, holdH: 12,
  capPct: 25, capWait: 24, capTP: 9, capSL: 15,
  zz: 6, wRR: 3, fEma: true, fVol: true, fFast: false, fRetr: false, maxDraw: 60,
};

const H = 3_600_000;

/** Bars of the chart timeframe in `h` hours (2–5000). */
export function hb(h: number, tfMs: number): number {
  return Math.max(2, Math.min(5000, Math.round((h * H) / tfMs)));
}

export interface Point {
  index: number;
  price: number;
}

export interface Nexus2Result {
  grids: { index: number; short: boolean; price: number; to: number; move: number; adds: number[]; stop: number; trail: number }[];
  limits: { from: number; to: number; price: number }[];
  entries: { index: number; price: number; tp: number; sl: number; to: number }[];
  waves: {
    index: number;
    /** Pivots 0, 1, 2, 3, 4, 5, (1), A, B. */
    pivots: Point[];
    c: Point;
    b: { from: number; price: number };
    stop: number;
    target: number;
    to: number;
    retr: number;
  }[];
}

export function computeNexus2(c: readonly Candle[], tfMs: number, p: Nexus2Params = DEFAULTS2): Nexus2Result {
  const W = hb(p.winH, tfMs);
  const HOLD = hb(p.holdH, tfMs);
  const CAPW = hb(p.capWait, tfMs);
  const E50 = Math.max(2, Math.min(5000, Math.round((1200 * H) / tfMs)));
  const W120 = hb(120, tfMs);
  const alpha = 2 / (E50 + 1);
  const res: Nexus2Result = { grids: [], limits: [], entries: [], waves: [] };

  let ema = NaN;
  let cumV = 0;
  let capLvl: number | null = null;
  let capEnd = 0;
  // Zigzag.
  let hiP = NaN, hiI = 0, hiV = 0, loP = NaN, loI = 0, loV = 0, tr = 0;
  const piv: { t: 1 | -1; p: number; i: number; v: number }[] = [];
  // Armed wave setup.
  let armed = false;
  let aB = 0, aL5 = 0, aH6 = 0, aC = 0, aEnd = 0, aI6 = 0, aCi = 0, aVol = false, aFast = false;
  let aPiv: Point[] = [];

  for (let i = 0; i < c.length; i++) {
    const b = c[i]!;
    cumV += b.volume;
    ema = Number.isNaN(ema) ? b.close : alpha * b.close + (1 - alpha) * ema;

    // 1) Grid and 2) capitulation.
    if (i >= W) {
      let hiW = -Infinity;
      let loW = Infinity;
      for (let k = i - W; k < i; k++) {
        hiW = Math.max(hiW, c[k]!.high);
        loW = Math.min(loW, c[k]!.low);
      }
      const rise = (Math.max(hiW, b.high) / loW - 1) * 100;
      const fall = (1 - Math.min(loW, b.low) / hiW) * 100;
      const sigS = b.high >= hiW && b.close < b.open && rise >= p.pumpPct;
      const sigL = b.low <= loW && b.close > b.open && fall >= p.dumpPct;
      for (const short of [true, false]) {
        if (short ? !sigS : !sigL) continue;
        const sg = short ? 1 : -1;
        const e0 = b.close;
        res.grids.push({
          index: i, short, price: e0, to: i + HOLD, move: short ? rise : fall,
          adds: p.adds.map((a) => e0 * (1 + (sg * a) / 100)),
          stop: e0 * (1 + (sg * p.stopPct) / 100),
          trail: e0 * (1 - (sg * p.trailAct) / 100),
        });
      }
      if (sigL) {
        capLvl = b.close * (1 - p.capPct / 100);
        capEnd = i + CAPW;
        res.limits.push({ from: i, to: capEnd, price: capLvl });
      }
    }
    if (capLvl !== null && i <= capEnd && b.low <= capLvl) {
      const e = Math.min(b.open, capLvl);
      res.entries.push({ index: i, price: e, tp: e * (1 + p.capTP / 100), sl: e * (1 - p.capSL / 100), to: i + CAPW });
      capLvl = null;
    }
    if (i > capEnd) capLvl = null;

    // 3) Waves: percent zigzag with the running volume at each pivot.
    if (Number.isNaN(hiP)) {
      hiP = b.high; loP = b.low; hiI = loI = i; hiV = loV = cumV;
    }
    if (b.high > hiP) { hiP = b.high; hiI = i; hiV = cumV; }
    if (b.low < loP) { loP = b.low; loI = i; loV = cumV; }
    let newH = false;
    if (tr >= 0 && b.low <= hiP * (1 - p.zz / 100)) {
      piv.push({ t: 1, p: hiP, i: hiI, v: hiV });
      tr = -1; loP = b.low; loI = i; loV = cumV;
      newH = true;
    } else if (tr <= 0 && b.high >= loP * (1 + p.zz / 100)) {
      piv.push({ t: -1, p: loP, i: loI, v: loV });
      tr = 1; hiP = b.high; hiI = i; hiV = cumV;
    }
    if (piv.length > 12) piv.shift();

    if (newH && piv.length >= 9) {
      const last = piv.slice(-9);
      if (last.every((x, k) => x.t === (k % 2 === 0 ? 1 : -1))) {
        const [H0, L1, H2, L3, H4, L5, H6, L7, H8] = last.map((x) => x.p) as [number, number, number, number, number, number, number, number, number];
        const w1 = H0 - L1, w3 = H2 - L3, w5 = H4 - L5;
        const five = H2 < H0 && H4 < L1 && L3 < L1 && L5 < L3 && w1 > 0 && w5 > 0 && w3 >= Math.min(w1, w5);
        const rev = H6 > H4 && H8 < H6 && L7 > L5;
        if (five && rev) {
          const [p4, p5, p6] = [last[4]!, last[5]!, last[6]!];
          const v5 = (p5.v - p4.v) / Math.max(1, p5.i - p4.i);
          const v1 = (p6.v - p5.v) / Math.max(1, p6.i - p5.i);
          armed = true;
          aPiv = last.map((x) => ({ index: x.i, price: x.p }));
          aCi = i;
          aB = H8; aL5 = L5; aH6 = H6; aC = b.low; aEnd = i + W120; aI6 = p6.i;
          aVol = v1 > v5;
          aFast = (H6 - L5) / Math.max(1, p6.i - p5.i) > (H4 - L5) / Math.max(1, p5.i - p4.i);
        }
      }
    }
    if (armed) {
      if (b.low < aC) aCi = i;
      aC = Math.min(aC, b.low);
      if (aC <= aL5 || i > aEnd) armed = false;
    }
    if (armed && b.close > aB) {
      const retr = (aH6 - aC) / (aH6 - aL5);
      const stop = aC * 0.997;
      const risk = b.close - stop;
      let pass = retr >= 0.382 && retr <= (p.fRetr ? 0.618 : 0.886) && risk > 0 && risk / b.close >= 0.005 && risk / b.close <= 0.15;
      pass = pass && (!p.fEma || b.close < ema) && (!p.fVol || aVol) && (!p.fFast || aFast);
      if (pass) {
        res.waves.push({
          index: i, pivots: aPiv, c: { index: aCi, price: aC }, b: { from: aI6, price: aB },
          stop, target: b.close + p.wRR * risk, to: i + W120, retr,
        });
      }
      armed = false;
    }
  }
  const tail = <T>(xs: T[]) => xs.slice(-p.maxDraw);
  return { grids: tail(res.grids), limits: tail(res.limits), entries: tail(res.entries), waves: tail(res.waves) };
}

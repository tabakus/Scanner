// Engine shared by backtest.mts and monitor.mts. Two algorithms (see portfolio() at the bottom):
//   'base' - "strong coins vs weak coins" (cross-sectional momentum), described below
//   'own'  - half of the capital in the same scheme but with strength measured per unit of risk (price change divided by
//            the coin's 30-day volatility), half in the daily trend engine: Donchian 20/10 (exit channel set by ex20) long + short and Donchian 55/20
//            long only over all liquid coins, weights inverse to volatility. The two halves are weakly correlated.
//
// Strategy 'base'
//   universe : the TOP most liquid Binance USDT-M perpetuals by mean daily quote volume of the last 30 days
//              (at least 60 days of history and >= MINVOL a day)
//   strength : price change over each LOOK period (default 14, 30 and 90 days)
//   portfolio: long the K strongest, short the K weakest, equal weights; one portfolio per LOOK, then averaged
//   rebalance: every EVERY days; the portfolio is split into EVERY parts with different rebalance days (so the result does
//              not depend on the weekday), i.e. a part of it is reviewed every day
//   no stops or takes: a coin leaves the portfolio when it leaves the top / bottom K
// Execution model
//   signal from data through the close of day t-1, trade at the open of day t (00:00 UTC), return of day t = open(t) -> open(t+1)
//   cost COST on every change of position (fee + slippage), real funding on the held position
//   the whole portfolio is scaled to VOL yearly volatility by its own trailing 60-day volatility, gross exposure <= MAXLEV
import { readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR = dirname(fileURLToPath(import.meta.url));
// Data source: EXCHANGE=binance (default) or EXCHANGE=bingx. Each exchange has its own daily bundle.
// BingX: prices, candles and funding come from BingX, but which coins are liquid (the top-30 of part A and the liquid set of the
// trend part) is judged by Binance volumes (VOLSRC=binance, the default): BingX volume leaders differ from the market's and made
// part A much weaker (2024–26 Sharpe 0.77 vs 1.64 with Binance volumes, same BingX prices). Coins without Binance volume are
// never selected. VOLSRC=bingx uses BingX's own volumes: the 140 coins with the largest 30-day volume, at least $1M a day.
export const EXCHANGE = (process.env.EXCHANGE ?? 'binance') as 'binance' | 'bingx';
export const VOLSRC = (EXCHANGE === 'bingx' ? process.env.VOLSRC ?? 'binance' : 'own') as 'binance' | 'bingx' | 'own';
export const bundlePath = (ex: 'binance' | 'bingx') => join(DIR, 'data', ex === 'bingx' ? 'daily-bingx.json.gz' : 'daily.json.gz');
export const BUNDLE = bundlePath(EXCHANGE);
let volCache: { mtime: number; m: Map<string, Map<number, number>> } | null = null;
/** Binance daily quote volumes by symbol and day (re-read when the Binance bundle file changes). */
export function binanceVolumes(): Map<string, Map<number, number>> {
  const f = bundlePath('binance'), mtime = statSync(f).mtimeMs; if (volCache?.mtime === mtime) return volCache.m;
  const b: Bundle = JSON.parse(gunzipSync(readFileSync(f)).toString('utf8')), m = new Map<string, Map<number, number>>();
  for (const c of b.coins) m.set(c.s, new Map(c.d.map((d, j) => [d, c.v[j]]))); volCache = { mtime, m }; return m;
}
export const DAY = 86_400_000;
export const D0 = Math.floor(Date.UTC(2020, 0, 1) / DAY); // first day of the grid
export type Coin = { s: string; delisted: number; d: number[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; f: number[] };
export type Bundle = { version: number; built: string; source: string; coins: Coin[] };
export type Algo = 'base' | 'own';
export type Params = { top: number; k: number; looks: number[]; every: number; cost: number; vol: number; maxLev: number; minVol: number; liqTop?: number; score?: 'raw' | 'risk'; ex20?: number; carry?: number; carryK?: number; carryLook?: number; carryTop?: number };
// ex20: exit channel of the D20 trend part (default 10 days; A1 change no. 4 uses 5).
// carry: share of the funding-carry part (default 0 = off; A1 change no. 5 uses 0.2): short the carryK (5) coins of the top carryTop (30)
//   with the highest mean funding over carryLook (7) days ending the day before yesterday (yesterday's funding is not loaded yet at the 00:00 rebalance).
export const DEFAULTS: Params = { top: 30, k: 5, looks: [14, 30, 90], every: 7, cost: 0.001, vol: 0.2, maxLev: 2, ...(VOLSRC === 'bingx' ? { minVol: 1e6, liqTop: 140 } : { minVol: 20e6 }) };
export type Data = { syms: string[]; nd: number; O: Float64Array[]; H: Float64Array[]; L: Float64Array[]; C: Float64Array[]; V: Float64Array[]; F: Float64Array[]; ORET: Float64Array[]; top: (n: number, minVol: number) => Uint8Array[]; vol30: () => Float64Array[] };

export const dayStr = (i: number) => new Date((D0 + i) * DAY).toISOString().slice(0, 10);
export const dayIdx = (s: string) => Math.floor(Date.parse(s + 'T00:00:00Z') / DAY) - D0;
export const readBundle = (): Bundle => JSON.parse(gunzipSync(readFileSync(BUNDLE)).toString('utf8'));

/** Daily grid from 2020-01-01 to the last day in the bundle, plus `extra` empty days at the end (for "today"). */
export function buildData(b: Bundle, extra = 0): Data {
  let last = 0; for (const c of b.coins) last = Math.max(last, c.d[c.d.length - 1]);
  const nd = last - D0 + 1 + extra, syms: string[] = [], O: Float64Array[] = [], H: Float64Array[] = [], L: Float64Array[] = [], C: Float64Array[] = [], V: Float64Array[] = [], F: Float64Array[] = [], ORET: Float64Array[] = [];
  const vm = VOLSRC === 'binance' ? binanceVolumes() : null;   // BingX prices, Binance volumes
  for (const c of b.coins) {
    const bv = vm ? vm.get(c.s) : undefined;
    const o = new Float64Array(nd).fill(NaN), hi = new Float64Array(nd).fill(NaN), lo = new Float64Array(nd).fill(NaN), cl = new Float64Array(nd).fill(NaN), v = new Float64Array(nd).fill(NaN), f = new Float64Array(nd);
    for (let j = 0; j < c.d.length; j++) { const i = c.d[j] - D0; if (i < 0 || i >= nd) continue; o[i] = c.o[j]; hi[i] = c.h[j]; lo[i] = c.l[j]; cl[i] = c.c[j]; v[i] = vm ? bv?.get(c.d[j]) ?? NaN : c.v[j]; f[i] = c.f[j] ?? 0; }
    const r = new Float64Array(nd).fill(NaN); for (let i = 0; i + 1 < nd; i++) if (o[i] > 0 && o[i + 1] > 0) r[i] = Math.min(1.5, Math.max(-0.6, o[i + 1] / o[i] - 1));
    syms.push(c.s); O.push(o); H.push(hi); L.push(lo); C.push(cl); V.push(v); F.push(f); ORET.push(r);
  }
  const n = syms.length, cache = new Map<string, Uint8Array[]>();
  // liquidity known at the open of day t: 30-day mean volume and age through day t-1
  const top = (N: number, minVol: number) => {
    const key = `${N}|${minVol}`; if (cache.has(key)) return cache.get(key)!;
    const v30 = syms.map(() => new Float64Array(nd).fill(NaN));
    for (let s = 0; s < n; s++) { let sum = 0, cnt = 0, age = 0; const v = V[s], c = C[s];
      for (let i = 0; i < nd; i++) { if (c[i] === c[i]) age++; if (v[i] === v[i]) { sum += v[i]; cnt++; } if (i >= 30 && V[s][i - 30] === V[s][i - 30]) { sum -= V[s][i - 30]; cnt--; }
        if (cnt === 30 && age >= 60 && sum / 30 >= minVol) v30[s][i] = sum / 30; } }
    const out = syms.map(() => new Uint8Array(nd));
    for (let t = 1; t < nd; t++) { const ids: number[] = []; for (let s = 0; s < n; s++) if (v30[s][t - 1] === v30[s][t - 1]) ids.push(s); ids.sort((a, z) => v30[z][t - 1] - v30[a][t - 1]); for (let r = 0; r < Math.min(N, ids.length); r++) out[ids[r]][t] = 1; }
    cache.set(key, out); return out;
  };
  // 30-day volatility of daily close-to-close returns, known at the open of day t (uses returns of days t-30 .. t-1)
  let v30c: Float64Array[] | null = null;
  const vol30 = () => {
    if (v30c) return v30c;
    v30c = syms.map((_, s) => { const c = C[s], r = new Float64Array(nd).fill(NaN), out = new Float64Array(nd).fill(NaN);
      for (let i = 1; i < nd; i++) if (c[i] > 0 && c[i - 1] > 0) r[i] = Math.min(1.5, Math.max(-0.6, c[i] / c[i - 1] - 1));
      for (let t = 30; t < nd; t++) { let m = 0, ok = true; for (let i = t - 30; i < t; i++) { if (r[i] !== r[i]) { ok = false; break; } m += r[i]; } if (!ok) continue; m /= 30; let q = 0; for (let i = t - 30; i < t; i++) q += (r[i] - m) ** 2; out[t] = Math.sqrt(q / 29); }
      return out; });
    return v30c;
  };
  return { syms, nd, O, H, L, C, V, F, ORET, top, vol30 };
}

/** Target weights per coin and day (before volatility scaling): mean over LOOK periods and EVERY rebalance phases. */
export function weights(d: Data, p: Params): Float64Array[] {
  const n = d.syms.length, uni = d.top(p.top, p.minVol), W = d.syms.map(() => new Float64Array(d.nd)), parts = p.looks.length * p.every, risk = p.score === 'risk' ? d.vol30() : null;
  for (const look of p.looks) for (let ph = 0; ph < p.every; ph++) {
    let cur: [number, number][] = [];
    for (let t = 0; t < d.nd; t++) {
      if (t % p.every === ph) {
        cur = []; const cand: [number, number][] = []; let cnt = 0;
        for (let s = 0; s < n; s++) if (uni[s][t]) { cnt++; const a = d.C[s][t - 1], b = d.C[s][t - 1 - look]; if (a === a && b === b && b > 0) { let sc = a / b - 1; if (risk) { const v = risk[s][t]; if (!(v > 0)) continue; sc /= v * Math.sqrt(look); } cand.push([s, sc]); } }
        if (cnt >= 3 * p.k && cand.length >= 2 * p.k) { cand.sort((x, y) => y[1] - x[1]); for (let i = 0; i < p.k; i++) { cur.push([cand[i][0], 1 / p.k]); cur.push([cand[cand.length - 1 - i][0], -1 / p.k]); } }
      }
      for (const [s, w] of cur) W[s][t] += w / parts;
    }
  }
  return W;
}

export type Sim = { r: Float64Array; k: Float64Array; raw: Float64Array; pos: Float64Array; gross: Float64Array };
/** Daily returns of the portfolio after costs and funding, scaled to the volatility target. `live` keeps the last (price-less) row. */
export function simulate(d: Data, W: Float64Array[], p: Params, live = false): Sim {
  const n = d.syms.length, nd = d.nd, raw = new Float64Array(nd), ret = new Float64Array(nd), lev = new Float64Array(nd), pos = new Float64Array(nd), w = W.map((x) => Float64Array.from(x));
  for (let s = 0; s < n; s++) for (let t = 0; t < nd; t++) if (w[s][t] !== 0 && !(d.C[s][t] === d.C[s][t] && d.O[s][t] === d.O[s][t]) && !(live && t === nd - 1)) w[s][t] = 0;
  for (let t = 0; t < nd; t++) { let g = 0, turn = 0, l = 0, np = 0;
    for (let s = 0; s < n; s++) { const x = w[s][t], x0 = t ? w[s][t - 1] : 0; if (x !== 0) { l += Math.abs(x); np++; const r = d.ORET[s][t]; if (r === r) g += x * r; g -= x * d.F[s][t]; } if (x !== x0) turn += Math.abs(x - x0); }
    ret[t] = g; raw[t] = g - turn * p.cost; lev[t] = l; pos[t] = np; }
  const k = new Float64Array(nd);
  for (let t = 60; t < nd; t++) { let m = 0; for (let i = t - 60; i < t; i++) m += raw[i]; m /= 60; let v = 0; for (let i = t - 60; i < t; i++) v += (raw[i] - m) ** 2; const rv = Math.sqrt(v / 59) * Math.sqrt(365);
    k[t] = rv > 0 && lev[t] > 0 ? Math.min(Math.min(p.vol / rv, 10), p.maxLev / lev[t]) : 0; }
  const r = new Float64Array(nd);
  for (let t = 0; t < nd; t++) { let turn = 0; const k0 = t ? k[t - 1] : 0; for (let s = 0; s < n; s++) { const a = w[s][t] * k[t], b = t ? w[s][t - 1] * k0 : 0; if (a !== b) turn += Math.abs(a - b); } r[t] = k[t] * ret[t] - turn * p.cost; }
  return { r, k, raw, pos, gross: lev };
}

export type Stat = { days: number; sharpe: number; cagr: number; dd: number; ret: number; months: number; monthsUp: number; worstMonth: number; bestMonth: number };
export function stats(r: Float64Array, from: number, to: number): Stat {
  let n = 0, s = 0, eq = 1, pk = 1, dd = 0; const m = new Map<string, number>();
  for (let t = Math.max(0, from); t <= Math.min(to, r.length - 1); t++) { n++; s += r[t]; eq *= 1 + r[t]; pk = Math.max(pk, eq); dd = Math.max(dd, 1 - eq / pk); const key = dayStr(t).slice(0, 7); m.set(key, (m.get(key) ?? 1) * (1 + r[t])); }
  const mean = s / n; let v = 0; for (let t = Math.max(0, from); t <= Math.min(to, r.length - 1); t++) v += (r[t] - mean) ** 2; const sd = Math.sqrt(v / Math.max(1, n - 1));
  const mm = [...m.values()].map((x) => x - 1);
  return { days: n, sharpe: sd > 0 ? (mean / sd) * Math.sqrt(365) : 0, cagr: eq ** (365 / n) - 1, dd, ret: eq - 1, months: mm.length, monthsUp: mm.filter((x) => x > 0).length, worstMonth: Math.min(...mm), bestMonth: Math.max(...mm) };
}
export const pct = (x: number, d = 0) => `${x >= 0 ? '+' : '−'}${Math.abs(100 * x).toFixed(d)}%`;

/** Daily trend engine: Donchian breakout positions (decided on the close of day t-1), weights inverse to 30-day volatility over all liquid coins. */
export function trendWeights(d: Data, p: Params, nIn: number, nOut: number, short: boolean): Float64Array[] {
  const n = d.syms.length, liq = d.top(p.liqTop ?? 1e9, p.minVol), vol = d.vol30(), W = d.syms.map(() => new Float64Array(d.nd)), sum = new Float64Array(d.nd);
  for (let s = 0; s < n; s++) {
    const H = d.H[s], L = d.L[s], C = d.C[s]; let pos = 0;
    for (let t = 0; t < d.nd; t++) {
      // the position decided on the close of day t-1 is what we hold on day t
      if (pos !== 0 && liq[s][t] && vol[s][t] > 0) { W[s][t] = pos / vol[s][t]; sum[t] += Math.abs(W[s][t]); }
      const c = C[t]; if (!(c === c) || t < nIn) continue;
      let hi = -Infinity, lo = Infinity, xl = Infinity, xh = -Infinity, ok = true;
      for (let i = t - nIn; i < t; i++) { if (!(H[i] === H[i])) { ok = false; break; } if (H[i] > hi) hi = H[i]; if (L[i] < lo) lo = L[i]; }
      for (let i = t - nOut; i < t; i++) { if (L[i] < xl) xl = L[i]; if (H[i] > xh) xh = H[i]; }
      if (pos === 1 && c < xl) pos = 0; else if (pos === -1 && c > xh) pos = 0;
      if (pos === 0 && ok) { if (c > hi) pos = 1; else if (short && c < lo) pos = -1; }
    }
  }
  for (let s = 0; s < n; s++) for (let t = 0; t < d.nd; t++) if (sum[t] > 0) W[s][t] /= sum[t];
  return W;
}

/** Funding carry, short only: each day short the K most liquid-universe coins with the highest mean funding over `look` days
 *  ending on day t-2 (funding of day t-1 is filled only after the 00:00 rebalance in the live monitor). Equal weights, sum 1. */
export function carryWeights(d: Data, p: Params, K: number, look: number, top: number): Float64Array[] {
  const uni = d.top(top, p.minVol), W = d.syms.map(() => new Float64Array(d.nd));
  for (let t = look + 2; t < d.nd; t++) {
    const c: [number, number][] = [];
    for (let s = 0; s < d.syms.length; s++) if (uni[s][t]) { let m = 0; for (let k = t - 1 - look; k < t - 1; k++) m += d.F[s][k]; c.push([s, m / look]); }
    if (c.length < 3 * K) continue; c.sort((a, b) => b[1] - a[1]);
    for (let i = 0; i < K; i++) W[c[i][0]][t] = -1 / K;
  }
  return W;
}

export type Portfolio = { r: Float64Array; parts: { name: string; r: Float64Array }[]; weightsAt: (t: number) => Map<string, number>; scaleAt: (t: number) => number };
/** Runs an algorithm and returns its daily returns plus the account weights (after all scaling) for any day. */
export function portfolio(d: Data, p: Params, algo: Algo, live = false): Portfolio {
  if (algo === 'base') {
    const W = weights(d, { ...p, score: 'raw' }), s = simulate(d, W, p, live);
    return { r: s.r, parts: [{ name: 'Сильные против слабых', r: s.r }], scaleAt: (t) => s.k[t], weightsAt: (t) => { const m = new Map<string, number>(); d.syms.forEach((x, i) => { const w = W[i][t] * s.k[t]; if (Math.abs(w) > 1e-9) m.set(x, w); }); return m; } };
  }
  const WA = weights(d, { ...p, score: 'risk' }), sA = simulate(d, WA, p, live), W20 = trendWeights(d, p, 20, p.ex20 ?? 10, true), s20 = simulate(d, W20, p, live), W55 = trendWeights(d, p, 55, 20, false), s55 = simulate(d, W55, p, live);
  const nd = d.nd, m = new Float64Array(nd), rt = new Float64Array(nd), scale = new Float64Array(nd).fill(1), r = new Float64Array(nd);
  const cs = p.carry ?? 0, WC = cs > 0 ? carryWeights(d, p, p.carryK ?? 5, p.carryLook ?? 7, p.carryTop ?? 30) : null, sC = WC ? simulate(d, WC, p, live) : null;
  for (let t = 0; t < nd; t++) { rt[t] = 0.5 * s20.r[t] + 0.5 * s55.r[t]; m[t] = 0.5 * sA.r[t] + 0.5 * rt[t]; if (sC) m[t] = (1 - cs) * m[t] + cs * sC.r[t]; }
  for (let t = 60; t < nd; t++) { let a = 0; for (let i = t - 60; i < t; i++) a += m[i]; a /= 60; let v = 0; for (let i = t - 60; i < t; i++) v += (m[i] - a) ** 2; const rv = Math.sqrt(v / 59) * Math.sqrt(365); if (rv > 0) scale[t] = Math.min(p.vol / rv, 3); }
  for (let t = 0; t < nd; t++) r[t] = m[t] * scale[t];
  const parts = [{ name: 'A. Сила на единицу риска', r: sA.r }, { name: 'B. Дневной тренд D20 + D55', r: rt }]; if (sC) parts.push({ name: 'C. Фандинг-керри (шорт)', r: sC.r });
  return { r, parts, scaleAt: (t) => scale[t],
    weightsAt: (t) => { const out = new Map<string, number>(); d.syms.forEach((x, i) => { let w = 0.5 * sA.k[t] * WA[i][t] + 0.25 * s20.k[t] * W20[i][t] + 0.25 * s55.k[t] * W55[i][t]; if (sC) w = (1 - cs) * w + cs * sC.k[t] * WC![i][t]; w *= scale[t]; if (Math.abs(w) > 1e-9) out.set(x, w); }); return out; } };
}

export type AccountRun = { r: Float64Array; held: Float64Array; gross: Float64Array; turn: Float64Array; fund: Float64Array; fees: Float64Array };
/** A dollar account that follows the target weights the way the paper monitor does: one rebalance at the open of each day, trades
 *  smaller than minTrade are skipped (a position whose target is 0 is always closed), cost on every trade, real funding.
 *  allowed(i, t) limits the coins that may be held on day t. fixed: positions are sized on the deposit, not on the grown account
 *  (profit withdrawn), so a small account stays small for the whole history. Daily arrays: return, positions held, gross exposure, turnover, funding and
 *  fees as fractions of the account at the start of the day. */
export function simulateAccount(d: Data, target: (t: number) => Map<string, number>, o: { deposit: number; minTrade: number; cost: number; from: number; to: number; allowed?: (i: number, t: number) => boolean; fixed?: boolean }): AccountRun {
  const nd = d.nd, idx = new Map(d.syms.map((s, i) => [s, i])), pos = new Map<number, number>();
  const run: AccountRun = { r: new Float64Array(nd), held: new Float64Array(nd), gross: new Float64Array(nd), turn: new Float64Array(nd), fund: new Float64Array(nd), fees: new Float64Array(nd) };
  let eq = o.deposit;
  for (let t = o.from; t <= o.to; t++) {
    const e0 = o.fixed ? o.deposit : eq, want = new Map<number, number>();
    for (const [s, w] of target(t)) { const i = idx.get(s); if (i === undefined || !(d.O[i][t] > 0) || (o.allowed && !o.allowed(i, t))) continue; want.set(i, w * e0); }
    let turn = 0, fee = 0;
    for (const i of new Set([...pos.keys(), ...want.keys()])) {
      const cur = pos.get(i) ?? 0, w = want.get(i) ?? 0, diff = w - cur;
      if (!(d.O[i][t] > 0)) { pos.delete(i); continue; }                       // no market any more: closed at the last price
      if (Math.abs(diff) < o.minTrade && !(w === 0 && cur !== 0)) continue;
      turn += Math.abs(diff); fee += Math.abs(diff) * o.cost; if (w === 0) pos.delete(i); else pos.set(i, w);
    }
    let pnl = -fee, fund = 0, gross = 0;
    for (const [i, v] of pos) { gross += Math.abs(v); const f = -v * d.F[i][t]; fund += f; const rr = d.ORET[i][t]; if (rr === rr) { pnl += v * rr; pos.set(i, v * (1 + rr)); } }
    pnl += fund; eq += pnl;
    run.r[t] = pnl / e0; run.held[t] = pos.size; run.gross[t] = gross / e0; run.turn[t] = turn / e0; run.fund[t] = fund / e0; run.fees[t] = fee / e0;
    if (!(eq > 0)) break;
  }
  return run;
}

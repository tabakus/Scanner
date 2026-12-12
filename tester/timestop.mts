// Experiment (A1 change no. 3, docs/a1/2026-11-17-pravki-strategii.md): a time stop for positions that do not make money.
// Does not change the engine or the monitor. Run from the project root:
//   EXCHANGE=bingx npx tsx tester/timestop.mts        (or without EXCHANGE for Binance data)
// The account follows A1 the same way as simulateAccount() in engine.mts (one rebalance at the open of each day, cost on every
// trade, real funding), plus the stop:
//   a position is "opened" when it goes from 0 to non-zero (or flips side); its result = price P&L + funding since then, fees not counted;
//   mode "once":  on the open of day N after opening, the position is closed if its result is <= 0;
//   mode "daily": on every open from day N on, the position is closed whenever its result is <= 0;
//   after a stop the coin is not reopened on the same side until the target leaves that side (weight goes to 0 or flips);
//   the freed money stays in cash (the other weights are not increased).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULTS, DIR, EXCHANGE, buildData, dayIdx, dayStr, pct, portfolio, readBundle, simulateAccount, stats, type Data, type Stat } from './engine.mts';

type Stop = { days: number; mode: 'once' | 'daily' } | null;
type Run = { r: Float64Array; turn: number; fees: number; fund: number; stops: number; opened: number; holdDays: number; closedWin: number; closedN: number };

function account(d: Data, target: (t: number) => Map<string, number>, o: { deposit: number; minTrade: number; cost: number; from: number; to: number; allowed?: (i: number, t: number) => boolean; fixed?: boolean }, stop: Stop): Run {
  const idx = new Map(d.syms.map((s, i) => [s, i])), pos = new Map<number, number>();
  const info = new Map<number, { t0: number; res: number }>(), block = new Map<number, number>();   // block: coin -> side that is blocked after a stop
  const r = new Float64Array(d.nd); let eq = o.deposit, turn = 0, fees = 0, fund = 0, stops = 0, opened = 0, hold = 0, closedN = 0, closedWin = 0;
  const close = (i: number, t: number) => { const x = info.get(i); if (x) { hold += t - x.t0; closedN++; if (x.res > 0) closedWin++; } info.delete(i); };
  for (let t = o.from; t <= o.to; t++) {
    const e0 = o.fixed ? o.deposit : eq, want = new Map<number, number>();
    for (const [s, w] of target(t)) { const i = idx.get(s); if (i === undefined || !(d.O[i][t] > 0) || (o.allowed && !o.allowed(i, t))) continue; want.set(i, w * e0); }
    // release blocks whose signal has left the blocked side
    for (const [i, side] of block) { const w = want.get(i) ?? 0; if (Math.sign(w) !== side) block.delete(i); }
    // time stop, decided on the open of day t with the result known up to this open
    if (stop) for (const [i, x] of info) {
      const age = t - x.t0, due = stop.mode === 'once' ? age === stop.days : age >= stop.days;
      if (due && x.res <= 0 && pos.has(i)) { const side = Math.sign(pos.get(i)!); block.set(i, side); stops++; if (Math.sign(want.get(i) ?? 0) === side) want.delete(i); }
    }
    for (const [i, side] of block) if (Math.sign(want.get(i) ?? 0) === side) want.delete(i);
    let tr = 0, fee = 0;
    for (const i of new Set([...pos.keys(), ...want.keys()])) {
      const cur = pos.get(i) ?? 0, w = want.get(i) ?? 0, diff = w - cur;
      if (!(d.O[i][t] > 0)) { pos.delete(i); close(i, t); continue; }
      if (Math.abs(diff) < o.minTrade && !(w === 0 && cur !== 0)) continue;
      tr += Math.abs(diff); fee += Math.abs(diff) * o.cost;
      if (w === 0) { pos.delete(i); close(i, t); continue; }
      if (cur === 0 || Math.sign(w) !== Math.sign(cur)) { if (cur !== 0) close(i, t); info.set(i, { t0: t, res: 0 }); opened++; }
      pos.set(i, w);
    }
    let pnl = -fee, f = 0;
    for (const [i, v] of pos) { const fi = -v * d.F[i][t], rr = d.ORET[i][t], pp = rr === rr ? v * rr : 0; f += fi; pnl += pp; const x = info.get(i); if (x) x.res += pp + fi; if (rr === rr) pos.set(i, v * (1 + rr)); }
    pnl += f; eq += pnl; r[t] = pnl / e0; turn += tr / e0; fees += fee / e0; fund += f / e0;
    if (!(eq > 0)) break;
  }
  const yrs = (o.to - o.from + 1) / 365;
  return { r, turn: turn / yrs, fees: fees / yrs, fund: fund / yrs, stops, opened, holdDays: closedN ? hold / closedN : 0, closedWin, closedN };
}

const bundle = readBundle(), d = buildData(bundle), last = d.nd - 2, P = DEFAULTS;
const FROM = EXCHANGE === 'bingx' ? '2021-10-01' : '2020-07-01', SPLIT = '2024-01-01', a0 = dayIdx(FROM), sp = dayIdx(SPLIT);
const pf = portfolio(d, P, 'own'), tgt = (t: number) => pf.weightsAt(t);
// coins available on BingX from their launch date (as in backtest.mts); coins already gone from Binance are kept
const bxFile = join(DIR, 'data', 'bingx.json'), BX = existsSync(bxFile) ? JSON.parse(readFileSync(bxFile, 'utf8')) as { launch: Record<string, number> } : null;
const lastAlive = new Set(d.syms.filter((_, i) => d.C[i][last] === d.C[i][last])), D0i = -dayIdx('1970-01-01');
const onBingx = BX ? (i: number, t: number) => { const l = BX.launch[d.syms[i]]; return l !== undefined ? D0i + t >= l : !lastAlive.has(d.syms[i]); } : undefined;

const setups = [
  { name: 'без минимума сделки (как бэктест)', o: { deposit: 1e9, minTrade: 0, cost: P.cost, from: a0, to: last } },
  { name: '$1000, сделка от $5, монеты BingX (монитор)', o: { deposit: 1000, minTrade: 5, cost: P.cost, from: a0, to: last, allowed: onBingx, fixed: true } },
];
const stopsList: Stop[] = [null, ...[3, 5, 7, 10, 15, 20].flatMap((n) => [{ days: n, mode: 'once' as const }, { days: n, mode: 'daily' as const }])];
const sname = (s: Stop) => (s ? `стоп ${String(s.days).padStart(2)} дн., ${s.mode === 'once' ? 'один раз  ' : 'каждый день'}` : 'текущая A1 (без стопа)     ');
const fmt = (s: Stat) => `${s.sharpe.toFixed(2).padStart(5)}  ${pct(s.cagr).padStart(5)}  ${(100 * s.dd).toFixed(0).padStart(2)}%`;

console.log(`A1, стоп по времени. Данные ${EXCHANGE === 'bingx' ? 'BingX' : 'Binance'}: ${dayStr(a0)} .. ${dayStr(last)}, основной период до ${dayStr(sp - 1)}, проверочный с ${SPLIT}. Издержки ${(100 * P.cost).toFixed(2)}%.`);
for (const su of setups) {
  // sanity check: without a stop the result must match the engine's simulateAccount
  const ref = simulateAccount(d, tgt, su.o), mine = account(d, tgt, su.o, null); let diff = 0; for (let t = a0; t <= last; t++) diff = Math.max(diff, Math.abs(ref.r[t] - mine.r[t]));
  console.log(`\n${su.name}  (сверка с движком без стопа: макс. расхождение ${diff.toExponential(1)})`);
  console.log(`  ${'вариант'.padEnd(27)} | основной: Шарп  в год  просадка | проверочный: Шарп  в год  просадка | весь: Шарп | стопов  позиций  держится, дн.  прибыльных  оборот  издержки  фандинг`);
  for (const s of stopsList) {
    const x = account(d, tgt, su.o, s), A = stats(x.r, a0, sp - 1), B = stats(x.r, sp, last), ALL = stats(x.r, a0, last);
    console.log(`  ${sname(s)} | ${fmt(A).padStart(26)} | ${fmt(B).padStart(29)} | ${ALL.sharpe.toFixed(2).padStart(10)} | ${String(x.stops).padStart(6)}  ${String(x.opened).padStart(7)}  ${x.holdDays.toFixed(1).padStart(13)}  ${(x.closedN ? (100 * x.closedWin) / x.closedN : 0).toFixed(0).padStart(9)}%  ${x.turn.toFixed(0).padStart(5)}×  ${(100 * x.fees).toFixed(1).padStart(7)}%  ${pct(x.fund, 1).padStart(7)}`);
  }
}

// Live monitor: a paper account that follows the algorithm, on a local page. ALGO=own (default: strength per unit of risk
// + daily trend) or ALGO=base (strong vs weak coins). Changing ALGO rebalances the paper account to the new portfolio at once.
//   npx tsx tester/monitor.mts        then open http://localhost:8791
// What it does: updates the daily data from Binance, computes today's target portfolio, keeps a virtual account
// (no real orders), rebalances it once a day after 00:00 UTC and shows positions with live prices.
// Settings (environment): ALGO=own  DEPOSIT=1000  VOL=0.2  PORT=8791  D20_EXIT=10 (exit channel of the D20 trend part)  CARRY=0 (share of the funding-carry part).  Costs 0.1% per trade; funding is NOT counted here.
// State is kept in tester/data/paper.json; delete that file to start the paper account from scratch.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DAY, DEFAULTS, DIR, EXCHANGE, VOLSRC, buildData, dayIdx, dayStr, portfolio, readBundle, simulateAccount, type Algo, type Bundle, type Data, type Params, type Portfolio } from './engine.mts';
import { fillFunding, update } from './update.mts';
import { handleTerminal, type TermSource } from './terminal.mts';

const P: Params = { ...DEFAULTS, vol: Number(process.env.VOL ?? DEFAULTS.vol), ex20: Number(process.env.D20_EXIT ?? 10), carry: Number(process.env.CARRY ?? 0) },   // CARRY: share of the funding-carry part (a1-bingx: 0.2 since 2026-11-20)
       // D20_EXIT: exit channel of the D20 trend part (a1-bingx: 5 since 2026-11-19)
      DEPOSIT = Number(process.env.DEPOSIT ?? 1000), PORT = Number(process.env.PORT ?? 8791), MIN_TRADE = 5, ALGO = (process.env.ALGO ?? 'own') as Algo;
const NAME: Record<Algo, string> = { own: 'Сила на единицу риска + тренд', base: 'Сильные монеты против слабых' };
// EXCHANGE=bingx: data, prices and funding from BingX, separate paper account in paper-bingx.json
const BX_MODE = EXCHANGE === 'bingx', EXNAME = BX_MODE ? 'BingX' : 'Binance';
const STATE = join(DIR, 'data', BX_MODE ? 'paper-bingx.json' : 'paper.json');
// opened: time of the first entry; realized / fees: P&L already booked on partial reductions and fees paid; size: largest notional held
type Pos = { qty: number; entry: number; opened?: number; realized?: number; fees?: number; size?: number; funding?: number; bxAt?: number; bxSeen?: number[] };   // funding: received (+) / paid (−); bxAt: last BingX settlement booked
type Closed = { s: string; side: number; opened: number; closed: number; entry: number; exit: number; size: number; pnl: number; fees: number; funding?: number; net: number };
type St = { algo?: Algo; deposit: number; realized: number; fees: number; positions: Record<string, Pos>; day: number; started: number; trades: { t: number; s: string; usd: number; px: number }[]; history: [number, number][]; closed?: Closed[]; nTrades?: number; funding?: number; fundAt?: number; fundSrc?: { bx: number; bn: number; fb: number }; days?: Record<string, Day> };
// one record per UTC day: account at the end of the day (live for today), trades and fees of that day
type Day = { eq: number; trades: number; fees: number; fund?: number };
let st: St = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { deposit: DEPOSIT, realized: 0, fees: 0, positions: {}, day: 0, started: Date.now(), trades: [], history: [], closed: [] };
st.closed ??= []; st.nTrades ??= st.trades.length;   // trades keeps only the last 200, nTrades counts all of them
let target: Record<string, number> = {}, kNow = 0, dataDay = '', prices = new Map<string, number>(), pricesAt = 0, status = 'запуск…', busy = false;
const log = (s: string) => { console.log(`${new Date().toLocaleString('sv')} ${s}`); status = s; };
const save = () => writeFileSync(STATE, JSON.stringify(st));
const px = (s: string) => prices.get(s) ?? NaN;
const unreal = () => Object.entries(st.positions).reduce((a, [s, p]) => a + (px(s) === px(s) ? p.qty * (px(s) - p.entry) : 0), 0);
st.funding ??= 0; st.fundAt ??= st.started; st.fundSrc ??= { bx: 0, bn: st.funding, fb: 0 };   // funding is settled from the start of the account (positions did not change in between)
const equity = () => st.deposit + st.realized - st.fees + st.funding! + unreal();
const dkey = (t: number) => new Date(t).toISOString().slice(0, 10);
if (!st.days) {   // first run with day records: rebuild them from the 15-minute history; trades so far go to the start day
  st.days = {}; for (const [t, v] of st.history) (st.days[dkey(t)] ??= { eq: v, trades: 0, fees: 0 }).eq = v;
  const d0 = (st.days[dkey(st.started)] ??= { eq: st.deposit + st.realized - st.fees, trades: 0, fees: 0 }); d0.trades = st.nTrades!; d0.fees = st.fees;
}
const dayRec = (t: number) => (st.days![dkey(t)] ??= { eq: +equity().toFixed(2), trades: 0, fees: 0 });

async function fetchPrices() {
  try {
    if (BX_MODE) { const r = await fetch('https://open-api.bingx.com/openApi/swap/v2/quote/price'); if (!r.ok) return; const j: any = await r.json(); if (j.code !== 0 || !j.data?.length) return; prices = new Map(j.data.map((x: any) => [String(x.symbol).replace('-', ''), +x.price])); }
    else { const r = await fetch('https://fapi.binance.com/fapi/v1/ticker/price'); if (!r.ok) return; const a: any[] = await r.json(); prices = new Map(a.map((x) => [x.symbol, +x.price])); }
    pricesAt = Date.now();
  } catch { /* keep the old prices */ }
}
// ---- forward check (stage 5 rules, note "A1 — правила проверки вперёд", written 2026-11-13 before the check started)
const RULES = { corr: 0.9, gap30: 0.02, gapStop: 0.05, ddWarn: 0.2, ddStop: 0.25, r90Warn: -0.06, r90Stop: -0.2, r180: -0.05 };
let replay = new Map<string, number>();   // UTC day -> return of the backtest account over the same day ("replay")
function computeReplay(d: Data, pf: Portfolio) {
  try {
    const s0 = dayIdx(dkey(st.started)), end = d.nd - 2;   // end = yesterday; its open->open return uses yesterday's close as today's open
    if (end < s0) return;
    for (let s = 0; s < d.syms.length; s++) { const r = d.ORET[s]; if (!(r[end] === r[end]) && d.O[s][end] > 0 && d.C[s][end] > 0) r[end] = d.C[s][end] / d.O[s][end] - 1; }
    const r = simulateAccount(d, (t) => pf.weightsAt(t), { deposit: st.deposit, minTrade: MIN_TRADE, cost: P.cost, from: s0, to: end }).r;
    const m = new Map<string, number>(); for (let t = s0; t <= end; t++) m.set(dayStr(t), r[t]); replay = m;
  } catch (e) { console.log(`сверка с бэктестом: ${(e as Error).message}`); }
}
function computeTarget(b: Bundle) {
  const d = buildData(b, 1), pf = portfolio(d, P, ALGO, true), t = d.nd - 1; computeReplay(d, pf); kNow = pf.scaleAt(t); dataDay = dayStr(t - 1); target = Object.fromEntries(pf.weightsAt(t));
  return dayStr(t);
}
function rebalance(today: number) {
  const eq = equity(), syms = new Set([...Object.keys(target), ...Object.keys(st.positions)]); let n = 0;
  const now = Date.now();
  const book = (s: string, pos: Pos, exit: number) => { const net = (pos.realized ?? 0) - (pos.fees ?? 0) + (pos.funding ?? 0); st.closed!.unshift({ s, side: Math.sign(pos.qty) || 1, opened: pos.opened ?? st.started, closed: now, entry: pos.entry, exit, size: pos.size ?? Math.abs(pos.qty * pos.entry), pnl: pos.realized ?? 0, fees: pos.fees ?? 0, funding: pos.funding ?? 0, net }); if (st.closed!.length > 5000) st.closed!.pop(); };
  for (const s of syms) {
    const p = px(s); if (!(p > 0)) continue;
    const pos: Pos = st.positions[s] ?? { qty: 0, entry: p, opened: now, realized: 0, fees: 0, size: 0 }, cur = pos.qty * p, want = (target[s] ?? 0) * eq, diff = want - cur;
    if (Math.abs(diff) < MIN_TRADE && !(want === 0 && cur !== 0)) continue;
    const dq = diff / p, nq = pos.qty + dq, fee = Math.abs(diff) * P.cost;
    st.fees += fee; n++; st.nTrades = (st.nTrades ?? 0) + 1; const dr = dayRec(now); dr.trades++; dr.fees += fee;
    st.trades.unshift({ t: now, s, usd: diff, px: p }); if (st.trades.length > 200) st.trades.pop();
    if (pos.qty !== 0 && Math.sign(dq) !== Math.sign(pos.qty)) {
      const closedQty = Math.min(Math.abs(dq), Math.abs(pos.qty)) * Math.sign(pos.qty), real = closedQty * (p - pos.entry), feeClose = fee * Math.min(1, Math.abs(closedQty / dq));
      st.realized += real; pos.realized = (pos.realized ?? 0) + real; pos.fees = (pos.fees ?? 0) + feeClose;
      if (Math.abs(nq * p) < 0.01 || Math.sign(nq) !== Math.sign(pos.qty)) {          // fully closed (or flipped to the other side)
        book(s, pos, p); delete st.positions[s];
        if (Math.abs(nq * p) >= 0.01) st.positions[s] = { qty: nq, entry: p, opened: now, realized: 0, fees: fee - feeClose, size: Math.abs(nq * p) };
        continue;
      }
      pos.qty = nq;
    } else { pos.entry = (pos.qty * pos.entry + dq * p) / nq; pos.qty = nq; pos.fees = (pos.fees ?? 0) + fee; pos.opened ??= now; }
    pos.size = Math.max(pos.size ?? 0, Math.abs(pos.qty * p)); st.positions[s] = pos;
  }
  dayRec(now).eq = +equity().toFixed(2); st.day = today; st.algo = ALGO; save(); log(`портфель пересмотрен: сделок ${n}, позиций ${Object.keys(st.positions).length}, счёт $${equity().toFixed(2)}`);
}
// Funding of the held positions: payment = −qty × mark price × rate.
//  - coins listed on BingX (where trading is planned): BingX settlements. The BingX API sometimes answers with an empty list,
//    so the expected settlement times are taken from its premium index (next funding time and interval); a settlement that is
//    due but not returned is asked again at the next check. Right before the daily rebalance (final run) a still missing
//    BingX settlement is taken from Binance for the same time, so that it is booked on the position it belongs to.
//  - coins not listed on BingX: Binance settlements over the interval since the last check (st.fundAt).
const BX = 'https://open-api.bingx.com/openApi/swap/v2/quote';
let bxSyms = new Map<string, string>(), bxSymsAt = 0;   // Binance symbol -> BingX symbol (refreshed every 6 hours)
async function bxInfo(): Promise<Map<string, [number, number]> | null> {   // BingX symbol -> [next funding time, interval in ms]
  try {
    if (Date.now() - bxSymsAt > 6 * 3_600_000 || !bxSyms.size) {
      const j: any = await (await fetch(`${BX}/contracts`)).json();
      bxSyms = new Map(j.data.filter((x: any) => x.currency === 'USDT' && +x.status === 1).map((x: any) => [String(x.symbol).replace('-', ''), String(x.symbol)])); bxSymsAt = Date.now();
    }
    const j: any = await (await fetch(`${BX}/premiumIndex`)).json();
    return new Map(j.data.map((x: any) => [x.symbol, [+x.nextFundingTime, +x.fundingIntervalHours * 3_600_000]]));
  } catch { return null; }
}
const getJson = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
const pause = () => new Promise((res) => setTimeout(res, 150));
async function settleFunding(final = false) {
  const until = Date.now(), info = await bxInfo(); let got = 0, n = 0, wait = 0, fb = 0;
  const bookPay = (s: string, pos: Pos, time: number, rate: number, mark: number, src: 'bx' | 'bn' | 'fb') => {
    const pay = -pos.qty * (mark > 0 ? mark : px(s)) * rate; if (!(pay === pay)) return;
    pos.funding = (pos.funding ?? 0) + pay; st.funding! += pay; st.fundSrc![src] += pay; const dr = dayRec(time); dr.fund = (dr.fund ?? 0) + pay; got += pay; n++; if (src === 'fb') fb++;
  };
  for (const [s, pos] of Object.entries(st.positions)) {
    const bxs = info ? bxSyms.get(s) : undefined;
    try {
      if (!bxs) {   // not on BingX (or BingX unreachable): Binance over (fundAt, until]
        for (const x of (await getJson(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(s)}&startTime=${st.fundAt! + 1}&endTime=${until}&limit=1000`)) as any[]) bookPay(s, pos, x.fundingTime, +x.fundingRate, +x.markPrice, 'bn');
        if (info) pos.bxAt = until;
      } else {
        const from = pos.bxAt ?? st.fundAt!, seen = new Set(pos.bxSeen ?? []), [next, step] = info!.get(bxs) ?? [0, 0], due: number[] = [];
        if (step > 0) for (let t = next - step; t > from; t -= step) if (t <= until - 120_000) due.push(t);   // settlements that should be published by now
        if (!due.length) { await pause(); continue; }
        const j: any = await getJson(`${BX}/fundingRate?symbol=${bxs}&startTime=${from + 1}&endTime=${until}&limit=1000`), got0 = new Set<number>();
        for (const x of (j.data ?? []) as any[]) if (+x.fundingTime > from && !seen.has(+x.fundingTime)) { bookPay(s, pos, +x.fundingTime, +x.fundingRate, +x.markPrice, 'bx'); got0.add(+x.fundingTime); }
        for (const t of seen) got0.add(t);
        const missing = due.filter((t) => ![...got0].some((g) => Math.abs(g - t) < 60_000));
        if (missing.length && final) {   // last chance before the rebalance: the same settlements from Binance
          for (const x of (await getJson(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encodeURIComponent(s)}&startTime=${from + 1}&endTime=${until}&limit=1000`)) as any[])
            if (missing.some((t) => Math.abs(+x.fundingTime - t) < 3_600_000) && ![...got0].some((g) => Math.abs(g - +x.fundingTime) < 60_000)) bookPay(s, pos, +x.fundingTime, +x.fundingRate, +x.markPrice, 'fb');
          pos.bxAt = until; pos.bxSeen = [];
        } else if (missing.length) { wait++; pos.bxAt = Math.min(...missing) - 1; pos.bxSeen = [...got0].filter((t) => t > pos.bxAt!); }   // ask again from the first missing one; booked ones are remembered
        else { pos.bxAt = Math.max(...due, ...got0); pos.bxSeen = []; }
      }
    } catch (e) { log(`фандинг ${s}: не получен (${(e as Error).message}), повтор позже`); if (!bxs) return; }   // Binance failure: keep fundAt, the whole interval is asked again
    await pause();
  }
  st.fundAt = until;
  if (n) { save(); console.log(`${new Date().toLocaleString('sv')} фандинг: ${n} выплат${fb ? ` (из них ${fb} по Binance — BingX не ответил)` : ''}, ${got >= 0 ? '+' : ''}${got.toFixed(4)} $`); }
  if (wait) console.log(`${new Date().toLocaleString('sv')} фандинг BingX: по ${wait} монетам выплата ещё не пришла, повтор позже`);
}
// one settlement run at a time (two parallel runs would count the same interval twice)
let fundRun: Promise<void> | null = null;
const settle = async (final = false) => { while (fundRun) await fundRun; fundRun = settleFunding(final).finally(() => { fundRun = null; }); return fundRun; };
async function daily() {
  if (busy) return; busy = true;
  try {
    const today = Math.floor(Date.now() / DAY);
    if (st.day !== today || st.algo !== ALGO) {
      log(`обновляю дневные данные с ${EXNAME}…`); const { bundle, lastDay } = await update({ log: (s) => console.log(s) });
      if (VOLSRC === 'binance') {   // BingX prices, Binance volumes: the Binance candles of yesterday are needed too
        const r2 = await update({ exchange: 'binance', log: (s) => console.log(s) });
        if (r2.lastDay < today - 1) { log(`объёмы Binance по ${new Date(r2.lastDay * DAY).toISOString().slice(0, 10)} — вчерашняя свеча ещё не готова, повтор через минуту`); return; }
      }
      if (lastDay < today - 1) { log(`данные по ${new Date(lastDay * DAY).toISOString().slice(0, 10)} — вчерашняя свеча ещё не готова, повтор через минуту`); return; }
      await settle(true);   // final run: missing BingX settlements are taken from Binance; the 00:00 settlement belongs to the positions held before the rebalance
      const forDay = computeTarget(bundle); await fetchPrices(); log(`целевой портфель на ${forDay}: ${Object.keys(target).length} монет`); rebalance(today);
      fillFunding({ bundle, days: 3, log: (s) => console.log(s) }).then(() => { const d2 = buildData(bundle, 1); computeReplay(d2, portfolio(d2, P, ALGO, true)); }).catch((e) => console.log(`фандинг в данных: ${(e as Error).message}`));   // daily data: funding of the new day, in the background
    } else { if (!Object.keys(target).length) computeTarget(readBundle()); if (status.startsWith('запуск')) status = `портфель на сегодня пересмотрен, ${Object.keys(st.positions).length} позиций`; }
  } catch (e) { log(`ошибка: ${(e as Error).message}`); } finally { busy = false; }
}

// ---------------------------------------------------------------- page (dashboard)
const sgn = (x: number) => (x > 0 ? '+' : x < 0 ? '−' : '');
const usd = (x: number, d = 2) => `${x < 0 ? '−' : ''}$${Math.abs(x).toFixed(d)}`, money = (x: number, d = 2) => `${sgn(x)}$${Math.abs(x).toFixed(d)}`;
const pct = (x: number, base: number) => (base ? (100 * x) / base : 0), pctS = (x: number, d = 2) => `${sgn(x)}${Math.abs(x).toFixed(d)}%`;
const sg = (x: number) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');
const coin = (s: string) => s.replace(/USDT$/, '');
const dt = (t: number) => new Date(t).toLocaleString('ru', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const dayLabel = (k: string) => new Date(k + 'T00:00:00Z').toLocaleDateString('ru', { day: '2-digit', month: '2-digit', weekday: 'short', timeZone: 'UTC' });
const monLabel = (k: string) => new Date(k + '-01T00:00:00Z').toLocaleDateString('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(' г.', '');
type Agg = { n: number; w: number; ws: number; l: number; ls: number; net: number };
const agg = (list: Closed[]): Agg => { const r: Agg = { n: list.length, w: 0, ws: 0, l: 0, ls: 0, net: 0 }; for (const c of list) { r.net += c.net; if (c.net > 0) { r.w++; r.ws += c.net; } else if (c.net < 0) { r.l++; r.ls += c.net; } } return r; };
const wl = (a: Agg) => `<td>${a.w ? `${a.w} · <span class="pos">${money(a.ws)}</span>` : '<span class="muted">—</span>'}</td><td>${a.l ? `${a.l} · <span class="neg">${money(a.ls)}</span>` : '<span class="muted">—</span>'}</td>`;

// bar chart of results (days or months), drawn on the server
function bars(items: [string, number, string][]) {
  if (!items.length) return '<p class="muted">данных пока нет</p>';
  const W = 900, H = 170, L = 66, R = 8, T = 12, B = 24, n = items.length;
  const hi = Math.max(0, ...items.map((i) => i[1])), lo = Math.min(0, ...items.map((i) => i[1])), sp = hi - lo || 1;
  const Y = (v: number) => T + ((hi - v) / sp) * (H - T - B), slot = (W - L - R) / Math.max(n, 10), bw = Math.min(slot * 0.68, 44), every = Math.ceil(n / 12);
  const yl = (v: number, cls: string) => `<line class="${cls}" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="ax" x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${money(v)}</text>`;
  return `<svg class="bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="Результат по периодам">${hi > 0 ? yl(hi, 'grid') : ''}${lo < 0 ? yl(lo, 'grid') : ''}${yl(0, 'zero')}${items
    .map(([lab, v, tip], i) => {
      const x = L + slot * i + (slot - bw) / 2, y = Math.min(Y(v), Y(0)), h = Math.max(Math.abs(Y(v) - Y(0)), 1.5);
      return `<rect class="${v >= 0 ? 'bpos' : 'bneg'}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3"><title>${tip}</title></rect>${i % every === 0 ? `<text class="ax" x="${(x + bw / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle">${lab}</text>` : ''}`;
    })
    .join('')}</svg>`;
}

function page() {
  const now = Date.now(), eq = equity(), pnl = eq - st.deposit;
  const rows = Object.entries(st.positions).map(([s, p]) => ({ s, p, v: p.qty * px(s), u: p.qty * (px(s) - p.entry) })).sort((a, b) => b.v - a.v);
  const long = rows.filter((r) => r.v > 0).reduce((a, r) => a + r.v, 0), short = -rows.filter((r) => r.v < 0).reduce((a, r) => a + r.v, 0), un = unreal();
  const next = (Math.floor(now / DAY) + 1) * DAY - now, hh = Math.floor(next / 3_600_000), mm = Math.floor((next % 3_600_000) / 60_000), fresh = now - pricesAt < 60_000;
  const h: [number, number][] = ([[st.started, st.deposit], ...st.history, [now, +eq.toFixed(2)]] as [number, number][]).sort((a, b) => a[0] - b[0]);
  const ageH = (now - st.started) / 3_600_000, age = ageH < 24 ? `${Math.max(1, Math.floor(ageH))} ч` : `${Math.floor(ageH / 24)} дн.`;
  // ---- account change over a period: against the last point at or before (now − span); younger account → since the start
  const period = (span: number) => { let r: number | undefined; for (const x of h) { if (x[0] <= now - span) r = x[1]; else break; } const ref = r ?? st.deposit; return { d: eq - ref, p: pct(eq - ref, ref), full: r !== undefined }; };
  // ---- closed positions by period
  const cl = st.closed ?? [];
  const spans: [string, number][] = [['Сутки', DAY], ['Неделя', 7 * DAY], ['Месяц', 30 * DAY], ['Всё время', Infinity]];
  const cs = spans.map(([lab, sp]) => ({ lab, ...agg(cl.filter((c) => c.closed >= now - sp)) }));
  // ---- days and months (UTC)
  const byDay = new Map<string, Closed[]>(); for (const c of cl) { const k = dkey(c.closed); (byDay.get(k) ?? byDay.set(k, []).get(k)!).push(c); }
  const days: Record<string, Day> = { ...st.days, [dkey(now)]: { ...(st.days![dkey(now)] ?? { trades: 0, fees: 0 }), eq } };
  let prev = st.deposit;
  const dayRows = Object.keys(days).sort().map((k) => { const d = days[k], start = prev; prev = d.eq; return { k, start, end: d.eq, pnl: d.eq - start, p: pct(d.eq - start, start), trades: d.trades, fees: d.fees, fund: d.fund ?? 0, a: agg(byDay.get(k) ?? []) }; });
  const mon = new Map<string, typeof dayRows>(); for (const r of dayRows) { const m = r.k.slice(0, 7); (mon.get(m) ?? mon.set(m, []).get(m)!).push(r); }
  const monRows = [...mon].map(([k, rs]) => { const start = rs[0].start, end = rs[rs.length - 1].end; return { k, n: rs.length, start, end, pnl: end - start, p: pct(end - start, start), trades: rs.reduce((a, r) => a + r.trades, 0), fees: rs.reduce((a, r) => a + r.fees, 0), fund: rs.reduce((a, r) => a + r.fund, 0), up: rs.filter((r) => r.pnl > 0).length, a: agg(rs.flatMap((r) => byDay.get(r.k) ?? [])) }; });
  const tradesSince = (k: string) => dayRows.filter((r) => r.k >= k).reduce((a, r) => a + r.trades, 0);
  // ---- coins: closed results plus the open position now
  const cm = new Map<string, { s: string; a: Closed[]; open: number; side: number }>();
  const ce = (s: string) => cm.get(s) ?? cm.set(s, { s, a: [], open: 0, side: 0 }).get(s)!;
  for (const c of cl) ce(c.s).a.push(c);
  for (const r of rows) { const o = ce(r.s); o.open = r.u; o.side = Math.sign(r.v); }
  const coinRows = [...cm.values()].map((o) => ({ ...o, g: agg(o.a), tot: o.a.reduce((x, c) => x + c.net, 0) + o.open })).sort((a, b) => b.tot - a.tot);
  const coinMax = Math.max(0.01, ...coinRows.map((c) => Math.abs(c.tot)));

  // ---- forward check
  const startKey = dkey(st.started), ageD = (now - st.started) / DAY, todayKey = dkey(now);
  const pairs = dayRows.filter((r) => r.k > startKey && r.k < todayKey && replay.has(r.k)).map((r) => [r.p / 100, replay.get(r.k)!] as [number, number]);
  const cmean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const corrV = pairs.length >= 5 ? (() => { const x = pairs.map((p) => p[0]), y = pairs.map((p) => p[1]), mx = cmean(x), my = cmean(y); let c = 0, vx = 0, vy = 0; x.forEach((v, i) => { c += (v - mx) * (y[i] - my); vx += (v - mx) ** 2; vy += (y[i] - my) ** 2; }); return vx > 0 && vy > 0 ? c / Math.sqrt(vx * vy) : NaN; })() : NaN;
  const cumP = pairs.reduce((a, p) => a * (1 + p[0]), 1) - 1, cumR = pairs.reduce((a, p) => a * (1 + p[1]), 1) - 1, gap = cumP - cumR, gapLim = RULES.gap30 * Math.max(1, pairs.length / 30);
  let missed = 0; for (let t = Math.floor(st.started / DAY) + 1; t <= Math.floor(now / DAY); t++) { const k = dkey(t * DAY); if (!(days[k]?.trades > 0)) missed++; }
  let peak = st.deposit, maxDD = 0; for (const [, v] of h) { peak = Math.max(peak, v); maxDD = Math.max(maxDD, 1 - v / peak); }
  const ddNow = 1 - eq / peak, r90 = ageD >= 90 ? period(90 * DAY).p / 100 : NaN, r180 = ageD >= 180 ? period(180 * DAY).p / 100 : NaN;
  type Chip = [string, string]; const OK: Chip = ['pos', 'в норме'], WAIT: Chip = ['', 'рано'];
  const chip = ([c, t]: Chip) => `<span class="chip ${c}">${t}</span>`;
  const pc = (x: number, dgt = 1) => (x === x ? pctS(100 * x, dgt) : '—');
  const ruleRows: [string, string, string, Chip][] = [
    ['Сверка с бэктестом: корреляция дневных результатов', corrV === corrV ? `${corrV.toFixed(2)} (${pairs.length} дн.)` : `${pairs.length} дн.`, `≥ ${RULES.corr} после 30 дней`, pairs.length < 30 ? WAIT : corrV >= RULES.corr ? OK : ['neg', 'СТОП: искать ошибку']],
    ['Расхождение с бэктестом, накопленное', pairs.length ? `счёт ${pc(cumP, 2)} · бэктест ${pc(cumR, 2)} · разница ${pc(gap, 2)}` : 'нет полных дней', `≤ ${(100 * gapLim).toFixed(1)}% (2% за 30 дней); > 5% — стоп`, !pairs.length ? WAIT : Math.abs(gap) > RULES.gapStop ? ['neg', 'СТОП: искать ошибку'] : Math.abs(gap) > gapLim ? ['warn', 'флаг'] : OK],
    ['Пропущенные ежедневные пересмотры', String(missed), '0', missed === 0 ? OK : missed === 1 ? ['warn', 'записать'] : ['neg', 'разобраться']],
    ['Просадка от пика', `${(100 * ddNow).toFixed(1)}% (макс. ${(100 * maxDD).toFixed(1)}%)`, `на истории до 20%; стоп > ${100 * RULES.ddStop}%`, maxDD > RULES.ddStop ? ['neg', 'СТОП'] : maxDD > RULES.ddWarn ? ['warn', 'флаг'] : OK],
    ['Результат за 90 дней', r90 === r90 ? pc(r90) : `через ${Math.ceil(90 - ageD)} дн.`, `флаг < ${100 * RULES.r90Warn}%, стоп < ${100 * RULES.r90Stop}%`, r90 !== r90 ? WAIT : r90 < RULES.r90Stop ? ['neg', 'СТОП'] : r90 < RULES.r90Warn ? ['warn', 'флаг'] : OK],
    ['Результат за 180 дней', r180 === r180 ? pc(r180) : `через ${Math.ceil(180 - ageD)} дн.`, `пересмотр < ${100 * RULES.r180}%`, r180 !== r180 ? WAIT : r180 < RULES.r180 ? ['neg', 'пересмотр'] : OK],
  ];
  const cps: [number, string][] = [[30, 'проверка исполнения'], [90, 'решение о живом счёте'], [180, 'оценка результата']], nextCp = cps.find(([n]) => ageD < n);
  const cpText = nextCp ? `следующая точка: ${nextCp[1]} — ${new Date(st.started + nextCp[0] * DAY).toLocaleDateString('ru')} (через ${Math.ceil(nextCp[0] - ageD)} дн.)` : 'все контрольные точки пройдены';
  const periodTiles = ([['За сутки', DAY, 'последние 24 часа'], ['За неделю', 7 * DAY, 'последние 7 дней'], ['За месяц', 30 * DAY, 'последние 30 дней']] as [string, number, string][])
    .map(([n, sp, note]) => { const r = period(sp); return `<div class="tile ${sg(r.d)}"><span class="lbl">${n}</span><div class="tv"><b class="${sg(r.d)}">${money(r.d)}</b><span class="chip ${sg(r.d)}">${pctS(r.p)}</span></div><span class="note">${r.full ? note : `с начала счёта · ${age}`}</span></div>`; }).join('');
  const lw = long + short > 0 ? (100 * long) / (long + short) : 50;
  const side = (x: number) => (x > 0 ? '<span class="side pos">лонг</span>' : x < 0 ? '<span class="side neg">шорт</span>' : '<span class="muted">—</span>');
  const pbar = (p: number) => `<span class="pbar"><i class="${sg(p)}" style="width:${Math.min(100, Math.abs(p) * 10).toFixed(0)}%"></i></span>`;
  const data = JSON.stringify({ h, dep: st.deposit });

  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="30">
<title>A1 ${EXNAME} — монитор</title>
<script>try{var t=localStorage.getItem('a1-theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
<style>${CSS}</style></head><body><main>
<header class="top">
  <div><div class="eyebrow">A1 · бумажный счёт · ${EXNAME}</div><h1>${NAME[ALGO]}</h1></div>
  <div class="pills"><a class="pill" href="/">терминал</a><span class="pill ${fresh ? 'live' : 'stale'}"><i></i>${fresh ? `цены ${EXNAME} в реальном времени` : 'нет свежих цен'}</span><span class="pill">пересмотр через ${hh} ч ${mm} мин · 00:00 UTC</span><button class="pill btn" id="theme" title="Светлая / тёмная тема">◐</button></div>
</header>
<p class="status">${status} · реальных ордеров нет</p>

<section class="kpis">
  <div class="kpi hero"><span class="lbl">Счёт</span><b>${usd(eq)}</b><span class="note">старт ${usd(st.deposit, 0)} · ${new Date(st.started).toLocaleDateString('ru')} · ${age}</span></div>
  <div class="kpi"><span class="lbl">Общий результат</span><b class="${sg(pnl)}">${money(pnl)}</b><span class="chip ${sg(pnl)}">${pctS(pct(pnl, st.deposit))}</span> <span class="note">комиссии ${usd(st.fees)} · фандинг ${money(st.funding!)} (BingX ${money(st.fundSrc!.bx + st.fundSrc!.fb)}, Binance ${money(st.fundSrc!.bn)}) · открытые ${money(un)}</span></div>
  <div class="kpi"><span class="lbl">Сделок</span><b>${st.nTrades}</b><span class="note">сегодня ${tradesSince(dkey(now))} · за 7 дней ${tradesSince(dkey(now - 6 * DAY))} · закрыто позиций ${cl.length}</span></div>
  <div class="kpi"><span class="lbl">В позициях · ${pct(long + short, eq).toFixed(0)}% счёта</span><b>${usd(long, 0)} <em>/</em> ${usd(short, 0)}</b><div class="ls"><i class="l" style="width:${lw.toFixed(1)}%"></i><i class="s" style="width:${(100 - lw).toFixed(1)}%"></i></div><span class="note">лонг / шорт · открыто ${rows.length} из ${Object.keys(target).length} монет</span></div>
</section>

<section class="periods">${periodTiles}</section>

<section class="panel"><div class="phead"><h2>Проверка вперёд <span class="chip">день ${Math.floor(ageD) + 1}</span></h2><span class="note">${cpText}</span></div>
  <div class="scroll"><table class="rules"><tr><th>Правило</th><th>Сейчас</th><th>Порог</th><th>Статус</th></tr>
  ${ruleRows.map(([a, b, c, st0]) => `<tr><td>${a}</td><td>${b}</td><td class="muted">${c}</td><td>${chip(st0)}</td></tr>`).join('')}</table></div>
  <p class="note" style="margin:10px 0 0">Бэктест пересчитывается каждый день за те же дни на тех же правилах (счёт $${st.deposit}, сделки от $${MIN_TRADE}); первый неполный день счёта не сравнивается. Правила записаны 13.11.2026 до начала проверки и не меняются; плохой месяц сам по себе — не повод что-то менять.</p></section>

<section class="row2">
  <div class="panel"><div class="phead"><h2>Счёт во времени <span id="rchg" class="chip"></span></h2><div class="seg" id="ranges"><button data-r="d">24 ч</button><button data-r="w">7 дн</button><button data-r="m">30 дн</button><button data-r="all">Всё</button></div></div>
    ${h.length > 2 ? '<div id="eqchart"></div>' : '<p class="muted">график появится через 15 минут работы</p>'}</div>
  <div class="panel"><div class="phead"><h2>Закрытые позиции</h2></div>
    <table class="ptab"><tr><th></th>${cs.map((c) => `<th>${c.lab}</th>`).join('')}</tr>
    <tr><td><span class="dotc pos"></span>Прибыльные</td>${cs.map((c) => `<td><b>${c.w}</b><small class="${c.ws ? 'pos' : 'muted'}">${money(c.ws)}</small></td>`).join('')}</tr>
    <tr><td><span class="dotc neg"></span>Убыточные</td>${cs.map((c) => `<td><b>${c.l}</b><small class="${c.ls ? 'neg' : 'muted'}">${money(c.ls)}</small></td>`).join('')}</tr>
    <tr class="total"><td>Итого</td>${cs.map((c) => `<td><b>${c.n}</b><small class="${sg(c.net) || 'muted'}">${money(c.net)}</small></td>`).join('')}</tr>
    <tr><td>Доля прибыльных</td>${cs.map((c) => (c.w + c.l ? `<td>${((100 * c.w) / (c.w + c.l)).toFixed(0)}%<div class="meter"><i style="width:${((100 * c.w) / (c.w + c.l)).toFixed(0)}%"></i></div></td>` : '<td class="muted">—</td>')).join('')}</tr></table>
    <p class="note" style="margin:10px 0 0">Сутки, неделя и месяц — последние 24 часа, 7 и 30 дней. Результат за вычетом комиссий.</p></div>
</section>

<section class="panel"><div class="phead"><h2>Статистика</h2><div class="seg" data-tabs="stat"><button data-tab="d">По дням</button><button data-tab="m">По месяцам</button><button data-tab="c">По монетам</button></div></div>
  <div data-pane="stat" data-id="d">${bars(dayRows.slice(-60).map((r) => [r.k.slice(8, 10) + '.' + r.k.slice(5, 7), r.pnl, `${dayLabel(r.k)}: ${money(r.pnl)} (${pctS(r.p)})`]))}
    <div class="scroll"><table><tr><th>День (UTC)</th><th>Счёт на конец</th><th>Результат</th><th>%</th><th>Бэктест, %</th><th>Сделок</th><th>Комиссии</th><th>Фандинг</th><th>Прибыльных закрыто</th><th>Убыточных закрыто</th></tr>
    ${dayRows.slice(-90).reverse().map((r) => `<tr><td>${dayLabel(r.k)}${r.k === dkey(now) ? ' <span class="chip">сегодня</span>' : ''}</td><td>${usd(r.end)}</td><td class="${sg(r.pnl)}">${money(r.pnl)}</td><td class="${sg(r.pnl)}">${pctS(r.p)}</td><td class="muted">${replay.has(r.k) && r.k > dkey(st.started) ? pctS(100 * replay.get(r.k)!) : '—'}</td><td>${r.trades}</td><td>${usd(r.fees)}</td><td class="${sg(r.fund)}">${money(r.fund)}</td>${wl(r.a)}</tr>`).join('')}</table></div></div>
  <div data-pane="stat" data-id="m" hidden>${bars(monRows.map((r) => [monLabel(r.k).slice(0, 3) + ' ' + r.k.slice(2, 4), r.pnl, `${monLabel(r.k)}: ${money(r.pnl)} (${pctS(r.p)})`]))}
    <div class="scroll"><table><tr><th>Месяц</th><th>Дней</th><th>Дней в плюсе</th><th>Счёт на конец</th><th>Результат</th><th>%</th><th>Сделок</th><th>Комиссии</th><th>Фандинг</th><th>Прибыльных закрыто</th><th>Убыточных закрыто</th></tr>
    ${[...monRows].reverse().map((r) => `<tr><td>${monLabel(r.k)}</td><td>${r.n}</td><td>${r.up}</td><td>${usd(r.end)}</td><td class="${sg(r.pnl)}">${money(r.pnl)}</td><td class="${sg(r.pnl)}">${pctS(r.p)}</td><td>${r.trades}</td><td>${usd(r.fees)}</td><td class="${sg(r.fund)}">${money(r.fund)}</td>${wl(r.a)}</tr>`).join('')}</table></div></div>
  <div data-pane="stat" data-id="c" hidden><div class="scroll"><table><tr><th>Монета</th><th>Сейчас</th><th>Закрыто</th><th>Прибыльных</th><th>Убыточных</th><th>По закрытым</th><th>Открытая</th><th>Всего</th><th></th></tr>
    ${coinRows.map((c) => `<tr><td><b>${coin(c.s)}</b></td><td>${side(c.side)}</td><td>${c.g.n || '<span class="muted">—</span>'}</td>${wl(c.g)}<td class="${sg(c.g.net)}">${c.g.n ? money(c.g.net) : '<span class="muted">—</span>'}</td><td class="${sg(c.open)}">${c.side ? money(c.open) : '<span class="muted">—</span>'}</td><td class="${sg(c.tot)}"><b>${money(c.tot)}</b></td><td class="cbar"><span class="${sg(c.tot)}" style="width:${((50 * Math.abs(c.tot)) / coinMax).toFixed(1)}%;${c.tot >= 0 ? 'left:50%' : `right:50%`}"></span></td></tr>`).join('') || '<tr><td colspan="9" class="muted">данных пока нет</td></tr>'}</table></div>
    <p class="note">«Всего» — результат закрытых позиций по монете плюс текущий результат открытой. Сортировка от лучших к худшим.</p></div>
</section>

<section class="panel"><div class="phead"><h2>Открытые позиции <span class="chip">${rows.length}</span></h2><span class="note">итого <b class="${sg(un)}">${money(un)}</b></span></div>
  <div class="scroll"><table><tr><th>Монета</th><th>Сторона</th><th>Открыта (UTC)</th><th>Объём</th><th>Доля счёта</th><th>Вход</th><th>Цена</th><th>Результат</th><th>%</th></tr>
  ${rows.map((r) => { const p = pct(r.u, Math.abs(r.p.qty * r.p.entry)); return `<tr><td><b>${coin(r.s)}</b></td><td>${side(r.v)}</td><td>${r.p.opened ? dt(r.p.opened) : '—'}</td><td>${usd(Math.abs(r.v), 0)}</td><td>${pct(Math.abs(r.v), eq).toFixed(1)}%</td><td>${r.p.entry.toPrecision(5)}</td><td>${px(r.s).toPrecision(5)}</td><td class="${sg(r.u)}">${money(r.u)}</td><td class="${sg(r.u)}">${pbar(p)}${pctS(p, 1)}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">позиций пока нет</td></tr>'}</table></div></section>

<section class="panel"><div class="phead"><h2>Закрытые позиции <span class="chip">${cl.length}</span></h2>${cl.length ? `<span class="note">итого <b class="${sg(cs[3].net)}">${money(cs[3].net)}</b>${cl.length > 100 ? ' · в таблице последние 100' : ''}</span>` : ''}</div>
  <div class="scroll"><table><tr><th>Монета</th><th>Сторона</th><th>Открыта (UTC)</th><th>Закрыта (UTC)</th><th>Вход</th><th>Выход</th><th>Макс. объём</th><th>Результат</th><th>%</th></tr>
  ${cl.slice(0, 100).map((c) => { const p = c.size > 0 ? pct(c.net, c.size) : 0; return `<tr><td><b>${coin(c.s)}</b></td><td>${side(c.side)}</td><td>${dt(c.opened)}</td><td>${dt(c.closed)}</td><td>${c.entry.toPrecision(5)}</td><td>${c.exit.toPrecision(5)}</td><td>${usd(c.size, 0)}</td><td class="${sg(c.net)}">${money(c.net)}</td><td class="${sg(c.net)}">${pbar(p)}${pctS(p, 1)}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">закрытых позиций пока нет — первые появятся при пересмотре портфеля в 00:00 UTC</td></tr>'}</table></div></section>

<p class="foot">Портфель считается по дневным данным до закрытия ${dataDay}. Сделки меньше $${MIN_TRADE} пропускаются, поэтому открыта только часть целевого портфеля. Комиссия и проскальзывание 0.1% на сделку учтены; ${BX_MODE ? 'данные, цены и фандинг — BingX; фандинг начисляется по фактическим выплатам BingX.' : 'фандинг начисляется по фактическим выплатам BingX (для монет, которых нет на BingX, — по Binance).'} Дни считаются по UTC. На истории алгоритм в плюсе примерно в двух месяцах из трёх, а просадки длились до года и дольше: один день или неделя ничего не показывают.</p>
</main>
<script id="data" type="application/json">${data}</script>
<script>${CLIENT}</script></body></html>`;
}

const CSS = `
:root{--bg:#eef1f7;--panel:#fff;--panel2:#f3f5fa;--segon:#fff;--text:#111827;--muted:#6b7280;--line:#e4e8f0;--accent:#4f6bff;--accent2:#8b5cf6;--pos:#16a34a;--neg:#e11d48;--posbg:rgba(22,163,74,.11);--negbg:rgba(225,29,72,.10);--shadow:0 1px 2px rgba(16,24,40,.04),0 6px 20px rgba(16,24,40,.06)}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0a0f1c;--panel:#111827;--panel2:#0d1424;--segon:#25324d;--text:#e8edf6;--muted:#8a96ab;--line:#222d42;--accent:#6d8bff;--accent2:#a78bfa;--pos:#34d399;--neg:#fb7185;--posbg:rgba(52,211,153,.13);--negbg:rgba(251,113,133,.13);--shadow:none}}
:root[data-theme="dark"]{--bg:#0a0f1c;--panel:#111827;--panel2:#0d1424;--segon:#25324d;--text:#e8edf6;--muted:#8a96ab;--line:#222d42;--accent:#6d8bff;--accent2:#a78bfa;--pos:#34d399;--neg:#fb7185;--posbg:rgba(52,211,153,.13);--negbg:rgba(251,113,133,.13);--shadow:none}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:14.5px/1.5 system-ui,"Segoe UI",Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:22px 16px 40px}
.top{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap}
.eyebrow{font-size:12px;letter-spacing:.09em;text-transform:uppercase;color:var(--accent);font-weight:700}
h1{font-size:25px;margin:2px 0 0;letter-spacing:-.01em}h2{font-size:15.5px;margin:0;display:flex;align-items:center;gap:8px}
.pills{display:flex;gap:8px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border-radius:999px;background:var(--panel);border:1px solid var(--line);font-size:12.5px;color:var(--muted)}
.pill i{width:8px;height:8px;border-radius:50%;background:var(--neg)}.pill.live i{background:var(--pos);animation:pulse 2s infinite}
.btn{cursor:pointer;font:inherit;font-size:14px;color:var(--text)}
@keyframes pulse{0%{box-shadow:0 0 0 0 var(--posbg)}70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}
.status{color:var(--muted);font-size:13px;margin:6px 0 0}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:16px}
.periods{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:14px}
.row2{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);gap:14px;margin-top:14px}
@media (max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}.row2{grid-template-columns:minmax(0,1fr)}}
@media (max-width:560px){.kpis,.periods{grid-template-columns:1fr}}
.kpi,.tile,.panel{background:var(--panel);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow)}
.kpi{padding:16px 18px;min-width:0}
.kpi.hero{background:linear-gradient(135deg,var(--accent),var(--accent2));border-color:transparent;color:#fff}
.kpi.hero .lbl,.kpi.hero .note{color:rgba(255,255,255,.82)}
.lbl{font-size:12.5px;color:var(--muted);font-weight:600;letter-spacing:.01em}
.kpi b{display:block;font-size:28px;font-weight:700;margin:3px 0 4px;font-variant-numeric:tabular-nums;letter-spacing:-.02em}.kpi b em{font-style:normal;color:var(--muted);font-weight:400}
.note{font-size:12.5px;color:var(--muted)}.muted{color:var(--muted)}
.chip{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12.5px;font-weight:600;background:var(--panel2);color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.chip.pos{background:var(--posbg);color:var(--pos)}.chip.neg{background:var(--negbg);color:var(--neg)}
.tile{padding:14px 18px;border-left:4px solid var(--line)}.tile.pos{border-left-color:var(--pos)}.tile.neg{border-left-color:var(--neg)}
.tv{display:flex;align-items:baseline;gap:10px;margin:2px 0;flex-wrap:wrap}.tv b{font-size:24px;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.panel{padding:16px 18px;margin-top:14px;min-width:0}.row2 .panel{margin-top:0}
.phead{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.seg{display:inline-flex;background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:3px}
.seg button{border:0;background:none;color:var(--muted);font:inherit;font-size:13px;padding:4px 12px;border-radius:7px;cursor:pointer}
.seg button.on{background:var(--segon);color:var(--text);font-weight:600;box-shadow:var(--shadow)}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
td,th{padding:7px 9px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}td:first-child,th:first-child{text-align:left}
th{color:var(--muted);font-weight:600;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em}tr:last-child td{border-bottom:0}
tbody tr:hover td,table tr:hover td{background:var(--panel2)}
.ptab td b{display:block;font-size:19px;line-height:1.2}.ptab small{font-size:12px}.ptab .total td{border-top:2px solid var(--line)}
.dotc{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px}.dotc.pos{background:var(--pos)}.dotc.neg{background:var(--neg)}
.meter{height:5px;border-radius:3px;background:var(--negbg);overflow:hidden;margin:4px 0 0 auto;max-width:70px}.meter i{display:block;height:100%;background:var(--pos)}
.ls{display:flex;height:7px;border-radius:4px;overflow:hidden;margin:6px 0 6px;background:var(--panel2);gap:2px}.ls .l{background:var(--pos)}.ls .s{background:var(--neg)}
.pbar{display:inline-block;width:46px;height:5px;border-radius:3px;background:var(--panel2);margin-right:8px;vertical-align:middle;overflow:hidden}.pbar i{display:block;height:100%}.pbar i.pos{background:var(--pos)}.pbar i.neg{background:var(--neg)}
.cbar{width:120px;position:relative}.cbar span{position:absolute;top:50%;height:6px;margin-top:-3px;border-radius:3px}.cbar span.pos{background:var(--pos)}.cbar span.neg{background:var(--neg)}
.side{padding:1px 8px;border-radius:6px;font-size:12px;font-weight:600}.side.pos{background:var(--posbg);color:var(--pos)}.side.neg{background:var(--negbg);color:var(--neg)}
.pos{color:var(--pos)}.neg{color:var(--neg)}.total td{font-weight:600}.scroll{overflow-x:auto}
#eqchart{position:relative;min-height:280px}#eqchart svg{display:block;max-width:100%}
.bars{width:100%;height:auto;display:block;margin-bottom:10px}
.grid{stroke:var(--line)}.zero{stroke:var(--muted);opacity:.6}.ax{fill:var(--muted);font-size:11.5px}.startline{stroke:var(--muted);stroke-dasharray:4 4;opacity:.7}.hover{stroke:var(--muted)}
.bpos{fill:var(--pos)}.bneg{fill:var(--neg)}.bpos:hover,.bneg:hover{opacity:.75}
.tip{position:absolute;pointer-events:none;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12.5px;box-shadow:0 4px 14px rgba(0,0,0,.15);white-space:nowrap}
.foot{color:var(--muted);font-size:12.5px;margin-top:16px}
.chip.warn{background:rgba(217,119,6,.15);color:#d97706}.rules td:first-child{white-space:normal;min-width:220px}
`;

// browser side: theme switch, tabs, account chart with ranges (no backticks or dollar-brace inside)
const CLIENT = String.raw`(function(){
var D=JSON.parse(document.getElementById('data').textContent);
var ls={get:function(k){try{return localStorage.getItem(k)}catch(e){return null}},set:function(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
function sgn(x){return x>0?'+':x<0?'−':''}
var root=document.documentElement;
document.getElementById('theme').onclick=function(){var cur=root.getAttribute('data-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'),n=cur==='dark'?'light':'dark';root.setAttribute('data-theme',n);ls.set('a1-theme',n)};
document.querySelectorAll('[data-tabs]').forEach(function(g){var name=g.getAttribute('data-tabs'),btns=[].slice.call(g.querySelectorAll('button'));
 function show(id){btns.forEach(function(b){b.classList.toggle('on',b.getAttribute('data-tab')===id)});document.querySelectorAll('[data-pane="'+name+'"]').forEach(function(p){p.hidden=p.getAttribute('data-id')!==id});ls.set('a1-tab-'+name,id)}
 btns.forEach(function(b){b.onclick=function(){show(b.getAttribute('data-tab'))}});var sv=ls.get('a1-tab-'+name);show(btns.some(function(b){return b.getAttribute('data-tab')===sv})?sv:btns[0].getAttribute('data-tab'))});
var range=ls.get('a1-range')||'all',rb=[].slice.call(document.querySelectorAll('#ranges button'));
function mark(){rb.forEach(function(b){b.classList.toggle('on',b.getAttribute('data-r')===range)})}
rb.forEach(function(b){b.onclick=function(){range=b.getAttribute('data-r');ls.set('a1-range',range);mark();draw()}});mark();
function dm(d){return ('0'+d.getDate()).slice(-2)+'.'+('0'+(d.getMonth()+1)).slice(-2)}
function draw(){
 var el=document.getElementById('eqchart');if(!el)return;
 var span={d:864e5,w:6048e5,m:2592e6}[range]||Infinity,last=D.h[D.h.length-1][0],h=D.h.filter(function(p){return p[0]>=last-span});if(h.length<2)h=D.h.slice(-2);
 var W=Math.max(el.clientWidth,280),H=280,L=62,R=12,T=14,B=28,t0=h[0][0],t1=Math.max(h[h.length-1][0],t0+36e5);
 var vals=h.map(function(p){return p[1]});if(range==='all')vals.push(D.dep);
 var lo=Math.min.apply(null,vals),hi=Math.max.apply(null,vals),sp=Math.max(hi-lo,D.dep*0.002),raw=sp/4,p10=Math.pow(10,Math.floor(Math.log10(raw)));
 var step=[1,2,2.5,5,10].map(function(m){return m*p10}).filter(function(s){return s>=raw})[0],ylo=Math.floor((lo-sp*0.06)/step)*step,yhi=Math.ceil((hi+sp*0.06)/step)*step;
 function X(t){return L+(t-t0)/(t1-t0)*(W-L-R)}function Y(v){return T+(1-(v-ylo)/(yhi-ylo))*(H-T-B)}
 var dec=step<1?2:step<10?1:0,s='';
 for(var v=ylo;v<=yhi+1e-9;v+=step){var y=Y(v);s+='<line class="grid" x1="'+L+'" x2="'+(W-R)+'" y1="'+y.toFixed(1)+'" y2="'+y.toFixed(1)+'"/><text class="ax" x="'+(L-8)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end">$'+v.toFixed(dec)+'</text>'}
 var hours=(t1-t0)/36e5,maxL=Math.max(3,Math.floor((W-L-R)/80)),xs=[1,2,3,6,12,24,48,168,336,720].filter(function(x){return hours/x<=maxL})[0]||720,xst=xs*36e5,tz=new Date().getTimezoneOffset()*6e4;
 for(var t=Math.ceil((t0-tz)/xst)*xst+tz;t<=t1;t+=xst){var d=new Date(t),lab=xs<24?('0'+d.getHours()).slice(-2)+':00'+(d.getHours()===0?' '+dm(d):''):dm(d);s+='<text class="ax" x="'+X(t).toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle">'+lab+'</text>'}
 if(D.dep>=ylo&&D.dep<=yhi){var yd=Y(D.dep);s+='<line class="startline" x1="'+L+'" x2="'+(W-R)+'" y1="'+yd.toFixed(1)+'" y2="'+yd.toFixed(1)+'"/><text class="ax" x="'+(W-R-4)+'" y="'+(yd-6).toFixed(1)+'" text-anchor="end">старт $'+D.dep+'</text>'}
 var pts=h.map(function(p){return [X(p[0]),Y(p[1]),p[0],p[1]]}),line=pts.map(function(p,i){return (i?'L':'M')+p[0].toFixed(1)+','+p[1].toFixed(1)}).join('');
 var ch=h[h.length-1][1]-h[0][1],col=ch>=0?'var(--pos)':'var(--neg)';
 s='<defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:'+col+';stop-opacity:.28"/><stop offset="1" style="stop-color:'+col+';stop-opacity:0"/></linearGradient></defs>'+s
  +'<path d="'+line+'L'+pts[pts.length-1][0].toFixed(1)+','+(H-B)+'L'+pts[0][0].toFixed(1)+','+(H-B)+'Z" fill="url(#ga)"/>'
  +'<path d="'+line+'" fill="none" style="stroke:'+col+'" stroke-width="2.2" stroke-linejoin="round"/>'
  +'<line id="hl" class="hover" y1="'+T+'" y2="'+(H-B)+'" style="display:none"/><circle id="hd" r="4.5" style="fill:'+col+';stroke:var(--panel);stroke-width:2;display:none"/>';
 el.innerHTML='<svg viewBox="0 0 '+W+' '+H+'" width="'+W+'" height="'+H+'" role="img" aria-label="Счёт во времени">'+s+'</svg><div class="tip" style="display:none"></div>';
 var rc=document.getElementById('rchg');if(rc){rc.className='chip '+(ch>0?'pos':ch<0?'neg':'');rc.textContent=sgn(ch)+'$'+Math.abs(ch).toFixed(2)+' · '+sgn(ch)+Math.abs(100*ch/h[0][1]).toFixed(2)+'%'}
 var svg=el.querySelector('svg'),tip=el.querySelector('.tip'),hl=document.getElementById('hl'),hd=document.getElementById('hd');
 svg.addEventListener('mousemove',function(e){var r=svg.getBoundingClientRect(),x=(e.clientX-r.left)*W/r.width,b=pts[0];pts.forEach(function(p){if(Math.abs(p[0]-x)<Math.abs(b[0]-x))b=p});
  hl.setAttribute('x1',b[0]);hl.setAttribute('x2',b[0]);hl.style.display='';hd.setAttribute('cx',b[0]);hd.setAttribute('cy',b[1]);hd.style.display='';
  var c=b[3]-D.dep;tip.innerHTML=new Date(b[2]).toLocaleString('ru',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+'<br><b>$'+b[3].toFixed(2)+'</b> <span class="'+(c>=0?'pos':'neg')+'">'+sgn(c)+'$'+Math.abs(c).toFixed(2)+'</span> от старта';
  tip.style.display='';tip.style.left=Math.min(b[0]+12,W-200)+'px';tip.style.top=Math.max(b[1]-56,0)+'px'});
 svg.addEventListener('mouseleave',function(){tip.style.display='none';hl.style.display='none';hd.style.display='none'});
}
var rt;window.addEventListener('resize',function(){clearTimeout(rt);rt=setTimeout(draw,150)});draw();
})();`;

await fetchPrices(); await daily();
setInterval(fetchPrices, 15_000); setInterval(daily, 60_000); setInterval(() => { if (!busy) settle(); }, 15 * 60_000); settle();
setInterval(() => { if (pricesAt) { const e = +equity().toFixed(2); st.history.push([Date.now(), e]); dayRec(Date.now()).eq = e; if (st.history.length > 6000) st.history.splice(0, 1000); save(); } }, 15 * 60_000);
// terminal page (/): exchange-style view of the same paper account; the previous dashboard stays at /old
const term: TermSource = () => ({ st, px, equity: equity(), unreal: unreal(), status, exchange: BX_MODE ? 'bingx' : 'binance', algoName: NAME[ALGO], fresh: Date.now() - pricesAt < 60_000, targetN: Object.keys(target).length, dataDay });
createServer((req, res) => {
  if (req.url !== '/old' && handleTerminal(req, res, term)) return;
  if (req.url === '/api') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ equity: equity(), state: st, target })); }
  else if (req.url === '/report' && existsSync(join(DIR, 'report.html'))) { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(readFileSync(join(DIR, 'report.html'))); }
  else { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(page()); }
}).listen(PORT, process.env.HOST ?? '0.0.0.0', () => console.log(`монитор: http://localhost:${PORT}`));

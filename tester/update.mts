// Brings the daily bundle up to yesterday (UTC) from the public futures API of the chosen exchange (no keys needed).
//   npx tsx tester/update.mts                               candles only
//   npx tsx tester/update.mts --funding                     also fills funding for the last 3 days
//   npx tsx tester/update.mts --funding-from 2026-08-01     fills funding for every day since that date that has none yet
//   EXCHANGE=bingx npx tsx tester/update.mts --build        BingX: builds tester/data/daily-bingx.json.gz from scratch (long: about an hour)
//   EXCHANGE=bingx npx tsx tester/update.mts --history      BingX: adds the missing older history to the coins already in the file
// Binance (default): tester/data/daily.json.gz. Symbols that are no longer traded stay in the file as they are.
// BingX: tester/data/daily-bingx.json.gz. USDT perpetuals in trading only, without stock / commodity / forex contracts (NC...).
//   Daily history from 2021-05. BingX does not list delisted contracts, so dead coins are missing from the history (survivorship).
//   Quote volume = base volume × typical price (BingX daily candles carry the base volume only).
//   Funding history in the BingX API exists from about mid-2024 and the API sometimes answers with an empty list (asked again);
//   days before that, or days BingX does not return, take the Binance funding of the same coin and day when there is one.
// Only completed daily candles are stored. Funding is the sum of the day's settlements (UTC day of the settlement time);
// a day with funding 0 is treated as "not loaded yet" and asked again.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAY, DIR, EXCHANGE, bundlePath, type Bundle, type Coin } from './engine.mts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sig = (x: number) => Number(x.toPrecision(7));
type Ex = 'binance' | 'bingx';
// written to a temporary file and renamed: two monitors updating the same bundle at 00:00 never leave a half-written file
const save = (b: Bundle, ex: Ex = EXCHANGE) => { b.built = new Date().toISOString().slice(0, 10); const f = bundlePath(ex), tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, gzipSync(Buffer.from(JSON.stringify(b)), { level: 6 })); renameSync(tmp, f); };
const load = (ex: Ex = EXCHANGE): Bundle => existsSync(bundlePath(ex)) ? JSON.parse(gunzipSync(readFileSync(bundlePath(ex))).toString('utf8')) : { version: 1, built: '', source: ex === 'bingx' ? 'BingX USDT-M perpetuals, daily candles (UTC), funding summed per day (Binance funding where BingX has none); no delisted symbols' : 'Binance USDT-M perpetuals', coins: [] };

// ---------------------------------------------------------------- Binance
const API = 'https://fapi.binance.com';
async function get(path: string): Promise<any> {
  for (let a = 0; a < 4; a++) {
    try { const r = await fetch(API + path); if (r.status === 429 || r.status === 418) { await sleep(20_000); continue; } if (!r.ok) throw new Error(`${r.status}`); return await r.json(); }
    catch (e) { if (a === 3) throw e; await sleep(1500 * (a + 1)); }
  }
}
async function liveSymbols(ex: Ex = EXCHANGE): Promise<string[]> {
  if (ex === 'bingx') return bxSymbols();
  const info = await get('/fapi/v1/exchangeInfo');
  return info.symbols.filter((x: any) => x.contractType === 'PERPETUAL' && x.status === 'TRADING' && x.quoteAsset === 'USDT' && (x.underlyingType ?? 'COIN') === 'COIN').map((x: any) => x.symbol);
}

// ---------------------------------------------------------------- BingX
const BXA = 'https://open-api.bingx.com/openApi/swap';
const bxName = (s: string) => s.replace(/USDT$/, '-USDT');
async function bxGet(path: string): Promise<any> {
  for (let a = 0; a < 4; a++) {
    try { const r = await fetch(BXA + path); if (r.status === 429) { await sleep(10_000); continue; } if (!r.ok) throw new Error(`${r.status}`); const j: any = await r.json(); if (j.code !== 0) throw new Error(`code ${j.code} ${j.msg ?? ''}`); return j.data; }
    catch (e) { if (a === 3) throw e; await sleep(1500 * (a + 1)); }
  }
}
const bxLaunch = new Map<string, number>();   // symbol -> UTC day the contract was launched on BingX
async function bxSymbols(): Promise<string[]> {
  const a: any[] = (await bxGet('/v2/quote/contracts')).filter((x: any) => x.currency === 'USDT' && +x.status === 1 && !String(x.symbol).startsWith('NC'));
  for (const x of a) bxLaunch.set(String(x.symbol).replace('-', ''), Math.floor(+x.launchTime / DAY));
  return a.map((x) => String(x.symbol).replace('-', ''));
}
/** Completed daily candles from `fromDay` on, oldest first, ending before `endMs`. The API returns the newest 1000 candles before
 *  endTime and now and then an empty list: an empty page is asked again while the contract's launch day is not reached yet. */
async function bxKlines(s: string, fromDay: number, endMs = Date.now()): Promise<any[]> {
  const out = new Map<number, any>(), start = Math.max(fromDay, bxLaunch.get(s) ?? 0); let end = endMs;
  for (let k = 0; k < 12; k++) {
    let a: any[] = [];
    for (let r = 0; r < 4; r++) { a = (await bxGet(`/v3/quote/klines?symbol=${encodeURIComponent(bxName(s))}&interval=1d&endTime=${end}&limit=1000`)) ?? []; if (a.length || end <= (start + 1) * DAY) break; await sleep(800); }
    if (!a.length) break;
    for (const x of a) out.set(+x.time, x);
    const mn = Math.min(...a.map((x) => +x.time)); if (mn <= (start + 1) * DAY) break; end = mn - 1; await sleep(120);
  }
  return [...out.values()].filter((x) => +x.time >= fromDay * DAY && +x.time < endMs && +x.time + DAY <= Date.now() && +x.close > 0).sort((a, z) => +a.time - +z.time);
}
/** BingX: adds the older history in front of the coins already in the bundle (for a bundle built with a too short history). */
export async function bxHistory(log: (s: string) => void = console.log): Promise<Bundle> {
  const b = load('bingx'); await bxSymbols(); let added = 0, n = 0;
  for (const c of b.coins) {
    const l = bxLaunch.get(c.s); if (l === undefined || c.d[0] <= l + 1) continue;
    n++;
    try {
      const rows = (await bxKlines(c.s, 0, c.d[0] * DAY)).filter((x) => Math.floor(+x.time / DAY) < c.d[0]);
      if (rows.length) {
        const D = rows.map((x) => Math.floor(+x.time / DAY));
        c.d = [...D, ...c.d]; c.o = [...rows.map((x) => sig(+x.open)), ...c.o]; c.h = [...rows.map((x) => sig(+x.high)), ...c.h]; c.l = [...rows.map((x) => sig(+x.low)), ...c.l];
        c.c = [...rows.map((x) => sig(+x.close)), ...c.c]; c.v = [...rows.map((x) => Math.round(+x.volume * ((+x.high + +x.low + +x.close) / 3))), ...c.v]; c.f = [...rows.map(() => 0), ...c.f]; added += rows.length;
      }
    } catch (e) { log(`${c.s}: история не получена (${(e as Error).message})`); }
    await sleep(120);
    if (n % 50 === 0) { save(b, 'bingx'); log(`история: ${n} монет, добавлено ${added} свечей…`); }
  }
  save(b, 'bingx'); log(`история (bingx): добавлено ${added} свечей по ${n} монетам`);
  return b;
}

// ---------------------------------------------------------------- candles
export async function update(opts: { funding?: boolean; exchange?: Ex; log?: (s: string) => void } = {}): Promise<{ bundle: Bundle; added: number; lastDay: number }> {
  const ex = opts.exchange ?? EXCHANGE, log = opts.log ?? console.log, b = load(ex), by = new Map(b.coins.map((c) => [c.s, c])), today = Math.floor(Date.now() / DAY);
  const live = await liveSymbols(ex);
  let added = 0, n = 0;
  for (const s of live) {
    let c = by.get(s); const from = c ? c.d[c.d.length - 1] + 1 : ex === 'bingx' ? 0 : today - 1500;
    if (from >= today) continue;
    try {
      n++;
      const rows: { d: number; o: number; h: number; l: number; c: number; v: number }[] = ex === 'bingx'
        ? (await bxKlines(s, from)).map((x) => ({ d: Math.floor(+x.time / DAY), o: +x.open, h: +x.high, l: +x.low, c: +x.close, v: +x.volume * ((+x.high + +x.low + +x.close) / 3) }))
        : ((await get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=1d&startTime=${from * DAY}&limit=1500`)) as any[]).filter((r) => r[0] + DAY <= Date.now() && +r[4] > 0).map((r) => ({ d: Math.floor(r[0] / DAY), o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[7] }));
      if (rows.length) {
        if (!c) { if (rows.length < 30) continue; c = { s, delisted: 0, d: [], o: [], h: [], l: [], c: [], v: [], f: [] } as Coin; b.coins.push(c); by.set(s, c); }
        for (const r of rows) { if (c.d.length && r.d <= c.d[c.d.length - 1]) continue; c.d.push(r.d); c.o.push(sig(r.o)); c.h.push(sig(r.h)); c.l.push(sig(r.l)); c.c.push(sig(r.c)); c.v.push(Math.round(r.v)); c.f.push(0); added++; }
      }
    } catch (e) { log(`${s}: не обновлено (${(e as Error).message})`); }
    await sleep(ex === 'bingx' ? 120 : 60);
    if (n % 100 === 0) log(`обновление данных: ${n} монет…`);
  }
  let lastDay = 0; for (const c of b.coins) lastDay = Math.max(lastDay, c.d[c.d.length - 1]);
  if (added) save(b, ex);
  log(`данные (${ex}): добавлено ${added} дневных свечей, последний день ${new Date(lastDay * DAY).toISOString().slice(0, 10)}`);
  if (opts.funding) await fillFunding({ bundle: b, live, days: 3, log, exchange: ex });
  return { bundle: b, added, lastDay };
}

// ---------------------------------------------------------------- funding
const BX_FUND_FROM = Math.floor(Date.parse('2024-06-01T00:00:00Z') / DAY);   // BingX funding history starts around here
let binanceF: Map<string, Map<number, number>> | null = null;
function binanceFunding() {   // Binance funding of the same coin and day: fallback for BingX
  if (binanceF) return binanceF; binanceF = new Map();
  const f = join(DIR, 'data', 'daily.json.gz'); if (!existsSync(f)) return binanceF;
  const b: Bundle = JSON.parse(gunzipSync(readFileSync(f)).toString('utf8'));
  for (const c of b.coins) { const m = new Map<number, number>(); c.d.forEach((d, j) => { if (c.f[j]) m.set(d, c.f[j]); }); binanceF.set(c.s, m); }
  return binanceF;
}
const BX_FUND_MINVOL = 1e6;   // BingX: funding is loaded only for days on which the coin trades at least $1M a day (30-day mean)
/** Fills funding for days that have none yet (0), for symbols still traded, from `fromDay` (or the last `days` days) on.
 *  BingX: only days on which the coin is liquid enough to be traded (30-day mean BingX volume >= $1M). */
export async function fillFunding(opts: { fromDay?: number; days?: number; bundle?: Bundle; live?: string[]; exchange?: Ex; log?: (s: string) => void } = {}): Promise<{ filled: number; asked: number }> {
  const ex = opts.exchange ?? EXCHANGE, log = opts.log ?? console.log, b = opts.bundle ?? load(ex), live = new Set(opts.live ?? (await liveSymbols(ex)));
  const from = opts.fromDay ?? Math.floor(Date.now() / DAY) - (opts.days ?? 3);
  let filled = 0, asked = 0, coins = 0, fromBinance = 0;
  for (const c of b.coins) {
    if (!live.has(c.s)) continue;
    const idx: number[] = []; let sum30 = 0;
    for (let j = 0; j < c.d.length; j++) {
      const liquid = ex !== 'bingx' || (j >= 30 && sum30 / 30 >= BX_FUND_MINVOL);
      if (c.d[j] >= from && !c.f[j] && liquid) idx.push(j);
      sum30 += c.v[j]; if (j >= 30) sum30 -= c.v[j - 30];
    }
    if (!idx.length) continue;
    coins++; const sum = new Map<number, number>();
    try {
      if (ex === 'bingx') {
        const want = idx.filter((j) => c.d[j] >= BX_FUND_FROM).map((j) => c.d[j]), wins: [number, number][] = [];
        for (const x of want) { const w = wins[wins.length - 1]; if (w && x - w[0] < 30 && x - w[1] <= 5) w[1] = x; else wins.push([x, x]); }
        for (const [a, z] of wins) {
          let data: any[] = [];
          for (let k = 0; k < 3 && !data.length; k++) { data = (await bxGet(`/v2/quote/fundingRate?symbol=${encodeURIComponent(bxName(c.s))}&startTime=${a * DAY}&endTime=${(z + 1) * DAY - 1}&limit=1000`)) ?? []; asked++; await sleep(data.length ? 150 : 700); }
          for (const x of data) { const d = Math.floor(+x.fundingTime / DAY); sum.set(d, (sum.get(d) ?? 0) + +x.fundingRate); }
        }
      } else {
        const end = (c.d[idx[idx.length - 1]] + 1) * DAY; let t = c.d[idx[0]] * DAY;
        while (t < end) {
          const a: any[] = await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(c.s)}&startTime=${t}&endTime=${end - 1}&limit=1000`); asked++; await sleep(650);
          for (const x of a) { const d = Math.floor(x.fundingTime / DAY); sum.set(d, (sum.get(d) ?? 0) + +x.fundingRate); }
          if (a.length < 1000) break; t = a[a.length - 1].fundingTime + 1;
        }
      }
    } catch (e) { log(`${c.s}: фандинг не получен (${(e as Error).message})`); }
    const fb = ex === 'bingx' ? binanceFunding().get(c.s) : undefined;
    for (const j of idx) { const v = sum.get(c.d[j]) || fb?.get(c.d[j]); if (v) { c.f[j] = +v.toFixed(7); filled++; if (!sum.get(c.d[j])) fromBinance++; } }
    if (coins % 50 === 0) { save(b, ex); log(`фандинг: ${coins} монет, заполнено ${filled} дней…`); }
  }
  if (filled) save(b, ex);
  log(`фандинг (${ex}): заполнено ${filled} дней по ${coins} монетам${ex === 'bingx' ? `, из них по Binance ${fromBinance}` : ''}, запросов ${asked}`);
  return { filled, asked };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--funding-from'), main = async () => {
    if (process.argv.includes('--history')) { const b = await bxHistory(); await fillFunding({ bundle: b, fromDay: 0 }); }
    else if (process.argv.includes('--build')) { const { bundle } = await update(); await fillFunding({ bundle, fromDay: 0 }); }
    else if (i > 0) await fillFunding({ fromDay: Math.floor(Date.parse(process.argv[i + 1] + 'T00:00:00Z') / DAY) });
    else await update({ funding: process.argv.includes('--funding') });
  };
  main().catch((e) => { console.error(e); process.exit(1); });
}

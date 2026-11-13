// Brings tester/data/daily.json.gz up to yesterday (UTC) from the public Binance futures API (no keys needed).
//   npx tsx tester/update.mts                               candles only (about a minute)
//   npx tsx tester/update.mts --funding                     also fills funding for the last 3 days (a few minutes)
//   npx tsx tester/update.mts --funding-from 2026-08-01     fills funding for every day since that date that has none yet
// Symbols that are no longer traded stay in the file as they are. Only completed daily candles are stored.
// Funding is the sum of the day's settlements (UTC day of the settlement time). A day with funding 0 is treated as
// "not loaded yet" and asked again; for symbols that are no longer traded funding is not asked.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { BUNDLE, DAY, readBundle, type Bundle, type Coin } from './engine.mts';

const API = 'https://fapi.binance.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get(path: string): Promise<any> {
  for (let a = 0; a < 4; a++) {
    try { const r = await fetch(API + path); if (r.status === 429 || r.status === 418) { await sleep(20_000); continue; } if (!r.ok) throw new Error(`${r.status}`); return await r.json(); }
    catch (e) { if (a === 3) throw e; await sleep(1500 * (a + 1)); }
  }
}
const sig = (x: number) => Number(x.toPrecision(7));
const save = (b: Bundle) => { b.built = new Date().toISOString().slice(0, 10); writeFileSync(BUNDLE, gzipSync(Buffer.from(JSON.stringify(b)), { level: 6 })); };
async function liveSymbols(): Promise<string[]> {
  const info = await get('/fapi/v1/exchangeInfo');
  return info.symbols.filter((x: any) => x.contractType === 'PERPETUAL' && x.status === 'TRADING' && x.quoteAsset === 'USDT' && (x.underlyingType ?? 'COIN') === 'COIN').map((x: any) => x.symbol);
}

export async function update(opts: { funding?: boolean; log?: (s: string) => void } = {}): Promise<{ bundle: Bundle; added: number; lastDay: number }> {
  const log = opts.log ?? console.log, b = readBundle(), by = new Map(b.coins.map((c) => [c.s, c])), today = Math.floor(Date.now() / DAY);
  const live = await liveSymbols();
  let added = 0, n = 0;
  for (const s of live) {
    let c = by.get(s); const from = c ? c.d[c.d.length - 1] + 1 : today - 1500;
    if (from >= today) continue;
    try {
      const k: any[] = await get(`/fapi/v1/klines?symbol=${encodeURIComponent(s)}&interval=1d&startTime=${from * DAY}&limit=1500`); n++;
      const rows = k.filter((r) => r[0] + DAY <= Date.now() && +r[4] > 0);
      if (rows.length) {
        if (!c) { if (rows.length < 30) continue; c = { s, delisted: 0, d: [], o: [], h: [], l: [], c: [], v: [], f: [] } as Coin; b.coins.push(c); by.set(s, c); }
        for (const r of rows) { const d = Math.floor(r[0] / DAY); if (c.d.length && d <= c.d[c.d.length - 1]) continue; c.d.push(d); c.o.push(sig(+r[1])); c.h.push(sig(+r[2])); c.l.push(sig(+r[3])); c.c.push(sig(+r[4])); c.v.push(Math.round(+r[7])); c.f.push(0); added++; }
      }
    } catch (e) { log(`${s}: не обновлено (${(e as Error).message})`); }
    await sleep(60);
    if (n % 100 === 0) log(`обновление данных: ${n} монет…`);
  }
  let lastDay = 0; for (const c of b.coins) lastDay = Math.max(lastDay, c.d[c.d.length - 1]);
  if (added) save(b);
  log(`данные: добавлено ${added} дневных свечей, последний день ${new Date(lastDay * DAY).toISOString().slice(0, 10)}`);
  if (opts.funding) await fillFunding({ bundle: b, live, days: 3, log });
  return { bundle: b, added, lastDay };
}

/** Fills funding for days that have none yet (0), for symbols still traded, from `fromDay` (or the last `days` days) on. */
export async function fillFunding(opts: { fromDay?: number; days?: number; bundle?: Bundle; live?: string[]; log?: (s: string) => void } = {}): Promise<{ filled: number; asked: number }> {
  const log = opts.log ?? console.log, b = opts.bundle ?? readBundle(), live = new Set(opts.live ?? (await liveSymbols()));
  const from = opts.fromDay ?? Math.floor(Date.now() / DAY) - (opts.days ?? 3);
  let filled = 0, asked = 0, coins = 0;
  for (const c of b.coins) {
    if (!live.has(c.s)) continue;
    const idx: number[] = []; for (let j = 0; j < c.d.length; j++) if (c.d[j] >= from && !c.f[j]) idx.push(j);
    if (!idx.length) continue;
    coins++; const sum = new Map<number, number>(), end = (c.d[idx[idx.length - 1]] + 1) * DAY; let t = c.d[idx[0]] * DAY;
    try {
      while (t < end) {
        const a: any[] = await get(`/fapi/v1/fundingRate?symbol=${encodeURIComponent(c.s)}&startTime=${t}&endTime=${end - 1}&limit=1000`); asked++; await sleep(650);
        for (const x of a) { const d = Math.floor(x.fundingTime / DAY); sum.set(d, (sum.get(d) ?? 0) + +x.fundingRate); }
        if (a.length < 1000) break; t = a[a.length - 1].fundingTime + 1;
      }
    } catch (e) { log(`${c.s}: фандинг не получен (${(e as Error).message})`); continue; }
    for (const j of idx) { const v = sum.get(c.d[j]); if (v) { c.f[j] = +v.toFixed(7); filled++; } }
    if (coins % 50 === 0) log(`фандинг: ${coins} монет, заполнено ${filled} дней…`);
  }
  if (filled) save(b);
  log(`фандинг: заполнено ${filled} дней по ${coins} монетам, запросов ${asked}`);
  return { filled, asked };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--funding-from'), main = async () => {
    if (i > 0) await fillFunding({ fromDay: Math.floor(Date.parse(process.argv[i + 1] + 'T00:00:00Z') / DAY) });
    else await update({ funding: process.argv.includes('--funding') });
  };
  main().catch((e) => { console.error(e); process.exit(1); });
}

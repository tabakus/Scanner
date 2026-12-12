/**
 * Does our liquidation map pull the price? Replays LiqMap on 5m bars + Binance OI and scores, every hour:
 *  (a) imbalance: more short liquidations above than long below → expect up (magnet), and the move that followed;
 *  (b) touch: the heaviest band each side vs a mirror level at the same distance on the other side.
 * Usage: npx tsx tester/liq-check.mts [variant=even|taker]
 */
import { readFileSync } from 'node:fs';
import { LiqMap } from '../web/src/ta/liqmap.ts';

/** Data: 5m bars + open interest at each bar's start, exported from the TITAN archive by tester/liq-export.py. */
const LIQ_COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'LTC', 'BCH', 'NEAR',
  'ATOM', 'UNI', 'FIL', 'SUI', 'APT', 'ARB', 'OP'].map((s) => s + 'USDT');
const LIQ_FROM = Date.UTC(2023, 0, 1);
const LIQ_TO = Date.UTC(2026, 10, 1);
interface Bar { time: number; open: number; high: number; low: number; close: number; vol: number; buy: number; oi: number }
const M5 = 3e5;

function bars(symbol: string): Bar[] {
  const buf = readFileSync(`tester/data/liq/titan/${symbol}.bin`);
  const n = buf.readInt32LE(0);
  const t = new Uint32Array(buf.buffer, buf.byteOffset + 4, n);
  const col = (k: number) => new Float32Array(buf.buffer.slice(buf.byteOffset + 4 + 4 * n + 4 * n * k, buf.byteOffset + 4 + 4 * n + 4 * n * (k + 1)));
  const [o, h, l, c, v, by, oi] = [0, 1, 2, 3, 4, 5, 6].map(col) as Float32Array[];
  return Array.from({ length: n }, (_, i) => ({ time: t[i]! * 60000, open: o![i]!, high: h![i]!, low: l![i]!, close: c![i]!, vol: v![i]!, buy: by![i]!, oi: oi![i]! }));
}

const variant = process.argv[2] ?? 'even';
const H = [48, 144, 288]; // 4h, 12h, 24h in 5m bars
interface Obs { coin: string; time: number; imb: number; fwd: number[]; touch: { up: number; dn: number; mirUp: number; mirDn: number; heavyUp: boolean } | null; rel: number }
const obs: Obs[] = [];
for (const coin of LIQ_COINS) {
  let b: Bar[];
  try { b = bars(coin); } catch { console.error(`${coin}: нет файла`); continue; }
  const m = new LiqMap();
  let last = 0;
  const r5: number[] = [];
  for (let i = 0; i < b.length - H.at(-1)!; i++) {
    const x = b[i]!;
    const v = x.oi || last;
    if (v > 0) last = v;
    m.step(x, v, variant === 'taker' && x.vol > 0 ? x.buy / x.vol : 0.5);
    if (i > 0) r5.push(Math.log(x.close / b[i - 1]!.close));
    if (x.time < LIQ_FROM || (x.time + M5) % 36e5 !== 0 || !last) continue;
    const recent = r5.slice(-2016);
    const sd24 = Math.sqrt(recent.reduce((s, r) => s + r * r, 0) / recent.length) * Math.sqrt(288);
    const span = 2.5 * sd24;
    const c = x.close;
    const t = m.totals(c * (1 - span), c * (1 + span));
    const tot = t.longs + t.shorts;
    const imb = tot > 0 ? (t.shorts - t.longs) / tot : 0;
    const fwd = H.map((h) => (b[i + h]!.close / c - 1) * 100);
    const cl = m.clusters(c, span, 0.005);
    let touch: Obs['touch'] = null;
    const up = cl.above[0], dn = cl.below[0];
    if (up && dn) {
      const fut = b.slice(i + 1, i + 1 + 288);
      const hi = Math.max(...fut.map((y) => y.high)), lo = Math.min(...fut.map((y) => y.low));
      const du = up.price / c - 1, dd = 1 - dn.price / c;
      touch = { up: hi >= up.price ? 1 : 0, dn: lo <= dn.price ? 1 : 0, mirUp: lo <= c * (1 - du) ? 1 : 0, mirDn: hi >= c * (1 + dd) ? 1 : 0, heavyUp: up.qty > dn.qty };
    }
    obs.push({ coin, time: x.time, imb, fwd, touch, rel: tot / last });
  }
  console.error(`${coin}: ${b.length} свечей`);
}

// Market move at the same hour, to separate skill from the market's drift.
const mk = new Map<number, number[]>();
for (const o of obs) { const a = mk.get(o.time) ?? [0, 0, 0, 0]; o.fwd.forEach((f, k) => (a[k]! += f)); a[3]!++; mk.set(o.time, a); }
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const f = (x: number, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d);
const mid = (LIQ_FROM + LIQ_TO) / 2;
console.log(`\n=== карта ликвидаций (${variant}), ${obs.length} часов, 20 монет, 2023–10.2026 ===`);
for (const [name, ss] of [['весь период', obs], ['1-я половина', obs.filter((o) => o.time < mid)], ['2-я половина', obs.filter((o) => o.time >= mid)]] as const) {
  console.log(`\n— ${name}`);
  for (const thr of [0.2, 0.4]) {
    const act = ss.filter((o) => Math.abs(o.imb) >= thr);
    const line = H.map((h, k) => {
      const hit = mean(act.map((o) => (Math.sign(o.fwd[k]!) === Math.sign(o.imb) ? 1 : 0))) * 100;
      const ex = mean(act.map((o) => { const a = mk.get(o.time)!; return Math.sign(o.imb) * (o.fwd[k]! - a[k]! / a[3]!); }));
      // t over daily averages (one independent-ish value per day; 24h windows overlap within a day).
      const days = new Map<number, number[]>();
      for (const o of act) { const a = mk.get(o.time)!; const d = Math.floor(o.time / 864e5); (days.get(d) ?? days.set(d, []).get(d)!).push(Math.sign(o.imb) * (o.fwd[k]! - a[k]! / a[3]!)); }
      const dm = [...days.values()].map(mean);
      const mu = mean(dm), sd = Math.sqrt(mean(dm.map((x) => (x - mu) ** 2)));
      const t = (mu / (sd / Math.sqrt(dm.length))) / Math.sqrt(Math.max(1, h / 288));
      return `${h / 12}ч: угадал ${hit.toFixed(1)}%, сверх рынка ${f(ex)}% (t=${f(t, 1)})`;
    }).join(' | ');
    console.log(`  перекос ≥${thr} (n=${act.length}, к большей стороне): ${line}`);
  }
  const tt = ss.filter((o) => o.touch).map((o) => o.touch!);
  const pct = (xs: number[]) => (mean(xs) * 100).toFixed(1) + '%';
  console.log(`  касание за 24ч: кластер сверху ${pct(tt.map((t) => t.up))} против зеркала снизу ${pct(tt.map((t) => t.mirUp))}; кластер снизу ${pct(tt.map((t) => t.dn))} против зеркала сверху ${pct(tt.map((t) => t.mirDn))}`);
  const heavy = tt.map((t) => (t.heavyUp ? [t.up, t.mirUp] : [t.dn, t.mirDn]));
  console.log(`  более тяжёлый кластер: касание ${pct(heavy.map((x) => x[0]!))} против зеркала ${pct(heavy.map((x) => x[1]!))}`);
}

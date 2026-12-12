/** Scores the samples from ta-accuracy.mts. Usage: npx tsx tester/ta-report.mts 1h 365 [step] */
import { readFileSync } from 'node:fs';
import { HORIZONS, type Sample } from './ta-accuracy.mts';

const [tf = '1h', days = '365', stepArg = '2'] = process.argv.slice(2);
const step = +stepArg;
const all: Sample[] = JSON.parse(readFileSync(`tester/data/ta/samples_${tf}_${days}.json`, 'utf8'));
const COST = 0.1; // taker + taker on BingX, %

// Market move at the same moment: the average forward move across coins, to tell skill from riding the market.
const byTime = new Map<number, Sample[]>();
for (const s of all) (byTime.get(s.time) ?? byTime.set(s.time, []).get(s.time)!).push(s);
const mkt = new Map<number, number[]>();
for (const [t, ss] of byTime) mkt.set(t, HORIZONS.map((_, k) => ss.reduce((a, s) => a + s.fwdPct[k]!, 0) / ss.length));

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
/** t-stat over per-time averages, shrunk for overlapping windows (horizon > step). */
function tstat(ss: Sample[], val: (s: Sample) => number, h: number): number {
  const per = new Map<number, number[]>();
  for (const s of ss) (per.get(s.time) ?? per.set(s.time, []).get(s.time)!).push(val(s));
  const xs = [...per.values()].map(mean);
  const m = mean(xs);
  const sd = Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
  return (m / (sd / Math.sqrt(xs.length))) / Math.sqrt(Math.max(1, h / step));
}
function corr(a: number[], b: number[]): number {
  const ma = mean(a), mb = mean(b);
  let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < a.length; i++) { s += (a[i]! - ma) * (b[i]! - mb); sa += (a[i]! - ma) ** 2; sb += (b[i]! - mb) ** 2; }
  return s / Math.sqrt(sa * sb || 1);
}
const f = (x: number, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d);

function row(name: string, ss: Sample[], dir: (s: Sample) => number, k: number): string {
  const h = HORIZONS[k]!;
  const act = ss.filter((s) => dir(s) !== 0);
  if (act.length < 30) return `  ${name.padEnd(26)} n=${act.length}`;
  const hit = mean(act.map((s) => (Math.sign(s.fwdPct[k]!) === dir(s) ? 1 : 0))) * 100;
  const ret = mean(act.map((s) => dir(s) * s.fwdPct[k]!));
  const ex = mean(act.map((s) => dir(s) * (s.fwdPct[k]! - mkt.get(s.time)![k]!)));
  const t = tstat(act, (s) => dir(s) * s.fwdPct[k]!, h);
  return `  ${name.padEnd(26)} n=${String(act.length).padStart(6)}  угадал ${hit.toFixed(1)}%  ход ${f(ret)}%  сверх рынка ${f(ex)}%  t=${f(t, 1)}  после комиссии ${f(ret - COST)}%`;
}

const t0 = all.reduce((m, s) => Math.min(m, s.time), Infinity), t1 = all.reduce((m, s) => Math.max(m, s.time), -Infinity);
console.log(`\n=== ${tf}, ${all.length} точек, ${new Date(t0).toISOString().slice(0, 10)} … ${new Date(t1).toISOString().slice(0, 10)} ===`);
const mid = (t0 + t1) / 2;
for (let k = 0; k < HORIZONS.length; k++) {
  const h = HORIZONS[k]!;
  console.log(`\n— через ${h} свечей. Рынок в среднем: ${f(mean(all.map((s) => s.fwdPct[k]!)))}%, вверх ${(mean(all.map((s) => (s.fwdPct[k]! > 0 ? 1 : 0))) * 100).toFixed(1)}%`);
  console.log(row('любой перевес', all, (s) => s.lean, k));
  for (const [lo, hi] of [[50, 53], [53, 56], [56, 60], [60, 101]] as const) {
    console.log(row(`перевес ${lo}–${hi === 101 ? '…' : hi - 1}%`, all.filter((s) => s.percent >= lo && s.percent < hi), (s) => s.lean, k));
  }
  console.log(row('сильный, 1-я половина', all.filter((s) => s.percent >= 60 && s.time < mid), (s) => s.lean, k));
  console.log(row('сильный, 2-я половина', all.filter((s) => s.percent >= 60 && s.time >= mid), (s) => s.lean, k));
  console.log(row('только вверх', all.filter((s) => s.lean > 0), (s) => s.lean, k));
  console.log(row('только вниз', all.filter((s) => s.lean < 0), (s) => s.lean, k));
}
console.log(`\n— модули: связь с ходом через ${HORIZONS[1]} свечей (корреляция; угадал и ход, когда модуль не молчит), 1-я / 2-я половина`);
const ids = Object.keys(all[0]!.modules);
for (const id of [...ids, 'СВОД']) {
  const v = (s: Sample) => (id === 'СВОД' ? s.score : s.modules[id] ?? 0);
  const part = (ss: Sample[]) => {
    const act = ss.filter((s) => Math.abs(v(s)) > 0.05);
    const c = corr(ss.map(v), ss.map((s) => s.fwdAtr[1]!));
    const hit = mean(act.map((s) => (Math.sign(s.fwdPct[1]!) === Math.sign(v(s)) ? 1 : 0))) * 100;
    const ret = mean(act.map((s) => Math.sign(v(s)) * s.fwdPct[1]!));
    return `корр ${f(c, 3)}  активен ${((act.length / ss.length) * 100).toFixed(0).padStart(3)}%  угадал ${hit.toFixed(1)}%  ход ${f(ret)}%`;
  };
  console.log(`  ${id.padEnd(12)} ${part(all.filter((s) => s.time < mid))}  |  ${part(all.filter((s) => s.time >= mid))}`);
}

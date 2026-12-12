/**
 * Does the expected-range cone cover what it promises? Share of closes h bars later inside the 68% and 95% bands.
 * Usage: npx tsx tester/range-check.mts tf days [k68 k95] — uses the klines cached by ta-accuracy.mts.
 */
import { COINS, END, klines } from './ta-accuracy.mts';
import { expectedRange } from '../web/src/ta/range.ts';

const MS: Record<string, number> = { '15m': 9e5, '1h': 36e5, '4h': 144e5 };
const [tf = '1h', days = '365', k68 = '1', k95 = '1.96', nArg = '200'] = process.argv.slice(2);
const ms = MS[tf]!;
const from = END - +days * 864e5;
const H = [4, 12, 24];
const res = { seasonal: H.map(() => ({ in68: 0, in95: 0, n: 0, z: [] as number[] })), flat: H.map(() => ({ in68: 0, in95: 0, n: 0, z: [] as number[] })) };
const halves = [0, 0].map(() => H.map(() => ({ in68: 0, in95: 0, n: 0 })));
const mid = from + (END - from) / 2;
for (const coin of COINS) {
  const c = await klines(coin, tf, from - 500 * ms, END);
  for (let i = 500; i < c.length - 24; i += 3) {
    const win = c.slice(i - 499, i + 1);
    for (const [mode, seasonal] of [['seasonal', true], ['flat', false]] as const) {
      const bands = expectedRange(win, ms, H, { seasonal, k68: +k68, k95: +k95, n: +nArg });
      bands.forEach((b, k) => {
        const x = c[i + H[k]!]!.close;
        const r = res[mode][k]!;
        r.n++;
        if (x >= b.lo68 && x <= b.hi68) r.in68++;
        if (x >= b.lo95 && x <= b.hi95) r.in95++;
        r.z.push(Math.abs(Math.log(x / c[i]!.close)) / b.sd);
        if (seasonal) {
          const hv = halves[c[i]!.time < mid ? 0 : 1]![k]!;
          hv.n++;
          if (x >= b.lo68 && x <= b.hi68) hv.in68++;
          if (x >= b.lo95 && x <= b.hi95) hv.in95++;
        }
      });
    }
  }
}
const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))]!;
console.log(`\n=== конус ${tf}, ${days} дн., k68=${k68} k95=${k95} n=${nArg} ===`);
for (const mode of ['seasonal', 'flat'] as const) {
  H.forEach((h, k) => {
    const r = res[mode][k]!;
    console.log(`${mode === 'seasonal' ? 'с поправкой на час' : 'без поправки     '} h=${String(h).padStart(2)}: внутри 68%-полосы ${((r.in68 / r.n) * 100).toFixed(1)}%, 95%-полосы ${((r.in95 / r.n) * 100).toFixed(1)}%  | нужные множители: k68=${q(r.z, 0.68).toFixed(2)} k95=${q(r.z, 0.95).toFixed(2)}  (n=${r.n})`);
  });
}
H.forEach((h, k) => console.log(`половины h=${h}: 68% → ${halves.map((hv) => ((hv[k]!.in68 / hv[k]!.n) * 100).toFixed(1)).join(' / ')}, 95% → ${halves.map((hv) => ((hv[k]!.in95 / hv[k]!.n) * 100).toFixed(1)).join(' / ')}`));

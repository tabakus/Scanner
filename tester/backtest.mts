// Backtester on two periods.   Run from the project root:
//   npx tsx tester/backtest.mts                      the own algorithm (strength per unit of risk + daily trend), writes tester/report.html
//   npx tsx tester/backtest.mts --algo base          the basic "strong vs weak" strategy
//   npx tsx tester/backtest.mts --grid               also checks how the result changes with the settings
// Options: --algo own|base  --top N  --k N  --looks 14,30,90  --every 7  --cost 0.001  --vol 0.2  --from 2020-07-01  --split 2024-01-01  --deposit 1000  --ex20 10  --carry 0  --grid
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULTS, DIR, EXCHANGE, buildData, dayIdx, dayStr, pct, portfolio, readBundle, simulateAccount, stats, type Algo, type Params, type Stat } from './engine.mts';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const P: Params = { ...DEFAULTS, top: Number(arg('top') ?? DEFAULTS.top), k: Number(arg('k') ?? DEFAULTS.k), looks: (arg('looks') ?? DEFAULTS.looks.join(',')).split(',').map(Number), every: Number(arg('every') ?? DEFAULTS.every), cost: Number(arg('cost') ?? DEFAULTS.cost), vol: Number(arg('vol') ?? DEFAULTS.vol), ex20: Number(arg('ex20') ?? 10), carry: Number(arg('carry') ?? 0) };
const ALGO = (arg('algo') ?? 'own') as Algo, OTHER: Algo = ALGO === 'own' ? 'base' : 'own', MIN_TRADE = 5;
const NAME: Record<Algo, string> = { own: 'Сила на единицу риска + тренд', base: 'Сильные монеты против слабых' };
const FROM = arg('from') ?? (EXCHANGE === 'bingx' ? '2021-10-01' : '2020-07-01'),   // BingX daily history starts in 2021-05
     EXN = EXCHANGE === 'bingx' ? 'BingX' : 'Binance', SPLIT = arg('split') ?? '2024-01-01', DEPOSIT = Number(arg('deposit') ?? 1000), GRID = process.argv.includes('--grid');

const bundle = readBundle(), d = buildData(bundle), last = d.nd - 2; // the last day has no next open yet
const a0 = dayIdx(FROM), sp = dayIdx(SPLIT);
const run = (p: Params, algo: Algo = ALGO) => { const x = portfolio(d, p, algo); return { x, A: stats(x.r, a0, sp - 1), B: stats(x.r, sp, last), ALL: stats(x.r, a0, last) }; };
const base = run(P), other = run(P, OTHER);
const btc = d.syms.indexOf('BTCUSDT'), rb = new Float64Array(d.nd); for (let t = 0; t < d.nd; t++) rb[t] = d.ORET[btc][t] === d.ORET[btc][t] ? d.ORET[btc][t] : 0;
const BA = stats(rb, a0, sp - 1), BB = stats(rb, sp, last);

const line = (name: string, s: Stat) => `${name.padEnd(40)} Шарп ${s.sharpe.toFixed(2).padStart(5)}  ${pct(s.cagr).padStart(5)} в год  просадка ${(100 * s.dd).toFixed(0).padStart(2)}%  месяцев в плюсе ${s.monthsUp} из ${s.months}`;
console.log(`Алгоритм: ${NAME[ALGO]}`);
console.log(`Данные ${EXN}: ${bundle.coins.length} монет, ${dayStr(0)} .. ${dayStr(last)} (собраны ${bundle.built})`);
console.log(`Настройки: топ-${P.top} по объёму, по ${P.k} сильных и слабых, сила за ${P.looks.join(' / ')} дн., пересмотр раз в ${P.every} дн., издержки ${(100 * P.cost).toFixed(2)}%, целевая волатильность ${100 * P.vol}%\n`);
console.log(line(`Основной период ${FROM} .. ${dayStr(sp - 1)}`, base.A)); console.log(line(`Проверочный ${SPLIT} .. ${dayStr(last)}`, base.B)); console.log(line('Весь период', base.ALL));
if (base.x.parts.length > 1) for (const part of base.x.parts) console.log(`   ${part.name.padEnd(37)} Шарп ${stats(part.r, a0, sp - 1).sharpe.toFixed(2)} / ${stats(part.r, sp, last).sharpe.toFixed(2)}`);
console.log(line(`Для сравнения: ${NAME[OTHER]}`.slice(0, 40), other.ALL)); console.log(line('Для сравнения: держать BTC', stats(rb, a0, last)));
const years: { y: number; r: number; o: number; b: number }[] = [];
for (let y = Number(FROM.slice(0, 4)); y <= Number(dayStr(last).slice(0, 4)); y++) { const f = Math.max(a0, dayIdx(`${y}-01-01`)), t = Math.min(last, dayIdx(`${y}-12-31`)); if (f <= t) years.push({ y, r: stats(base.x.r, f, t).ret, o: stats(other.x.r, f, t).ret, b: stats(rb, f, t).ret }); }
console.log('\nПо годам: ' + years.map((x) => `${x.y} ${pct(x.r)}`).join('  '));
let eq = DEPOSIT; for (let t = a0; t <= last; t++) eq *= 1 + base.x.r[t]; let eqB = DEPOSIT; for (let t = sp; t <= last; t++) eqB *= 1 + base.x.r[t];
console.log(`Счёт $${DEPOSIT}: с ${FROM} -> $${eq.toFixed(0)}; только проверочный период -> $${eqB.toFixed(0)}`);
const sized = [1, 0.6, 0.5, 0.33].map((f) => { const r = base.x.r.map((x) => x * f), s = stats(r, a0, last); return { f, s }; });
console.log('Размер позиций: ' + sized.map((x) => `${Math.round(100 * x.f)}% -> ${pct(x.s.cagr)} в год, просадка ${(100 * x.s.dd).toFixed(0)}%`).join(' | '));

// ---- executable portfolio: a dollar account like the paper monitor (daily rebalance, trades under the minimum skipped)
type BingX = { fetched: string; launch: Record<string, number> };
async function bingx(): Promise<BingX | null> {
  const f = join(DIR, 'data', 'bingx.json');
  if (existsSync(f)) { const c: BingX = JSON.parse(readFileSync(f, 'utf8')); if (Date.now() - Date.parse(c.fetched) < 7 * 86_400_000) return c; }
  try {
    const j: any = await (await fetch('https://open-api.bingx.com/openApi/swap/v2/quote/contracts')).json(), launch: Record<string, number> = {};
    for (const x of j.data) if (x.currency === 'USDT' && +x.status === 1) launch[String(x.symbol).replace('-', '')] = Math.floor(+x.launchTime / 86_400_000);
    const c = { fetched: new Date().toISOString(), launch }; writeFileSync(f, JSON.stringify(c)); return c;
  } catch { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; }
}
const BX = await bingx(), lastAlive = new Set(d.syms.filter((_, i) => d.C[i][last] === d.C[i][last]));
const D0i = -dayIdx('1970-01-01');   // grid day t is calendar day D0i + t
// a coin may be held on BingX after its launch there; coins already gone from Binance are kept (else dead coins would drop out of history)
const onBingx = BX ? (i: number, t: number) => { const s = d.syms[i], l = BX.launch[s]; return l !== undefined ? D0i + t >= l : !lastAlive.has(s); } : undefined;
const tgt = (t: number) => base.x.weightsAt(t);
type ExecRow = { name: string; A: Stat; B: Stat; held: number; turn: number; fund: number; fees: number };
const execRun = (name: string, deposit: number, minTrade: number, allowed?: (i: number, t: number) => boolean): ExecRow => {
  const a = simulateAccount(d, tgt, { deposit, minTrade, cost: P.cost, from: a0, to: last, allowed, fixed: deposit < 1e9 }), n = last - a0 + 1, yr = (x: Float64Array) => { let s = 0; for (let t = a0; t <= last; t++) s += x[t]; return (s * 365) / n; };
  let h = 0; for (let t = a0; t <= last; t++) h += a.held[t];
  return { name, A: stats(a.r, a0, sp - 1), B: stats(a.r, sp, last), held: h / n, turn: yr(a.turn), fund: yr(a.fund), fees: yr(a.fees) };
};
const exec: ExecRow[] = [execRun('без минимума сделки (как бэктест)', 1e9, 0), execRun(`$${DEPOSIT}, сделка от $${MIN_TRADE} (монитор)`, DEPOSIT, MIN_TRADE)];
if (onBingx) exec.push(execRun(`$${DEPOSIT}, от $2, только монеты BingX`, DEPOSIT, 2, onBingx), execRun(`$${DEPOSIT}, от $${MIN_TRADE}, только монеты BingX`, DEPOSIT, MIN_TRADE, onBingx));
for (const dep of [3000, 10000]) if (dep !== DEPOSIT) exec.push(execRun(`$${dep}, от $${MIN_TRADE}${onBingx ? ', только BingX' : ''}`, dep, MIN_TRADE, onBingx));
{ const F0 = d.F.map((x) => Float64Array.from(x)); d.F.forEach((x) => x.fill(0)); exec.push(execRun(`$${DEPOSIT}, от $${MIN_TRADE}${onBingx ? ', BingX' : ''}, без фандинга`, DEPOSIT, MIN_TRADE, onBingx)); d.F.forEach((x, i) => x.set(F0[i])); }
console.log(`\nИсполнимый портфель (постоянный счёт, прибыль выводится; пересмотр раз в день, издержки ${(100 * P.cost).toFixed(2)}%${BX ? `; BingX: ${Object.keys(BX.launch).length} контрактов на ${BX.fetched.slice(0, 10)}` : '; список BingX недоступен'})`);
for (const x of exec) console.log(`  ${x.name.padEnd(44)} Шарп ${x.A.sharpe.toFixed(2)} / ${x.B.sharpe.toFixed(2)}  ${pct(x.A.cagr)} / ${pct(x.B.cagr)} в год  просадка ${(100 * x.A.dd).toFixed(0)}% / ${(100 * x.B.dd).toFixed(0)}%  позиций ${x.held.toFixed(0)}  оборот ${x.turn.toFixed(0)}×  фандинг ${pct(x.fund, 1)}  издержки ${(100 * x.fees).toFixed(1)}% в год`);

// ---- robustness grid
type Row = { name: string; A: Stat; B: Stat };
const grid: { title: string; rows: Row[] }[] = [];
if (GRID) {
  const g = (title: string, items: [string, Params][]) => { const rows = items.map(([name, p]) => { const x = run(p); return { name, A: x.A, B: x.B }; }); grid.push({ title, rows }); console.log(`\n${title}`); for (const r of rows) console.log(`  ${r.name.padEnd(30)} основной Шарп ${r.A.sharpe.toFixed(2).padStart(5)} (${pct(r.A.cagr)}, просадка ${(100 * r.A.dd).toFixed(0)}%)   проверочный Шарп ${r.B.sharpe.toFixed(2).padStart(5)} (${pct(r.B.cagr)}, просадка ${(100 * r.B.dd).toFixed(0)}%)`); };
  g('Период расчёта силы', ([[7, 14, 30], [14, 30], [30, 90], [14, 30, 60], [21, 45, 120]] as number[][]).map((x) => [`${x.join(', ')} дней`, { ...P, looks: x }]));
  g('Сколько монет и позиций', ([[20, 3], [30, 3], [30, 5], [30, 10], [50, 5], [50, 10], [100, 10]] as [number, number][]).map(([t, k]) => [`топ-${t}, по ${k}`, { ...P, top: t, k }]));
  g('Как часто пересматривать', [3, 7, 14].map((x) => [`раз в ${x} дн.`, { ...P, every: x }]));
  g('Издержки на каждое изменение позиции', [0.0005, 0.001, 0.002, 0.004].map((x) => [`${(100 * x).toFixed(2)}%`, { ...P, cost: x }]));
}

// ---- current portfolio (weights for the day after the last one in the data)
const live = buildData(bundle, 1), PL = portfolio(live, P, ALGO, true), tl = live.nd - 1;
const port = [...PL.weightsAt(tl)].map(([s, w]) => ({ s, w })).sort((x, y) => y.w - x.w);
const gross = port.reduce((a, x) => a + Math.abs(x.w), 0), tradable = port.filter((x) => Math.abs(x.w) * DEPOSIT >= MIN_TRADE), grossT = tradable.reduce((a, x) => a + Math.abs(x.w), 0);
console.log(`\nПортфель на ${dayStr(tl)}: ${port.length} монет, объём ${(100 * gross).toFixed(0)}% счёта (лонг ${(100 * port.filter((x) => x.w > 0).reduce((a, x) => a + x.w, 0)).toFixed(0)}%, шорт ${(100 * -port.filter((x) => x.w < 0).reduce((a, x) => a + x.w, 0)).toFixed(0)}%)`);
console.log(`  на счёте $${DEPOSIT} позиций не меньше $${MIN_TRADE}: ${tradable.length} из ${port.length}, это ${gross > 0 ? ((100 * grossT) / gross).toFixed(0) : 0}% объёма портфеля`);
console.log('  крупнейшие лонги: ' + port.filter((x) => x.w > 0).slice(0, 8).map((x) => `${x.s.replace('USDT', '')} ${(100 * x.w).toFixed(1)}%`).join(', '));
console.log('  крупнейшие шорты: ' + port.filter((x) => x.w < 0).slice(-8).reverse().map((x) => `${x.s.replace('USDT', '')} ${(100 * x.w).toFixed(1)}%`).join(', '));

// ---- HTML report
const W_ = 920, H_ = 340, PADL = 46, PADB = 26, PADT = 12, PADR = 12;
const curve = (r: Float64Array) => { const pts: [number, number][] = []; let e = 1; for (let t = a0; t <= last; t++) { e *= 1 + r[t]; pts.push([t, e]); } return pts; };
const cs = curve(base.x.r), co = curve(other.x.r), cb = curve(rb), all = [...cs, ...co, ...cb].map((p) => p[1]), lo = Math.log10(Math.min(...all, 1) * 0.95), hi = Math.log10(Math.max(...all) * 1.05);
const X = (t: number) => PADL + ((t - a0) / (last - a0)) * (W_ - PADL - PADR), Y = (v: number) => PADT + (1 - (Math.log10(v) - lo) / (hi - lo)) * (H_ - PADT - PADB);
const path = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
const ticks = [0.5, 1, 2, 5, 10, 20, 50, 100].filter((v) => Math.log10(v) >= lo && Math.log10(v) <= hi);
const svg = `<svg viewBox="0 0 ${W_} ${H_}" role="img" aria-label="Рост счёта">
${ticks.map((v) => `<line x1="${PADL}" x2="${W_ - PADR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="grid"/><text x="${PADL - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">×${v}</text>`).join('')}
${years.map((x) => dayIdx(`${x.y}-01-01`)).filter((t) => t > a0).map((t) => `<text x="${X(t).toFixed(1)}" y="${H_ - 8}" text-anchor="middle" class="ax">${dayStr(t).slice(0, 4)}</text>`).join('')}
<line x1="${X(sp).toFixed(1)}" x2="${X(sp).toFixed(1)}" y1="${PADT}" y2="${H_ - PADB}" class="split"/><text x="${(X(sp) + 6).toFixed(1)}" y="${PADT + 12}" class="ax">проверочный период →</text>
<path d="${path(cb)}" class="btc"/><path d="${path(co)}" class="other"/><path d="${path(cs)}" class="strat"/></svg>`;
const card = (title: string, s: Stat, b: Stat) => `<div class="card"><h3>${title}</h3><div class="big">${pct(s.cagr)} <span>в год</span></div>
<table><tr><td>Шарп</td><td>${s.sharpe.toFixed(2)}</td></tr><tr><td>Просадка</td><td>${(100 * s.dd).toFixed(0)}%</td></tr><tr><td>Месяцев в плюсе</td><td>${s.monthsUp} из ${s.months}</td></tr><tr><td>Худший / лучший месяц</td><td>${pct(s.worstMonth)} / ${pct(s.bestMonth)}</td></tr>
<tr class="muted"><td>Держать BTC: Шарп / просадка</td><td>${b.sharpe.toFixed(2)} / ${(100 * b.dd).toFixed(0)}%</td></tr></table></div>`;
const cls = (x: number) => (x >= 0 ? 'pos' : 'neg');
const rules = ALGO === 'own' ? `
<li><b>Половина счёта — сила на единицу риска.</b> Набор: ${P.top} самых ликвидных фьючерсов. Сила монеты: рост цены за ${P.looks.join(', ')} дней, делённый на её волатильность за 30 дней. Лонг ${P.k} самых сильных, шорт ${P.k} самых слабых; пересмотр раз в ${P.every} дней, портфель разбит на ${P.every} частей по дням.</li>
<li><b>Половина счёта — дневной тренд.</b> Все ликвидные монеты. Пробой 20-дневного канала: лонг или шорт, выход по ${P.ex20 ?? 10}-дневному. Пробой 55-дневного: только лонг, выход по 20-дневному. Веса обратно волатильности монеты.</li>
${P.carry ? `<li><b>${Math.round(100 * P.carry)}% счёта — фандинг-керри.</b> Каждый день шорт ${P.carryK ?? 5} монет из топ-${P.carryTop ?? 30} по ликвидности с самым высоким средним фандингом за ${P.carryLook ?? 7} дней (по позавчерашний день); остальные части сжаты пропорционально.</li>` : ''}
<li>Каждая часть и весь портфель приводятся к ${100 * P.vol}% годовой волатильности.</li>` : `
<li>Набор: ${P.top} самых ликвидных фьючерсов по среднему обороту за 30 дней. Сила монеты: рост цены за ${P.looks.join(', ')} дней. Лонг ${P.k} самых сильных, шорт ${P.k} самых слабых, поровну; пересмотр раз в ${P.every} дней, портфель разбит на ${P.every} частей по дням.</li>
<li>Размер приведён к ${100 * P.vol}% годовой волатильности.</li>`;
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${NAME[ALGO]} — бэктест</title>
<style>
:root{--bg:#f6f7f9;--panel:#fff;--text:#1b1f24;--muted:#6b7280;--line:#e3e6ea;--accent:#2563eb;--pos:#15803d;--neg:#b91c1c;--btc:#c4c9d0;--other:#8b95a3}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--panel:#1a1e24;--text:#e6e8eb;--muted:#9aa3ad;--line:#2a3038;--accent:#6ea8ff;--pos:#4ade80;--neg:#f87171;--btc:#4b5563;--other:#8b95a3}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,Segoe UI,sans-serif}main{max-width:980px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 10px}h3{font-size:14px;margin:0 0 6px;color:var(--muted);font-weight:600}.sub{color:var(--muted);margin:0 0 18px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}.card,.panel{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.big{font-size:30px;font-weight:700;font-variant-numeric:tabular-nums}.big span{font-size:14px;font-weight:400;color:var(--muted)}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}td,th{padding:5px 8px;border-bottom:1px solid var(--line);text-align:right}td:first-child,th:first-child{text-align:left}th{color:var(--muted);font-weight:600;font-size:13px}tr:last-child td{border-bottom:0}
.muted td{color:var(--muted)}.pos{color:var(--pos)}.neg{color:var(--neg)}.scroll{overflow-x:auto}
svg{width:100%;height:auto;display:block}.grid{stroke:var(--line)}.ax{fill:var(--muted);font-size:11px}.split{stroke:var(--muted);stroke-dasharray:4 4}.strat{fill:none;stroke:var(--accent);stroke-width:2}.btc{fill:none;stroke:var(--btc);stroke-width:1.2}.other{fill:none;stroke:var(--other);stroke-width:1.3;stroke-dasharray:5 3}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--muted);font-size:13px;margin-top:6px}.legend i{display:inline-block;width:18px;height:3px;vertical-align:middle;margin-right:6px}
ul{margin:6px 0;padding-left:20px}li{margin:4px 0}
</style><main>
<h1>${NAME[ALGO]}</h1>
<p class="sub">Бэктест на данных ${EXN}: ${bundle.coins.length} фьючерсов${EXCHANGE === 'bingx' ? ' (без исчезнувших: BingX их не отдаёт)' : ', включая исчезнувшие'}, ${dayStr(a0)} – ${dayStr(last)}. После комиссий, проскальзывания и фандинга.</p>
<div class="cards">${card(`Основной период · ${FROM} – ${dayStr(sp - 1)}`, base.A, BA)}${card(`Проверочный период · ${SPLIT} – ${dayStr(last)}`, base.B, BB)}</div>
<h2>Рост счёта</h2><div class="panel">${svg}<div class="legend"><span><i style="background:var(--accent)"></i>${NAME[ALGO]}</span><span><i style="background:var(--other)"></i>${NAME[OTHER]}</span><span><i style="background:var(--btc)"></i>держать BTC</span><span>шкала логарифмическая; ×2 — счёт удвоился</span></div></div>
<p class="sub" style="margin-top:10px">Счёт $${DEPOSIT} с ${FROM}: <b>$${eq.toFixed(0)}</b>. Только за проверочный период: <b>$${eqB.toFixed(0)}</b>.</p>
${base.x.parts.length > 1 ? `<h2>Из чего складывается результат</h2><div class="panel scroll"><table><tr><th>Часть</th><th>Шарп, основной</th><th>Шарп, проверочный</th></tr>${base.x.parts.map((x) => `<tr><td>${x.name}</td><td>${stats(x.r, a0, sp - 1).sharpe.toFixed(2)}</td><td>${stats(x.r, sp, last).sharpe.toFixed(2)}</td></tr>`).join('')}<tr><td><b>Вместе, пополам</b></td><td><b>${base.A.sharpe.toFixed(2)}</b></td><td><b>${base.B.sharpe.toFixed(2)}</b></td></tr><tr class="muted"><td>${NAME[OTHER]}</td><td>${other.A.sharpe.toFixed(2)}</td><td>${other.B.sharpe.toFixed(2)}</td></tr></table></div>` : ''}
<h2>По годам</h2><div class="panel scroll"><table><tr><th>Год</th>${years.map((x) => `<th>${x.y}</th>`).join('')}</tr><tr><td>${NAME[ALGO]}</td>${years.map((x) => `<td class="${cls(x.r)}">${pct(x.r)}</td>`).join('')}</tr><tr class="muted"><td>${NAME[OTHER]}</td>${years.map((x) => `<td>${pct(x.o)}</td>`).join('')}</tr><tr class="muted"><td>Держать BTC</td>${years.map((x) => `<td>${pct(x.b)}</td>`).join('')}</tr></table></div>
<h2>Размер позиций: доходность против просадки</h2><div class="panel scroll"><table><tr><th>Размер</th><th>Доходность в год</th><th>Просадка</th><th>$${DEPOSIT} за весь период</th></tr>${sized.map((x) => `<tr><td>${Math.round(100 * x.f)}% от расчётного</td><td>${pct(x.s.cagr)}</td><td>${(100 * x.s.dd).toFixed(0)}%</td><td>$${(DEPOSIT * (1 + x.s.ret)).toFixed(0)}</td></tr>`).join('')}</table></div>
<h2>Исполнимый портфель</h2><p class="sub">Постоянный счёт (прибыль выводится, размер позиций всё время считается от начальной суммы), как в мониторе: пересмотр раз в день по открытию, сделки меньше минимума пропускаются, позиция с нулевой целью закрывается всегда. «Только монеты BingX» — монета доступна с даты запуска на BingX; монеты, которых уже нет и на Binance, оставлены, чтобы не выкинуть из истории погибшие.</p>
<div class="panel scroll"><table><tr><th>Вариант</th><th>Шарп, осн.</th><th>Шарп, пров.</th><th>В год, осн. / пров.</th><th>Просадка</th><th>Позиций</th><th>Оборот в год</th><th>Фандинг в год</th><th>Издержки в год</th></tr>${exec.map((x) => `<tr><td>${x.name}</td><td>${x.A.sharpe.toFixed(2)}</td><td>${x.B.sharpe.toFixed(2)}</td><td>${pct(x.A.cagr)} / ${pct(x.B.cagr)}</td><td>${(100 * x.A.dd).toFixed(0)}% / ${(100 * x.B.dd).toFixed(0)}%</td><td>${x.held.toFixed(0)}</td><td>${x.turn.toFixed(0)}×</td><td class="${cls(x.fund)}">${pct(x.fund, 1)}</td><td>${(100 * x.fees).toFixed(1)}%</td></tr>`).join('')}</table></div>
<h2>Портфель на ${dayStr(tl)}</h2><p class="sub">${port.length} монет, суммарный объём ${(100 * gross).toFixed(0)}% счёта. На счёте $${DEPOSIT} позиций не меньше $${MIN_TRADE} — ${tradable.length}, это ${gross > 0 ? ((100 * grossT) / gross).toFixed(0) : 0}% объёма портфеля; остальные слишком малы для ордера. Считается по данным до закрытия ${dayStr(tl - 1)}.</p>
<div class="panel scroll"><table><tr><th>Монета</th><th>Сторона</th><th>Доля счёта</th><th>На $${DEPOSIT}</th></tr>${port.filter((x) => Math.abs(x.w) * DEPOSIT >= 1).map((x) => `<tr><td>${x.s.replace('USDT', '')}</td><td class="${cls(x.w)}">${x.w > 0 ? 'лонг' : 'шорт'}</td><td>${(100 * Math.abs(x.w)).toFixed(1)}%</td><td>$${(Math.abs(x.w) * DEPOSIT).toFixed(0)}</td></tr>`).join('')}</table></div>
${grid.map((g) => `<h2>Устойчивость: ${g.title}</h2><div class="panel scroll"><table><tr><th>Вариант</th><th>Шарп, основной</th><th>В год</th><th>Просадка</th><th>Шарп, проверочный</th><th>В год</th><th>Просадка</th></tr>${g.rows.map((r) => `<tr><td>${r.name}</td><td class="${cls(r.A.sharpe)}">${r.A.sharpe.toFixed(2)}</td><td>${pct(r.A.cagr)}</td><td>${(100 * r.A.dd).toFixed(0)}%</td><td class="${cls(r.B.sharpe)}">${r.B.sharpe.toFixed(2)}</td><td>${pct(r.B.cagr)}</td><td>${(100 * r.B.dd).toFixed(0)}%</td></tr>`).join('')}</table></div>`).join('')}
<h2>Правила</h2><div class="panel"><ul>${rules}
<li>Ликвидными считаются монеты с историей от 60 дней и средним оборотом от $${(P.minVol / 1e6).toFixed(0)} млн в сутки за 30 дней.</li>
<li>Сигнал по данным до закрытия вчерашнего дня, сделка по открытию сегодняшнего (00:00 UTC). Стопов и тейков нет.</li>
<li>Издержки ${(100 * P.cost).toFixed(2)}% на каждое изменение позиции, реальный фандинг.</li>
</ul></div>
<p class="sub" style="margin-top:14px">Шарп — доходность на единицу риска; выше 1 считается хорошим. Улучшения алгоритма выбирались на этой же истории, поэтому вживую результат, скорее всего, будет слабее. Прошлый результат не гарантирует будущего.</p>
</main></html>`;
writeFileSync(join(DIR, EXCHANGE === 'bingx' ? 'report-bingx.html' : 'report.html'), html);
console.log(`\nОтчёт: tester/${EXCHANGE === 'bingx' ? 'report-bingx.html' : 'report.html'}`);

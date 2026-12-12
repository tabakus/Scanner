// Terminal page of the paper monitor: an exchange-style view (account, open positions, position history, trades,
// candle chart of a position). View only: no order book and no manual orders. The page is a shell; the browser side
// (tester/terminal-client.js) draws everything from /term.json and refreshes it every 10 seconds.
//   routes: /  (page)   /term.json  (data)   /terminal.js  (browser code)   /klines?s=BTCUSDT&i=1h  (candles for the chart)
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Pos = { qty: number; entry: number; opened?: number; realized?: number; fees?: number; size?: number; funding?: number; stop?: number; take?: number };
type Closed = { s: string; side: number; opened: number; closed: number; entry: number; exit: number; size: number; pnl: number; fees: number; funding?: number; net: number; stop?: number; take?: number };
export type TermSource = () => {
  st: { deposit: number; realized: number; fees: number; funding?: number; started: number; positions: Record<string, Pos>; closed?: Closed[]; trades: { t: number; s: string; usd: number; px: number }[]; history: [number, number][]; days?: Record<string, { eq: number; trades: number; fees: number; fund?: number }> };
  px: (s: string) => number; equity: number; unreal: number; status: string; exchange: 'bingx' | 'binance'; algoName: string; fresh: boolean; targetN: number; dataDay: string;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;

function model(src: TermSource) {
  const m = src(), st = m.st, now = Date.now();
  const positions = Object.entries(st.positions).map(([s, p]) => {
    const price = m.px(s), ok = price > 0, upnl = ok ? p.qty * (price - p.entry) : 0, cost = Math.abs(p.qty * p.entry);
    return { s, side: Math.sign(p.qty), qty: Math.abs(p.qty), entry: p.entry, price: ok ? price : null, value: ok ? Math.abs(p.qty * price) : cost, upnl, roe: cost ? upnl / cost : 0, realized: p.realized ?? 0, fees: p.fees ?? 0, funding: p.funding ?? 0, opened: p.opened ?? st.started, stop: p.stop ?? null, take: p.take ?? null };
  }).sort((a, b) => b.value - a.value);
  const h: [number, number][] = [[st.started, st.deposit], ...st.history.filter((x) => x[0] > st.started), [now, +m.equity.toFixed(2)]];
  return {
    now, exchange: m.exchange, algoName: m.algoName, status: m.status, fresh: m.fresh, targetN: m.targetN, dataDay: m.dataDay,
    nextRebalance: (Math.floor(now / DAY) + 1) * DAY, started: st.started, deposit: st.deposit, equity: m.equity, unreal: m.unreal,
    balance: st.deposit + st.realized - st.fees + (st.funding ?? 0), realized: st.realized, fees: st.fees, funding: st.funding ?? 0,
    positions, closed: (st.closed ?? []).slice(0, 2000), trades: st.trades, history: h, days: st.days ?? {},
  };
}

// candles for the position chart, cached for 30 s per symbol and interval
const kCache = new Map<string, { at: number; data: unknown }>();
const IV = new Set(['15m', '1h', '4h', '1d']);
async function klines(exchange: 'bingx' | 'binance', sym: string, iv: string) {
  const key = `${exchange}:${sym}:${iv}`, c = kCache.get(key);
  if (c && Date.now() - c.at < 30_000) return c.data;
  let rows: [number, number, number, number, number][];
  if (exchange === 'bingx') {
    // BingX sometimes answers "try again later" (code 100410, rate limit): retry a few times with a growing pause
    let j: any = null;
    for (let a = 0; a < 4; a++) {
      if (a) await new Promise((r) => setTimeout(r, 400 * a));
      try { j = await (await fetch(`https://open-api.bingx.com/openApi/swap/v3/quote/klines?symbol=${sym.replace(/USDT$/, '-USDT')}&interval=${iv}&limit=1000`)).json(); } catch { j = null; continue; }
      if (j.code === 0 && Array.isArray(j.data)) break;
    }
    if (!j) throw new Error('BingX не отвечает');
    if (j.code !== 0 || !Array.isArray(j.data)) throw new Error(j.code === 100410 ? 'BingX просит повторить позже — попробуйте ещё раз через несколько секунд' : j.msg || `BingX ${j.code}`);
    rows = j.data.map((k: any) => [+k.time, +k.open, +k.high, +k.low, +k.close]);
  } else {
    const a: any[] = await (await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv}&limit=1000`)).json();
    if (!Array.isArray(a)) throw new Error('Binance klines');
    rows = a.map((k) => [+k[0], +k[1], +k[2], +k[3], +k[4]]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  kCache.set(key, { at: Date.now(), data: rows }); if (kCache.size > 200) kCache.delete(kCache.keys().next().value!);
  return rows;
}

const CLIENT_FILE = join(HERE, 'terminal-client.js');
const send = (res: ServerResponse, type: string, body: string, code = 200) => { res.statusCode = code; res.setHeader('content-type', type); res.setHeader('cache-control', 'no-store'); res.end(body); };

/** Handles the terminal routes; returns false for any other URL. */
export function handleTerminal(req: IncomingMessage, res: ServerResponse, src: TermSource): boolean {
  const u = new URL(req.url ?? '/', 'http://x');
  if (u.pathname === '/' || u.pathname === '/index.html') { send(res, 'text/html; charset=utf-8', shell(src().exchange)); return true; }
  if (u.pathname === '/term.json') { send(res, 'application/json', JSON.stringify(model(src))); return true; }
  if (u.pathname === '/terminal.js') { send(res, 'text/javascript; charset=utf-8', readFileSync(CLIENT_FILE, 'utf8')); return true; }
  if (u.pathname === '/klines') {
    const s = (u.searchParams.get('s') ?? '').toUpperCase(), iv = u.searchParams.get('i') ?? '1h';
    if (!/^[A-Z0-9]{1,30}USDT$/.test(s) || !IV.has(iv)) { send(res, 'application/json', '{"error":"bad request"}', 400); return true; }
    klines(src().exchange, s, iv).then((d) => send(res, 'application/json', JSON.stringify(d)), (e) => send(res, 'application/json', JSON.stringify({ error: (e as Error).message }), 502));
    return true;
  }
  return false;
}

function shell(exchange: string) {
  const ex = exchange === 'bingx' ? 'BingX' : 'Binance';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>A1 ${ex} — терминал</title>
<script>try{var t=localStorage.getItem('a1t-theme');if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>
<style>${CSS}</style></head><body>
<header class="bar">
  <div class="brand"><b>A1</b><span>${ex} · фьючерсы USDT</span><span class="tag">бумажный счёт</span></div>
  <div class="bar-r"><span id="live" class="live"><i></i><span>цены</span></span><span id="next" class="muted"></span><a href="/old" class="muted">старая страница</a><button id="theme" class="ibtn" title="Светлая / тёмная тема">◐</button></div>
</header>
<main>
  <section class="acct">
    <div class="acct-main"><span class="lbl">Счёт, USDT</span><b id="eq">—</b><span id="eqsub" class="muted"></span></div>
    <div class="acct-cells" id="cells"></div>
  </section>
  <section class="card">
    <div class="card-h"><h2>Изменение счёта</h2><div class="seg" id="period"><button data-p="w">Неделя</button><button data-p="m">Месяц</button><button data-p="y">Год</button><button data-p="all">Всё время</button></div></div>
    <div class="pstats" id="pstats"></div>
    <div id="eqchart" class="eqchart"></div>
  </section>
  <section class="card">
    <div class="card-h tabs" id="tabs"><button data-t="pos">Позиции <span id="npos"></span></button><button data-t="hist">История позиций <span id="nhist"></span></button><button data-t="trades">Сделки <span id="ntr"></span></button></div>
    <div id="tabbody"></div>
  </section>
  <p class="foot" id="foot"></p>
</main>
<div id="modal" class="modal" hidden><div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mtitle">
  <div class="mhead"><div><h3 id="mtitle"></h3><div id="minfo" class="minfo"></div></div><div class="mctl"><div class="seg" id="ivs"><button data-i="15m">15м</button><button data-i="1h">1ч</button><button data-i="4h">4ч</button><button data-i="1d">1д</button></div><button class="ibtn" id="mclose" title="Закрыть">✕</button></div></div>
  <div id="kchart" class="kchart"></div><div id="mlegend" class="mlegend"></div>
</div></div>
<script src="https://unpkg.com/lightweight-charts@4.2.3/dist/lightweight-charts.standalone.production.js"></script>
<script src="/terminal.js"></script></body></html>`;
}

const CSS = `
:root{--bg:#f5f6f8;--panel:#fff;--panel2:#f0f2f5;--line:#e3e6eb;--text:#1b1f27;--muted:#7a8291;--pos:#0ea371;--neg:#e5484d;--accent:#2a6df4;--warn:#d98a00;--posbg:rgba(14,163,113,.12);--negbg:rgba(229,72,77,.12)}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#0f1115;--panel:#171a20;--panel2:#1f232b;--line:#2a2f39;--text:#e8eaee;--muted:#8a93a3;--pos:#20c38a;--neg:#f2555a;--accent:#4c8dff;--warn:#f0a020;--posbg:rgba(32,195,138,.14);--negbg:rgba(242,85,90,.14)}}
:root[data-theme="dark"]{--bg:#0f1115;--panel:#171a20;--panel2:#1f232b;--line:#2a2f39;--text:#e8eaee;--muted:#8a93a3;--pos:#20c38a;--neg:#f2555a;--accent:#4c8dff;--warn:#f0a020;--posbg:rgba(32,195,138,.14);--negbg:rgba(242,85,90,.14)}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums}
a{color:inherit}.muted{color:var(--muted)}.pos{color:var(--pos)}.neg{color:var(--neg)}
.bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 20px;background:var(--panel);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px}.brand b{font-size:18px;letter-spacing:.02em}.brand span{color:var(--muted)}
.tag{font-size:12px;padding:2px 8px;border-radius:4px;background:var(--panel2);color:var(--warn)!important;font-weight:600}
.bar-r{display:flex;align-items:center;gap:16px;font-size:13px;flex-wrap:wrap}
.live{display:inline-flex;align-items:center;gap:6px;color:var(--muted)}.live i{width:7px;height:7px;border-radius:50%;background:var(--neg)}.live.on i{background:var(--pos)}
.ibtn{border:1px solid var(--line);background:var(--panel2);color:var(--text);border-radius:6px;padding:3px 9px;cursor:pointer;font:inherit}
main{max-width:1400px;margin:0 auto;padding:16px 20px 32px}
.acct{display:flex;gap:28px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:16px 20px;flex-wrap:wrap}
.acct-main{display:flex;flex-direction:column;min-width:200px}.acct-main b{font-size:28px;line-height:1.2}
.lbl{color:var(--muted);font-size:12.5px}
.acct-cells{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px 24px;flex:1}
.cell{display:flex;flex-direction:column}.cell b{font-size:16px;font-weight:600}
.card{background:var(--panel);border:1px solid var(--line);border-radius:8px;margin-top:14px;overflow:hidden}
.card-h{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.card-h h2{font-size:15px;margin:0}
.seg{display:inline-flex;background:var(--panel2);border-radius:6px;padding:2px}
.seg button{border:0;background:none;color:var(--muted);font:inherit;font-size:13px;padding:4px 12px;border-radius:5px;cursor:pointer}
.seg button.on{background:var(--panel);color:var(--text);box-shadow:0 1px 2px rgba(0,0,0,.12)}
.tabs{justify-content:flex-start;gap:4px;padding:0 8px}
.tabs button{border:0;background:none;color:var(--muted);font:inherit;font-weight:600;padding:12px 12px 10px;border-bottom:2px solid transparent;cursor:pointer}
.tabs button.on{color:var(--text);border-bottom-color:var(--accent)}.tabs button span{font-weight:400}
.pstats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px 24px;padding:14px 16px 4px}
.eqchart{height:300px;margin:4px 8px 10px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:9px 12px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:500;font-size:12px;position:sticky;top:0;background:var(--panel)}
th:first-child,td:first-child{text-align:left}tr:last-child td{border-bottom:0}
tbody tr.click{cursor:pointer}tbody tr.click:hover{background:var(--panel2)}
.sym b{font-weight:600}.sym small{display:inline;color:var(--muted);margin-left:1px;font-size:inherit}
.side{display:inline-block;font-size:11.5px;font-weight:600;padding:1px 6px;border-radius:3px;margin-left:6px}
.side.l{background:var(--posbg);color:var(--pos)}.side.s{background:var(--negbg);color:var(--neg)}
td small{display:block;color:var(--muted);font-size:11.5px}
.empty{padding:28px;text-align:center;color:var(--muted)}
.foot{color:var(--muted);font-size:12.5px;margin-top:14px}
.modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:20;padding:16px}
.mbox{background:var(--panel);border:1px solid var(--line);border-radius:10px;width:min(1100px,100%);max-height:100%;display:flex;flex-direction:column;overflow:hidden}
.mhead{display:flex;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.mhead h3{margin:0;font-size:16px}.minfo{color:var(--muted);font-size:12.5px;margin-top:2px}
.mctl{display:flex;gap:10px;align-items:center}
.kchart{height:min(520px,62vh);margin:8px}
.mlegend{display:flex;gap:18px;flex-wrap:wrap;padding:4px 16px 14px;font-size:12.5px;color:var(--muted)}
.mlegend i{display:inline-block;width:16px;height:0;border-top:2px dashed;vertical-align:middle;margin-right:6px}
@media (max-width:640px){.acct-cells,.pstats{grid-template-columns:1fr 1fr;gap:12px 16px}main{padding:12px 16px 24px}.bar{padding:10px 16px}.acct-main b{font-size:24px}}
`;

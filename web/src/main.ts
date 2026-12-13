import { isTimeframe, type ScreenerRow, type Timeframe } from '@sm/shared';
import { fetchChart, fetchScreener } from './api.ts';
import { ChartController } from './chart/chartController.ts';
import { ChartView } from './chart/ChartView.ts';
import { DrawingLayer } from './chart/drawingLayer.ts';
import { CandleTimer } from './chart/candleTimer.ts';
import { CapLayer } from './chart/capLayer.ts';
import { Nexus2Layer } from './chart/nexus2Layer.ts';
import { LiqLayer } from './chart/liqLayer.ts';
import { TrendBadge } from './chart/trendBadge.ts';
import { SessionLayer } from './chart/sessionLayer.ts';
import { BookPanel } from './book/BookPanel.ts';
import { DensityLayer } from './book/densityLayer.ts';
import { Watchlist } from './ui/watchlist.ts';
import { Header } from './ui/header.ts';
import { FundingBadge } from './ui/funding.ts';
import { GridView } from './grid/GridView.ts';
import { ScreenerPanel } from './ui/screener.ts';
import { ServerSocket } from './ws.ts';
import { filterByVolume, loadMinVolume, normalizeSymbol, saveMinVolume } from './ui/volumeFilter.ts';
import './styles.css';

const STORAGE_KEY = 'sm.chart';

function loadState(): { symbol: string; tf: Timeframe } {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (typeof s.symbol === 'string' && isTimeframe(s.tf)) return s;
  } catch {
    /* storage unavailable */
  }
  return { symbol: 'BTCUSDT', tf: '15m' };
}

function saveState(state: { symbol: string; tf: Timeframe }): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable */
  }
}

const state = loadState();
const view = new ChartView(document.getElementById('chart')!);
const socket = new ServerSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);

// User drawings (lines, rays, Fibonacci) over the big chart, kept per pair.
const drawings = new DrawingLayer(view.chart, view.candles, document.getElementById('chart')!);
// Panels of the chart overlays, stacked top right.
const side = document.createElement('div');
side.className = 'chart-side';
document.getElementById('chart')!.append(side);
// Daily trend of the pair, always on top of the side panels.
const trend = new TrendBadge(view.chart, side);
// Asia / Europe / America bands, switched by the «Сессии» button in the top bar.
const sessions = new SessionLayer(view.chart, view.candles, side);
// Time left in the current candle, under the last price.
const timer = new CandleTimer(view.chart, view.candles, document.getElementById('chart')!);
// NEXUS "Капитуляция": the user's capitulation longs, switched by the КАП button.
const cap = new CapLayer(view.chart, view.candles, side);
// NEXUS v2: grid / capitulation / waves, switched by the NX2 button.
const nx2 = new Nexus2Layer(view.chart, view.candles);
// Liquidation map as a background, switched by the ЛИКВ button.
const liq = new LiqLayer(view.chart, view.candles);
{
  const sep = document.createElement('span');
  sep.className = 'sep';
  document
    .querySelector<HTMLDivElement>('#chart .draw-bar')!
    .append(sep, trend.toggleButton, liq.toggleButton, cap.toggleButton, nx2.toggleButton);
}

const controller = new ChartController({
  fetchChart,
  view: {
    setData: (candles) => {
      view.setData(candles);
      drawings.setCandles(candles);
      timer.setCandles(candles);
      trend.setCandles(candles);
      sessions.setCandles(candles);
      cap.setCandles(candles);
      nx2.setCandles(candles);
    },
    update: (bar) => {
      view.update(bar);
      drawings.onBar(bar);
      timer.onBar(bar);
      trend.onBar(bar);
      sessions.onBar(bar);
      cap.onBar(bar);
      nx2.onBar(bar);
    },
  },
  subscribe: (symbol, tf) => socket.send({ type: 'subscribeChart', symbol, tf }),
});

const headerEl = document.getElementById('header')!;
const funding = new FundingBadge();
/** The chart last asked for, so quick successive clicks build on each other rather than on what loaded. */
const target = () => controller.requested ?? state;
const header = new Header(headerEl, {
  onSymbol: (symbol) => open(normalizeSymbol(symbol), target().tf),
  onTimeframe: (tf) => open(target().symbol, tf),
  onGrid: () => showGrid(),
});

// Two screens: the grid of mini charts (start) and the chart with the coin table.
const bodyEl = document.getElementById('body')!;
// Stars are shared by the grid and the coin list.
const watchlist = new Watchlist();
// Every tradable coin comes from the server; the turnover floor typed in the grid bar filters the grid and the list.
let allRows: ScreenerRow[] = [];
let minVolume = loadMinVolume();
const grid = new GridView(
  document.getElementById('grid')!,
  {
    send: (pairs) => socket.send({ type: 'subscribeMinis', pairs }),
    onExpand: (symbol, tf) => showChart(symbol, tf),
    onMinVolume: (minM) => {
      minVolume = minM;
      saveMinVolume(minM);
      applyRows(true);
    },
    onOpenSymbol: (text, tf) => {
      const symbol = normalizeSymbol(text);
      if (!symbol) return 'введите пару';
      if (allRows.length && !allRows.some((r) => r.symbol === symbol)) return `нет пары ${symbol}`;
      showChart(symbol, tf);
      return null;
    },
    watchlist,
  },
  minVolume,
);

function applyRows(firstPage = false): void {
  const rows = filterByVolume(allRows, minVolume);
  screener.setRows(rows);
  grid.setRows(rows, firstPage);
}
let screen: 'grid' | 'chart' = 'grid';

// «Стакан»: the Binance order book of the big chart's coin, right of the chart.
const book = new BookPanel(bodyEl, { onToggle: () => syncBook() });
// Its densities on the chart, by the price scale, while the panel is on.
const densityLayer = new DensityLayer(view.chart, view.candles);
let bookSent = '';
/** Subscribes the panel to the coin on screen, or drops the subscription on the grid or when it is off. */
function syncBook(): void {
  const want = book.enabled && screen === 'chart' ? target().symbol : '';
  book.setSymbol(want);
  densityLayer.set(book.current);
  if (want === bookSent) return;
  bookSent = want;
  socket.send(want ? { type: 'subscribeBook', symbol: want } : { type: 'unsubscribeBook' });
}

function showGrid(): void {
  screen = 'grid';
  socket.send({ type: 'unsubscribeChart' });
  headerEl.hidden = true;
  bodyEl.hidden = true;
  document.body.classList.remove('show-list');
  grid.show();
  syncBook();
  funding.setSymbol(null);
}

function showChart(symbol: string, tf: Timeframe): void {
  screen = 'chart';
  grid.hide();
  headerEl.hidden = false;
  bodyEl.hidden = false;
  void open(symbol, tf);
}

const screener = new ScreenerPanel(document.getElementById('screener')!, watchlist, {
  onOpen: (symbol) => void open(symbol, target().tf),
});
void fetchScreener().then((rows) => {
  allRows = rows;
  applyRows();
});

// On narrow screens the list is hidden behind a toggle.
const listToggle = document.createElement('button');
listToggle.className = 'list-toggle';
listToggle.textContent = '☰';
listToggle.title = 'Список монет';
listToggle.addEventListener('click', () => document.body.classList.toggle('show-list'));
headerEl.prepend(listToggle);
headerEl.querySelector('.tfs')!.after(sessions.toggleButton);
sessions.toggleButton.after(book.toggleButton);
headerEl.querySelector('.status')!.before(funding.el);

async function open(symbol: string, tf: Timeframe): Promise<void> {
  header.show(symbol, tf);
  screener.setActive(symbol);
  header.setError('');
  funding.setSymbol(symbol);
  const opening = controller.openChart(symbol, tf);
  syncBook();
  try {
    if (!(await opening)) return; // superseded by a later request
    drawings.setChart(symbol, tf);
    timer.setTf(tf);
    sessions.setTf(tf);
    cap.setChart(symbol, tf);
    nx2.setChart(symbol, tf);
    liq.setChart(symbol);
    trend.setChart(symbol);
    state.symbol = symbol;
    state.tf = tf;
    saveState(state);
  } catch (err) {
    header.setError(err instanceof Error ? err.message : String(err));
    header.show(state.symbol, state.tf);
    screener.setActive(state.symbol);
    if (symbol !== state.symbol || tf !== state.tf) void controller.openChart(state.symbol, state.tf);
    syncBook();
  }
}

socket.onMessage((msg) => {
  if (msg.type === 'screener') {
    allRows = msg.rows;
    applyRows();
  } else if (msg.type === 'bar') {
    if (screen === 'grid') grid.onBar(msg);
    else controller.onBar(msg);
  }
  else if (msg.type === 'reset') {
    if (screen === 'grid') return grid.onReset(msg.symbol, msg.tf);
    const t = target();
    if (msg.symbol === t.symbol && msg.tf === t.tf) void open(t.symbol, t.tf);
  } else if (msg.type === 'book') {
    book.onBook(msg);
    densityLayer.set(book.current);
  } else if (msg.type === 'trades') {
    book.onTrades(msg);
  } else if (msg.type === 'status') {
    header.setStatus(msg.status);
    grid.setStatus(msg.status);
  }
});
socket.onDisconnect(() => {
  header.setStatus('server_down');
  grid.setStatus('server_down');
});
// Bars may have been missed while disconnected: reload what is on screen.
socket.onReconnect(() => {
  if (screen === 'grid') grid.reloadVisible();
  else void open(target().symbol, target().tf);
});

header.setStatus('reconnecting');
grid.setStatus('reconnecting');
header.show(state.symbol, state.tf);

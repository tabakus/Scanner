import { isTimeframe, type Timeframe } from '@sm/shared';
import { fetchChart, fetchScreener } from './api.ts';
import { ChartController } from './chart/chartController.ts';
import { ChartView } from './chart/ChartView.ts';
import { Header } from './ui/header.ts';
import { loadLayerState, loadStop, loadTol, renderLayerControls, renderStopControl, renderTolControl } from './ui/layers.ts';
import { GridView } from './grid/GridView.ts';
import { ScreenerPanel } from './ui/screener.ts';
import { ServerSocket } from './ws.ts';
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

const layerState = loadLayerState();
view.setLayers(layerState.layers);

/** Level touch tolerance, percent of the price (header field «Допуск, %»). */
let tol = loadTol();
/** Calculated setup stop, percent of the price (header field «Стоп, %»). */
let stop = loadStop();
const controller = new ChartController({
  fetchChart,
  view,
  subscribe: (symbol, tf, tol, stop) => socket.send({ type: 'subscribeChart', symbol, tf, tol, stop }),
  tol: () => tol,
  stop: () => stop,
});

const headerEl = document.getElementById('header')!;
/** The chart last asked for, so quick successive clicks build on each other rather than on what loaded. */
const target = () => controller.requested ?? state;
const header = new Header(headerEl, {
  onSymbol: (symbol) => open(symbol, target().tf),
  onTimeframe: (tf) => open(target().symbol, tf),
  onGrid: () => showGrid(),
});

// Two screens: the grid of mini charts (start) and the chart with the coin table.
const bodyEl = document.getElementById('body')!;
const grid = new GridView(document.getElementById('grid')!, {
  send: (pairs) => socket.send({ type: 'subscribeMinis', pairs }),
  onExpand: (symbol, tf) => showChart(symbol, tf),
  sendScan: (tf, scanTol, scanStop) => socket.send({ type: 'gridScan', tf, tol: scanTol, stop: scanStop }),
});
let screen: 'grid' | 'chart' = 'grid';
grid.setScanSettings(tol, stop);

function showGrid(): void {
  screen = 'grid';
  socket.send({ type: 'unsubscribeChart' });
  headerEl.hidden = true;
  bodyEl.hidden = true;
  document.body.classList.remove('show-list');
  grid.show();
}

function showChart(symbol: string, tf: Timeframe): void {
  screen = 'chart';
  grid.hide();
  headerEl.hidden = false;
  bodyEl.hidden = false;
  void open(symbol, tf);
}
renderLayerControls(headerEl, layerState, (s) => view.setLayers(s.layers));
// Changing the tolerance rebuilds the levels: reopen the current chart with it.
renderTolControl(headerEl, tol, (v) => {
  tol = v;
  grid.setScanSettings(tol, stop);
  if (screen === 'chart') void open(target().symbol, target().tf);
});
// Changing the stop rebuilds the setups the same way.
renderStopControl(headerEl, stop, (v) => {
  stop = v;
  grid.setScanSettings(tol, stop);
  if (screen === 'chart') void open(target().symbol, target().tf);
});

const screener = new ScreenerPanel(document.getElementById('screener')!, {
  onOpen: (symbol) => void open(symbol, target().tf),
});
void fetchScreener().then((rows) => {
  screener.setRows(rows);
  grid.setRows(rows);
});

// On narrow screens the list is hidden behind a toggle.
const listToggle = document.createElement('button');
listToggle.className = 'list-toggle';
listToggle.textContent = '☰';
listToggle.title = 'Список монет';
listToggle.addEventListener('click', () => document.body.classList.toggle('show-list'));
headerEl.prepend(listToggle);

async function open(symbol: string, tf: Timeframe): Promise<void> {
  header.show(symbol, tf);
  screener.setActive(symbol);
  header.setError('');
  try {
    if (!(await controller.openChart(symbol, tf))) return; // superseded by a later request
    state.symbol = symbol;
    state.tf = tf;
    saveState(state);
  } catch (err) {
    header.setError(err instanceof Error ? err.message : String(err));
    header.show(state.symbol, state.tf);
    screener.setActive(state.symbol);
    if (symbol !== state.symbol || tf !== state.tf) void controller.openChart(state.symbol, state.tf);
  }
}

socket.onMessage((msg) => {
  if (msg.type === 'screener') {
    screener.setRows(msg.rows);
    grid.setRows(msg.rows);
  } else if (msg.type === 'bar') {
    if (screen === 'grid') grid.onBar(msg);
    else controller.onBar(msg);
  } else if (msg.type === 'markup') controller.onMarkup(msg);
  else if (msg.type === 'setups') grid.onSetups(msg);
  else if (msg.type === 'reset') {
    if (screen === 'grid') return grid.onReset(msg.symbol, msg.tf);
    const t = target();
    if (msg.symbol === t.symbol && msg.tf === t.tf) void open(t.symbol, t.tf);
  } else if (msg.type === 'status') {
    header.setStatus(msg.status);
    grid.setStatus(msg.status);
  }
});
socket.onDisconnect(() => {
  header.setStatus('server_down');
  grid.setStatus('server_down');
});
// Bars and markup may have been missed while disconnected: reload what is on screen.
socket.onReconnect(() => {
  if (screen === 'grid') grid.reloadVisible();
  else void open(target().symbol, target().tf);
});

header.setStatus('reconnecting');
grid.setStatus('reconnecting');
header.show(state.symbol, state.tf);

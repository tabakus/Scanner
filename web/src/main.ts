import { autoHtf, isTimeframe, type Timeframe } from '@sm/shared';
import { fetchChart, fetchScreener } from './api.ts';
import { ChartController } from './chart/chartController.ts';
import { ChartView } from './chart/ChartView.ts';
import { Header } from './ui/header.ts';
import { loadLayerState, renderLayerControls } from './ui/layers.ts';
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

const controller = new ChartController({
  fetchChart,
  view,
  subscribe: (symbol, tf, htf) => socket.send({ type: 'subscribeChart', symbol, tf, htf }),
});

const headerEl = document.getElementById('header')!;
/** The chart last asked for, so quick successive clicks build on each other rather than on what loaded. */
const target = () => controller.requested ?? state;
const header = new Header(headerEl, {
  onSymbol: (symbol) => open(symbol, target().tf),
  onTimeframe: (tf) => open(target().symbol, tf),
});
renderLayerControls(headerEl, layerState, (s) => view.setLayers(s.layers));

const screener = new ScreenerPanel(document.getElementById('screener')!, {
  onOpen: (symbol) => void open(symbol, target().tf),
});
void fetchScreener().then((rows) => screener.setRows(rows));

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
    if (!(await controller.openChart(symbol, tf, autoHtf(tf)))) return; // superseded by a later request
    state.symbol = symbol;
    state.tf = tf;
    saveState(state);
  } catch (err) {
    header.setError(err instanceof Error ? err.message : String(err));
    header.show(state.symbol, state.tf);
    screener.setActive(state.symbol);
    if (symbol !== state.symbol || tf !== state.tf) void controller.openChart(state.symbol, state.tf, autoHtf(state.tf));
  }
}

socket.onMessage((msg) => {
  if (msg.type === 'screener') screener.setRows(msg.rows);
  else if (msg.type === 'bar') controller.onBar(msg);
  else if (msg.type === 'markup') controller.onMarkup(msg);
  else if (msg.type === 'reset') {
    const t = target();
    if (msg.symbol === t.symbol && msg.tf === t.tf) void open(t.symbol, t.tf);
  }
  else if (msg.type === 'status') header.setStatus(msg.status);
});
socket.onDisconnect(() => header.setStatus('server_down'));
// Bars and markup may have been missed while disconnected: reload the chart.
socket.onReconnect(() => void open(target().symbol, target().tf));

header.setStatus('reconnecting');
void open(state.symbol, state.tf);

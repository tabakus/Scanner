import { isTimeframe, type Timeframe } from '@sm/shared';
import { fetchChart } from './api.ts';
import { ChartController } from './chart/chartController.ts';
import { ChartView } from './chart/ChartView.ts';
import { Header } from './ui/header.ts';
import { loadLayerState, renderLayerControls } from './ui/layers.ts';
import { FibTool, loadManualFib, saveManualFib } from './chart/fibTool.ts';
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
renderLayerControls(headerEl, layerState, (s, htfChanged) => {
  view.setLayers(s.layers);
  if (htfChanged) void open(target().symbol, target().tf);
});

// Hand-drawn Fibonacci: "✎ Фибо" arms the tool, drag from impulse start to end; "✕" clears it.
const fibButtons = document.createElement('div');
fibButtons.className = 'fib-tool';
const drawBtn = document.createElement('button');
drawBtn.textContent = '✎ Фибо';
drawBtn.title = 'Натянуть сетку Фибоначчи: зажмите мышь в начале импульса и тяните до конца (Esc — отмена)';
const clearBtn = document.createElement('button');
clearBtn.textContent = '✕';
clearBtn.title = 'Убрать сетку Фибоначчи';
fibButtons.append(drawBtn, clearBtn);
headerEl.append(fibButtons);

const fibTool = new FibTool(
  view,
  (fib, final) => {
    view.setManualFib(fib);
    if (final) saveManualFib(state.symbol, state.tf, fib);
  },
  (armed) => drawBtn.classList.toggle('on', armed),
);
drawBtn.addEventListener('click', () => fibTool.setArmed(!fibTool.isArmed));
clearBtn.addEventListener('click', () => {
  saveManualFib(state.symbol, state.tf, null);
  view.setManualFib(null);
});

async function open(symbol: string, tf: Timeframe): Promise<void> {
  header.show(symbol, tf);
  header.setError('');
  try {
    if (!(await controller.openChart(symbol, tf, layerState.htf))) return; // superseded by a later request
    state.symbol = symbol;
    state.tf = tf;
    saveState(state);
    view.setManualFib(loadManualFib(symbol, tf));
  } catch (err) {
    header.setError(err instanceof Error ? err.message : String(err));
    header.show(state.symbol, state.tf);
    if (symbol !== state.symbol || tf !== state.tf) void controller.openChart(state.symbol, state.tf, layerState.htf);
  }
}

socket.onMessage((msg) => {
  if (msg.type === 'bar') controller.onBar(msg);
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

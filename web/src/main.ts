import { isTimeframe, type Timeframe } from '@sm/shared';
import { fetchChart } from './api.ts';
import { ChartController } from './chart/chartController.ts';
import { ChartView } from './chart/ChartView.ts';
import { Header } from './ui/header.ts';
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

const controller = new ChartController({
  fetchChart,
  view,
  subscribe: (symbol, tf) => socket.send({ type: 'subscribeChart', symbol, tf }),
});

const header = new Header(document.getElementById('header')!, {
  onSymbol: (symbol) => open(symbol, state.tf),
  onTimeframe: (tf) => open(state.symbol, tf),
});

async function open(symbol: string, tf: Timeframe): Promise<void> {
  header.show(symbol, tf);
  header.setError('');
  try {
    await controller.openChart(symbol, tf);
    state.symbol = symbol;
    state.tf = tf;
    saveState(state);
  } catch (err) {
    header.setError(err instanceof Error ? err.message : String(err));
    header.show(state.symbol, state.tf);
    if (symbol !== state.symbol || tf !== state.tf) void controller.openChart(state.symbol, state.tf);
  }
}

socket.onMessage((msg) => {
  if (msg.type === 'bar') controller.onBar(msg);
  else if (msg.type === 'status') header.setStatus(msg.status);
});
socket.onDisconnect(() => header.setStatus('server_down'));

header.setStatus('reconnecting');
void open(state.symbol, state.tf);

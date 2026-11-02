import { TIMEFRAMES, isTimeframe, type Timeframe } from '@sm/shared';
import { DEFAULT_LAYERS, LAYERS, type LayerId } from '../chart/drawables.ts';

/** v2: the breakout-focused layer set; older saved selections are ignored. */
const STORAGE_KEY = 'sm.layers.v2';

export interface LayerState {
  layers: Set<LayerId>;
  htf: Timeframe;
}

export function loadLayerState(): LayerState {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (s && Array.isArray(s.layers) && isTimeframe(s.htf)) {
      const known = new Set(LAYERS.map((l) => l.id));
      return { layers: new Set(s.layers.filter((l: LayerId) => known.has(l))), htf: s.htf };
    }
  } catch {
    /* storage unavailable */
  }
  return { layers: new Set(DEFAULT_LAYERS), htf: '1h' };
}

function saveLayerState(s: LayerState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ layers: [...s.layers], htf: s.htf }));
  } catch {
    /* storage unavailable */
  }
}

/** Layer toggle buttons and the higher-timeframe select. */
export function renderLayerControls(
  el: HTMLElement,
  state: LayerState,
  onChange: (s: LayerState, htfChanged: boolean) => void,
): void {
  const wrap = document.createElement('div');
  wrap.className = 'layers';
  for (const { id, label } of LAYERS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.classList.toggle('on', state.layers.has(id));
    b.addEventListener('click', () => {
      if (state.layers.has(id)) state.layers.delete(id);
      else state.layers.add(id);
      b.classList.toggle('on', state.layers.has(id));
      saveLayerState(state);
      onChange(state, false);
    });
    wrap.append(b);
  }

  const htfLabel = document.createElement('label');
  htfLabel.textContent = 'HTF';
  const select = document.createElement('select');
  for (const tf of TIMEFRAMES) {
    const o = document.createElement('option');
    o.value = o.textContent = tf;
    select.append(o);
  }
  select.value = state.htf;
  select.addEventListener('change', () => {
    if (!isTimeframe(select.value)) return;
    state.htf = select.value;
    saveLayerState(state);
    onChange(state, true);
  });
  htfLabel.append(select);
  wrap.append(htfLabel);
  el.append(wrap);
}

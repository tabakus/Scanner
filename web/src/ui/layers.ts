import { DEFAULT_LAYERS, LAYERS, type LayerId } from '../chart/drawables.ts';

/** v5: the structure-break signal became a toggle (on by default); older saved selections are ignored. */
const STORAGE_KEY = 'sm.layers.v5';

export interface LayerState {
  layers: Set<LayerId>;
}

export function loadLayerState(): LayerState {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (s && Array.isArray(s.layers)) {
      const known = new Set(LAYERS.map((l) => l.id));
      return { layers: new Set(s.layers.filter((l: LayerId) => known.has(l))) };
    }
  } catch {
    /* storage unavailable */
  }
  return { layers: new Set(DEFAULT_LAYERS) };
}

function saveLayerState(s: LayerState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ layers: [...s.layers] }));
  } catch {
    /* storage unavailable */
  }
}

/** Toggle buttons for the optional layers (Fibonacci, structure break, order blocks, fair value gaps). */
export function renderLayerControls(el: HTMLElement, state: LayerState, onChange: (s: LayerState) => void): void {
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
      onChange(state);
    });
    wrap.append(b);
  }
  el.append(wrap);
}

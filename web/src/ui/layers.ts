import { DEFAULT_LAYERS, LAYERS, type LayerId } from '../chart/drawables.ts';

/** v6: only the Fibonacci toggle is left; older saved selections are ignored. */
const STORAGE_KEY = 'sm.layers.v6';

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

/** Toggle buttons for the optional layers (Fibonacci). */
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

const TOL_KEY = 'sm.levels.tol';
const TOL_DEFAULT = 0.05;
const TOL_MIN = 0.01;
const TOL_MAX = 0.5;

const validTol = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= TOL_MIN && v <= TOL_MAX ? v : null;

/** Level touch tolerance (percent of the price) saved in this browser, or the default 0.05. */
export function loadTol(): number {
  try {
    return validTol(Number(localStorage.getItem(TOL_KEY) ?? 'x')) ?? TOL_DEFAULT;
  } catch {
    return TOL_DEFAULT;
  }
}

/** «Допуск, %» number field: a valid new value is saved and reported; an invalid one is reset to the last valid value. */
export function renderTolControl(el: HTMLElement, value: number, onChange: (tol: number) => void): void {
  const label = document.createElement('label');
  label.className = 'tol';
  label.title = 'Допуск касания уровня, % цены (0.01–0.5)';
  const input = document.createElement('input');
  Object.assign(input, { type: 'number', min: String(TOL_MIN), max: String(TOL_MAX), step: '0.01', value: String(value) });
  let current = value;
  input.addEventListener('change', () => {
    const v = validTol(Number(input.value.replace(',', '.')));
    if (v === null) {
      input.value = String(current);
      return;
    }
    current = v;
    try {
      localStorage.setItem(TOL_KEY, String(v));
    } catch {
      /* storage unavailable */
    }
    onChange(v);
  });
  label.append('Допуск, % ', input);
  el.append(label);
}

import { DEFAULT_LAYERS, LAYERS, type LayerId } from '../chart/drawables.ts';

/** v7: the breakout setup toggle was added (on by default); older saved selections are ignored. */
const STORAGE_KEY = 'sm.layers.v7';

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

/** Toggle buttons for the optional layers (Fibonacci, breakout setups). */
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

/** A percent setting kept in this browser and edited by a number field in the header. */
interface PctSetting {
  key: string;
  def: number;
  min: number;
  max: number;
  step: number;
  label: string;
  title: string;
}

const TOL: PctSetting = {
  key: 'sm.levels.tol', def: 0.05, min: 0.01, max: 0.5, step: 0.01,
  label: 'Допуск, % ', title: 'Допуск касания уровня, % цены (0.01–0.5)',
};
const STOP: PctSetting = {
  key: 'sm.setup.stop', def: 0.2, min: 0.05, max: 2, step: 0.05,
  label: 'Стоп, % ', title: 'Расчётный стоп сетапа «Пробой», % цены (0.05–2)',
};

const valid = (s: PctSetting, v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= s.min && v <= s.max ? v : null;

function loadPct(s: PctSetting): number {
  try {
    return valid(s, Number(localStorage.getItem(s.key) ?? 'x')) ?? s.def;
  } catch {
    return s.def;
  }
}

/** Number field: a valid new value is saved and reported; an invalid one is reset to the last valid value. */
function renderPct(el: HTMLElement, s: PctSetting, value: number, onChange: (v: number) => void): void {
  const label = document.createElement('label');
  label.className = 'tol';
  label.title = s.title;
  const input = document.createElement('input');
  Object.assign(input, { type: 'number', min: String(s.min), max: String(s.max), step: String(s.step), value: String(value) });
  let current = value;
  input.addEventListener('change', () => {
    const v = valid(s, Number(input.value.replace(',', '.')));
    if (v === null) {
      input.value = String(current);
      return;
    }
    current = v;
    try {
      localStorage.setItem(s.key, String(v));
    } catch {
      /* storage unavailable */
    }
    onChange(v);
  });
  label.append(s.label, input);
  el.append(label);
}

/** Level touch tolerance (percent of the price) saved in this browser, or the default 0.05. */
export const loadTol = (): number => loadPct(TOL);
/** «Допуск, %» field. */
export const renderTolControl = (el: HTMLElement, value: number, onChange: (v: number) => void): void => renderPct(el, TOL, value, onChange);
/** Calculated setup stop (percent of the price) saved in this browser, or the default 0.2. */
export const loadStop = (): number => loadPct(STOP);
/** «Стоп, %» field. */
export const renderStopControl = (el: HTMLElement, value: number, onChange: (v: number) => void): void => renderPct(el, STOP, value, onChange);

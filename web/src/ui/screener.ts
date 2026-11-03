import type { ScreenerRow } from '@sm/shared';
import { newSetupKeys, setupBadge, visibleRows, type ScreenerTab, type SortKey, type SortOrder } from './screenerRows.ts';

const WATCHLIST_KEY = 'sm.watchlist';
const VIEW_KEY = 'sm.screener';
const FLASH_MS = 2500;
const IN_PLAY = 70;

const TABS: { id: ScreenerTab; label: string }[] = [
  { id: 'inPlay', label: 'В игре' },
  { id: 'setups', label: 'Сетапы' },
  { id: 'watchlist', label: '★' },
  { id: 'all', label: 'Все' },
];

const COLUMNS: { key: SortKey | null; label: string; title: string }[] = [
  { key: null, label: '', title: '' },
  { key: 'symbol', label: 'Монета', title: 'Монета' },
  { key: 'score', label: 'Балл', title: 'Балл «в игре», 0–100' },
  { key: null, label: 'Сетап', title: 'Поджатие △▽, свежий пробой ⇑⇓, слом структуры ▲▼ (класс, таймфрейм)' },
  { key: 'rvol15', label: 'RVOL', title: 'Объём 15 мин к среднему за сутки' },
  { key: 'chg1h', label: 'Δ1ч', title: 'Изменение цены за час' },
  { key: 'oiChg1h', label: 'ΔOI', title: 'Изменение открытого интереса за час' },
];

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

const pct = (v: number | null) => (v === null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);

/** The coin list on the left: tabs, sortable columns, watchlist stars, setup badges; a click opens the chart. */
export class ScreenerPanel {
  private rows: ScreenerRow[] = [];
  private tab: ScreenerTab;
  private sort: SortOrder;
  private readonly watchlist: Set<string>;
  private readonly flashing = new Map<string, number>();
  private active = '';
  private readonly tabsEl: HTMLElement;
  private readonly body: HTMLElement;
  private readonly head: HTMLElement;

  constructor(el: HTMLElement, private readonly handlers: { onOpen(symbol: string): void }) {
    const view = load<{ tab?: ScreenerTab; sort?: SortOrder }>(VIEW_KEY, {});
    this.tab = TABS.some((t) => t.id === view.tab) ? view.tab! : 'all';
    this.sort = view.sort ?? { key: 'score', desc: true };
    this.watchlist = new Set(load<string[]>(WATCHLIST_KEY, []));

    el.innerHTML = '';
    this.tabsEl = document.createElement('div');
    this.tabsEl.className = 'scr-tabs';
    const table = document.createElement('table');
    table.className = 'scr-table';
    this.head = document.createElement('thead');
    this.body = document.createElement('tbody');
    table.append(this.head, this.body);
    const scroll = document.createElement('div');
    scroll.className = 'scr-scroll';
    scroll.append(table);
    el.append(this.tabsEl, scroll);

    this.body.addEventListener('click', (e) => {
      const tr = (e.target as HTMLElement).closest('tr');
      const symbol = tr?.dataset.symbol;
      if (!symbol) return;
      if ((e.target as HTMLElement).closest('.star')) this.toggleStar(symbol);
      else this.handlers.onOpen(symbol);
    });
    this.render();
  }

  setRows(rows: ScreenerRow[]): void {
    const fresh = newSetupKeys(this.rows, rows);
    if (this.rows.length) for (const s of fresh) this.flashing.set(s, Date.now() + FLASH_MS);
    this.rows = rows;
    this.render();
    if (fresh.size) setTimeout(() => this.render(), FLASH_MS + 50);
  }

  setActive(symbol: string): void {
    this.active = symbol;
    this.render();
  }

  private toggleStar(symbol: string): void {
    if (this.watchlist.has(symbol)) this.watchlist.delete(symbol);
    else this.watchlist.add(symbol);
    save(WATCHLIST_KEY, [...this.watchlist]);
    this.render();
  }

  private render(): void {
    this.tabsEl.innerHTML = '';
    for (const t of TABS) {
      const count = visibleRows(this.rows, t.id, this.watchlist, this.sort).length;
      const b = document.createElement('button');
      b.textContent = t.id === 'all' || t.id === 'watchlist' ? t.label : `${t.label} ${count}`;
      b.classList.toggle('active', t.id === this.tab);
      b.addEventListener('click', () => {
        this.tab = t.id;
        save(VIEW_KEY, { tab: this.tab, sort: this.sort });
        this.render();
      });
      this.tabsEl.append(b);
    }

    this.head.innerHTML = '';
    const hr = document.createElement('tr');
    for (const c of COLUMNS) {
      const th = document.createElement('th');
      th.textContent = c.label + (c.key && c.key === this.sort.key ? (this.sort.desc ? ' ↓' : ' ↑') : '');
      th.title = c.title;
      if (c.key) {
        const key = c.key;
        th.classList.add('sortable');
        th.addEventListener('click', () => {
          this.sort = key === this.sort.key ? { key, desc: !this.sort.desc } : { key, desc: key !== 'symbol' };
          save(VIEW_KEY, { tab: this.tab, sort: this.sort });
          this.render();
        });
      }
      hr.append(th);
    }
    this.head.append(hr);

    const now = Date.now();
    const rows = visibleRows(this.rows, this.tab, this.watchlist, this.sort);
    this.body.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      tr.dataset.symbol = r.symbol;
      tr.classList.toggle('active', r.symbol === this.active);
      tr.classList.toggle('flash', (this.flashing.get(r.symbol) ?? 0) > now);
      const star = this.watchlist.has(r.symbol) ? '★' : '☆';
      const name = r.symbol.replace(/USDT$/, '');
      if (r.status === 'loading') {
        tr.innerHTML = `<td class="star">${star}</td><td>${name}</td><td colspan="5" class="muted">загрузка…</td>`;
      } else {
        const badges = r.setups.map((s) => `<span class="setup ${s.dir}">${setupBadge(s)}</span>`).join('');
        tr.innerHTML = [
          `<td class="star">${star}</td>`,
          `<td>${name}</td>`,
          `<td class="score${(r.score ?? 0) >= IN_PLAY ? ' hot' : ''}">${r.score === null ? '—' : Math.round(r.score)}</td>`,
          `<td class="setups">${badges}</td>`,
          `<td>${r.rvol15 === null ? '—' : r.rvol15.toFixed(1)}</td>`,
          `<td class="${(r.chg1h ?? 0) >= 0 ? 'up' : 'down'}">${pct(r.chg1h)}</td>`,
          `<td>${pct(r.oiChg1h)}</td>`,
        ].join('');
      }
      this.body.append(tr);
    }
    if (!rows.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="7" class="muted empty">${this.rows.length ? 'нет монет' : 'загрузка списка…'}</td>`;
      this.body.append(tr);
    }
  }
}

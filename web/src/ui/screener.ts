import type { ScreenerRow } from '@sm/shared';
import type { Watchlist } from './watchlist.ts';
import { DEFAULT_SORT, fmtCompact, fmtPct, SORT_KEYS, visibleRows, type ScreenerTab, type SortKey, type SortOrder } from './screenerRows.ts';

/** v2: in-play score, setups and OI columns removed; older saved views are ignored. */
const VIEW_KEY = 'sm.screener.v2';

const TABS: { id: ScreenerTab; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'watchlist', label: '★' },
];
const TAB_TITLES: Record<ScreenerTab, string> = {
  all: 'Все монеты',
  watchlist: 'Избранные монеты',
};

const COLUMNS: { key: SortKey | null; label: string; title: string; num?: boolean }[] = [
  { key: null, label: '', title: '' },
  { key: 'symbol', label: 'Монета', title: 'Монета' },
  { key: 'changePct', label: 'Δ24ч', title: 'Изменение цены за 24 часа', num: true },
  { key: 'volatilityPct', label: 'Волат.', title: 'Волатильность за 24 часа: (макс − мин) / мин', num: true },
  { key: 'trades', label: 'Сделки', title: 'Количество сделок за 24 часа', num: true },
  { key: 'quoteVolume', label: 'Объём', title: 'Объём торгов за 24 часа, USDT', num: true },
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

/** The coin list on the left: tabs, sortable columns, watchlist stars; a click opens the chart. */
export class ScreenerPanel {
  private rows: ScreenerRow[] = [];
  private tab: ScreenerTab;
  private sort: SortOrder;
  private active = '';
  private readonly tabsEl: HTMLElement;
  private readonly body: HTMLElement;
  private readonly head: HTMLElement;

  constructor(
    el: HTMLElement,
    private readonly watchlist: Watchlist,
    private readonly handlers: { onOpen(symbol: string): void },
  ) {
    const view = load<{ tab?: ScreenerTab; sort?: SortOrder }>(VIEW_KEY, {});
    this.tab = TABS.some((t) => t.id === view.tab) ? view.tab! : 'all';
    this.sort = view.sort && SORT_KEYS.includes(view.sort.key) ? view.sort : DEFAULT_SORT;
    watchlist.onChange(() => this.render());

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
      if ((e.target as HTMLElement).closest('.star')) this.watchlist.toggle(symbol);
      else this.handlers.onOpen(symbol);
    });
    this.render();
  }

  setRows(rows: ScreenerRow[]): void {
    this.rows = rows;
    this.render();
  }

  setActive(symbol: string): void {
    this.active = symbol;
    this.render();
  }

  render(): void {
    this.tabsEl.innerHTML = '';
    for (const t of TABS) {
      const b = document.createElement('button');
      b.textContent = t.id === 'all' ? `${t.label} ${this.rows.length}` : t.label;
      b.title = TAB_TITLES[t.id];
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
      if (c.num) th.classList.add('num');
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

    const rows = visibleRows(this.rows, this.tab, this.watchlist.symbols, this.sort);
    this.body.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      tr.dataset.symbol = r.symbol;
      tr.classList.toggle('active', r.symbol === this.active);
      const cells: [string, string?][] = [
        [this.watchlist.has(r.symbol) ? '★' : '☆', 'star'],
        [r.symbol.replace(/USDT$/, ''), 'coin'],
        [fmtPct(r.changePct), `num ${r.changePct >= 0 ? 'up' : 'down'}`],
        [fmtPct(r.volatilityPct, false), 'num'],
        [fmtCompact(r.trades), 'num'],
        [fmtCompact(r.quoteVolume), 'num muted'],
      ];
      for (const [text, cls] of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        if (cls) td.className = cls;
        tr.append(td);
      }
      this.body.append(tr);
    }
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = COLUMNS.length;
      td.className = 'muted empty';
      td.textContent = !this.rows.length
        ? 'загрузка списка…'
        : this.tab === 'watchlist' ? 'нет избранных — отметьте монеты звёздочкой ☆' : 'нет монет';
      tr.append(td);
      this.body.append(tr);
    }
  }
}

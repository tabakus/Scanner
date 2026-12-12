import type { ConnStatus, MiniPair, ScreenerRow, ServerMsg, Timeframe } from '@sm/shared';
import { GridCard } from './GridCard.ts';
import { filterRows, GRID_FILTERS, GRID_SORTS, GRID_TFS, sortForGrid, type GridFilter, type GridSort, type GridTf } from './gridOrder.ts';
import type { Watchlist } from '../ui/watchlist.ts';
import { MiniSubscriptions } from './miniSubscriptions.ts';
import { parseMinVolume } from '../ui/volumeFilter.ts';

const VIEW_KEY = 'sm.grid';
/** Cards on one page: the server streams at most 24 grid cards per browser, and fewer DOM charts keep the page fast. */
export const PAGE_SIZE = 24;

const STATUS_TEXT: Record<ConnStatus | 'server_down', string> = {
  online: 'онлайн',
  reconnecting: 'переподключение',
  binance_down: 'Binance недоступен',
  rate_limited: 'лимит API',
  server_down: 'сервер недоступен',
};

export interface GridViewDeps {
  send(pairs: MiniPair[]): void;
  onExpand(symbol: string, tf: GridTf): void;
  /** The minimum-turnover field changed: millions of USDT, null = all coins. */
  onMinVolume(minM: number | null): void;
  /** A pair typed in the pair field; returns an error message, or null when it opened. */
  onOpenSymbol(text: string, tf: GridTf): string | null;
  watchlist: Watchlist;
}

function loadView(): { sort: GridSort; tf: GridTf; filter: GridFilter } {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}');
    return {
      sort: GRID_SORTS.some((s) => s.id === v.sort) ? v.sort : 'volume',
      tf: (GRID_TFS as readonly string[]).includes(v.tf) ? v.tf : '5m',
      filter: GRID_FILTERS.some((f) => f.id === v.filter) ? v.filter : 'all',
    };
  } catch {
    return { sort: 'volume', tf: '5m', filter: 'all' };
  }
}

/** A captioned block of buttons on the grid bar. */
function block(caption: string): { el: HTMLElement; buttons: HTMLElement } {
  const el = document.createElement('div');
  el.className = 'seg';
  const label = document.createElement('span');
  label.className = 'seg-label';
  label.textContent = caption;
  const buttons = document.createElement('div');
  buttons.className = 'seg-buttons';
  buttons.setAttribute('role', 'group');
  buttons.setAttribute('aria-label', caption);
  el.append(label, buttons);
  return { el, buttons };
}

/**
 * The grid screen: sort and timeframe bar, one card per coin of the list in sorted order. Cards are
 * kept by symbol and only moved when the order changes; a card loads its history the first time it
 * comes near the screen and streams while it is in the subscription set.
 */
export class GridView {
  private readonly cards = new Map<string, GridCard>();
  private readonly visible = new Set<string>();
  private readonly subs: MiniSubscriptions;
  private readonly observer: IntersectionObserver;
  private readonly scroll: HTMLElement;
  private readonly cells: HTMLElement;
  private readonly sortButtons = new Map<GridSort, HTMLButtonElement>();
  private readonly tfButtons = new Map<GridTf, HTMLButtonElement>();
  private readonly filterButtons = new Map<GridFilter, HTMLButtonElement>();
  private filter: GridFilter;
  private readonly count: HTMLElement;
  private readonly volInput: HTMLInputElement;
  private readonly symInput: HTMLInputElement;
  private readonly symError: HTMLElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly pageLabel: HTMLElement;
  private page = 0;
  private pageRows: ScreenerRow[] = [];
  private readonly status: HTMLElement;
  private readonly empty: HTMLElement;
  private rows: ScreenerRow[] = [];
  private sort: GridSort;
  private tf: GridTf;
  private shown = true;
  private scrollTop = 0;

  constructor(private readonly el: HTMLElement, private readonly deps: GridViewDeps, minVolume: number | null = null) {
    ({ sort: this.sort, tf: this.tf, filter: this.filter } = loadView());
    deps.watchlist.onChange(() => {
      for (const card of this.cards.values()) card.setStarred(deps.watchlist.has(card.symbol));
      if (this.filter === 'watchlist') this.renderPage();
    });
    // A card loads its history when its pair enters the streamed set, after that set went out: the server
    // then fetches once (the history request joins the subscription's load), and a card that was out of
    // the set (scrolled away > 60 s, chart screen, new timeframe) gets fresh history without gaps.
    this.subs = new MiniSubscriptions((pairs) => this.deps.send(pairs), {
      onEnter: (pairs) => {
        for (const p of pairs) {
          const card = this.cards.get(p.symbol);
          if (card && card.tf === p.tf) void card.load();
        }
      },
    });

    const bar = document.createElement('div');
    bar.className = 'grid-bar';
    const sorts = block('Сортировка');
    for (const s of GRID_SORTS) {
      const b = document.createElement('button');
      b.textContent = s.label;
      b.addEventListener('click', () => this.setSort(s.id));
      this.sortButtons.set(s.id, b);
      sorts.buttons.append(b);
    }
    const tfs = block('Таймфрейм');
    for (const t of GRID_TFS) {
      const b = document.createElement('button');
      b.textContent = t;
      b.addEventListener('click', () => this.setTf(t));
      this.tfButtons.set(t, b);
      tfs.buttons.append(b);
    }
    const filters = block('Показать');
    for (const f of GRID_FILTERS) {
      const b = document.createElement('button');
      b.textContent = f.label;
      b.title = f.title;
      b.addEventListener('click', () => this.setFilter(f.id));
      this.filterButtons.set(f.id, b);
      filters.buttons.append(b);
    }
    // Minimum 24h turnover, millions of USDT; empty = every coin, biggest turnover first.
    const vol = document.createElement('label');
    vol.className = 'field';
    vol.textContent = 'Объём от';
    this.volInput = document.createElement('input');
    this.volInput.className = 'vol';
    this.volInput.inputMode = 'decimal';
    this.volInput.placeholder = 'все';
    this.volInput.title = 'Минимальный объём торгов за 24 ч, млн USDT. Пусто — все монеты по убыванию объёма.';
    this.volInput.value = minVolume === null ? '' : String(minVolume);
    const applyVol = () => {
      const v = parseMinVolume(this.volInput.value);
      this.volInput.classList.toggle('invalid', v === undefined);
      if (v !== undefined) this.deps.onMinVolume(v);
    };
    this.volInput.addEventListener('keydown', (e) => e.key === 'Enter' && applyVol());
    this.volInput.addEventListener('change', applyVol);
    const unit = document.createElement('span');
    unit.textContent = 'млн $';
    vol.append(this.volInput, unit);

    // Any pair by name, also those below the turnover floor.
    const sym = document.createElement('label');
    sym.className = 'field';
    this.symInput = document.createElement('input');
    this.symInput.className = 'sym';
    this.symInput.placeholder = 'Пара, напр. BTC';
    this.symInput.spellcheck = false;
    this.symInput.title = 'Введите пару и нажмите Enter, чтобы открыть её график';
    this.symError = document.createElement('span');
    this.symError.className = 'sym-error';
    this.symInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const err = this.deps.onOpenSymbol(this.symInput.value, this.tf);
      this.symError.textContent = err ?? '';
      if (!err) this.symInput.value = '';
    });
    this.symInput.addEventListener('input', () => (this.symError.textContent = ''));
    sym.append(this.symInput, this.symError);

    const pager = document.createElement('div');
    pager.className = 'seg-buttons pager';
    pager.setAttribute('role', 'group');
    pager.setAttribute('aria-label', 'Страницы');
    this.prevBtn = document.createElement('button');
    this.prevBtn.textContent = '‹';
    this.prevBtn.title = 'Предыдущая страница';
    this.prevBtn.addEventListener('click', () => this.setPage(this.page - 1));
    this.pageLabel = document.createElement('span');
    this.pageLabel.className = 'page';
    this.nextBtn = document.createElement('button');
    this.nextBtn.textContent = '›';
    this.nextBtn.title = 'Следующая страница';
    this.nextBtn.addEventListener('click', () => this.setPage(this.page + 1));
    pager.append(this.prevBtn, this.pageLabel, this.nextBtn);

    this.count = document.createElement('span');
    this.count.className = 'count';
    this.status = document.createElement('span');
    this.status.className = 'status';
    const search = document.createElement('div');
    search.className = 'seg';
    const searchLabel = document.createElement('span');
    searchLabel.className = 'seg-label';
    searchLabel.textContent = 'Монеты';
    const fields = document.createElement('div');
    fields.className = 'seg-fields';
    fields.append(vol, sym);
    search.append(searchLabel, fields);
    const right = document.createElement('div');
    right.className = 'grid-bar-right';
    right.append(this.count, pager, this.status);
    bar.append(sorts.el, tfs.el, filters.el, search, right);

    this.scroll = document.createElement('div');
    this.scroll.className = 'grid-scroll';
    this.cells = document.createElement('div');
    this.cells.className = 'grid-cells';
    this.empty = document.createElement('div');
    this.empty.className = 'grid-empty';
    this.empty.textContent = 'загрузка списка…';
    this.scroll.append(this.cells, this.empty);
    el.replaceChildren(bar, this.scroll);

    // A card one screen below the view already counts as visible, so it loads before it scrolls in.
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: this.scroll,
      rootMargin: '0px 0px 100% 0px',
    });
    this.markBar();
    // Time left in each card's candle; minutes only, so a coarse beat is enough.
    setInterval(() => {
      if (!this.shown) return;
      const now = Date.now();
      for (const card of this.cards.values()) card.tick(now);
    }, 1000);
  }

  /** The coin list (already filtered by turnover); `firstPage` goes back to page 1 (new filter). */
  setRows(rows: ScreenerRow[], firstPage = false): void {
    this.rows = rows;
    if (firstPage) this.page = 0;
    this.renderPage();
  }

  private setFilter(filter: GridFilter): void {
    this.filter = filter;
    this.save();
    this.markBar();
    this.page = 0;
    this.renderPage();
    this.scroll.scrollTop = 0;
  }

  /** Cards only for the current page: cards of other coins are destroyed, new ones created. */
  private renderPage(): void {
    const shown = filterRows(this.rows, this.filter, this.deps.watchlist.symbols);
    const order = sortForGrid(shown, this.sort);
    this.count.textContent = `Монет ${shown.length}`;
    this.empty.textContent = !this.rows.length ? 'нет монет с таким объёмом' : 'нет избранных — отметьте монеты звёздочкой ☆';
    this.empty.hidden = shown.length > 0;
    const pages = Math.max(1, Math.ceil(order.length / PAGE_SIZE));
    this.page = Math.min(Math.max(0, this.page), pages - 1);
    this.pageRows = order.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE);
    this.pageLabel.textContent = `${this.page + 1} / ${pages}`;
    this.prevBtn.disabled = this.page === 0;
    this.nextBtn.disabled = this.page >= pages - 1;
    const rows = this.pageRows;
    const present = new Set(rows.map((r) => r.symbol));
    for (const [symbol, card] of this.cards) {
      if (present.has(symbol)) continue;
      this.observer.unobserve(card.el);
      this.subs.remove(symbol);
      this.visible.delete(symbol);
      card.destroy();
      this.cards.delete(symbol);
    }
    for (const r of rows) {
      const card = this.cards.get(r.symbol);
      if (card) card.setRow(r);
      else this.addCard(r);
    }
    this.reorder();
  }

  private setPage(page: number): void {
    this.page = page;
    this.renderPage();
    this.scroll.scrollTop = 0;
  }

  onBar(msg: Extract<ServerMsg, { type: 'bar' }>): void {
    this.cards.get(msg.symbol)?.onBar(msg);
  }

  /** The server repaired the history of a pair: reload that card. */
  onReset(symbol: string, tf: Timeframe): void {
    const card = this.cards.get(symbol);
    if (card && card.tf === tf && card.loaded) void card.load();
  }

  setStatus(s: ConnStatus | 'server_down'): void {
    this.status.textContent = STATUS_TEXT[s];
    this.status.dataset.level = s === 'online' ? 'ok' : s === 'reconnecting' ? 'warn' : 'bad';
  }

  show(): void {
    this.shown = true;
    this.el.hidden = false;
    this.scroll.scrollTop = this.scrollTop;
    for (const symbol of this.visible) this.track(symbol, true);
  }

  hide(): void {
    this.scrollTop = this.scroll.scrollTop;
    this.shown = false;
    this.el.hidden = true;
    this.subs.clear();
  }

  /** After a reconnect: bars may have been missed, reload what is on screen. */
  reloadVisible(): void {
    for (const symbol of this.visible) {
      const card = this.cards.get(symbol);
      if (card?.loaded) void card.load();
    }
  }

  private addCard(row: ScreenerRow): void {
    const card = new GridCard(row, this.tf, {
      onExpand: (symbol, tf) => this.deps.onExpand(symbol, tf),
      onTfChange: (c) => this.track(c.symbol, this.visible.has(c.symbol)),
      onStar: (symbol) => this.deps.watchlist.toggle(symbol),
    });
    card.setStarred(this.deps.watchlist.has(row.symbol));
    this.cards.set(row.symbol, card);
    this.cells.append(card.el);
    this.observer.observe(card.el);
  }

  /** Moves card elements into the sorted order; elements already in place are not touched. */
  private reorder(): void {
    const order = this.pageRows;
    let prev: Element | null = null;
    for (const r of order) {
      const el = this.cards.get(r.symbol)?.el;
      if (!el) continue;
      const want: Element | null = prev ? prev.nextElementSibling : this.cells.firstElementChild;
      if (want !== el) this.cells.insertBefore(el, want);
      prev = el;
    }
  }

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const e of entries) {
      const symbol = (e.target as HTMLElement).dataset.symbol;
      if (!symbol) continue;
      if (e.isIntersecting) this.visible.add(symbol);
      else this.visible.delete(symbol);
      if (this.shown) this.track(symbol, e.isIntersecting);
    }
  }

  /** Puts a card in or out of the subscription set (history loads when it enters, see the constructor). */
  private track(symbol: string, visible: boolean): void {
    const card = this.cards.get(symbol);
    if (!card) return;
    this.subs.setVisible(symbol, { symbol, tf: card.tf }, visible);
  }

  private setSort(sort: GridSort): void {
    this.sort = sort;
    this.save();
    this.markBar();
    this.page = 0;
    this.renderPage();
    this.scroll.scrollTop = 0;
  }

  /** The common timeframe: every card switches to it. */
  private setTf(tf: GridTf): void {
    this.tf = tf;
    this.save();
    this.markBar();
    for (const card of this.cards.values()) {
      card.setTf(tf);
      if (this.shown) this.track(card.symbol, this.visible.has(card.symbol));
    }
  }

  private markBar(): void {
    const mark = <T>(buttons: Map<T, HTMLButtonElement>, on: T) => {
      for (const [id, b] of buttons) {
        b.classList.toggle('active', id === on);
        b.setAttribute('aria-pressed', String(id === on));
      }
    };
    mark(this.sortButtons, this.sort);
    mark(this.tfButtons, this.tf);
    mark(this.filterButtons, this.filter);
  }

  private save(): void {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ sort: this.sort, tf: this.tf, filter: this.filter }));
    } catch {
      /* storage unavailable */
    }
  }
}

import { TIMEFRAMES, type ConnStatus, type Timeframe } from '@sm/shared';

const STATUS_TEXT: Record<ConnStatus | 'server_down', string> = {
  online: 'онлайн',
  reconnecting: 'переподключение',
  binance_down: 'Binance недоступен',
  rate_limited: 'лимит API',
  server_down: 'сервер недоступен',
};

export interface HeaderHandlers {
  onSymbol(symbol: string): void;
  onTimeframe(tf: Timeframe): void;
  /** Back to the grid of mini charts. */
  onGrid(): void;
}

/** Symbol input, timeframe buttons and connection indicator. */
export class Header {
  private readonly symbolInput: HTMLInputElement;
  private readonly tfButtons = new Map<Timeframe, HTMLButtonElement>();
  private readonly status: HTMLElement;
  private readonly error: HTMLElement;

  constructor(el: HTMLElement, handlers: HeaderHandlers) {
    el.innerHTML = '';
    const back = document.createElement('button');
    back.className = 'back-to-grid';
    back.textContent = '← Сетка';
    back.title = 'Вернуться к сетке графиков';
    back.addEventListener('click', () => handlers.onGrid());
    el.append(back);
    this.symbolInput = document.createElement('input');
    this.symbolInput.className = 'symbol';
    this.symbolInput.spellcheck = false;
    this.symbolInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handlers.onSymbol(this.symbolInput.value.trim().toUpperCase());
    });
    el.append(this.symbolInput);

    const tfs = document.createElement('div');
    tfs.className = 'tfs';
    for (const tf of TIMEFRAMES) {
      const b = document.createElement('button');
      b.textContent = tf;
      b.addEventListener('click', () => handlers.onTimeframe(tf));
      this.tfButtons.set(tf, b);
      tfs.append(b);
    }
    el.append(tfs);

    this.error = document.createElement('span');
    this.error.className = 'error';
    el.append(this.error);

    this.status = document.createElement('span');
    this.status.className = 'status';
    el.append(this.status);
  }

  show(symbol: string, tf: Timeframe): void {
    this.symbolInput.value = symbol;
    for (const [t, b] of this.tfButtons) b.classList.toggle('active', t === tf);
  }

  setStatus(s: ConnStatus | 'server_down'): void {
    this.status.textContent = STATUS_TEXT[s];
    this.status.dataset.level = s === 'online' ? 'ok' : s === 'reconnecting' ? 'warn' : 'bad';
  }

  setError(message: string): void {
    this.error.textContent = message;
  }
}

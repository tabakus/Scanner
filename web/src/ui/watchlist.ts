const KEY = 'sm.watchlist';

/** Starred coins, shared by the grid and the coin list and kept in the browser. */
export class Watchlist {
  private readonly set: Set<string>;
  private readonly listeners = new Set<() => void>();

  constructor() {
    let saved: string[] = [];
    try {
      saved = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    } catch {
      /* storage unavailable or broken */
    }
    this.set = new Set(Array.isArray(saved) ? saved.filter((s) => typeof s === 'string') : []);
  }

  get symbols(): ReadonlySet<string> {
    return this.set;
  }

  has(symbol: string): boolean {
    return this.set.has(symbol);
  }

  toggle(symbol: string): void {
    if (!this.set.delete(symbol)) this.set.add(symbol);
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.set]));
    } catch {
      /* storage unavailable */
    }
    for (const f of this.listeners) f();
  }

  onChange(f: () => void): void {
    this.listeners.add(f);
  }
}

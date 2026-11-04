import type { MiniPair } from '@sm/shared';

interface Entry {
  pair: MiniPair;
  visible: boolean;
  linger?: ReturnType<typeof setTimeout>;
}

const pairKey = (p: MiniPair) => `${p.symbol}:${p.tf}`;

/**
 * The set of grid cards to stream. Visible cards are in it; a card that scrolls away stays for
 * `lingerMs` so scrolling back does not refetch its history. Changes go out at most once per
 * `debounceMs`, and only when the set of pairs actually changed; at most `max` pairs, visible first.
 */
export class MiniSubscriptions {
  private readonly entries = new Map<string, Entry>();
  private readonly lingerMs: number;
  private readonly debounceMs: number;
  private readonly max: number;
  private pending: ReturnType<typeof setTimeout> | null = null;
  /** Pair keys of the set last sent. */
  private sent = new Set<string>();
  private readonly onEnter?: (pairs: MiniPair[]) => void;

  constructor(
    private readonly send: (pairs: MiniPair[]) => void,
    opts: { lingerMs?: number; debounceMs?: number; max?: number; onEnter?: (pairs: MiniPair[]) => void } = {},
  ) {
    this.lingerMs = opts.lingerMs ?? 60_000;
    this.debounceMs = opts.debounceMs ?? 300;
    this.max = opts.max ?? 24;
    this.onEnter = opts.onEnter;
  }

  /** Card `key` (its symbol) shows `pair` and is on screen or not; a new pair replaces the old one at once. */
  setVisible(key: string, pair: MiniPair, visible: boolean): void {
    const e = this.entries.get(key);
    if (!e) {
      if (!visible) return;
      this.entries.set(key, { pair, visible: true });
      return this.schedule();
    }
    e.pair = pair;
    if (visible) {
      if (e.linger) clearTimeout(e.linger);
      e.linger = undefined;
      e.visible = true;
    } else if (e.visible) {
      e.visible = false;
      e.linger = setTimeout(() => this.remove(key), this.lingerMs);
    }
    // Visibility decides which pairs survive the cap, so any change may alter the set (flush skips no-ops).
    this.schedule();
  }

  /** Drops the card at once (it left the list). */
  remove(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    if (e.linger) clearTimeout(e.linger);
    this.entries.delete(key);
    this.schedule();
  }

  /** Empties the set and sends it right away (leaving the grid). */
  clear(): void {
    for (const e of this.entries.values()) if (e.linger) clearTimeout(e.linger);
    this.entries.clear();
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
    this.flush();
  }

  /** Pairs to stream: visible cards first, capped at `max`. */
  pairs(): MiniPair[] {
    const all = [...this.entries.values()];
    return [...all.filter((e) => e.visible), ...all.filter((e) => !e.visible)].slice(0, this.max).map((e) => e.pair);
  }

  private schedule(): void {
    this.pending ??= setTimeout(() => {
      this.pending = null;
      this.flush();
    }, this.debounceMs);
  }

  /** Sends the set when it changed, then reports the pairs that were not in the previous one. */
  private flush(): void {
    const pairs = this.pairs();
    const next = new Set(pairs.map(pairKey));
    if (next.size === this.sent.size && [...next].every((k) => this.sent.has(k))) return;
    const entered = pairs.filter((p) => !this.sent.has(pairKey(p)));
    this.sent = next;
    this.send(pairs);
    if (entered.length) this.onEnter?.(entered);
  }
}

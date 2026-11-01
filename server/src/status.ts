import { EventEmitter } from 'node:events';
import type { ConnStatus } from '@sm/shared';
import type { BinanceStream } from './binance/stream.ts';

/** Connection status shown in the UI header: stream state, overridden by a REST rate-limit pause. */
export class StatusTracker extends EventEmitter<{ change: [ConnStatus] }> {
  private streamState: ConnStatus = 'reconnecting';
  private value: ConnStatus = 'reconnecting';

  constructor(
    stream: Pick<BinanceStream, 'on'>,
    private readonly rest: { readonly pausedUntil: number },
  ) {
    super();
    const set = (s: ConnStatus) => () => {
      this.streamState = s;
      this.refresh();
    };
    stream.on('open', set('online'));
    stream.on('reconnected', set('online'));
    stream.on('close', set('reconnecting'));
    stream.on('down', set('binance_down'));
  }

  get current(): ConnStatus {
    return this.value;
  }

  /** Re-evaluates the status; call periodically so a rate-limit pause shows and clears. */
  refresh(): void {
    const next = this.rest.pausedUntil ? 'rate_limited' : this.streamState;
    if (next === this.value) return;
    this.value = next;
    this.emit('change', next);
  }
}

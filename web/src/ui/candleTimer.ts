const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Milliseconds until the candle running at `now` closes; candles start at `lastOpen` + k · tfMs. */
export function candleLeft(lastOpen: number, tfMs: number, now: number): number {
  const into = (((now - lastOpen) % tfMs) + tfMs) % tfMs;
  return tfMs - into;
}

/** Time left without seconds: «2д 05ч», «3ч 07м», «12м», «<1м». */
export function fmtLeft(ms: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (ms >= DAY) return `${Math.floor(ms / DAY)}д ${pad(Math.floor((ms % DAY) / HOUR))}ч`;
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}ч ${pad(Math.floor((ms % HOUR) / MIN))}м`;
  if (ms >= MIN) return `${Math.floor(ms / MIN)}м`;
  return '<1м';
}

/** Time left with seconds, clock style: «01:05», «3:07:09», «2д 05:00:04». */
export function fmtLeftSec(ms: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const mmss = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  if (d) return `${d}д ${pad(h)}:${mmss}`;
  return h ? `${h}:${mmss}` : mmss;
}

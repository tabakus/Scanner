import { fmtLeft } from '../ui/candleTimer.ts';

/**
 * Trading sessions by the local clock of their exchange city, so summer time is followed by itself:
 * Asia = Tokyo 09–18, Europe = London 07–16, America = New York 08–17.
 * In winter that is 00–09, 07–16 and 13–22 UTC; in summer Europe and America open an hour earlier.
 */
export const SESSIONS = [
  { name: 'Азия', color: '#7F77DD', tz: 'Asia/Tokyo', from: 9, to: 18 },
  { name: 'Европа', color: '#378ADD', tz: 'Europe/London', from: 7, to: 16 },
  { name: 'Америка', color: '#EF9F27', tz: 'America/New_York', from: 8, to: 17 },
] as const;

export type SessionName = (typeof SESSIONS)[number]['name'];

export interface SessionInterval {
  name: SessionName;
  color: string;
  start: number;
  end: number;
}

const DAY = 86_400_000;
const fmts = new Map<string, Intl.DateTimeFormat>();

/** Offset of the zone's clock from UTC at instant t, in ms. */
function offset(tz: string, t: number): number {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    fmts.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(t)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - Math.floor(t / 60_000) * 60_000;
}

/** UTC instant of the given wall-clock time in the zone (sessions never start inside a clock change). */
function zoned(tz: string, y: number, m: number, d: number, h: number): number {
  const guess = Date.UTC(y, m, d, h);
  const t = guess - offset(tz, guess);
  return guess - offset(tz, t);
}

/** Every session that overlaps [from, to], sorted by start. */
export function sessionIntervals(from: number, to: number): SessionInterval[] {
  const out: SessionInterval[] = [];
  for (let day = Math.floor(from / DAY) * DAY - DAY; day <= to + DAY; day += DAY) {
    const d = new Date(day);
    for (const s of SESSIONS) {
      const start = zoned(s.tz, d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), s.from);
      const end = zoned(s.tz, d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), s.to);
      if (end > from && start <= to) out.push({ name: s.name, color: s.color, start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export interface SessionStatus {
  open: SessionInterval[];
  /** «Европа закроется через 2ч 30м» or, between sessions, «Азия откроется через 1ч 30м». */
  text: string;
}

export function sessionStatus(now: number): SessionStatus {
  const iv = sessionIntervals(now, now + 2 * DAY);
  const open = iv.filter((x) => x.start <= now && x.end > now);
  if (open.length) {
    const first = open.reduce((a, b) => (b.end < a.end ? b : a));
    return { open, text: `${first.name} закроется через ${fmtLeft(first.end - now)}` };
  }
  const next = iv.find((x) => x.start > now);
  return { open, text: next ? `${next.name} откроется через ${fmtLeft(next.start - now)}` : '' };
}

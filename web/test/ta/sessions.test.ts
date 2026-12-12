import { sessionIntervals, sessionStatus } from '../../src/ta/sessions.ts';

const utc = (s: string) => Date.parse(`${s}Z`);


describe('sessionIntervals', () => {
  it('winter: Asia 00–09, Europe 07–16, America 13–22 UTC', () => {
    const iv = sessionIntervals(utc('2026-12-14T00:00'), utc('2026-12-14T23:59'));
    const day = (name: string) => iv.find((x) => x.name === name && x.start >= utc('2026-12-14T00:00') && x.start < utc('2026-12-15T00:00'))!;
    expect([day('Азия').start, day('Азия').end]).toEqual([utc('2026-12-14T00:00'), utc('2026-12-14T09:00')]);
    expect([day('Европа').start, day('Европа').end]).toEqual([utc('2026-12-14T07:00'), utc('2026-12-14T16:00')]);
    expect([day('Америка').start, day('Америка').end]).toEqual([utc('2026-12-14T13:00'), utc('2026-12-14T22:00')]);
  });

  it('summer: Europe and America open an hour earlier, Asia unchanged', () => {
    const iv = sessionIntervals(utc('2026-07-15T00:00'), utc('2026-07-15T23:59'));
    const start = (name: string) => iv.find((x) => x.name === name && x.start >= utc('2026-07-15T00:00') && x.start < utc('2026-07-16T00:00'))!.start;
    expect(start('Азия')).toBe(utc('2026-07-15T00:00'));
    expect(start('Европа')).toBe(utc('2026-07-15T06:00'));
    expect(start('Америка')).toBe(utc('2026-07-15T12:00'));
  });

  it('covers the whole range, including a session that began before it', () => {
    const iv = sessionIntervals(utc('2026-12-14T15:00'), utc('2026-12-14T15:30'));
    expect(iv.filter((x) => x.start <= utc('2026-12-14T15:00') && x.end > utc('2026-12-14T15:00')).map((x) => x.name)).toEqual(['Европа', 'Америка']);
  });
});

describe('sessionStatus', () => {
  it('names the open sessions and the nearest close', () => {
    const s = sessionStatus(utc('2026-12-14T13:30'));
    expect(s.open.map((x) => x.name)).toEqual(['Европа', 'Америка']);
    expect(s.text).toBe('Европа закроется через 2ч 30м');
  });

  it('between America and Asia: says when the next one opens', () => {
    const s = sessionStatus(utc('2026-12-14T22:30'));
    expect(s.open).toEqual([]);
    expect(s.text).toBe('Азия откроется через 1ч 30м');
  });

  it('a weekend is not special: crypto trades every day', () => {
    expect(sessionStatus(utc('2026-12-13T03:00')).open.map((x) => x.name)).toEqual(['Азия']);

  });
});

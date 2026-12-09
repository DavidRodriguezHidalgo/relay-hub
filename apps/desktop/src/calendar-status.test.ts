import { describe, expect, it } from 'vitest';
import { clockTime, type MeetingsState } from '@relay/shared';
import { calendarAlert, trayTitle } from './calendar-status';

const meeting = { id: 'm1', title: 'Sync', start: '2026-12-09T10:30:00.000Z', end: '2026-12-09T11:00:00.000Z', link: null };
const state = (over: Partial<MeetingsState> = {}): MeetingsState => ({ access: 'granted', next: meeting, leadMinutes: 5, error: null, ...over });

describe('trayTitle', () => {
  it('shows the next meeting as HH:MM title, shortened to fit', () => {
    expect(trayTitle(state())).toBe(`${clockTime(meeting.start)} Sync`);
    expect(trayTitle(state({ next: { ...meeting, title: 'A very long meeting title indeed' } }))).toHaveLength(24);
    expect(trayTitle(state({ next: null }))).toBe('');
  });
  it('warns instead when the calendar cannot be read', () => {
    expect(trayTitle(state({ access: 'denied' }))).toBe('⚠ Calendario');
    expect(trayTitle(state({ access: 'unavailable' }))).toBe('⚠ Calendario');
    expect(trayTitle(state({ error: 'timeout' }))).toBe('⚠ Calendario');
    expect(trayTitle(state({ access: 'not-determined', error: 'timeout' }))).toBe('⚠ Calendario');
  });
  it('stays quiet while the first read has not answered', () => {
    expect(trayTitle(state({ access: 'not-determined', next: null }))).toBe('');
  });
});

describe('calendarAlert', () => {
  it('notifies the first time access is denied or unavailable after launch, once', () => {
    expect(calendarAlert(true, state({ access: 'not-determined' }))).toEqual({ notify: false, armed: true });
    expect(calendarAlert(true, state({ access: 'denied' }))).toEqual({ notify: true, armed: false });
    expect(calendarAlert(false, state({ access: 'denied' }))).toEqual({ notify: false, armed: false });
    expect(calendarAlert(false, state({ access: 'unavailable' }))).toEqual({ notify: false, armed: false });
    expect(calendarAlert(true, state({ access: 'unavailable' }))).toEqual({ notify: true, armed: false });
  });
  it('notifies again only after access was granted and lost again', () => {
    expect(calendarAlert(false, state({ access: 'not-determined' }))).toEqual({ notify: false, armed: false });
    expect(calendarAlert(false, state())).toEqual({ notify: false, armed: true });
    expect(calendarAlert(true, state({ access: 'denied' }))).toEqual({ notify: true, armed: false });
  });
});

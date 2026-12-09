import { describe, expect, it } from 'vitest';
import type { CalendarEvent, Meeting } from '@relay/shared';
import { dueReminders, nextMeeting, reminderKey, toMeetings } from '../../src/meetings/schedule';

const at = (hhmm: string) => `2026-12-09T${hhmm}:00Z`;
const now = (hhmm: string) => new Date(at(hhmm));

const event = (id: string, start: string, end: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, title: id, start: at(start), end: at(end), allDay: false, declined: false, url: null, location: null, notes: null, ...over,
});
const meeting = (id: string, start: string, end = '11:00'): Meeting => ({ id, title: id, start: at(start), end: at(end), link: null });

describe('toMeetings', () => {
  it('drops all-day and declined events, sorts by start and fills the link from the notes', () => {
    const meetings = toMeetings([
      event('late', '15:00', '16:00', { notes: 'https://meet.google.com/abc-defg-hij' }),
      event('all-day', '00:00', '23:59', { allDay: true }),
      event('declined', '09:00', '10:00', { declined: true }),
      event('early', '09:00', '09:30'),
    ]);
    expect(meetings.map((m) => m.id)).toEqual(['early', 'late']);
    expect(meetings.map((m) => m.link)).toEqual([null, 'https://meet.google.com/abc-defg-hij']);
  });
  it('keeps input order for equal starts', () => {
    expect(toMeetings([event('a', '10:00', '11:00'), event('b', '10:00', '11:00')]).map((m) => m.id)).toEqual(['a', 'b']);
  });
});

describe('nextMeeting', () => {
  const overlapping = [meeting('first', '10:00'), meeting('second', '10:30')];
  it('returns the first meeting that has not ended yet, including one in progress', () => {
    expect(nextMeeting(overlapping, now('10:40'), 5)?.id).toBe('first');
  });
  it('returns null once everything has ended', () => {
    expect(nextMeeting(overlapping, now('11:00'), 5)).toBeNull();
  });
  it('prefers a meeting inside its lead window over one in progress', () => {
    const day = [meeting('block', '09:00', '13:00'), meeting('stand-up', '10:30', '10:45')];
    expect(nextMeeting(day, now('10:26'), 5)?.id).toBe('stand-up');
    expect(nextMeeting(day, now('10:20'), 5)?.id).toBe('block');
  });
});

describe('dueReminders', () => {
  const m1030 = meeting('m', '10:30');
  const meetings = [m1030];
  const due = (hhmm: string, sent: ReadonlySet<string> = new Set()) =>
    dueReminders(meetings, now(hhmm), 5, sent).map((r) => r.kind);

  it('reminds inside the lead window, at the start and for two minutes after, and not otherwise', () => {
    expect(due('10:24')).toEqual([]);
    expect(due('10:26')).toEqual(['soon']);
    expect(due('10:31')).toEqual(['start']);
    expect(due('10:33')).toEqual([]);
  });
  it('never repeats a reminder already sent', () => {
    const sent = new Set([reminderKey({ kind: 'soon', meeting: m1030 })]);
    expect(due('10:27', sent)).toEqual([]);
  });
  it('reminds again when the meeting moves', () => {
    const sent = new Set([reminderKey({ kind: 'soon', meeting: m1030 })]);
    expect(dueReminders([meeting('m', '10:45')], now('10:41'), 5, sent).map((r) => r.kind)).toEqual(['soon']);
  });
  it('reminds for every meeting starting together', () => {
    expect(dueReminders([meeting('a', '10:30'), meeting('b', '10:30')], now('10:26'), 5, new Set())).toHaveLength(2);
  });
});

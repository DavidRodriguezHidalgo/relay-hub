import type { CalendarEvent, Meeting, MeetingReminder } from '@relay/shared';
import { findMeetingLink } from './meeting-link';

/** How long after its start a meeting still gets its "starting now" reminder. */
export const START_GRACE_MS = 120_000;

/** Timed, accepted events as meetings, ordered by start; equal starts keep their input order. */
export function toMeetings(events: CalendarEvent[]): Meeting[] {
  return events
    .filter((e) => !e.allDay && !e.declined)
    .map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, link: findMeetingLink(e) }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/**
 * The earliest meeting starting within `leadMinutes` of `now`, even over one in progress;
 * otherwise the first meeting that has not ended, in progress or upcoming.
 */
export function nextMeeting(meetings: Meeting[], now: Date, leadMinutes: number): Meeting | null {
  const t = now.getTime();
  const imminent = meetings.find((m) => {
    const start = Date.parse(m.start);
    return start - leadMinutes * 60_000 <= t && t < start;
  });
  return imminent ?? meetings.find((m) => Date.parse(m.end) > t) ?? null;
}

export function reminderKey(r: MeetingReminder): string {
  return `${r.meeting.id}|${r.meeting.start}|${r.kind}`;
}

/** Reminders due at `now` that are not in `sent`: `soon` from `leadMinutes` before the start, `start` from the start until the grace ends. */
export function dueReminders(meetings: Meeting[], now: Date, leadMinutes: number, sent: ReadonlySet<string>): MeetingReminder[] {
  const t = now.getTime();
  const reminders: MeetingReminder[] = [];
  for (const meeting of meetings) {
    const start = Date.parse(meeting.start);
    if (start - leadMinutes * 60_000 <= t && t < start) reminders.push({ kind: 'soon', meeting });
    else if (start <= t && t < start + START_GRACE_MS) reminders.push({ kind: 'start', meeting });
  }
  return reminders.filter((r) => !sent.has(reminderKey(r)));
}

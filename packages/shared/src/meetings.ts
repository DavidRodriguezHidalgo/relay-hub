/** One event as the calendar reports it. Dates are ISO 8601 strings. */
export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  declined: boolean;
  url: string | null;
  location: string | null;
  notes: string | null;
}

/** A calendar event worth being on time for, with the video link found in it. */
export interface Meeting {
  id: string;
  title: string;
  start: string;
  end: string;
  link: string | null;
}

export type CalendarAccess = 'granted' | 'denied' | 'not-determined' | 'unavailable';

export interface MeetingsState {
  access: CalendarAccess;
  next: Meeting | null;
  leadMinutes: number;
  error: string | null;
}

/** `soon` fires `leadMinutes` before the start; `start` fires when the meeting begins. */
export interface MeetingReminder {
  kind: 'soon' | 'start';
  meeting: Meeting;
}

/** Whole minutes from `now` until `start`, rounded up and never below 1. */
export function minutesUntil(start: string, now: Date): number {
  return Math.max(1, Math.ceil((Date.parse(start) - now.getTime()) / 60_000));
}

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** `HH:MM` on a 24-hour clock, in local time. */
export function clockTime(iso: string): string {
  return clock.format(new Date(iso));
}

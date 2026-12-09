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

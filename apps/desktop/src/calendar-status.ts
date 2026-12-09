import { clockTime, type MeetingsState } from '@relay/shared';

const TITLE_MAX = 24;
const CALENDAR_LOST_TITLE = '⚠ Calendario';

/** The calendar cannot be read: access refused or unavailable, or the last read failed. `not-determined` alone is the state before the first read. */
function calendarLost(state: MeetingsState): boolean {
  return state.error !== null || state.access === 'denied' || state.access === 'unavailable';
}

/** The menu bar text: a warning when the calendar cannot be read, else `HH:MM title` of the next meeting, or empty. */
export function trayTitle(state: MeetingsState): string {
  if (calendarLost(state)) return CALENDAR_LOST_TITLE;
  if (!state.next) return '';
  const text = `${clockTime(state.next.start)} ${state.next.title}`;
  return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1)}…` : text;
}

/**
 * Whether to notify that calendar access is lost. `armed` is true at launch and again once access is
 * granted; a denied or unavailable state notifies only while armed, and disarms.
 */
export function calendarAlert(armed: boolean, state: MeetingsState): { notify: boolean; armed: boolean } {
  if (state.access === 'granted') return { notify: false, armed: true };
  if (armed && (state.access === 'denied' || state.access === 'unavailable')) return { notify: true, armed: false };
  return { notify: false, armed };
}

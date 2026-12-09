import { minutesUntil, type MeetingsState } from '@relay/shared';

export type RoomMode = 'loading' | 'no-access' | 'empty' | 'idle' | 'soon' | 'live';

/**
 * What the meeting room shows at `now`: `loading` until the first read answers,
 * `soon` from the lead time before the start until the start.
 */
export function roomState(state: MeetingsState, now: Date): { mode: RoomMode; minutesLeft: number | null } {
  if (state.access === 'not-determined' && !state.error) return { mode: 'loading', minutesLeft: null };
  if (state.access !== 'granted') return { mode: 'no-access', minutesLeft: null };
  if (!state.next) return { mode: 'empty', minutesLeft: null };
  const start = Date.parse(state.next.start);
  const end = Date.parse(state.next.end);
  const t = now.getTime();
  if (t >= start && t < end) return { mode: 'live', minutesLeft: null };
  if (t < start && t >= start - state.leadMinutes * 60_000) {
    return { mode: 'soon', minutesLeft: minutesUntil(state.next.start, now) };
  }
  return { mode: 'idle', minutesLeft: null };
}

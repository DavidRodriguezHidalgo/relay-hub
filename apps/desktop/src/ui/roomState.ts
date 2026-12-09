import type { MeetingsState } from '@relay/shared';

export type RoomMode = 'no-access' | 'empty' | 'idle' | 'soon' | 'live';

/** What the meeting room shows at `now`: `soon` runs from the lead time before the start until the start. */
export function roomState(state: MeetingsState, now: Date): { mode: RoomMode; minutesLeft: number | null } {
  if (state.access !== 'granted') return { mode: 'no-access', minutesLeft: null };
  if (!state.next) return { mode: 'empty', minutesLeft: null };
  const start = Date.parse(state.next.start);
  const end = Date.parse(state.next.end);
  const t = now.getTime();
  if (t >= start && t < end) return { mode: 'live', minutesLeft: null };
  if (t < start && t >= start - state.leadMinutes * 60_000) {
    return { mode: 'soon', minutesLeft: Math.max(1, Math.ceil((start - t) / 60_000)) };
  }
  return { mode: 'idle', minutesLeft: null };
}

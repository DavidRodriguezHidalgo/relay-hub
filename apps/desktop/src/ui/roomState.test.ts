import { describe, expect, it } from 'vitest';
import type { MeetingsState } from '@relay/shared';
import { roomState } from './roomState';

const meeting = { id: 'm1', title: 'Sync', start: '2026-12-09T10:30:00.000Z', end: '2026-12-09T11:00:00.000Z', link: null };
const state = (over: Partial<MeetingsState> = {}): MeetingsState => ({
  access: 'granted',
  next: meeting,
  leadMinutes: 5,
  error: null,
  ...over,
});
const at = (iso: string) => new Date(iso);

describe('roomState', () => {
  it('has no access when the calendar was denied or is unavailable', () => {
    for (const access of ['denied', 'unavailable'] as const) {
      expect(roomState(state({ access }), at('2026-12-09T10:28:00.000Z'))).toEqual({ mode: 'no-access', minutesLeft: null });
    }
  });

  it('is loading before the first read answers, and has no access if that read failed', () => {
    expect(roomState(state({ access: 'not-determined' }), at('2026-12-09T10:28:00.000Z'))).toEqual({ mode: 'loading', minutesLeft: null });
    expect(roomState(state({ access: 'not-determined', error: 'timeout' }), at('2026-12-09T10:28:00.000Z'))).toEqual({
      mode: 'no-access',
      minutesLeft: null,
    });
  });

  it('is empty without a next meeting', () => {
    expect(roomState(state({ next: null }), at('2026-12-09T10:28:00.000Z'))).toEqual({ mode: 'empty', minutesLeft: null });
  });

  it('is idle before the lead time', () => {
    expect(roomState(state(), at('2026-12-09T10:24:59.000Z'))).toEqual({ mode: 'idle', minutesLeft: null });
  });

  it('is soon from start minus lead until the start, counting whole minutes up', () => {
    expect(roomState(state(), at('2026-12-09T10:25:00.000Z'))).toEqual({ mode: 'soon', minutesLeft: 5 });
    expect(roomState(state(), at('2026-12-09T10:27:30.000Z'))).toEqual({ mode: 'soon', minutesLeft: 3 });
    expect(roomState(state(), at('2026-12-09T10:29:59.000Z'))).toEqual({ mode: 'soon', minutesLeft: 1 });
  });

  it('is live between start and end', () => {
    expect(roomState(state(), at('2026-12-09T10:30:00.000Z'))).toEqual({ mode: 'live', minutesLeft: null });
    expect(roomState(state(), at('2026-12-09T10:59:59.000Z'))).toEqual({ mode: 'live', minutesLeft: null });
  });

  it('is idle once the meeting has ended', () => {
    expect(roomState(state(), at('2026-12-09T11:00:00.000Z'))).toEqual({ mode: 'idle', minutesLeft: null });
  });
});

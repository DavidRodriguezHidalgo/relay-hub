import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarAccess, CalendarEvent, MeetingReminder, MeetingsState } from '@relay/shared';
import { MeetingWatcher, type ReadCalendar } from '../../src/meetings/meeting-watcher';

const NOW = new Date('2026-12-09T10:00:00.000Z');

function event(id: string, startInMin: number, lengthMin = 30): CalendarEvent {
  const start = new Date(NOW.getTime() + startInMin * 60_000);
  const end = new Date(start.getTime() + lengthMin * 60_000);
  return { id, title: id, start: start.toISOString(), end: end.toISOString(), allDay: false, declined: false, url: 'https://meet.google.com/abc-defg-hij', location: null, notes: null };
}

const answer = (access: CalendarAccess, events: CalendarEvent[] = []) => ({ access, events });

describe('MeetingWatcher', () => {
  let watcher: MeetingWatcher | null = null;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    watcher?.stop();
    watcher = null;
    vi.useRealTimers();
  });

  function watch(read: ReadCalendar, opts: { readIntervalMs?: number } = {}) {
    watcher = new MeetingWatcher({ read, leadMinutes: () => 5, ...opts });
    const states: MeetingsState[] = [];
    const reminders: MeetingReminder[] = [];
    watcher.on('state', (s) => states.push(s));
    watcher.on('reminder', (r) => reminders.push(r));
    watcher.start();
    return { watcher, states, reminders };
  }

  it('starts as not determined and reports denied access without a meeting or a reminder', async () => {
    const { watcher, reminders } = watch(async () => answer('denied'));
    expect(watcher.state()).toEqual({ access: 'not-determined', next: null, leadMinutes: 5, error: null });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(watcher.state()).toMatchObject({ access: 'denied', next: null, error: null });
    expect(reminders).toEqual([]);
  });

  it('reads the window from two hours back to a day ahead', async () => {
    const read = vi.fn<ReadCalendar>(async () => answer('granted'));
    watch(read);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledWith(new Date(NOW.getTime() - 2 * 3_600_000), new Date(NOW.getTime() + 24 * 3_600_000));
  });

  it('raises the soon reminder once for a meeting four minutes away, however many ticks pass', async () => {
    const { watcher, reminders } = watch(async () => answer('granted', [event('standup', 4)]));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(watcher.state().next?.id).toBe('standup');
    expect(reminders.map((r) => [r.kind, r.meeting.id])).toEqual([['soon', 'standup']]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reminders.filter((r) => r.kind === 'soon')).toHaveLength(1);
  });

  it('keeps the last meetings when a read fails, and clears the error on the next good read', async () => {
    let fail = false;
    const { watcher } = watch(async () => {
      if (fail) throw new Error('calendar went away');
      return answer('granted', [event('review', 30)]);
    });
    await vi.advanceTimersByTimeAsync(0);
    const before = watcher.state().next;
    expect(before?.id).toBe('review');

    fail = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.state()).toMatchObject({ error: 'calendar went away', next: before });

    fail = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(watcher.state()).toMatchObject({ error: null, next: before });
  });

  it('emits state only when it changes', async () => {
    const { states } = watch(async () => answer('granted', [event('review', 30)]));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(states).toHaveLength(1);
  });

  it('skips a read while the previous one is still running', async () => {
    let calls = 0;
    watch(() => {
      calls++;
      return new Promise((r) => setTimeout(() => r(answer('granted')), 30_000));
    }, { readIntervalMs: 10_000 });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(2);
  });

  it('gives up on a read that never settles, keeps the last meetings, and reads again', async () => {
    let calls = 0;
    const { watcher } = watch(() => {
      calls++;
      return calls === 1 ? Promise.resolve(answer('granted', [event('review', 120)])) : new Promise(() => {});
    });
    await vi.advanceTimersByTimeAsync(0);
    const before = watcher.state().next;
    expect(before?.id).toBe('review');

    await vi.advanceTimersByTimeAsync(60_000 + 45_000);
    expect(watcher.state()).toMatchObject({ error: 'No se pudo leer el calendario a tiempo', next: before });
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(calls).toBe(3);
  });

  it('ignores a late answer from a read that timed out', async () => {
    let calls = 0;
    const { watcher } = watch(() => {
      calls++;
      if (calls === 1) return new Promise((r) => setTimeout(() => r(answer('granted', [event('late', 120)])), 160_000));
      return new Promise(() => {});
    });
    await vi.advanceTimersByTimeAsync(165_000);
    expect(watcher.state()).toMatchObject({ access: 'not-determined', next: null, error: 'No se pudo leer el calendario a tiempo' });
  });

  it('waits out the first-run permission dialog without starting another read', async () => {
    const read = vi.fn<ReadCalendar>(() => new Promise((r) => setTimeout(() => r(answer('granted', [event('review', 180)])), 120_000)));
    const { watcher } = watch(read);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(watcher.state().error).toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(watcher.state()).toMatchObject({ access: 'granted', error: null });
    expect(watcher.state().next?.id).toBe('review');
  });

  it('gives a decided calendar the short limit', async () => {
    let calls = 0;
    const { watcher } = watch(() => {
      calls++;
      return calls === 1 ? Promise.resolve(answer('granted')) : new Promise(() => {});
    });
    await vi.advanceTimersByTimeAsync(60_000 + 46_000);
    expect(watcher.state().error).toBe('No se pudo leer el calendario a tiempo');
  });

  it('says so when a read ends with the permission still undecided', async () => {
    const { watcher } = watch(async () => answer('not-determined'));
    await vi.advanceTimersByTimeAsync(0);
    expect(watcher.state()).toMatchObject({ access: 'not-determined', error: 'El permiso del calendario sigue sin decidir' });
  });

  it('keeps raising reminders when a listener throws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    watcher = new MeetingWatcher({ read: async () => answer('granted', [event('standup', 4), event('sync', 6)]), leadMinutes: () => 5 });
    const got: string[] = [];
    watcher.on('reminder', () => {
      throw new Error('bad listener');
    });
    watcher.on('reminder', (r) => got.push(r.meeting.id));
    watcher.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(got).toEqual(['standup']);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(got).toEqual(['standup', 'sync']);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('raises nothing for a read that finishes after stop', async () => {
    let finish: (v: Awaited<ReturnType<ReadCalendar>>) => void = () => {};
    const { watcher, states, reminders } = watch(() => new Promise((r) => (finish = r)));
    watcher.stop();
    finish(answer('granted', [event('standup', 4)]));
    await vi.advanceTimersByTimeAsync(0);
    expect(states).toEqual([]);
    expect(reminders).toEqual([]);
  });

  it('stops reading after stop', async () => {
    const read = vi.fn<ReadCalendar>(async () => answer('granted'));
    const { watcher } = watch(read);
    await vi.advanceTimersByTimeAsync(0);
    watcher.stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

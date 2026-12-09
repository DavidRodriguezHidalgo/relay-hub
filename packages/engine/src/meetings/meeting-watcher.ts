import { EventEmitter } from 'node:events';
import type { CalendarAccess, CalendarEvent, Meeting, MeetingReminder, MeetingsState } from '@relay/shared';
import { dueReminders, nextMeeting, reminderKey, toMeetings } from './schedule';

export type ReadCalendar = (from: Date, to: Date) => Promise<{ access: CalendarAccess; events: CalendarEvent[] }>;

export interface MeetingWatcherOptions {
  read: ReadCalendar;
  leadMinutes: () => number;
  now?: () => Date;
  readIntervalMs?: number;
  tickMs?: number;
}

const HOUR_MS = 3_600_000;
const READ_BEHIND_MS = 2 * HOUR_MS;
const READ_AHEAD_MS = 24 * HOUR_MS;

/** Reads the calendar on an interval, keeps the next meeting, and raises each reminder once. */
export class MeetingWatcher extends EventEmitter<{ state: [MeetingsState]; reminder: [MeetingReminder] }> {
  private readonly read: ReadCalendar;
  private readonly leadMinutes: () => number;
  private readonly now: () => Date;
  private readonly readIntervalMs: number;
  private readonly tickMs: number;
  private access: CalendarAccess = 'not-determined';
  private meetings: Meeting[] = [];
  private error: string | null = null;
  private readonly sent = new Set<string>();
  private reading: Promise<void> | null = null;
  private timers: NodeJS.Timeout[] = [];
  private lastEmitted = '';
  private stopped = false;

  constructor(opts: MeetingWatcherOptions) {
    super();
    this.read = opts.read;
    this.leadMinutes = opts.leadMinutes;
    this.now = opts.now ?? (() => new Date());
    this.readIntervalMs = opts.readIntervalMs ?? 60_000;
    this.tickMs = opts.tickMs ?? 10_000;
  }

  start(): void {
    this.lastEmitted = JSON.stringify(this.state());
    void this.refresh();
    this.timers = [
      setInterval(() => void this.refresh(), this.readIntervalMs),
      setInterval(() => this.tick(), this.tickMs),
    ];
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  state(): MeetingsState {
    return { access: this.access, next: nextMeeting(this.meetings, this.now()), leadMinutes: this.leadMinutes(), error: this.error };
  }

  /** Reads the calendar now; a read already running is shared rather than repeated. */
  refresh(): Promise<void> {
    this.reading ??= this.readOnce().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  /** Raises the reminders that are due and emits `state` if it changed. */
  tick(): void {
    const now = this.now();
    for (const r of dueReminders(this.meetings, now, this.leadMinutes(), this.sent)) {
      this.sent.add(reminderKey(r));
      this.emit('reminder', r);
    }
    const state = this.state();
    const json = JSON.stringify(state);
    if (json === this.lastEmitted) return;
    this.lastEmitted = json;
    this.emit('state', state);
  }

  private async readOnce(): Promise<void> {
    const t = this.now().getTime();
    try {
      const { access, events } = await this.read(new Date(t - READ_BEHIND_MS), new Date(t + READ_AHEAD_MS));
      this.access = access;
      this.meetings = toMeetings(events);
      this.error = null;
      const kept = new Set(this.meetings.map((m) => `${m.id}|${m.start}|`));
      for (const key of this.sent) if (!kept.has(key.slice(0, key.lastIndexOf('|') + 1))) this.sent.delete(key);
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    }
    // the owner may have closed what `leadMinutes` reads while this read was in flight
    if (!this.stopped) this.tick();
  }
}

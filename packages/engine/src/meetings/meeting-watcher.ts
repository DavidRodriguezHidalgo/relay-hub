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
  /** How long a read may take before it counts as failed; the next interval reads again. */
  readTimeoutMs?: number;
}

const HOUR_MS = 3_600_000;
const READ_BEHIND_MS = 2 * HOUR_MS;
const READ_AHEAD_MS = 24 * HOUR_MS;
const READ_TIMEOUT_MESSAGE = 'No se pudo leer el calendario a tiempo';
/** Above the reader's limit while macOS may be showing the calendar permission dialog. */
const UNDECIDED_READ_TIMEOUT_MS = 150_000;
const UNDECIDED_MESSAGE = 'El permiso del calendario sigue sin decidir';

type WatcherEvents = { state: [MeetingsState]; reminder: [MeetingReminder] };

/** Reads the calendar on an interval, keeps the next meeting, and raises each reminder once. */
export class MeetingWatcher extends EventEmitter<WatcherEvents> {
  private readonly read: ReadCalendar;
  private readonly leadMinutes: () => number;
  private readonly now: () => Date;
  private readonly readIntervalMs: number;
  private readonly tickMs: number;
  private readonly readTimeoutMs: number;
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
    this.readTimeoutMs = opts.readTimeoutMs ?? 45_000;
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
    const leadMinutes = this.leadMinutes();
    return { access: this.access, next: nextMeeting(this.meetings, this.now(), leadMinutes), leadMinutes, error: this.error };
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
      this.emitSafely('reminder', r);
    }
    const state = this.state();
    const json = JSON.stringify(state);
    if (json === this.lastEmitted) return;
    this.lastEmitted = json;
    this.emitSafely('state', state);
  }

  /** Calls every listener even when one throws, so one bad listener cannot stop reminders. */
  private emitSafely<K extends keyof WatcherEvents>(event: K, ...args: WatcherEvents[K]): void {
    for (const listener of this.rawListeners(event) as ((...a: WatcherEvents[K]) => void)[]) {
      try {
        listener(...args);
      } catch (err) {
        console.error(`Meeting watcher ${event} listener failed`, err);
      }
    }
  }

  private async readOnce(): Promise<void> {
    const t = this.now().getTime();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      const limit = this.access === 'not-determined' ? Math.max(this.readTimeoutMs, UNDECIDED_READ_TIMEOUT_MS) : this.readTimeoutMs;
      timer = setTimeout(() => reject(new Error(READ_TIMEOUT_MESSAGE)), limit);
    });
    try {
      const { access, events } = await Promise.race([
        this.read(new Date(t - READ_BEHIND_MS), new Date(t + READ_AHEAD_MS)),
        timeout,
      ]);
      this.access = access;
      this.meetings = toMeetings(events);
      this.error = access === 'not-determined' ? UNDECIDED_MESSAGE : null;
      const kept = new Set(this.meetings.map((m) => `${m.id}|${m.start}|`));
      for (const key of this.sent) if (!kept.has(key.slice(0, key.lastIndexOf('|') + 1))) this.sent.delete(key);
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
    // the owner may have closed what `leadMinutes` reads while this read was in flight
    if (!this.stopped) this.tick();
  }
}

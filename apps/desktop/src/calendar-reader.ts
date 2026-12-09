import type { ReadCalendar } from '@relay/engine';
import type { CalendarAccess, CalendarEvent } from '@relay/shared';

export interface CalendarReaderOptions {
  /** Path to RelayCalendar.app. */
  helperApp: string;
  /** Runs a command; rejects if it fails or takes longer than timeoutMs. */
  exec: (cmd: string, args: string[], timeoutMs: number) => Promise<void>;
  readFile: (path: string) => Promise<string>;
  removeFile: (path: string) => Promise<void>;
  /** A fresh path for the helper's output. */
  tempFile: () => string;
  timeoutMs?: number;
}

const INVALID = 'respuesta del calendario no válida';
const ACCESS: readonly CalendarAccess[] = ['granted', 'denied', 'not-determined', 'unavailable'];

const isString = (v: unknown): v is string => typeof v === 'string';
const isNullableString = (v: unknown): boolean => v === null || isString(v);

function isEvent(v: unknown): v is CalendarEvent {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    isString(e.id) &&
    isString(e.title) &&
    isString(e.start) &&
    isString(e.end) &&
    typeof e.allDay === 'boolean' &&
    typeof e.declined === 'boolean' &&
    isNullableString(e.url) &&
    isNullableString(e.location) &&
    isNullableString(e.notes)
  );
}

function parse(output: string): { access: CalendarAccess; events: CalendarEvent[] } {
  let data: unknown;
  try {
    data = JSON.parse(output);
  } catch {
    throw new Error(INVALID);
  }
  if (typeof data !== 'object' || data === null) throw new Error(INVALID);
  const { access, events } = data as Record<string, unknown>;
  if (!ACCESS.includes(access as CalendarAccess) || !Array.isArray(events) || !events.every(isEvent)) {
    throw new Error(INVALID);
  }
  return { access: access as CalendarAccess, events };
}

/** Reads the calendar by launching the RelayCalendar helper through LaunchServices and reading its output file. */
export function createCalendarReader(opts: CalendarReaderOptions): ReadCalendar {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return async (from, to) => {
    const out = opts.tempFile();
    try {
      const args = ['-W', '-n', '-g', '-a', opts.helperApp, '-o', out, '--args', '--from', from.toISOString(), '--to', to.toISOString()];
      try {
        await opts.exec('open', args, timeoutMs);
      } catch (err) {
        throw new Error(`No se pudo leer el calendario: ${err instanceof Error ? err.message : String(err)}`);
      }
      return parse(await opts.readFile(out).catch(() => ''));
    } finally {
      await opts.removeFile(out).catch(() => {});
    }
  };
}

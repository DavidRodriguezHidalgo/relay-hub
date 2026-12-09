// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createCalendarReader } from './calendar-reader';

const FROM = new Date('2026-12-09T00:00:00Z');
const TO = new Date('2026-12-10T00:00:00Z');

const event = {
  id: 'ev-1',
  title: 'Daily',
  start: '2026-12-09T10:00:00+01:00',
  end: '2026-12-09T10:15:00+01:00',
  allDay: false,
  declined: false,
  url: null,
  location: null,
  notes: 'https://meet.google.com/abc-defg-hij',
};

function reader(output: string, exec = vi.fn(async () => {})) {
  const unlink = vi.fn(async () => {});
  const read = createCalendarReader({
    helperApp: '/apps/RelayCalendar.app',
    exec,
    readFile: async () => output,
    removeFile: unlink,
    tempFile: () => '/tmp/cal-1.json',
  });
  return { read, exec, unlink };
}

describe('createCalendarReader', () => {
  it('runs the helper through open with the range in ISO and returns its events', async () => {
    const { read, exec, unlink } = reader(JSON.stringify({ access: 'granted', events: [event] }));

    await expect(read(FROM, TO)).resolves.toEqual({ access: 'granted', events: [event] });
    expect(exec).toHaveBeenCalledWith(
      'open',
      ['-W', '-n', '-g', '-a', '/apps/RelayCalendar.app', '-o', '/tmp/cal-1.json', '--args', '--from', FROM.toISOString(), '--to', TO.toISOString()],
      30_000,
    );
    expect(unlink).toHaveBeenCalledWith('/tmp/cal-1.json');
  });

  it('rejects a response without access', async () => {
    const { read, unlink } = reader(JSON.stringify({ events: [] }));
    await expect(read(FROM, TO)).rejects.toThrow('respuesta del calendario no válida');
    expect(unlink).toHaveBeenCalledWith('/tmp/cal-1.json');
  });

  it('rejects a response with one badly typed event', async () => {
    const { read } = reader(JSON.stringify({ access: 'granted', events: [event, { ...event, allDay: 'no' }] }));
    await expect(read(FROM, TO)).rejects.toThrow('respuesta del calendario no válida');
  });

  it('rejects output that is not JSON', async () => {
    const { read } = reader('');
    await expect(read(FROM, TO)).rejects.toThrow('respuesta del calendario no válida');
  });

  it('fails when the helper runs out of time, and still removes the file', async () => {
    const exec = vi.fn(async () => {
      throw new Error('timed out');
    });
    const { read, unlink } = reader('', exec);
    await expect(read(FROM, TO)).rejects.toThrow(/calendario/);
    expect(unlink).toHaveBeenCalledWith('/tmp/cal-1.json');
  });
});

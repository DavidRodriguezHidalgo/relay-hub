import { describe, expect, it } from 'vitest';
import { clockTime, minutesUntil } from '../src/meetings';

describe('minutesUntil', () => {
  const start = '2026-12-09T10:30:00.000Z';
  it('counts whole minutes up, never below 1', () => {
    expect(minutesUntil(start, new Date('2026-12-09T10:25:00.000Z'))).toBe(5);
    expect(minutesUntil(start, new Date('2026-12-09T10:27:30.000Z'))).toBe(3);
    expect(minutesUntil(start, new Date('2026-12-09T10:29:59.000Z'))).toBe(1);
    expect(minutesUntil(start, new Date('2026-12-09T10:31:00.000Z'))).toBe(1);
  });
});

describe('clockTime', () => {
  it('is HH:MM on a 24-hour clock in local time', () => {
    expect(clockTime(new Date(2026, 11, 9, 9, 5).toISOString())).toBe('09:05');
    expect(clockTime(new Date(2026, 11, 9, 0, 0).toISOString())).toBe('00:00');
    expect(clockTime(new Date(2026, 11, 9, 17, 45).toISOString())).toBe('17:45');
  });
});

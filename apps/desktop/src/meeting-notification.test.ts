import { describe, expect, it } from 'vitest';
import { clockTime, type Meeting } from '@relay/shared';
import { meetingNotification } from './meeting-notification';

const start = '2026-12-09T10:00:00Z';
const meeting = (link: string | null): Meeting => ({ id: '1', title: 'Standup', start, end: '2026-12-09T10:30:00Z', link });
const at = clockTime(start);

describe('meetingNotification', () => {
  it('soon with a link states the minutes actually left and the start time', () => {
    expect(meetingNotification({ kind: 'soon', meeting: meeting('https://meet.google.com/x') }, new Date('2026-12-09T09:57:30Z'))).toEqual({
      title: 'Reunión en 3 min',
      body: `Standup a las ${at} · Haz clic para entrar`,
    });
  });
  it('soon without a link', () => {
    expect(meetingNotification({ kind: 'soon', meeting: meeting(null) }, new Date('2026-12-09T09:50:00Z'))).toEqual({
      title: 'Reunión en 10 min',
      body: `Standup a las ${at} · Sin enlace de reunión`,
    });
  });
  it('start with a link', () => {
    expect(meetingNotification({ kind: 'start', meeting: meeting('https://meet.google.com/x') }, new Date(start))).toEqual({
      title: 'Empieza ahora',
      body: 'Standup · Haz clic para entrar',
    });
  });
  it('start without a link', () => {
    expect(meetingNotification({ kind: 'start', meeting: meeting(null) }, new Date(start))).toEqual({
      title: 'Empieza ahora',
      body: 'Standup · Sin enlace de reunión',
    });
  });
});

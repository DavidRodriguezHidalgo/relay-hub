import { describe, expect, it } from 'vitest';
import type { Meeting } from '@relay/shared';
import { meetingNotification } from './meeting-notification';

const meeting = (link: string | null): Meeting => ({ id: '1', title: 'Standup', start: '2026-12-09T10:00:00Z', end: '2026-12-09T10:30:00Z', link });

describe('meetingNotification', () => {
  it('soon with a link', () => {
    expect(meetingNotification({ kind: 'soon', meeting: meeting('https://meet.google.com/x') }, 5)).toEqual({
      title: 'Reunión en 5 min',
      body: 'Standup · Haz clic para entrar',
    });
  });
  it('soon without a link', () => {
    expect(meetingNotification({ kind: 'soon', meeting: meeting(null) }, 10)).toEqual({
      title: 'Reunión en 10 min',
      body: 'Standup · Sin enlace de reunión',
    });
  });
  it('start with a link', () => {
    expect(meetingNotification({ kind: 'start', meeting: meeting('https://meet.google.com/x') }, 5)).toEqual({
      title: 'Empieza ahora',
      body: 'Standup · Haz clic para entrar',
    });
  });
  it('start without a link', () => {
    expect(meetingNotification({ kind: 'start', meeting: meeting(null) }, 5)).toEqual({
      title: 'Empieza ahora',
      body: 'Standup · Sin enlace de reunión',
    });
  });
});

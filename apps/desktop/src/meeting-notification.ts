import { clockTime, minutesUntil, type MeetingReminder } from '@relay/shared';

/** The text of the notification for a meeting reminder raised at `now`. */
export function meetingNotification(r: MeetingReminder, now: Date): { title: string; body: string } {
  const action = r.meeting.link ? 'Haz clic para entrar' : 'Sin enlace de reunión';
  if (r.kind === 'start') return { title: 'Empieza ahora', body: `${r.meeting.title} · ${action}` };
  return {
    title: `Reunión en ${minutesUntil(r.meeting.start, now)} min`,
    body: `${r.meeting.title} a las ${clockTime(r.meeting.start)} · ${action}`,
  };
}

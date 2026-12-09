import type { MeetingReminder } from '@relay/shared';

/** The text of the notification for a meeting reminder. */
export function meetingNotification(r: MeetingReminder, leadMinutes: number): { title: string; body: string } {
  const title = r.kind === 'soon' ? `Reunión en ${leadMinutes} min` : 'Empieza ahora';
  const action = r.meeting.link ? 'Haz clic para entrar' : 'Sin enlace de reunión';
  return { title, body: `${r.meeting.title} · ${action}` };
}

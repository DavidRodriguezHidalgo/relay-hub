import type { MeetingsState, PendingApproval, SessionSummary } from '@relay/shared';
import { MeetingRoom } from './MeetingRoom';

interface Props {
  meetings: MeetingsState | null;
  approvals: PendingApproval[];
  sessions: SessionSummary[];
}

/** The office floor: the meeting room and your desk side by side, the agents' area below. */
export function Floor({ meetings, approvals, sessions }: Props) {
  return (
    <main className="floor" aria-label="Oficina">
      <MeetingRoom state={meetings} />
      <section className="floor__room" aria-label="Tu mesa">
        <h2 className="floor__heading">
          <span aria-hidden="true">📥</span> Tu mesa
        </h2>
        {approvals.length === 0 ? (
          <p className="meeting-room__note">Nada pendiente</p>
        ) : (
          <ul className="floor__desk">
            {approvals.map((a) => (
              <li key={a.id} className="floor__item">
                <span className="floor__item-text">{a.summary}</span>
                <span className="floor__tag">{sessions.find((s) => s.id === a.sessionId)?.title ?? a.toolName}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="floor__room floor__room--wide" aria-label="Zona de agentes">
        <h2 className="floor__heading">
          <span aria-hidden="true">🤖</span> Zona de agentes
        </h2>
        <button type="button" className="floor__seat" disabled>
          <span className="floor__seat-icon" aria-hidden="true">＋</span>
          Llega pronto
        </button>
      </section>
    </main>
  );
}

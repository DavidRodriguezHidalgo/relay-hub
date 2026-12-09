import type { ApprovalDecision, MeetingsState, PendingApproval, SessionSummary } from '@relay/shared';
import { ApprovalsDrawer } from './ApprovalsDrawer';
import { MeetingRoom } from './MeetingRoom';

interface Props {
  meetings: MeetingsState | null;
  approvals: PendingApproval[];
  sessions: SessionSummary[];
  onDecide: (id: string, decision: ApprovalDecision) => void;
  onOpenSession: (id: string) => void;
}

/** The office floor: the meeting room and your desk side by side, the agents' area below. */
export function Floor({ meetings, approvals, sessions, onDecide, onOpenSession }: Props) {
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
          <ApprovalsDrawer approvals={approvals} sessions={sessions} onDecide={onDecide} onOpenSession={onOpenSession} />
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

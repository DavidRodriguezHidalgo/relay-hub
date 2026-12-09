import type { ApprovalDecision, PendingApproval, SessionSummary } from '@relay/shared';
import { ApprovalCard } from './ApprovalCard';

interface Props {
  approvals: PendingApproval[];
  sessions: SessionSummary[];
  onDecide: (id: string, decision: ApprovalDecision) => void;
}

/** Every pending approval across sessions, under the title of the session that asked. */
export function ApprovalsDrawer({ approvals, sessions, onDecide }: Props) {
  if (approvals.length === 0) return null;
  const title = (id: string) => sessions.find((s) => s.id === id)?.title ?? id;
  return (
    <aside className="approvals-drawer" aria-label="Aprobaciones">
      <h2>
        {approvals.length} {approvals.length === 1 ? 'aprobación pendiente' : 'aprobaciones pendientes'}
      </h2>
      {approvals.map((a) => (
        <div key={a.id} className="approvals-drawer__item">
          <span className="approvals-drawer__session">{title(a.sessionId)}</span>
          <ApprovalCard approval={a} onDecide={onDecide} />
        </div>
      ))}
    </aside>
  );
}

import { useEffect, useState } from 'react';
import type { Agent, AgentWait, AutofixEntry, ApprovalDecision, DiskSpace, MeetingsState, PendingApproval, PrDeskState, RelayApi, SessionSummary } from '@relay/shared';
import { AgentZone } from './AgentZone';
import { ApprovalsDrawer } from './ApprovalsDrawer';
import { DeskPrs } from './DeskPrs';
import { DeskWaits } from './DeskWaits';
import { IssuePicker } from './IssuePicker';
import { MeetingRoom } from './MeetingRoom';
import { cleanupLabel, launchHandlers, sessionApprovals } from './officeData';
import { SessionList } from './SessionList';
import type { SessionActivity } from './workBoard';
import { useCleanup } from './useCleanup';

export interface FloorProps {
  meetings: MeetingsState | null;
  prs: PrDeskState | null;
  /** The PRs with autofix on. */
  autofix: AutofixEntry[];
  approvals: PendingApproval[];
  sessions: SessionSummary[];
  onDecide: (id: string, decision: ApprovalDecision) => void;
  agents: Agent[];
  waits: AgentWait[];
  focusedId: string | null;
  onSelectAgent: (id: string) => void;
  /** Opens the view of one of your own PRs, by url. */
  onOpenPr: (url: string) => void;
  onSelectSession: (id: string) => void;
  activityOf: (sessionId: string) => SessionActivity | null;
  /** Null until the disk is measured, or when it cannot be read. */
  disk: DiskSpace | null;
  agentApi: Pick<
    RelayApi,
    'issues' | 'launchAgent' | 'launchPrAgent' | 'launchBriefAgent' | 'launchCleanupAgent' | 'answerAgentWait'
  >;
}

/** The office floor: the meeting room and your desk side by side, the agents' area below. */
export function Floor({ meetings, prs, autofix, approvals, sessions, onDecide, agents, waits, focusedId, onSelectAgent, onOpenPr, onSelectSession, activityOf, disk, agentApi }: FloorProps) {
  const [picking, setPicking] = useState(false);
  const deskApprovals = sessionApprovals(approvals, waits);
  // a notification click must show its agent even while the picker is open
  useEffect(() => setPicking(false), [focusedId]);
  const select = (id: string) => {
    setPicking(false);
    onSelectAgent(id);
  };
  const deskPrs = prs?.prs ?? [];
  const launch = launchHandlers(agentApi, agents, select);
  const cleanup = useCleanup({ agentApi, agents, onSelectAgent: select });
  return (
    <main className="floor" aria-label="Oficina">
      <MeetingRoom state={meetings} />
      <section className="floor__room" aria-label="Tu mesa">
        <h2 className="floor__heading">
          <span aria-hidden="true">📥</span> Tu mesa
        </h2>
        {deskApprovals.length === 0 && waits.length === 0 && deskPrs.length === 0 && !prs?.error && <p className="meeting-room__note">Nada pendiente</p>}
        {waits.length > 0 && <DeskWaits waits={waits} agents={agents} answer={agentApi.answerAgentWait} onSelect={select} />}
        <ApprovalsDrawer approvals={deskApprovals} sessions={sessions} onDecide={onDecide} />
        <DeskPrs
          state={prs}
          agents={agents}
          autofix={autofix}
          onFix={launch.onFix}
          onSelectAgent={select}
          onOpenPr={onOpenPr}
        />
        <button type="button" className={`floor__bin${disk?.low ? ' floor__bin--low' : ''}`} onClick={() => void cleanup.press()}>
          <span aria-hidden="true">🗑</span> {cleanupLabel(disk)}
        </button>
        {cleanup.error && (
          <p role="alert" className="error">
            {cleanup.error}
          </p>
        )}
      </section>
      <section className="floor__room floor__room--wide" aria-label="Zona de agentes">
        <h2 className="floor__heading">
          <span aria-hidden="true">🤖</span> Zona de agentes
        </h2>
        <AgentZone
          agents={agents}
          focusedId={focusedId}
          prs={deskPrs}
          onLaunch={() => setPicking(true)}
          onSelect={select}
        />
        {picking && (
          <IssuePicker
            load={agentApi.issues}
            activeKeys={launch.activeKeys}
            onLaunch={launch.onLaunch}
            onLaunchBrief={launch.onLaunchBrief}
            onClose={() => setPicking(false)}
          />
        )}
      </section>
      <section className="floor__room floor__room--wide" aria-label="Sesiones">
        <h2 className="floor__heading">
          <span aria-hidden="true">💬</span> Sesiones
        </h2>
        <SessionList sessions={sessions} agents={agents} activityOf={activityOf} onSelect={onSelectSession} />
      </section>
    </main>
  );
}

import { useEffect, useState } from 'react';
import type { Agent, AgentWait, ApprovalDecision, MeetingsState, PendingApproval, PrDeskState, RelayApi, SessionSummary } from '@relay/shared';
import { AgentZone } from './AgentZone';
import { ApprovalsDrawer } from './ApprovalsDrawer';
import { DeskPrs } from './DeskPrs';
import { DeskWaits } from './DeskWaits';
import { IssuePicker } from './IssuePicker';
import { MeetingRoom } from './MeetingRoom';
import { SessionList, type SessionActivity } from './SessionList';

interface Props {
  meetings: MeetingsState | null;
  prs: PrDeskState | null;
  approvals: PendingApproval[];
  sessions: SessionSummary[];
  onDecide: (id: string, decision: ApprovalDecision) => void;
  agents: Agent[];
  waits: AgentWait[];
  focusedId: string | null;
  onSelectAgent: (id: string) => void;
  onSelectSession: (id: string) => void;
  activityOf: (sessionId: string) => SessionActivity | null;
  agentApi: Pick<
    RelayApi,
    'issues' | 'launchAgent' | 'launchPrAgent' | 'launchBriefAgent' | 'answerAgentWait'
  >;
}

/** The office floor: the meeting room and your desk side by side, the agents' area below. */
export function Floor({ meetings, prs, approvals, sessions, onDecide, agents, waits, focusedId, onSelectAgent, onSelectSession, activityOf, agentApi }: Props) {
  const [picking, setPicking] = useState(false);
  // an approval an agent waits on is on the desk as that wait
  const sessionApprovals = approvals.filter((a) => !waits.some((w) => w.kind === 'approval' && w.approval.id === a.id));
  // a notification click must show its agent even while the picker is open
  useEffect(() => setPicking(false), [focusedId]);
  const select = (id: string) => {
    setPicking(false);
    onSelectAgent(id);
  };
  const deskPrs = prs?.prs ?? [];
  return (
    <main className="floor" aria-label="Oficina">
      <MeetingRoom state={meetings} />
      <section className="floor__room" aria-label="Tu mesa">
        <h2 className="floor__heading">
          <span aria-hidden="true">📥</span> Tu mesa
        </h2>
        {sessionApprovals.length === 0 && waits.length === 0 && deskPrs.length === 0 && !prs?.error && <p className="meeting-room__note">Nada pendiente</p>}
        {waits.length > 0 && <DeskWaits waits={waits} agents={agents} answer={agentApi.answerAgentWait} onSelect={select} />}
        <ApprovalsDrawer approvals={sessionApprovals} sessions={sessions} onDecide={onDecide} />
        <DeskPrs
          state={prs}
          agents={agents}
          onFix={async (pr) => select((await agentApi.launchPrAgent(pr.repo, pr.number)).id)}
          onSelectAgent={select}
        />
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
            activeKeys={agents.filter((a) => a.state !== 'retired').map((a) => a.key)}
            onLaunch={async (key, note) => onSelectAgent((await agentApi.launchAgent(key, note)).id)}
            onLaunchBrief={async (text) => onSelectAgent((await agentApi.launchBriefAgent(text)).id)}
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

import { useEffect } from 'react';
import { AgentZone } from '../AgentZone';
import { ApprovalsDrawer } from '../ApprovalsDrawer';
import { DeskPrs } from '../DeskPrs';
import { DeskWaits } from '../DeskWaits';
import type { FloorProps } from '../Floor';
import { IssuePicker } from '../IssuePicker';
import { MeetingRoom } from '../MeetingRoom';
import { sessionApprovals } from '../officeData';
import { SessionList } from '../SessionList';
import type { DeskPanel } from './deskModel';

const TITLE: Record<DeskPanel, string> = {
  calendar: 'Calendario', prs: 'PRs', inbox: 'Bandeja', agents: 'Agentes', sessions: 'Tus sesiones', launch: 'Nuevo agente',
};

type Props = FloorProps & {
  panel: DeskPanel;
  /** Opens another panel in place of this one, or closes it with null. */
  onPanel: (panel: DeskPanel | null) => void;
};

/** What one object of the desk opens: the office's own cards for it, beside the desk. */
export function DeskPanelView({ panel, onPanel, meetings, prs, approvals, sessions, onDecide, agents, waits, focusedId, onSelectAgent, onSelectSession, activityOf, agentApi }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onPanel(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onPanel]);

  const deskApprovals = sessionApprovals(approvals, waits);
  const deskPrs = prs?.prs ?? [];
  return (
    <aside className="desk-panel" aria-label={TITLE[panel]}>
      <header className="desk-panel__header">
        <h2 className="floor__heading">{TITLE[panel]}</h2>
        <button type="button" onClick={() => onPanel(null)}>
          Cerrar
        </button>
      </header>
      {panel === 'calendar' && <MeetingRoom state={meetings} />}
      {panel === 'prs' && (
        <>
          {deskPrs.length === 0 && !prs?.error && <p className="meeting-room__note">Nada pendiente</p>}
          <DeskPrs
            state={prs}
            agents={agents}
            onFix={async (pr) => onSelectAgent((await agentApi.launchPrAgent(pr.repo, pr.number)).id)}
            onSelectAgent={onSelectAgent}
          />
        </>
      )}
      {panel === 'inbox' && (
        <>
          {deskApprovals.length === 0 && waits.length === 0 && <p className="meeting-room__note">Nada pendiente</p>}
          {waits.length > 0 && <DeskWaits waits={waits} agents={agents} answer={agentApi.answerAgentWait} onSelect={onSelectAgent} />}
          <ApprovalsDrawer approvals={deskApprovals} sessions={sessions} onDecide={onDecide} />
        </>
      )}
      {panel === 'agents' && (
        <AgentZone agents={agents} focusedId={focusedId} prs={deskPrs} onLaunch={() => onPanel('launch')} onSelect={onSelectAgent} />
      )}
      {panel === 'sessions' && <SessionList sessions={sessions} agents={agents} activityOf={activityOf} onSelect={onSelectSession} />}
      {panel === 'launch' && (
        <IssuePicker
          load={agentApi.issues}
          activeKeys={agents.filter((a) => a.state !== 'retired').map((a) => a.key)}
          onLaunch={async (key, note) => onSelectAgent((await agentApi.launchAgent(key, note)).id)}
          onLaunchBrief={async (text) => onSelectAgent((await agentApi.launchBriefAgent(text)).id)}
          onClose={() => onPanel(null)}
        />
      )}
    </aside>
  );
}

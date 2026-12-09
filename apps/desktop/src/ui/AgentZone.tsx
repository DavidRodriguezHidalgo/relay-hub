import type { Agent, DeskPr } from '@relay/shared';
import { AGENT_STATE, agentCiFailed } from './agentStates';

interface Props {
  agents: Agent[];
  focusedId: string | null;
  prs: DeskPr[];
  /** The ＋ seat was pressed. */
  onLaunch: () => void;
  onSelect: (id: string) => void;
}

/** A seat per agent still on the floor, then the ＋ seat that launches a new one. */
export function AgentZone({ agents, focusedId, prs, onLaunch, onSelect }: Props) {
  return (
    <div className="floor__seats">
      {agents
        .filter((a) => a.state !== 'retired')
        .map((a) => (
          <button
            key={a.id}
            type="button"
            className={`floor__seat floor__seat--${a.state}`}
            aria-pressed={a.id === focusedId}
            title={a.issueTitle}
            onClick={() => onSelect(a.id)}
          >
            <span className="floor__seat-icon" aria-hidden="true">
              {AGENT_STATE[a.state].icon}
            </span>
            <span className="floor__seat-key">{a.issueKey}</span>
            <span className="floor__seat-title">{a.issueTitle}</span>
            <span className="floor__seat-state">{AGENT_STATE[a.state].label}</span>
            {agentCiFailed(a, prs) && <span className="floor__seat-ci">CI rojo</span>}
          </button>
        ))}
      <button type="button" className="floor__seat" onClick={onLaunch}>
        <span className="floor__seat-icon floor__seat-icon--add" aria-hidden="true">
          ＋
        </span>
        Lanzar agente
      </button>
    </div>
  );
}

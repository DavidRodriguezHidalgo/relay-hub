import type { Agent, SessionSummary } from '@relay/shared';

/** How many of your latest sessions the office lists. */
const SHOWN = 30;

const when = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Props {
  sessions: SessionSummary[];
  agents: Agent[];
  onSelect: (sessionId: string) => void;
}

/** Your own Claude Code sessions, newest first; agents' sessions and ones continued elsewhere are left out. */
export function SessionList({ sessions, agents, onSelect }: Props) {
  const agentSessions = new Set(agents.map((a) => a.sessionId));
  const mine = sessions
    .filter((s) => !agentSessions.has(s.id) && !s.continuedIn)
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity))
    .slice(0, SHOWN);
  if (mine.length === 0) return <p className="meeting-room__note">Ninguna sesión todavía</p>;
  return (
    <ul className="session-list">
      {mine.map((s) => (
        <li key={s.id}>
          <button type="button" className="session-list__item" onClick={() => onSelect(s.id)}>
            <span className="session-list__title">{s.title}</span>
            <span className="session-list__meta">
              {s.repo}
              {s.branch && ` · ${s.branch}`} · {when(s.lastActivity)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

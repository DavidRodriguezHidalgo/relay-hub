import type { Agent, SessionSummary } from '@relay/shared';

/** How many of your latest sessions the office lists. */
const SHOWN = 30;

/** Tools such as claude-mem run their own sessions from dot-folders; those are not the user's. */
const inHiddenFolder = (cwd: string) => cwd.split('/').some((part) => part.startsWith('.'));

const when = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Props {
  sessions: SessionSummary[];
  agents: Agent[];
  onSelect: (sessionId: string) => void;
}

/** Your own Claude Code sessions, newest first; agents' sessions, ones continued elsewhere and ones in dot-folders are left out. */
export function SessionList({ sessions, agents, onSelect }: Props) {
  const agentSessions = new Set(agents.map((a) => a.sessionId));
  const mine = sessions
    .filter((s) => !agentSessions.has(s.id) && !s.continuedIn && !inHiddenFolder(s.cwd))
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

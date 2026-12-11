import type { Agent, SessionSummary } from '@relay/shared';
import type { RunView } from './useRunState';

export type SessionActivity = 'working' | 'needs-you' | 'open';

export const SESSION_ACTIVITY: Record<SessionActivity, string> = {
  working: 'Trabajando',
  'needs-you': 'Espera tu permiso',
  open: 'Abierta, parada',
};

/**
 * What a session is doing now: a turn running here or in another Claude process, a permission it waits on,
 * or open elsewhere with nothing running; null when nothing has it open.
 */
export function sessionActivity(id: string, run: Pick<RunView, 'states' | 'external' | 'approvals'>): SessionActivity | null {
  const state = run.states[id]?.state;
  if (state === 'waiting-approval' || run.approvals.some((a) => a.sessionId === id)) return 'needs-you';
  if (state === 'running' || run.external[id] === 'busy') return 'working';
  if (run.external[id] === 'idle') return 'open';
  return null;
}

/** How many of your latest sessions the office lists. */
const SHOWN = 30;

/** Tools such as claude-mem run their own sessions from dot-folders; those are not the user's. */
const inHiddenFolder = (cwd: string) => cwd.split('/').some((part) => part.startsWith('.'));

const when = (iso: string) =>
  new Date(iso).toLocaleString('es-ES', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

interface Props {
  sessions: SessionSummary[];
  agents: Agent[];
  activityOf: (sessionId: string) => SessionActivity | null;
  onSelect: (sessionId: string) => void;
}

/** Your own Claude Code sessions, newest first; agents' sessions, ones continued elsewhere and ones in dot-folders are left out. */
export function SessionList({ sessions, agents, activityOf, onSelect }: Props) {
  const agentSessions = new Set(agents.map((a) => a.sessionId));
  const mine = sessions
    .filter((s) => !agentSessions.has(s.id) && !s.continuedIn && !inHiddenFolder(s.cwd))
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity))
    .slice(0, SHOWN);
  if (mine.length === 0) return <p className="meeting-room__note">Ninguna sesión todavía</p>;
  return (
    <ul className="session-list">
      {mine.map((s) => {
        const activity = activityOf(s.id);
        return (
          <li key={s.id}>
            <button type="button" className="session-list__item" onClick={() => onSelect(s.id)}>
              <span className="session-list__title">{s.title}</span>
              <span className="session-list__meta">
                {s.repo}
                {s.branch && ` · ${s.branch}`} · {when(s.lastActivity)}
              </span>
              {activity && <span className={`session-list__state session-list__state--${activity}`}>{SESSION_ACTIVITY[activity]}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

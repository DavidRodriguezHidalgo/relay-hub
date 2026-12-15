import type { Agent, SessionSummary } from '@relay/shared';
import { mySessions } from './officeData';
import type { RunView } from './useRunState';

export type SessionActivity = 'working' | 'needs-you' | 'open' | 'failed';

export const SESSION_ACTIVITY: Record<SessionActivity, string> = {
  working: 'Trabajando',
  'needs-you': 'Te espera',
  open: 'Abierta, parada',
  failed: 'Falló',
};

/**
 * What a session is doing now: waiting on a permission or an answer from you, a turn running here or in
 * another Claude process, its last turn here failed, or open elsewhere with nothing running; null when
 * nothing has it open.
 */
export function sessionActivity(
  id: string,
  run: Pick<RunView, 'states' | 'external' | 'approvals' | 'questions'>,
): SessionActivity | null {
  const state = run.states[id]?.state;
  const asks = run.approvals.some((a) => a.sessionId === id) || run.questions.some((q) => q.sessionId === id);
  if (state === 'waiting-approval' || asks || run.external[id] === 'waiting') return 'needs-you';
  if (state === 'running' || run.external[id] === 'busy') return 'working';
  if (state === 'error') return 'failed';
  if (run.external[id] === 'idle') return 'open';
  return null;
}

const when = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Props {
  sessions: SessionSummary[];
  agents: Agent[];
  activityOf: (sessionId: string) => SessionActivity | null;
  onSelect: (sessionId: string) => void;
}

/** Your own Claude Code sessions, newest first; agents' sessions, ones continued elsewhere and ones in dot-folders are left out. */
export function SessionList({ sessions, agents, activityOf, onSelect }: Props) {
  const mine = mySessions(sessions, agents);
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

import type { Agent, SessionSummary } from '@relay/shared';
import { BOARD_DAYS, SESSION_ACTIVITY, workBoard, type SessionActivity } from './workBoard';

const when = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Props {
  sessions: SessionSummary[];
  agents: Agent[];
  activityOf: (sessionId: string) => SessionActivity | null;
  onSelect: (sessionId: string) => void;
  now?: Date;
}

/** One card per session of yours from the last week: who needs you first, with its step, question or recap. */
export function WorkBoard({ sessions, agents, activityOf, onSelect, now = new Date() }: Props) {
  const rows = workBoard(sessions, agents, activityOf, now);
  if (rows.length === 0) return <p className="meeting-room__note">Nada en los últimos {BOARD_DAYS} días</p>;
  return (
    <ul className="work-board">
      {rows.map(({ session: s, state, ticket, step, claudeLink }) => {
        const asking = state === 'needs-you' && s.ask;
        const text = asking ? s.ask : s.recap;
        return (
          <li key={s.id} className="work-board__card">
            <button type="button" className="work-board__main" onClick={() => onSelect(s.id)}>
              <span className="work-board__title">{s.title}</span>
              <span className="work-board__meta">
                {s.repo}
                {s.branch && ` · ${s.branch}`} · {when(s.lastActivity)}
              </span>
              {state && <span className={`work-board__state work-board__state--${state}`}>{SESSION_ACTIVITY[state]}</span>}
              {ticket && <span className="work-board__meta">{ticket}</span>}
              {step && <span className="work-board__meta">{step}</span>}
              {text && (
                <span className={`work-board__text${asking ? ' work-board__state--needs-you' : ''}`} title={text}>
                  {text}
                </span>
              )}
            </button>
            {(s.prUrl || claudeLink) && (
              <span className="work-board__links">
                {s.prUrl && (
                  <a href={s.prUrl} target="_blank" rel="noreferrer">
                    #{s.prNumber}
                  </a>
                )}
                {claudeLink && (
                  <a href={claudeLink} target="_blank" rel="noreferrer">
                    Abrir en Claude
                  </a>
                )}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

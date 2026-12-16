import type { ApprovalDecision, ExternalState, LiveEntry, PendingApproval, RelayApi, SessionSummary, SessionTask } from '@relay/shared';
import { ApprovalCard } from './ApprovalCard';
import { Compose, Item, useFollow } from './AgentConversation';
import { SESSION_ACTIVITY, type SessionActivity } from './SessionList';
import { RunningTasks, backgroundCount } from './RunningTasks';
import { conversationItems } from './conversationItems';
import { useConversation } from './useConversation';

interface Props {
  session: SessionSummary;
  /** The session's entries that arrived while Relay ran it. */
  live: LiveEntry[];
  /** What another Claude process that has the session open, such as the Claude app or a terminal, is doing. */
  elsewhere: ExternalState | undefined;
  activity: SessionActivity | null;
  /** What this session waits on you to allow; it stays on Tu mesa too. */
  approvals: PendingApproval[];
  /** The subagents and background commands it is running. */
  tasks: SessionTask[];
  onDecide: (id: string, decision: ApprovalDecision) => void;
  api: Pick<RelayApi, 'sessionConversation' | 'messageSession' | 'saveAttachment'>;
  onBack: () => void;
}

/** One of your own Claude Code sessions on its own screen, read again whenever its file changes. */
export function SessionConversation({ session, live, elsewhere, activity, approvals, tasks, onDecide, api, onBack }: Props) {
  const { entries, error } = useConversation(api.sessionConversation, session.id, session.id, live, session.lastActivity);
  const { list, onScroll } = useFollow();
  const background = backgroundCount(tasks);
  return (
    <section className="conversation" aria-label={`Conversación de ${session.title}`}>
      <header className="conversation__head">
        <button type="button" onClick={onBack}>
          ← Oficina
        </button>
        <p className="meeting-room__title">{session.title}</p>
        <p className="floor__seat-state">
          {session.repo}
          {session.branch && ` · ${session.branch}`}
        </p>
        {activity && <p className={`session-list__state session-list__state--${activity}`}>{SESSION_ACTIVITY[activity]}</p>}
        {background && <p className="session-list__state">{background}</p>}
        {session.prUrl && (
          <a href={session.prUrl} target="_blank" rel="noreferrer">
            PR #{session.prNumber}
          </a>
        )}
      </header>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <ol ref={list} className="conversation__list" onScroll={onScroll}>
        {conversationItems(entries).map((item) => (
          <Item key={item.id} item={item} tasks={tasks} />
        ))}
        {approvals.map((a) => (
          <li key={a.id} className="conversation__waits">
            <ApprovalCard approval={a} onDecide={onDecide} />
          </li>
        ))}
      </ol>
      <RunningTasks tasks={tasks} />
      {!session.cwdExists ? (
        <p className="conversation__empty">Su carpeta ya no existe, así que no se le puede escribir.</p>
      ) : elsewhere === 'busy' || elsewhere === 'waiting' ? (
        <p className="conversation__empty">
          {elsewhere === 'busy' ? 'Está trabajando' : 'Te espera'} en la app de Claude o en una terminal: escríbele cuando termine su turno.
        </p>
      ) : (
        <>
          {elsewhere && (
            <p className="conversation__empty">
              También está abierta en la app de Claude o en una terminal: si le escribes desde los dos sitios a la vez, sus respuestas se pueden cruzar.
            </p>
          )}
          <Compose label="Mensaje a la sesión" placeholder="Escribe a la sesión…" send={(text) => api.messageSession(session.id, text)} attach={api.saveAttachment} />
        </>
      )}
    </section>
  );
}

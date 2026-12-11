import type { LiveEntry, RelayApi, SessionSummary } from '@relay/shared';
import { Compose, Item, useFollow } from './AgentConversation';
import { conversationItems } from './conversationItems';
import { useConversation } from './useConversation';

interface Props {
  session: SessionSummary;
  /** The session's entries that arrived while Relay ran it. */
  live: LiveEntry[];
  api: Pick<RelayApi, 'sessionConversation' | 'messageSession'>;
  onBack: () => void;
}

/** One of your own Claude Code sessions on its own screen, read again whenever its file changes. */
export function SessionConversation({ session, live, api, onBack }: Props) {
  const { entries, error } = useConversation(api.sessionConversation, session.id, session.id, live, session.lastActivity);
  const { list, onScroll } = useFollow();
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
          <Item key={item.id} item={item} />
        ))}
      </ol>
      {session.cwdExists ? (
        <Compose label="Mensaje a la sesión" placeholder="Escribe a la sesión…" send={(text) => api.messageSession(session.id, text)} />
      ) : (
        <p className="conversation__empty">Su carpeta ya no existe, así que no se le puede escribir.</p>
      )}
    </section>
  );
}

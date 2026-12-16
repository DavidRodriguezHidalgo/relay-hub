import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MAX_ATTACHMENT_BYTES, attachmentExtension, attachmentTooLarge, type Agent, type AgentMessage, type AgentWait, type DeskPr, type LiveEntry, type RelayApi, type SessionTask } from '@relay/shared';
import { AGENT_STATE, RESUME_STATES, RETIRE_STATES, agentCiFailed, deleteFolderQuestion } from './agentStates';
import { conversationItems, type ConversationItem } from './conversationItems';
import { Markdown } from './Markdown';
import { DeskWaits } from './DeskWaits';
import { RunningTasks, backgroundCount, taskProgress } from './RunningTasks';
import { useConversation } from './useConversation';

type Api = Pick<
  RelayApi,
  'agentConversation' | 'messageAgent' | 'saveAttachment' | 'resendAgentMessage' | 'answerAgentWait' | 'resumeAgent' | 'retireAgent' | 'deleteAgentWorktree'
>;

interface Props {
  agent: Agent;
  /** The agent's session entries that arrived while Relay ran it. */
  live: LiveEntry[];
  waits: AgentWait[];
  messages: AgentMessage[];
  /** The PRs on your desk. */
  prs: DeskPr[];
  /** The subagents and background commands its session is running. */
  tasks: SessionTask[];
  api: Api;
  onBack: () => void;
}

/** Within this many pixels of the end, a new entry scrolls the list to it. */
const FOLLOW_PX = 80;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs one action at a time and keeps why it failed. */
function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act, setError };
}

/** One agent's whole conversation on its own screen: what it said and did, what you wrote, and what it waits on. */
export function AgentConversation({ agent, live, waits, messages, prs, tasks, api, onBack }: Props) {
  const { busy, error, act } = useAct();
  const { state, cwd } = agent;
  const background = backgroundCount(tasks);
  const mine = waits.filter((w) => w.agentId === agent.id);
  // an agent waiting on you resumes when you answer; one without a session cannot be resumed
  const resumable = RESUME_STATES.includes(state) && agent.sessionId !== null && mine.length === 0;
  return (
    <section className="conversation" aria-label={`Conversación de ${agent.key}`}>
      <header className={`conversation__head floor__seat--${state}`}>
        <button type="button" onClick={onBack}>
          ← Oficina
        </button>
        <p className="meeting-room__title">
          {agent.key} · {agent.title}
        </p>
        <p className="floor__seat-state">{AGENT_STATE[state].label}</p>
        {background && <p className="floor__seat-state">{background}</p>}
        {agent.pr && (
          <a href={agent.pr.url} target="_blank" rel="noreferrer">
            PR #{agent.pr.number}
          </a>
        )}
        {agentCiFailed(agent, prs) && <p className="floor__seat-ci">CI rojo</p>}
        {state === 'stuck' && agent.failure && <p className="error">{agent.failure.message}</p>}
        <div className="agent-seat__actions">
          {resumable && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void act(() => api.resumeAgent(agent.id))}>
              Retomar
            </button>
          )}
          {RETIRE_STATES.includes(state) && (
            <button type="button" disabled={busy} onClick={() => void act(() => api.retireAgent(agent.id))}>
              Retirar
            </button>
          )}
          {state === 'retired' && cwd && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm(deleteFolderQuestion(cwd))) void act(() => api.deleteAgentWorktree(agent.id));
              }}
            >
              Borrar carpeta…
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </header>
      {state === 'starting' ? (
        <p className="conversation__empty">Arrancando…</p>
      ) : agent.sessionId === null ? (
        <p className="conversation__empty">Este agente no llegó a tener sesión, así que no tiene conversación.</p>
      ) : (
        <Session agent={agent} sessionId={agent.sessionId} live={live} waits={mine} messages={messages} tasks={tasks} api={api} />
      )}
    </section>
  );
}

type Row = { kind: 'item'; item: ConversationItem; held: AgentMessage | undefined } | { kind: 'message'; message: AgentMessage };

const rowAt = (r: Row) => Date.parse(r.kind === 'item' ? r.item.at : r.message.at);

/**
 * The conversation's items with your messages the engine still holds, waiting or lost: each marks the entry
 * it already has, or stands alone, placed by when you wrote it, while it has none. A resent message's entry
 * is dropped, since its new send carries the text.
 */
function rowsOf(items: ConversationItem[], messages: AgentMessage[]): Row[] {
  // the runner's live entry for a send carries the send id as its uuid
  const sentAs = (m: AgentMessage, i: ConversationItem) => m.sendId !== null && i.kind === 'text' && i.id.startsWith(`${m.sendId}:`);
  const held = messages.filter((m) => m.state === 'waiting' || m.state === 'lost');
  const resent = messages.filter((m) => m.state === 'resent');
  const rows: Row[] = items
    .filter((item) => !resent.some((m) => sentAs(m, item)))
    .map((item) => ({ kind: 'item', item, held: held.find((m) => sentAs(m, item)) }));
  const alone = held
    .filter((m) => !items.some((i) => sentAs(m, i)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const message of alone) {
    const at = Date.parse(message.at);
    const next = rows.findIndex((r) => rowAt(r) > at);
    rows.splice(next < 0 ? rows.length : next, 0, { kind: 'message', message });
  }
  return rows;
}

interface SessionProps {
  agent: Agent;
  sessionId: string;
  live: LiveEntry[];
  waits: AgentWait[];
  messages: AgentMessage[];
  tasks: SessionTask[];
  api: Api;
}

function Session({ agent, sessionId, live, waits, messages, tasks, api }: SessionProps) {
  const { entries, error } = useConversation(api.agentConversation, agent.id, sessionId, live, agent.state);
  const rows = rowsOf(conversationItems(entries), messages.filter((m) => m.agentId === agent.id));
  const retired = agent.state === 'retired';
  const liveReply = liveReplyRow(rows);
  const answer = (label: string) => api.messageAgent(agent.id, label);

  const { list, onScroll } = useFollow();

  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <ol ref={list} className="conversation__list" onScroll={onScroll}>
        {rows.map((r, n) =>
          r.kind === 'message' ? (
            <li key={`m:${r.message.id}`} className="conversation__text conversation__text--user">
              <p className="conversation__body whitespace-pre-wrap">{r.message.text}</p>
              <Mark message={r.message} retired={retired} resend={api.resendAgentMessage} />
            </li>
          ) : (
            <Item key={r.item.id} item={r.item} tasks={tasks} live={n === liveReply && (agent.state === 'needs-you' || agent.state === 'done')} answer={answer}>
              {r.held && <Mark message={r.held} retired={retired} resend={api.resendAgentMessage} />}
            </Item>
          ),
        )}
        {waits.length > 0 && (
          <li className="conversation__waits">
            <DeskWaits waits={waits} agents={[agent]} answer={api.answerAgentWait} />
          </li>
        )}
      </ol>
      <RunningTasks tasks={tasks} />
      {!retired && <Compose label="Mensaje al agente" placeholder="Escribe al agente…" send={(text) => api.messageAgent(agent.id, text)} attach={api.saveAttachment} />}
    </>
  );
}

/** The row of the last reply, unless you wrote something or another reply came after it; -1 when none is open. */
function liveReplyRow(rows: Row[]): number {
  const last = rows.findLastIndex((r) => r.kind === 'item' && r.item.kind === 'reply');
  const answered = rows.slice(last + 1).some((r) => r.kind === 'message' || (r.item.kind === 'text' && r.item.role === 'user'));
  return answered ? -1 : last;
}

/** How far a message you wrote got: waiting for the agent's turn, or lost with a way to send it again. */
function Mark({ message, retired, resend }: { message: AgentMessage; retired: boolean; resend: RelayApi['resendAgentMessage'] }) {
  if (message.state === 'waiting') return <p className="conversation__mark">le llega cuando termine</p>;
  return (
    <p className="conversation__mark conversation__mark--lost">
      No le llegó
      {!retired && <Resend id={message.id} resend={resend} />}
    </p>
  );
}

/** Keeps a list scrolled to its end while you are near it; returns its ref and scroll handler. */
export function useFollow() {
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  // after every render, so a line that grows (an action's result arriving) is followed too
  useLayoutEffect(() => {
    const el = list.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  });
  const onScroll = () => {
    const el = list.current;
    if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
  };
  return { list, onScroll };
}

interface ItemProps {
  item: ConversationItem;
  children?: ReactNode;
  /** Whether a reply box still takes your answer: it closes the conversation and the agent is not working. */
  live?: boolean;
  /** Sends the label of a reply button as your next message. */
  answer?: (label: string) => Promise<unknown>;
  /** What the session has running; a subagent's line shows its progress. */
  tasks?: SessionTask[];
}

export function Item({ item, children, live = false, answer, tasks = [] }: ItemProps) {
  if (item.kind === 'notice') return <Notice item={item} />;
  if (item.kind === 'reply') return answer ? <Reply item={item} live={live} answer={answer} /> : <Reply item={item} live={false} answer={noAnswer} />;
  if (item.kind === 'action') return <Action item={item} task={tasks.find((t) => t.toolUseId === item.id)} />;
  return (
    <li className={`conversation__text conversation__text--${item.role}`}>
      {item.role === 'assistant' ? <Markdown text={item.text} /> : <p className="conversation__body whitespace-pre-wrap">{item.text}</p>}
      {children}
    </li>
  );
}

const noAnswer = () => Promise.resolve();

/** Whether a key press belongs to the field it happened in: any form field or editable area, except an empty compose box. */
const typingIn = (t: EventTarget | null) => {
  if (!(t instanceof HTMLElement)) return false;
  if (t instanceof HTMLTextAreaElement && t.hasAttribute('data-compose')) return t.value !== '';
  return t.matches('input, textarea, select') || t.isContentEditable;
};

/** How the Claude app's reply box reads: ⌘↵ presses the first button while the box is live. */
function Reply({ item, live, answer }: { item: Extract<ConversationItem, { kind: 'reply' }>; live: boolean; answer: (label: string) => Promise<unknown> }) {
  const [sent, setSent] = useState(false);
  const { error, act } = useAct();
  const open = live && !sent;
  const first = item.answers[0];
  const pressed = useRef(false);
  const press = (label: string) => {
    if (pressed.current) return;
    pressed.current = true;
    setSent(true);
    void act(async () => {
      try {
        await answer(label);
      } catch (e) {
        pressed.current = false;
        setSent(false);
        throw e;
      }
    });
  };
  useEffect(() => {
    if (!open || first === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key === 'Enter' && !e.repeat && !e.isComposing && !e.defaultPrevented && !typingIn(e.target)) press(first);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  return (
    <li>
      <section aria-label="Cierre del turno" className="reply">
        <Markdown text={item.recap} />
        {item.question && <p className="reply__question">{item.question}</p>}
        {live && item.answers.length > 0 && (
          <div className="reply__answers">
            {item.answers.map((label, n) => (
              <button key={n} type="button" className={n === 0 ? 'btn-primary' : undefined} disabled={sent} onClick={() => press(label)}>
                {label}
                {n === 0 && <kbd className="reply__hint" aria-hidden="true">⌘↵</kbd>}
              </button>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>
    </li>
  );
}

/** A one-line notice, with an icon when it has one; what it carries opens below it. */
function Notice({ item }: { item: Extract<ConversationItem, { kind: 'notice' }> }) {
  const [open, setOpen] = useState(false);
  const line = (
    <>
      {item.icon && <span className="conversation__notice-icon" aria-hidden="true">{item.icon}</span>}
      <span className="conversation__notice-text">{item.text}</span>
    </>
  );
  if (!item.detail) return <li className="conversation__notice">{line}</li>;
  return (
    <li className="conversation__notice conversation__notice--open-able">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          {line}
          <span className="conversation__notice-caret" aria-hidden="true">
            ›
          </span>
        </summary>
        {open && <pre className="conversation__notice-detail">{item.detail}</pre>}
      </details>
    </li>
  );
}

/** A tool call as one line; its full output mounts only while the line is open. */
function Action({ item, task }: { item: Extract<ConversationItem, { kind: 'action' }>; task: SessionTask | undefined }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`conversation__action${item.isError ? ' conversation__action--error' : ''}`}>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{[item.line, task && taskProgress(task), item.result].filter(Boolean).join(' · ')}</summary>
        {open && <pre className="conversation__detail">{item.detail}</pre>}
      </details>
    </li>
  );
}

function Resend({ id, resend }: { id: string; resend: RelayApi['resendAgentMessage'] }) {
  const { busy, error, act } = useAct();
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void act(() => resend(id))}>
        Reenviar
      </button>
      {error && (
        <span role="alert" className="error">
          {error}
        </span>
      )}
    </>
  );
}

interface ComposeProps {
  label: string;
  placeholder: string;
  send: (text: string) => Promise<unknown>;
  /** Saves a pasted or dropped image and returns the path the agent can read it at. */
  attach: (name: string, bytes: Uint8Array) => Promise<string>;
}

const imagesIn = (files: FileList) => Array.from(files).filter((f) => attachmentExtension(f.name) !== null);

/** The box that writes to an agent or session: Enter sends, and pasted or dropped images ride along as file paths. */
export function Compose({ label, placeholder, send, attach }: ComposeProps) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const { busy, error, act, setError } = useAct();
  const saved = useRef(new WeakMap<File, string>());
  const canSend = !busy && (text.trim() !== '' || files.length > 0);
  const submit = () => {
    const sentText = text;
    const sentFiles = files;
    return act(async () => {
      const paths = await Promise.all(
        sentFiles.map(async (f) => {
          const known = saved.current.get(f);
          if (known !== undefined) return known;
          const path = await attach(f.name, new Uint8Array(await f.arrayBuffer()));
          saved.current.set(f, path);
          return path;
        }),
      );
      await send([sentText.trim(), ...paths].filter(Boolean).join('\n'));
      setText((now) => (now === sentText ? '' : now));
      setFiles((now) => now.filter((f) => !sentFiles.includes(f)));
    });
  };
  const take = (e: { preventDefault: () => void }, list: FileList, keepDefault = false) => {
    const images = imagesIn(list);
    if (images.length === 0) return;
    if (!keepDefault) e.preventDefault();
    const tooBig = images.filter((f) => f.size > MAX_ATTACHMENT_BYTES);
    setError(tooBig.length > 0 ? attachmentTooLarge(tooBig.map((f) => f.name).join(', ')) : null);
    setFiles((prev) => [...prev, ...images.filter((f) => !tooBig.includes(f))]);
  };
  return (
    <form
      className="conversation__compose"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="compose__field">
        {files.length > 0 && (
          <ul className="compose__chips">
            {files.map((f, n) => (
              <li key={n} className="compose__chip">
                {f.name}
                <button type="button" aria-label={`Quitar ${f.name}`} onClick={() => setFiles((prev) => prev.filter((_, i) => i !== n))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          rows={3}
          aria-label={label}
          data-compose=""
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || (e.metaKey && !canSend)) return;
            e.preventDefault();
            if (canSend) void submit();
          }}
          // the default paste inserts clipboard text at the cursor, unless the text is only the pasted files' names
          onPaste={(e) => {
            const names = new Set(Array.from(e.clipboardData.files, (f) => f.name));
            const lines = e.clipboardData.getData('text/plain').trim().split('\n').map((l) => l.trim());
            take(e, e.clipboardData.files, e.clipboardData.types.includes('text/plain') && !lines.every((l) => names.has(l)));
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            // a dropped file the box does not take would otherwise open in the window
            e.preventDefault();
            take(e, e.dataTransfer.files);
          }}
        />
      </div>
      <button type="submit" className="btn-primary" disabled={!canSend}>
        Enviar
      </button>
    </form>
  );
}

import { useId, useState, type ReactNode } from 'react';
import { parseChannel } from '@relay/shared';
import type { AskPreview, AskRecipient, AskResult } from '@relay/shared';

interface Props {
  preview: AskPreview;
  /** Rejects with the reason nothing was sent; otherwise resolves with one result per recipient. */
  send: (ask: { to: AskRecipient[]; text: string }) => Promise<AskResult[]>;
  onClose: () => void;
}

/** One line of the choice: what is sent to, and whether it is ticked. */
interface Choice {
  id: string;
  label: string;
  recipient: AskRecipient;
}

const channelChoice = (channel: string): Choice => ({ id: `#${channel}`, label: `#${channel}`, recipient: { channel } });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The dialog that asks a PR's teams and people for review on Slack: pick who, edit the message, send. */
export function AskReview({ preview, send, onClose }: Props) {
  const teams = preview.teams.map((t) => ({ ...t, choice: t.channel ? channelChoice(t.channel) : null }));
  const people: Choice[] = preview.people.map((p) => ({ id: `@${p.login}`, label: p.name || p.login, recipient: { dm: p.login, name: p.name } }));
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(teams.flatMap((t) => (t.choice ? [t.choice.id] : []))));
  const [added, setAdded] = useState<Choice[]>([]);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState(false);
  const [text, setText] = useState(preview.message);
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<AskResult[] | null>(null);
  const messageId = useId();
  const [failure, setFailure] = useState<string | null>(null);

  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const addChannel = () => {
    const channel = parseChannel(typed);
    setTypedError(channel === null);
    if (channel === null) return;
    const choice = channelChoice(channel);
    setAdded((prev) => (prev.some((c) => c.id === choice.id) ? prev : [...prev, choice]));
    setTicked((prev) => new Set(prev).add(choice.id));
    setTyped('');
  };

  // a channel two teams share is asked once
  const all = [...teams.flatMap((t) => (t.choice ? [t.choice] : [])), ...people, ...added];
  const to = all.filter((c, i) => ticked.has(c.id) && all.findIndex((o) => o.id === c.id) === i).map((c) => c.recipient);
  // the first control a person can use takes the focus, so Escape works at once
  const firstId = [...teams.flatMap((t) => (t.choice ? [t.choice] : [])), ...people][0]?.id;
  const nobody = teams.length === 0 && people.length === 0 && added.length === 0;

  const submit = async () => {
    setSending(true);
    setFailure(null);
    try {
      setResults(await send({ to, text }));
    } catch (e) {
      setFailure(message(e));
    } finally {
      setSending(false);
    }
  };

  const row = (c: Choice, label: ReactNode) => (
    <label key={c.id} className="settings__row">
      <input type="checkbox" autoFocus={c.id === firstId} checked={ticked.has(c.id)} onChange={() => toggle(c.id)} />
      {label}
    </label>
  );

  return (
    <div className="settings-backdrop">
      <dialog open aria-label="Pedir review" className="ask-review" onKeyDown={(e) => e.key === 'Escape' && !sending && onClose()}>
        <h2 className="ask-review__title">Pedir review</h2>
        {results ? (
          <>
            <ul className="settings__list">
              {results.map((r) => (
                <li key={r.to} className={r.sent ? undefined : 'error'}>
                  {r.sent ? `✓ enviado a ${r.to}` : `✕ ${r.to}: ${r.problem ?? 'no se pudo enviar'}`}
                </li>
              ))}
            </ul>
            <div className="ask-review__actions">
              <button type="button" className="btn-primary" autoFocus onClick={onClose}>
                Cerrar
              </button>
            </div>
          </>
        ) : (
          <>
            {nobody && <p className="settings__note">Nadie a quien pedir</p>}
            {teams.length > 0 && (
              <section className="settings__section">
                <h3>Equipos</h3>
                {teams.map((t) =>
                  t.choice ? (
                    row(t.choice, <>{t.name} <span className="ask-review__channel">{t.choice.label}</span></>)
                  ) : (
                    <label key={t.slug} className="settings__row">
                      <input type="checkbox" checked={false} disabled readOnly />
                      {t.name} <span className="ask-review__channel">sin canal</span>
                    </label>
                  ),
                )}
              </section>
            )}
            {people.length > 0 && (
              <section className="settings__section">
                <h3>Personas</h3>
                {people.map((c) => row(c, c.label))}
              </section>
            )}
            {added.length > 0 && <section className="settings__section">{added.map((c) => row(c, c.label))}</section>}
            <div className="settings__row">
              <input
                type="text"
                aria-label="Canal"
                autoFocus={firstId === undefined}
                placeholder="canal"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChannel();
                  }
                }}
              />
              <button type="button" onClick={addChannel}>
                Añadir canal
              </button>
            </div>
            {typedError && (
              <p role="alert" className="error">
                Canal no válido
              </p>
            )}
            <div className="ask-review__message">
              <label htmlFor={messageId}>Mensaje</label>
              <textarea id={messageId} rows={4} value={text} onChange={(e) => setText(e.target.value)} />
            </div>
            {failure && (
              <p role="alert" className="error">
                {failure}
              </p>
            )}
            <div className="ask-review__actions">
              <button type="button" disabled={sending} onClick={onClose}>
                Cancelar
              </button>
              <button type="button" className="btn-primary" disabled={sending || to.length === 0 || !text.trim()} onClick={() => void submit()}>
                {sending ? 'Enviando…' : 'Enviar'}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}

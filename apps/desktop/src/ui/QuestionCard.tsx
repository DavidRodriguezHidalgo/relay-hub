import { useState } from 'react';
import type { PendingQuestion } from '@relay/shared';

interface Props {
  question: PendingQuestion;
  /** Keyed by each question's text, as the engine expects. A returned promise that rejects unlocks the card. */
  onAnswer: (answers: Record<string, string>) => void | Promise<unknown>;
}

/** What an agent asked: options as buttons, checkboxes when several may be chosen, or a written answer. */
export function QuestionCard({ question, onAnswer }: Props) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);

  const answersFrom = (p: Record<string, string[]>) =>
    Object.fromEntries(question.questions.map((q) => [q.question, other[q.question]?.trim() || (p[q.question] ?? []).join(', ')]));
  const send = (p: Record<string, string[]>) => {
    const answers = answersFrom(p);
    if (sent || Object.values(answers).some((a) => !a)) return;
    setSent(true);
    Promise.resolve(onAnswer(answers)).catch(() => setSent(false));
  };

  return (
    <div className="question" role="group" aria-label="Pregunta">
      {question.questions.map((q) => (
        <fieldset key={q.question} className="question__item" disabled={sent}>
          <legend className="question__text">{q.question}</legend>
          <div className="question__options">
            {q.options.map((o) =>
              q.multiSelect ? (
                <label key={o.label} className="settings__row" title={o.description}>
                  <input
                    type="checkbox"
                    checked={picked[q.question]?.includes(o.label) ?? false}
                    onChange={(e) =>
                      setPicked((p) => {
                        const now = p[q.question] ?? [];
                        return { ...p, [q.question]: e.target.checked ? [...now, o.label] : now.filter((l) => l !== o.label) };
                      })
                    }
                  />
                  {o.label}
                </label>
              ) : (
                <button
                  key={o.label}
                  type="button"
                  title={o.description}
                  aria-pressed={picked[q.question]?.[0] === o.label}
                  onClick={() => {
                    const next = { ...picked, [q.question]: [o.label] };
                    setPicked(next);
                    send(next);
                  }}
                >
                  {o.label}
                </button>
              ),
            )}
          </div>
          <label className="question__other">
            Otra respuesta
            <input type="text" value={other[q.question] ?? ''} onChange={(e) => setOther((o) => ({ ...o, [q.question]: e.target.value }))} />
          </label>
        </fieldset>
      ))}
      <button type="button" className="btn-primary" disabled={sent} onClick={() => send(picked)}>
        Responder
      </button>
    </div>
  );
}

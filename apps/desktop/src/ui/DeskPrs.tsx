import { useState } from 'react';
import { agentOnPr } from '@relay/shared';
import type { Agent, AutofixEntry, DeskPr, PrDeskState } from '@relay/shared';

export const BADGES: Record<DeskPr['kind'], string> = {
  'ci-failed': 'CI rojo',
  'ci-running': 'CI en curso',
  'ci-passing': 'CI verde',
  'review-requested': 'Review',
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Props {
  state: PrDeskState | null;
  agents: Agent[];
  /** The PRs with autofix on. */
  autofix: AutofixEntry[];
  /** Rejects with the reason the agent could not start. */
  onFix: (pr: DeskPr) => Promise<unknown>;
  onSelectAgent: (id: string) => void;
  /** Opens the view of one of your own PRs, by url. */
  onOpenPr: (url: string) => void;
}

/** The PRs on your desk, in the order given: your own with their CI, then reviews asked of you. */
export function DeskPrs({ state, agents, autofix, onFix, onSelectAgent, onOpenPr }: Props) {
  const [fixing, setFixing] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!state) return null;
  if (state.prs.length === 0 && !state.error) return null;

  const fix = async (pr: DeskPr) => {
    setFixing(pr.url);
    setErrors(({ [pr.url]: _cleared, ...rest }) => rest);
    try {
      await onFix(pr);
    } catch (e) {
      setErrors((prev) => ({ ...prev, [pr.url]: message(e) }));
    } finally {
      setFixing(null);
    }
  };

  return (
    <div className="desk-prs">
      {state.prs.map((p) => {
        const agent = p.kind === 'review-requested' ? null : agentOnPr(agents, p.repo, p.number);
        return (
          <div key={p.url} className={`desk-prs__item desk-prs__item--${p.kind}`}>
            <span className="desk-prs__badge">{BADGES[p.kind]}</span>
            {p.review ? (
              <button type="button" className="link" onClick={() => onOpenPr(p.url)}>
                {p.repo}#{p.number} {p.title}
              </button>
            ) : (
              <a href={p.url} target="_blank" rel="noreferrer">
                {p.repo}#{p.number} {p.title}
              </a>
            )}
            {p.kind === 'review-requested' && <span className="meeting-room__note">de {p.author}</span>}
            {p.kind === 'ci-failed' && p.failingChecks.length > 0 && (
              <span className="meeting-room__note">Falla: {p.failingChecks.join(', ')}</span>
            )}
            {autofix.some((a) => a.url === p.url) && <span className="meeting-room__note">Autofix</span>}
            {agent && (agent.state === 'starting' || agent.state === 'working') && <span className="meeting-room__note">Arreglando…</span>}
            {agent ? (
              <button type="button" onClick={() => onSelectAgent(agent.id)}>
                Ver agente
              </button>
            ) : p.kind !== 'ci-failed' ? null : p.crossRepository ? (
              <span className="meeting-room__note">PR desde un fork</span>
            ) : (
              <button type="button" disabled={fixing === p.url} onClick={() => void fix(p)}>
                Arreglar con agente
              </button>
            )}
            {errors[p.url] && (
              <p role="alert" className="error">
                {errors[p.url]}
              </p>
            )}
          </div>
        );
      })}
      {state.error && <p className="meeting-room__error">No se pudo leer GitHub: {state.error}</p>}
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { Agent, AskPreview, AutofixEntry, DeskPr, PrReview, PrReviewer, RelayApi } from '@relay/shared';
import { AskReview } from './AskReview';
import { BADGES } from './DeskPrs';
import { useNow } from './useNow';

interface Props {
  /** One of the user's own PRs: it carries its review state. */
  pr: DeskPr & { review: PrReview };
  api: Pick<RelayApi, 'refreshPrs' | 'askReviewPreview' | 'askReviewSend' | 'setAutofix'>;
  /** The PR's autofix entry: null while autofix is off. */
  autofix: AutofixEntry | null;
  /** The PR's live agent, if any. */
  agent: Agent | null;
  onSelectAgent: (id: string) => void;
  onBack: () => void;
}

const DECISIONS: Record<NonNullable<PrReview['decision']>, string> = {
  APPROVED: 'Aprobado',
  CHANGES_REQUESTED: 'Cambios pedidos',
  REVIEW_REQUIRED: 'Pendiente de review',
};

const VERDICTS: Record<PrReviewer['state'], string> = {
  APPROVED: 'Aprobó',
  CHANGES_REQUESTED: 'Pidió cambios',
  COMMENTED: 'Comentó',
  DISMISSED: 'Descartada',
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** How long ago, in the largest whole unit: minutes, hours or days. */
function ago(at: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(at).getTime()) / 60_000));
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `hace ${hours} h` : `hace ${Math.floor(hours / 24)} d`;
}

const threads = (n: number) => (n === 0 ? 'Sin hilos sin resolver' : n === 1 ? '1 hilo sin resolver' : `${n} hilos sin resolver`);

/** A page for one of your own PRs: CI, review, threads, conflicts and who is asked, with the way to ask for review on Slack. */
export function PrView({ pr, api, autofix, agent, onSelectAgent, onBack }: Props) {
  const now = useNow(60_000);
  const { review } = pr;
  const [preview, setPreview] = useState<AskPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [autofixError, setAutofixError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  const { repo, number } = pr;
  const loadPreview = useCallback(
    () =>
      api.askReviewPreview(repo, number).then(
        (p) => {
          setPreview(p);
          setPreviewError(null);
        },
        (e: unknown) => setPreviewError(message(e)),
      ),
    [api, repo, number],
  );
  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const state = await api.refreshPrs();
      setRefreshError(state.error);
      await loadPreview();
    } catch (e) {
      setRefreshError(message(e));
    } finally {
      setRefreshing(false);
    }
  };

  const switchAutofix = async (on: boolean) => {
    setSwitching(true);
    setAutofixError(null);
    try {
      await api.setAutofix(pr.url, on);
    } catch (e) {
      setAutofixError(message(e));
    } finally {
      setSwitching(false);
    }
  };

  const working = agent?.state === 'starting' || agent?.state === 'working';
  const requested = review.requests.map((r) => r.name || (r.kind === 'user' ? r.login : r.slug));
  const lastAsk = preview?.lastAsk;

  return (
    <section className="conversation" aria-label={`PR ${repo}#${number}`}>
      <header className={`conversation__head pr-view__head--${pr.kind}`}>
        <button type="button" onClick={onBack}>
          ← Oficina
        </button>
        <p className="meeting-room__title">
          {repo}#{number} · {pr.title}
        </p>
        <p className="floor__seat-state">
          {pr.headRefName} → {review.baseRefName}
        </p>
        <a href={pr.url} target="_blank" rel="noreferrer">
          Abrir en GitHub
        </a>
      </header>
      <div className="pr-view">
        <dl className="pr-view__rows">
          <dt>CI</dt>
          <dd>
            {BADGES[pr.kind]}
            {pr.failingChecks.length > 0 && <span className="meeting-room__note">{pr.failingChecks.join(', ')}</span>}
          </dd>
          {review.decision && (
            <>
              <dt>Review</dt>
              <dd>{DECISIONS[review.decision]}</dd>
            </>
          )}
          <dt>Revisiones</dt>
          <dd>
            {review.reviews.length === 0 ? (
              'Sin reviews todavía'
            ) : (
              <ul className="settings__list">
                {review.reviews.map((r) => (
                  <li key={r.login}>{`${r.login}${r.bot ? ' (bot)' : ''}: ${VERDICTS[r.state]}, ${ago(r.at, now)}`}</li>
                ))}
              </ul>
            )}
          </dd>
          <dt>Hilos</dt>
          <dd>{threads(review.threads.length)}</dd>
          <dt>Rama</dt>
          <dd>{review.conflicting === null ? 'Comprobando conflictos…' : review.conflicting ? 'Conflictos' : 'Sin conflictos'}</dd>
          <dt>Pedido a</dt>
          <dd>{requested.length === 0 ? 'Sin peticiones abiertas' : requested.join(', ')}</dd>
          {lastAsk && (
            <>
              <dt>Último pedido</dt>
              <dd>{`Pedido en ${lastAsk.to.join(', ')} ${ago(lastAsk.at, now)}`}</dd>
            </>
          )}
        </dl>
        <div className="pr-view__actions">
          <button type="button" className="btn-primary" disabled={!preview} onClick={() => setAsking(true)}>
            Pedir review
          </button>
          <button type="button" disabled={refreshing} onClick={() => void refresh()}>
            Actualizar
          </button>
        </div>
        <div className="pr-view__actions">
          <label>
            <input
              type="checkbox"
              checked={autofix !== null}
              disabled={pr.crossRepository || switching}
              aria-describedby="pr-view-autofix"
              onChange={(e) => void switchAutofix(e.target.checked)}
            />{' '}
            Autofix
          </label>
          <span id="pr-view-autofix" className="meeting-room__note">
            Arregla solo CI rojo, cambios pedidos, hilos sin resolver y conflictos mientras esté activo
          </span>
          {pr.crossRepository && <span className="meeting-room__note">PR desde un fork</span>}
          {working && <span className="meeting-room__note">Arreglando…</span>}
          {agent && (
            <button type="button" onClick={() => onSelectAgent(agent.id)}>
              Ver agente
            </button>
          )}
        </div>
        {(autofixError ?? autofix?.error) && (
          <p role="alert" className="error">
            {autofixError ?? `Autofix: ${autofix?.error}`}
          </p>
        )}
        {(previewError ?? refreshError) && (
          <p role="alert" className="error">
            {previewError ?? refreshError}
          </p>
        )}
      </div>
      {asking && preview && (
        <AskReview
          preview={preview}
          send={(ask) => api.askReviewSend(repo, number, ask)}
          onClose={() => {
            setAsking(false);
            void loadPreview();
          }}
        />
      )}
    </section>
  );
}

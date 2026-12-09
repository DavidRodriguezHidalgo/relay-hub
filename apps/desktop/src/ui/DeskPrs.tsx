import type { PrDeskState } from '@relay/shared';

/** The PRs on your desk: red CI on your own, then reviews asked of you. */
export function DeskPrs({ state }: { state: PrDeskState | null }) {
  if (!state) return null;
  const prs = [...state.prs.filter((p) => p.kind === 'ci-failed'), ...state.prs.filter((p) => p.kind === 'review-requested')];
  if (prs.length === 0 && !state.error) return null;
  return (
    <div className="desk-prs">
      {prs.map((p) => (
        <div key={p.url} className={`desk-prs__item desk-prs__item--${p.kind}`}>
          <span className="desk-prs__badge">{p.kind === 'ci-failed' ? 'CI rojo' : 'Review'}</span>
          <a href={p.url} target="_blank" rel="noreferrer">
            {p.repo}#{p.number} {p.title}
          </a>
          {p.kind === 'review-requested' && <span className="meeting-room__note">de {p.author}</span>}
          {p.kind === 'ci-failed' && p.failingChecks.length > 0 && (
            <span className="meeting-room__note">Falla: {p.failingChecks.join(', ')}</span>
          )}
        </div>
      ))}
      {state.error && <p className="meeting-room__error">No se pudo leer GitHub: {state.error}</p>}
    </div>
  );
}

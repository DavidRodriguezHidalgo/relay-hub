import { useState } from 'react';
import type { ApprovalDecision, PendingApproval } from '@relay/shared';

interface Props {
  approval: PendingApproval;
  /** A returned promise that rejects unlocks the card, so the decision can be made again. */
  onDecide: (id: string, decision: ApprovalDecision) => void | Promise<unknown>;
}

const REASONS: Record<PendingApproval['reason'], string> = {
  'destructive-git': 'Comando de git destructivo',
  'outside-cwd': 'Toca una ruta fuera de la carpeta de la sesión',
  'blocked-path': 'Ruta bloqueada por Claude Code',
  cleanup: 'La limpieza quiere borrar o cambiar algo',
};

/** A command longer than this is folded away: the card has to stay readable next to the chat. */
const SUMMARY_LINES = 6;

export function ApprovalCard({ approval, onDecide }: Props) {
  const [expanded, setExpanded] = useState(false);
  const lines = approval.summary.split('\n');
  const folded = lines.length > SUMMARY_LINES;
  const shown = folded && !expanded ? `${lines.slice(0, SUMMARY_LINES).join('\n')}\n…` : approval.summary;
  /** One decision at a time: a second click would be refused by the engine anyway. */
  const [decided, setDecided] = useState(false);
  const decide = (d: ApprovalDecision) => {
    if (decided) return;
    setDecided(true);
    Promise.resolve(onDecide(approval.id, d)).catch(() => setDecided(false));
  };
  return (
    <div className="approval" role="group" aria-label="Permiso">
      <div className="approval__reason">{REASONS[approval.reason]}</div>
      <code className="approval__summary">{shown}</code>
      {folded && (
        <button type="button" className="approval__more" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Ver menos' : `Ver las ${lines.length} líneas`}
        </button>
      )}
      <div className="approval__meta">
        {approval.toolName} · {approval.cwd}
      </div>
      <div className="approval__actions">
        <button type="button" className="btn-primary" disabled={decided} onClick={() => decide({ kind: 'allow-once' })}>
          Permitir una vez
        </button>
        <button type="button" disabled={decided} onClick={() => decide({ kind: 'deny' })}>
          Denegar
        </button>
        {!approval.once && (
          <button type="button" disabled={decided} onClick={() => decide({ kind: 'allow-pattern' })}>
            Permitir siempre este tipo
          </button>
        )}
      </div>
    </div>
  );
}

import { useState } from 'react';
import type { Agent, AgentWait, RelayApi } from '@relay/shared';
import { ApprovalCard } from './ApprovalCard';
import { QuestionCard } from './QuestionCard';

interface Props {
  waits: AgentWait[];
  agents: Agent[];
  answer: RelayApi['answerAgentWait'];
  onSelect: (agentId: string) => void;
}

/** Every question and permission an agent waits on, under the key of its issue. */
export function DeskWaits({ waits, agents, answer, onSelect }: Props) {
  const [error, setError] = useState<string | null>(null);
  /** Rejects again after showing why, so the card unlocks for another try. */
  const settle = (id: string, a: Parameters<RelayApi['answerAgentWait']>[1]) => {
    setError(null);
    return answer(id, a).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    });
  };
  return (
    <div className="desk-waits">
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {waits.map((w) => {
        const id = w.kind === 'question' ? w.question.id : w.approval.id;
        return (
          <div key={id} className="desk-waits__item">
            <button type="button" className="link" onClick={() => onSelect(w.agentId)}>
              {agents.find((a) => a.id === w.agentId)?.issueKey ?? w.agentId}
            </button>
            {w.kind === 'question' ? (
              <QuestionCard question={w.question} onAnswer={(answers) => settle(id, { kind: 'question', answers })} />
            ) : (
              <ApprovalCard approval={w.approval} onDecide={(_, decision) => settle(id, { kind: 'approval', decision })} />
            )}
          </div>
        );
      })}
    </div>
  );
}

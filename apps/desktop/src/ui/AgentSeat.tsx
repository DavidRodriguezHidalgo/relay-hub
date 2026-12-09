import { useState } from 'react';
import type { Agent, DeskPr, RelayApi } from '@relay/shared';
import { AGENT_STATE, FEEDBACK_STATES, RESUME_STATES, RETIRE_STATES, agentCiFailed, deleteFolderQuestion } from './agentStates';

interface Props {
  agent: Agent;
  api: Pick<RelayApi, 'resumeAgent' | 'feedback' | 'retireAgent' | 'deleteAgentWorktree'>;
  /** How many of its questions and permissions are on your desk. */
  waits: number;
  /** The PRs on your desk. */
  prs: DeskPr[];
}

/** The selected agent: what it did, why it stopped, and what can be done with it from here. */
export function AgentSeat({ agent, api, waits, prs }: Props) {
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const { state, cwd } = agent;
  // an agent waiting on you resumes when you answer; one without a session cannot be resumed
  const resumable = RESUME_STATES.includes(state) && agent.sessionId !== null;
  return (
    <div className={`agent-seat floor__seat--${state}`} role="group" aria-label={`Agente ${agent.issueKey}`}>
      <p className="meeting-room__title">
        {agent.issueKey} · {agent.issueTitle}
      </p>
      <p className="floor__seat-state">{AGENT_STATE[state].label}</p>
      {agent.note && <p className="meeting-room__note">«{agent.note}»</p>}
      {state === 'stuck' && agent.failure && <p className="error">{agent.failure.message}</p>}
      {agent.summary && <p className="agent-seat__summary">{agent.summary}</p>}
      {agent.pr && (
        <a href={agent.pr.url} target="_blank" rel="noreferrer">
          PR #{agent.pr.number}
        </a>
      )}
      {agentCiFailed(agent, prs) && <p className="floor__seat-ci">CI rojo</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {resumable && waits > 0 && <p className="meeting-room__note">Contesta en Tu mesa para retomarlo</p>}
      {FEEDBACK_STATES.includes(state) && (
        <label className="agent-seat__feedback">
          Feedback
          <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        </label>
      )}
      <div className="agent-seat__actions">
        {resumable && waits === 0 && (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void act(() => api.resumeAgent(agent.id))}>
            Retomar
          </button>
        )}
        {FEEDBACK_STATES.includes(state) && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !feedback.trim()}
            onClick={() => void act(async () => {
              await api.feedback(agent.id, feedback.trim());
              setFeedback('');
            })}
          >
            Enviar feedback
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
    </div>
  );
}

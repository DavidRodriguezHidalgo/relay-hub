import type { AgentWait } from '@relay/shared';
import type { AgentEvent } from '@relay/engine';

const MAX_BODY = 120;

const shorten = (text: string): string => (text.length > MAX_BODY ? `${text.slice(0, MAX_BODY - 1)}…` : text);

/** What the agent asked when it closed its turn, else what it is waiting on, else its last words. */
function needsYouBody({ agent, question }: AgentEvent, waits: AgentWait[]): string {
  if (question) return question;
  const wait = waits.find((w) => w.agentId === agent.id);
  if (wait?.kind === 'question') return wait.question.questions[0]?.question ?? '';
  if (wait?.kind === 'approval') return wait.approval.summary;
  return agent.summary ?? '';
}

/** The text of the notification for an agent event; `waits` are the ones the agents are blocked on. */
export function agentNotification(e: AgentEvent, waits: AgentWait[]): { title: string; body: string } {
  const key = e.agent.task.kind === 'brief' ? e.agent.title : e.agent.key;
  if (e.kind === 'needs-you') return { title: `${key} te necesita`, body: shorten(needsYouBody(e, waits)) };
  if (e.kind === 'done') return { title: `${key} ha terminado`, body: shorten(e.agent.summary ?? '') };
  return { title: `${key} se ha atascado`, body: shorten(e.agent.failure?.message ?? '') };
}

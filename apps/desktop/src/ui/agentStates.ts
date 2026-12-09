import type { Agent, AgentState, DeskPr } from '@relay/shared';

/** How each state reads on the floor. */
export const AGENT_STATE: Record<AgentState, { label: string; icon: string }> = {
  starting: { label: 'Arrancando', icon: '⏳' },
  working: { label: 'Trabajando', icon: '⌨️' },
  'needs-you': { label: 'Te necesita', icon: '✋' },
  done: { label: 'Terminado', icon: '✅' },
  stuck: { label: 'Atascado', icon: '⚠️' },
  interrupted: { label: 'Interrumpido', icon: '⏸️' },
  merged: { label: 'Fusionado', icon: '🎉' },
  retired: { label: 'Retirado', icon: '📦' },
};

/** States the engine accepts feedback from, and resumes from. */
export const FEEDBACK_STATES: AgentState[] = ['done', 'needs-you', 'merged'];
export const RESUME_STATES: AgentState[] = ['interrupted', 'stuck'];
/** Retiring does not stop a session, so a running agent is not offered it. */
export const RETIRE_STATES: AgentState[] = ['needs-you', 'done', 'stuck', 'interrupted', 'merged'];

/** What is asked before a retired agent's folder is removed; its branch stays in git. */
export const deleteFolderQuestion = (cwd: string) => `¿Borrar la carpeta ${cwd}? Su rama se queda en git.`;

/** The red-CI PR on your desk that is this agent's own, if any. */
export const agentCiFailed = (agent: Agent, prs: DeskPr[]): DeskPr | null =>
  (agent.pr && prs.find((p) => p.kind === 'ci-failed' && p.url === agent.pr?.url)) || null;

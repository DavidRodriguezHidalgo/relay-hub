import type { SessionFailure } from './failure';
import type { PendingApproval, PendingQuestion } from './runner';

export type AgentState = 'starting' | 'working' | 'needs-you' | 'done' | 'stuck' | 'interrupted' | 'merged' | 'retired';

/** What an agent was started on: a Jira issue (its key is the issue key), a pull request to fix, a free-text brief, or freeing disk space. */
export type AgentTask =
  | { kind: 'issue' }
  | { kind: 'pr'; repo: string; number: number; headRefName: string }
  | { kind: 'brief'; text: string }
  | { kind: 'cleanup' };

/** One agent working on one task. */
export interface Agent {
  id: string;
  key: string;
  title: string;
  task: AgentTask;
  note: string | null;
  sessionId: string | null;
  cwd: string | null;
  branch: string;
  state: AgentState;
  summary: string | null;
  pr: { repo: string; number: number; url: string } | null;
  failure: SessionFailure | null;
  createdAt: string;
  updatedAt: string;
}

/** The live agent on pull request `repo#number`, whatever it was started on; repo names compare case-insensitively. */
export function agentOnPr(agents: readonly Agent[], repo: string, number: number): Agent | null {
  const r = repo.toLowerCase();
  return agents.find((a) => a.state !== 'retired' && a.pr?.number === number && a.pr.repo.toLowerCase() === r) ?? null;
}

/** What an agent is blocked on; the wait is keyed by the question or approval id. */
export type AgentWait =
  | { kind: 'question'; agentId: string; question: PendingQuestion }
  | { kind: 'approval'; agentId: string; approval: PendingApproval };

/**
 * Something the user said to an agent. `waiting` sits behind the agent's turn in its session's queue
 * under `sendId`; `lost` never reached it, because the run ended or the app quit first; `resent` is a lost
 * one sent again as a new message.
 */
export interface AgentMessage {
  id: string;
  agentId: string;
  text: string;
  at: string;
  state: 'waiting' | 'delivered' | 'lost' | 'resent';
  sendId: string | null;
}

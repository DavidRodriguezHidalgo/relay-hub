import type { SessionFailure } from './failure';
import type { PendingApproval, PendingQuestion } from './runner';

export type AgentState = 'starting' | 'working' | 'needs-you' | 'done' | 'stuck' | 'interrupted' | 'merged' | 'retired';

/** One agent working on one Jira issue. */
export interface Agent {
  id: string;
  issueKey: string;
  issueTitle: string;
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

/** What an agent is blocked on; the wait is keyed by the question or approval id. */
export type AgentWait =
  | { kind: 'question'; agentId: string; question: PendingQuestion }
  | { kind: 'approval'; agentId: string; approval: PendingApproval };

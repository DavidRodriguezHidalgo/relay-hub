import type { Agent, AgentWait, PendingApproval, SessionSummary } from '@relay/shared';

/** How many of your latest sessions the office lists. */
const SHOWN = 30;

/** Tools such as claude-mem run their own sessions from dot-folders; those are not the user's. */
const inHiddenFolder = (cwd: string) => cwd.split('/').some((part) => part.startsWith('.'));

/** Approvals that are yours to decide; one an agent waits on is on the desk as that wait. */
export function sessionApprovals(approvals: PendingApproval[], waits: AgentWait[]): PendingApproval[] {
  return approvals.filter((a) => !waits.some((w) => w.kind === 'approval' && w.approval.id === a.id));
}

/** Your own Claude Code sessions, newest first; agents' sessions, ones continued elsewhere and ones in dot-folders are left out. */
export function mySessions(sessions: SessionSummary[], agents: Agent[]): SessionSummary[] {
  const agentSessions = new Set(agents.map((a) => a.sessionId));
  return sessions
    .filter((s) => !agentSessions.has(s.id) && !s.continuedIn && !inHiddenFolder(s.cwd))
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity))
    .slice(0, SHOWN);
}

import { formatGb } from '@relay/shared';
import type { Agent, AgentWait, DeskPr, DiskSpace, PendingApproval, RelayApi, SessionSummary } from '@relay/shared';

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

/** The bin's name: what pressing it does and, once the disk is measured, how much of it is free. */
export function cleanupLabel(disk: DiskSpace | null): string {
  if (!disk) return 'Liberar espacio';
  return `Liberar espacio: ${formatGb(disk.freeBytes)} libres${disk.low ? ', poco espacio' : ''}`;
}

/** What launching an agent from the office needs: the issues already taken, and each way to launch, which selects the new agent. */
export function launchHandlers(
  agentApi: Pick<RelayApi, 'launchAgent' | 'launchPrAgent' | 'launchBriefAgent' | 'launchCleanupAgent'>,
  agents: Agent[],
  onSelectAgent: (id: string) => void,
) {
  return {
    activeKeys: agents.filter((a) => a.state !== 'retired').map((a) => a.key),
    onLaunch: async (key: string, note: string | null) => onSelectAgent((await agentApi.launchAgent(key, note)).id),
    onLaunchBrief: async (text: string) => onSelectAgent((await agentApi.launchBriefAgent(text)).id),
    onFix: async (pr: DeskPr) => onSelectAgent((await agentApi.launchPrAgent(pr.repo, pr.number)).id),
    onCleanup: async () => onSelectAgent((await agentApi.launchCleanupAgent()).id),
  };
}

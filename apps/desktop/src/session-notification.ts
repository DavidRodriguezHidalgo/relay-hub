import type { RunnerEvent } from '@relay/shared';

/**
 * The notification for a session's approval or error, or null for none. Approvals and
 * errors of an agent's session are told by the agent notification instead.
 */
export function sessionNotification(
  event: RunnerEvent,
  agents: { sessionId: string | null }[],
): { title: string; body: string } | null {
  const isAgent = (sessionId: string) => agents.some((a) => a.sessionId === sessionId);
  if (event.type === 'approval') {
    return isAgent(event.approval.sessionId) ? null : { title: 'Relay Hub: hace falta tu permiso', body: event.approval.summary };
  }
  if (event.type === 'state' && event.state === 'error' && !isAgent(event.sessionId)) {
    return { title: 'Relay Hub: error en una sesión', body: event.error ?? 'error desconocido' };
  }
  return null;
}

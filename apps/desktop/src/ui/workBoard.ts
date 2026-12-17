import type { Agent, SessionPlan, SessionSummary } from '@relay/shared';
import { mySessions } from './officeData';
import type { RunView } from './useRunState';

export type SessionActivity = 'working' | 'needs-you' | 'open' | 'failed';

export const SESSION_ACTIVITY: Record<SessionActivity, string> = {
  working: 'Trabajando',
  'needs-you': 'Te espera',
  open: 'Abierta, parada',
  failed: 'Falló',
};

/**
 * What a session is doing now: waiting on a permission or an answer from you, a turn running here or in
 * another Claude process, its last turn here failed, or open elsewhere with nothing running; null when
 * nothing has it open.
 */
export function sessionActivity(
  id: string,
  run: Pick<RunView, 'states' | 'external' | 'approvals' | 'questions'>,
): SessionActivity | null {
  const state = run.states[id]?.state;
  const asks = run.approvals.some((a) => a.sessionId === id) || run.questions.some((q) => q.sessionId === id);
  if (state === 'waiting-approval' || asks || run.external[id] === 'waiting') return 'needs-you';
  if (state === 'running' || run.external[id] === 'busy') return 'working';
  if (state === 'error') return 'failed';
  if (run.external[id] === 'idle') return 'open';
  return null;
}

export const BOARD_DAYS = 7;

export interface BoardRow {
  session: SessionSummary;
  state: SessionActivity | null;
  ticket: string | null;
  step: string | null;
  claudeLink: string | null;
}

/** A session that asks you something and is open elsewhere with nothing running is waiting for you. */
export function boardState(session: SessionSummary, activity: SessionActivity | null): SessionActivity | null {
  return session.ask && activity === 'open' ? 'needs-you' : activity;
}

export function ticketKey(title: string, branch: string | null): string | null {
  const key = /\b[A-Z][A-Z0-9]+-\d+\b/;
  return key.exec(title)?.[0] ?? (branch ? key.exec(branch)?.[0] : null) ?? null;
}

/** The step a plan is on: the one in progress, else the last one done. */
export const stepNumber = (plan: SessionPlan): number => (plan.current ? plan.done + 1 : plan.done);

export function stepLine(plan: SessionPlan | null): string | null {
  if (!plan) return null;
  if (plan.done === plan.total) return 'Plan terminado';
  return `Paso ${stepNumber(plan)} de ${plan.total}${plan.current ? ` · ${plan.current}` : ''}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A desktop session's link back into the Claude app, by its transcript file name. */
export function claudeLink(session: SessionSummary): string | null {
  const id = session.filePath.split('/').pop()?.replace(/\.jsonl$/, '') ?? '';
  return session.fromDesktop && UUID.test(id) ? `claude://claude.ai/epitaxy/local_${id}` : null;
}

const STATE_ORDER: (SessionActivity | null)[] = ['needs-you', 'working', 'failed', 'open', null];

/** Your sessions from the last `BOARD_DAYS` days: needs-you first, then working, failed, open and the rest; newest first within each. */
export function workBoard(
  sessions: SessionSummary[],
  agents: Agent[],
  activityOf: (id: string) => SessionActivity | null,
  now: Date,
): BoardRow[] {
  const since = now.getTime() - BOARD_DAYS * 24 * 60 * 60 * 1000;
  return mySessions(sessions, agents)
    .filter((s) => new Date(s.lastActivity).getTime() >= since)
    .map((session) => ({
      session,
      state: boardState(session, activityOf(session.id)),
      ticket: ticketKey(session.title, session.branch),
      step: stepLine(session.plan),
      claudeLink: claudeLink(session),
    }))
    .sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));
}

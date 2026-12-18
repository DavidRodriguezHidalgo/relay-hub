import { clockTime } from '@relay/shared';
import type { Agent, AgentWait, DeskPr, DiskSpace, MeetingsState, PendingApproval, PrDeskState, SessionSummary } from '@relay/shared';
import { AGENT_STATE, agentCiFailed } from '../agentStates';
import { cleanupLabel, sessionApprovals } from '../officeData';
import { roomState } from '../roomState';
import { SESSION_ACTIVITY, type SessionActivity, stepNumber, workBoard } from '../workBoard';

export type Glow = 'waits' | 'failed' | 'running' | 'working' | 'review' | 'done' | 'idle' | 'warning';
export type SkyPhase = 'day' | 'dusk' | 'night';
export type DeskPanel = 'calendar' | 'prs' | 'inbox' | 'agents' | 'sessions' | 'launch';
export type DeskTarget = { kind: 'agent'; id: string } | { kind: 'session'; id: string } | { kind: 'panel'; panel: DeskPanel } | { kind: 'cleanup' };
export interface DeskItem {
  id: string; label: string; glow: Glow; ciRed: boolean; focused: boolean;
  /** What is written on the object, when that is not its label. */
  short?: string;
}
export interface DeskModel {
  calendar: { glow: Glow; title: string | null; start: string | null; live: boolean; label: string };
  prs: { shown: DeskItem[]; more: number; glow: Glow; label: string };
  mechs: { shown: DeskItem[]; more: number };
  sessions: { shown: DeskItem[]; more: number };
  inbox: { notes: number; count: number; label: string };
  bin: { glow: Glow; label: string };
  sky: SkyPhase;
}
export interface DeskInput {
  meetings: MeetingsState | null; prs: PrDeskState | null; approvals: PendingApproval[]; sessions: SessionSummary[];
  agents: Agent[]; waits: AgentWait[]; focusedId: string | null; activityOf: (id: string) => SessionActivity | null; disk: DiskSpace | null; now: Date;
}

export const CAPACITY = { mechs: 6, prs: 6, sessions: 6, notes: 5 } as const;

/** Most urgent first. */
const RANK: Glow[] = ['waits', 'failed', 'running', 'working', 'review', 'done', 'idle'];
const rank = (g: Glow) => RANK.indexOf(g);

const AGENT_GLOW: Record<Agent['state'], Glow | null> = {
  starting: 'working', working: 'working', 'needs-you': 'waits', stuck: 'waits', interrupted: 'waits',
  done: 'done', merged: 'done', retired: null,
};
const PR_GLOW = { 'ci-failed': 'failed', 'ci-running': 'running', 'ci-passing': 'done', 'review-requested': 'review' } as const;
/** What the rack's name says of the PRs in each state that is not green, in the order it says it. */
const PR_COUNTED: [DeskPr['kind'], string][] = [['ci-failed', 'con CI rojo'], ['ci-running', 'con CI en curso'], ['review-requested', 'con revisión pedida']];
const SESSION_GLOW: Record<SessionActivity, Glow> = { 'needs-you': 'waits', failed: 'failed', working: 'working', open: 'idle' };

/** The most urgent `CAPACITY` items; ties keep the order given, so callers pass them newest first when that matters. */
function ranked(items: DeskItem[], capacity: number): { shown: DeskItem[]; more: number } {
  const sorted = [...items].sort((a, b) => rank(a.glow) - rank(b.glow));
  return { shown: sorted.slice(0, capacity), more: Math.max(0, sorted.length - capacity) };
}

const newestFirst = (a: string, b: string) => b.localeCompare(a);

function calendarOf(meetings: MeetingsState | null, now: Date): DeskModel['calendar'] {
  const title = meetings?.next?.title ?? null;
  const start = meetings?.next?.start ?? null;
  const { mode } = meetings ? roomState(meetings, now) : { mode: 'loading' as const };
  const empty = { glow: 'idle' as Glow, title, start, live: false, label: 'Calendario: sin reuniones próximas' };
  if (mode === 'no-access') return { ...empty, glow: 'warning', label: 'Calendario: sin acceso' };
  const label = meetings?.error ? 'Calendario: error al leer' : title && start ? `Calendario: ${title} a las ${clockTime(start)}` : empty.label;
  const glow: Glow = meetings?.error ? 'warning' : mode === 'live' ? 'working' : mode === 'soon' ? 'waits' : 'idle';
  return { glow, title, start, live: mode === 'live', label };
}

function prsLabel(prs: DeskPr[]): string {
  const counts = PR_COUNTED.map(([kind, text]) => [prs.filter((p) => p.kind === kind).length, text] as const).filter(([n]) => n > 0);
  return [`PRs: ${prs.length}`, ...counts.map(([n, text]) => `${n} ${text}`)].join(', ');
}

export function deskModel(input: DeskInput): DeskModel {
  const { prs, agents, waits, focusedId, activityOf, now } = input;
  const prList = prs?.prs ?? [];

  const mechs = ranked(
    [...agents]
      .filter((a) => AGENT_GLOW[a.state])
      .sort((a, b) => newestFirst(a.updatedAt, b.updatedAt))
      .map((a) => ({
        id: a.id, label: `${a.key}: ${AGENT_STATE[a.state].label}`, glow: AGENT_GLOW[a.state]!,
        ciRed: agentCiFailed(a, prList) !== null, focused: a.id === focusedId,
      })),
    CAPACITY.mechs,
  );

  const prItems = ranked(
    prList.map((p) => ({
      short: `#${p.number} ${p.title}`,
      id: p.url, label: `${p.repo} #${p.number}: ${p.title}`, glow: PR_GLOW[p.kind], ciRed: p.kind === 'ci-failed', focused: false,
    })),
    CAPACITY.prs,
  );

  const board = workBoard(input.sessions, agents, activityOf, now).map(({ session: s, state, ticket }) => {
    const plan = s.plan;
    const parts = [state && SESSION_ACTIVITY[state], plan && (plan.done === plan.total ? 'plan terminado' : `paso ${stepNumber(plan)} de ${plan.total}`)];
    const detail = parts.filter(Boolean).join(', ');
    return {
      id: s.id, label: detail ? `${s.title}: ${detail}` : s.title, short: ticket ?? s.title,
      glow: state ? SESSION_GLOW[state] : 'idle', ciRed: false, focused: s.id === focusedId,
    };
  });
  const sessions = { shown: board.slice(0, CAPACITY.sessions), more: Math.max(0, board.length - CAPACITY.sessions) };

  const count = waits.length + sessionApprovals(input.approvals, waits).length;

  return {
    calendar: calendarOf(input.meetings, now),
    prs: {
      ...prItems,
      glow: prs?.error ? 'warning' : (prItems.shown[0]?.glow ?? 'idle'),
      label: prs?.error ? 'PRs: error al leer' : prsLabel(prList),
    },
    mechs,
    sessions,
    inbox: {
      count,
      notes: Math.min(count, CAPACITY.notes),
      label: count === 0 ? 'Bandeja: nada pendiente' : `Bandeja: ${count} pendiente${count === 1 ? '' : 's'}`,
    },
    bin: { glow: input.disk?.low ? 'waits' : 'idle', label: cleanupLabel(input.disk) },
    sky: skyPhase(now),
  };
}

/** Local time: day 08:00-18:59, dusk 06:00-07:59 and 19:00-20:59, night otherwise. */
export function skyPhase(now: Date): SkyPhase {
  const h = now.getHours();
  if (h >= 8 && h < 19) return 'day';
  return (h >= 6 && h < 8) || (h >= 19 && h < 21) ? 'dusk' : 'night';
}

/** One accessible hit target per drawn object, in reading order: calendar, prs, mechs, mechs-more, dock, sessions, sessions-more, inbox, bin. */
export function deskTargets(model: DeskModel): { key: string; label: string; target: DeskTarget }[] {
  const panel = (p: DeskPanel): DeskTarget => ({ kind: 'panel', panel: p });
  return [
    { key: 'calendar', label: model.calendar.label, target: panel('calendar') },
    { key: 'prs', label: model.prs.label, target: panel('prs') },
    ...model.mechs.shown.map((m) => ({ key: `mech:${m.id}`, label: m.label, target: { kind: 'agent', id: m.id } as DeskTarget })),
    ...(model.mechs.more > 0 ? [{ key: 'mechs-more', label: `${model.mechs.more} agentes más`, target: panel('agents') }] : []),
    { key: 'dock', label: 'Lanzar agente', target: panel('launch') },
    ...model.sessions.shown.map((s) => ({ key: `session:${s.id}`, label: s.label, target: { kind: 'session', id: s.id } as DeskTarget })),
    ...(model.sessions.more > 0 ? [{ key: 'sessions-more', label: `${model.sessions.more} sesiones más`, target: panel('sessions') }] : []),
    { key: 'inbox', label: model.inbox.label, target: panel('inbox') },
    { key: 'bin', label: model.bin.label, target: { kind: 'cleanup' } },
  ];
}

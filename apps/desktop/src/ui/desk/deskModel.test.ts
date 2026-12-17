import { describe, expect, it } from 'vitest';
import type { AgentState, AgentWait, DeskPr, MeetingsState, PendingApproval, PrDeskState, SessionSummary } from '@relay/shared';
import { agentFixture, approvalFixture } from '../agentFixtures';
import { CAPACITY, deskModel, deskTargets, skyPhase, type DeskInput } from './deskModel';

const NOW = new Date('2026-12-15T10:00:00');

const pr = (over: Partial<DeskPr> = {}): DeskPr => ({
  kind: 'ci-passing', repo: 'demo/relay', number: 1, url: 'https://github.com/demo/relay/pull/1', title: 'Una PR', author: 'ana',
  headOid: 'abc', failingChecks: [], headRefName: 'b', crossRepository: false, review: null, ...over,
});
const prState = (prs: DeskPr[], error: string | null = null): PrDeskState => ({ prs, error, checkedAt: null });
const session = (id: string, over: Partial<SessionSummary> = {}) =>
  ({ id, filePath: `/p/${id}.jsonl`, cwd: '/x/y', title: `Sesión ${id}`, branch: null, lastActivity: '2026-12-14T00:00:00Z', continuedIn: null, plan: null, ask: null, fromDesktop: false, ...over }) as SessionSummary;
const meetings = (over: Partial<MeetingsState> = {}): MeetingsState => ({ access: 'granted', next: null, leadMinutes: 5, error: null, ...over });
const meeting = (startIso: string, endIso: string) => ({ id: 'm', title: 'Daily', start: startIso, end: endIso, link: null });
const input = (over: Partial<DeskInput> = {}): DeskInput => ({
  meetings: null, prs: null, approvals: [], sessions: [], agents: [], waits: [], focusedId: null, activityOf: () => null, disk: null, now: NOW, ...over,
});
const agentIn = (id: string, state: AgentState, updatedAt = '2026-12-09T09:00:00.000Z') =>
  agentFixture({ id, key: `FCT-${id}`, sessionId: `s-${id}`, state, updatedAt });

describe('deskModel agents', () => {
  it('maps each state to its glow and leaves retired agents out', () => {
    const cases: [AgentState, string][] = [
      ['starting', 'working'], ['working', 'working'], ['needs-you', 'waits'], ['stuck', 'waits'],
      ['interrupted', 'waits'], ['done', 'done'], ['merged', 'done'],
    ];
    const agents = (list: AgentState[]) => deskModel(input({ agents: list.map((s) => agentIn(s, s)) })).mechs.shown;
    for (const [s, glow] of cases) expect(agents([s])[0]?.glow).toBe(glow);
    expect(agents(['retired', 'working']).map((m) => m.id)).toEqual(['working']);
    expect(agents(['working'])[0]?.label).toBe('FCT-working: Trabajando');
  });

  it('flags a red CI on the agent PR and follows the focused agent', () => {
    const red = pr({ kind: 'ci-failed', url: 'https://github.com/demo/relay/pull/7' });
    const agent = agentFixture({ id: 'a', pr: { repo: red.repo, number: red.number, url: red.url } });
    const other = agentFixture({ id: 'b', sessionId: 's2' });
    const { mechs } = deskModel(input({ agents: [agent, other], prs: prState([red]), focusedId: 'b' }));
    const by = (id: string) => mechs.shown.find((m) => m.id === id)!;
    expect([by('a').ciRed, by('b').ciRed]).toEqual([true, false]);
    expect([by('a').focused, by('b').focused]).toEqual([false, true]);
  });

  it('shows waiting agents first, then working, and counts the overflow', () => {
    const agents = [
      ...['w1', 'w2', 'w3'].map((id) => agentIn(id, 'working', '2026-12-09T12:00:00.000Z')),
      ...['n1', 'n2'].map((id) => agentIn(id, 'needs-you')),
      agentIn('s1', 'stuck'),
      ...['d1', 'd2', 'd3'].map((id) => agentIn(id, 'done', '2026-12-09T15:00:00.000Z')),
    ];
    const { mechs } = deskModel(input({ agents }));
    expect(mechs.shown.map((m) => m.glow)).toEqual(['waits', 'waits', 'waits', 'working', 'working', 'working']);
    expect(mechs.more).toBe(3);
  });

  it('breaks ties by most recent update', () => {
    const agents = [agentIn('old', 'working', '2026-12-09T09:00:00.000Z'), agentIn('new', 'working', '2026-12-09T11:00:00.000Z')];
    expect(deskModel(input({ agents })).mechs.shown.map((m) => m.id)).toEqual(['new', 'old']);
  });
});

describe('deskModel prs', () => {
  it('maps each PR kind to its glow with the repo, number and title as label', () => {
    const prs = [
      pr({ kind: 'ci-failed', number: 1 }), pr({ kind: 'ci-running', number: 2 }),
      pr({ kind: 'ci-passing', number: 3 }), pr({ kind: 'review-requested', number: 4 }),
    ];
    const { shown } = deskModel(input({ prs: prState(prs) })).prs;
    expect(shown.map((p) => p.glow)).toEqual(['failed', 'running', 'review', 'done']);
    expect(shown[0]).toMatchObject({ ciRed: true, label: 'demo/relay #1: Una PR' });
    expect(shown.filter((p) => p.ciRed)).toHaveLength(1);
  });

  it('keeps input order on ties and takes the most urgent shown glow', () => {
    const prs = [pr({ number: 1 }), pr({ number: 2 }), pr({ kind: 'review-requested', number: 3 })];
    const model = deskModel(input({ prs: prState(prs) })).prs;
    expect(model.shown.map((p) => p.id)).toEqual([prs[2]!.url, prs[0]!.url, prs[1]!.url]);
    expect(model.glow).toBe('review');
  });

  it('is idle with no PRs and warning on an error', () => {
    expect(deskModel(input()).prs.glow).toBe('idle');
    expect(deskModel(input({ prs: prState([pr()]) })).prs.label).toBe('PRs: 1');
    expect(deskModel(input({ prs: prState([pr()], 'sin red') })).prs).toMatchObject({ glow: 'warning', label: 'PRs: error al leer' });
  });

  it("gives running CI its own glow, apart from a working agent's", () => {
    const model = deskModel(input({ agents: [agentIn('a', 'working')], prs: prState([pr({ kind: 'ci-running' })]) }));
    expect(model.prs.glow).toBe('running');
    expect(model.mechs.shown[0]?.glow).toBe('working');
  });

  it('names the rack by how many PRs it holds and how many are in each state that is not green', () => {
    const label = (...kinds: DeskPr['kind'][]) => deskModel(input({ prs: prState(kinds.map((kind, number) => pr({ kind, number }))) })).prs.label;
    expect(label()).toBe('PRs: 0');
    expect(label('ci-passing', 'ci-passing', 'ci-failed')).toBe('PRs: 3, 1 con CI rojo');
    expect(label('ci-running', 'ci-running')).toBe('PRs: 2, 2 con CI en curso');
    expect(label('review-requested')).toBe('PRs: 1, 1 con revisión pedida');
    expect(label('review-requested', 'ci-running', 'ci-failed', 'ci-failed', 'ci-passing')).toBe('PRs: 5, 2 con CI rojo, 1 con CI en curso, 1 con revisión pedida');
  });

  it('writes the number and the title on each folder, and never the repo, also with PRs from several repos', () => {
    const prs = [
      pr({ repo: 'acme/storefront-web', number: 4101, title: 'Fix flaky login' }),
      pr({ repo: 'acme/storefront-web', number: 4102, title: 'Cache the totals' }),
      pr({ repo: 'acme/design-system', number: 12, title: 'Tidy the footer' }),
    ];
    expect(deskModel(input({ prs: prState(prs) })).prs.shown.map((p) => p.short)).toEqual(['#4101 Fix flaky login', '#4102 Cache the totals', '#12 Tidy the footer']);
  });

  it('counts every PR in the name, also those that do not fit on the rack', () => {
    const prs = Array.from({ length: CAPACITY.prs + 2 }, (_, number) => pr({ kind: 'ci-failed', number }));
    expect(deskModel(input({ prs: prState(prs) })).prs.label).toBe(`PRs: ${CAPACITY.prs + 2}, ${CAPACITY.prs + 2} con CI rojo`);
  });
});

describe('deskModel sessions', () => {
  it('shows 6 of 12 and keeps a needs-you session even when it is the oldest', () => {
    const sessions = Array.from({ length: 12 }, (_, i) =>
      session(`s${i}`, { lastActivity: `2026-12-${String(10 + i).padStart(2, '0')}T09:00:00Z` }));
    const activityOf = (id: string) => (id === 's0' ? ('needs-you' as const) : null);
    const model = deskModel(input({ sessions, activityOf })).sessions;
    expect(model.shown).toHaveLength(CAPACITY.sessions);
    expect(model.more).toBe(6);
    expect(model.shown[0]).toMatchObject({ id: 's0', glow: 'waits', label: 'Sesión s0: Te espera' });
  });

  it('maps session activity to glow and labels', () => {
    const sessions = [session('a'), session('b'), session('c'), session('d')];
    const acts = { a: 'failed', b: 'working', c: 'open' } as const;
    const { shown } = deskModel(input({ sessions, activityOf: (id) => acts[id as 'a'] ?? null })).sessions;
    const by = (id: string) => shown.find((s) => s.id === id)!;
    expect([by('a').glow, by('b').glow, by('c').glow, by('d').glow]).toEqual(['failed', 'working', 'idle', 'idle']);
    expect(by('d').label).toBe('Sesión d');
    expect(by('c').label).toMatch(/^Sesión c: /);
  });

  it('a session with an ask that a live idle process holds glows waits and goes first', () => {
    const sessions = [session('a', { lastActivity: '2026-12-15T09:00:00Z' }), session('b', { ask: '¿Sigo?' })];
    const { shown } = deskModel(input({ sessions, activityOf: () => 'open' })).sessions;
    expect(shown[0]).toMatchObject({ id: 'b', glow: 'waits', label: 'Sesión b: Te espera' });
    expect(shown[1]).toMatchObject({ id: 'a', glow: 'idle' });
  });

  it('monitor label carries the step', () => {
    const plan = (done: number) => ({ done, total: 5, current: 'X' });
    const labels = (s: SessionSummary, act: 'working' | null) => deskModel(input({ sessions: [s], activityOf: () => act })).sessions.shown[0]!.label;
    expect(labels(session('a', { plan: plan(2) }), 'working')).toBe('Sesión a: Trabajando, paso 3 de 5');
    expect(labels(session('a', { plan: plan(5) }), 'working')).toBe('Sesión a: Trabajando, plan terminado');
    expect(labels(session('a', { plan: plan(2) }), null)).toBe('Sesión a: paso 3 de 5');
  });

  it('monitor label says the last step done when none is in progress', () => {
    const s = session('a', { plan: { done: 1, total: 3, current: null } });
    expect(deskModel(input({ sessions: [s] })).sessions.shown[0]!.label).toBe('Sesión a: paso 1 de 3');
  });

  it('keeps the board order: a working session goes before a failed one', () => {
    const sessions = [session('f', { lastActivity: '2026-12-15T09:00:00Z' }), session('w')];
    const acts = { f: 'failed', w: 'working' } as const;
    const { shown } = deskModel(input({ sessions, activityOf: (id) => acts[id as 'f'] })).sessions;
    expect(shown.map((s) => s.id)).toEqual(['w', 'f']);
  });

  it('monitor short is the ticket key', () => {
    const { shown } = deskModel(input({ sessions: [session('a', { title: 'FCT-71599 review' }), session('b')] })).sessions;
    expect(shown.map((s) => s.short)).toEqual(['FCT-71599', 'Sesión b']);
  });

  it('sessions older than 7 days are left off the desk', () => {
    const sessions = [session('old', { lastActivity: '2026-12-01T09:00:00Z' }), session('new')];
    const model = deskModel(input({ sessions })).sessions;
    expect(model.shown.map((s) => s.id)).toEqual(['new']);
    expect(model.more).toBe(0);
  });
});

describe('deskModel calendar', () => {
  it('warns without access', () => {
    const c = deskModel(input({ meetings: meetings({ access: 'denied' }) })).calendar;
    expect(c).toMatchObject({ glow: 'warning', label: 'Calendario: sin acceso' });
  });
  it('is idle while loading or empty', () => {
    expect(deskModel(input()).calendar).toMatchObject({ glow: 'idle', label: 'Calendario: sin reuniones próximas', title: null });
    expect(deskModel(input({ meetings: meetings() })).calendar.glow).toBe('idle');
  });
  it('is live during a meeting and waits when it is about to start', () => {
    const live = deskModel(input({ meetings: meetings({ next: meeting('2026-12-15T09:30:00', '2026-12-15T10:30:00') }) })).calendar;
    expect(live).toMatchObject({ glow: 'working', live: true, title: 'Daily' });
    const soon = deskModel(input({ meetings: meetings({ next: meeting('2026-12-15T10:03:00', '2026-12-15T10:30:00') }) })).calendar;
    expect(soon).toMatchObject({ glow: 'waits', live: false });
    expect(soon.label).toMatch(/^Calendario: Daily a las \d{2}:\d{2}$/);
  });
  it('warns on a calendar error', () => {
    expect(deskModel(input({ meetings: meetings({ error: 'boom' }) })).calendar).toMatchObject({ glow: 'warning', label: 'Calendario: error al leer' });
  });
});

describe('deskModel inbox', () => {
  const wait = (id: string): AgentWait => ({ kind: 'approval', agentId: 'a', approval: { ...approvalFixture, id } });
  const approval = (id: string): PendingApproval => ({ ...approvalFixture, id });

  it('counts agent waits plus session approvals that are not already a wait', () => {
    const m = deskModel(input({ waits: [wait('p1')], approvals: [approval('p1'), approval('p2')] })).inbox;
    expect(m).toMatchObject({ count: 2, notes: 2, label: 'Bandeja: 2 pendientes' });
  });
  it('words one and none, and caps the notes', () => {
    expect(deskModel(input()).inbox).toMatchObject({ count: 0, label: 'Bandeja: nada pendiente' });
    expect(deskModel(input({ approvals: [approval('p2')] })).inbox.label).toBe('Bandeja: 1 pendiente');
    const many = Array.from({ length: 9 }, (_, i) => approval(`x${i}`));
    expect(deskModel(input({ approvals: many })).inbox).toMatchObject({ count: 9, notes: CAPACITY.notes });
  });
});

const GB = 1024 ** 3;

describe('deskModel bin', () => {
  it('the bin glows amber when the disk is low', () => {
    const bin = (disk: DeskInput['disk']) => deskModel(input({ disk })).bin;
    expect(bin({ low: true, freeBytes: 12.3 * GB })).toEqual({ glow: 'waits', label: 'Liberar espacio: 12,3 GB libres, poco espacio' });
    expect(bin({ low: false, freeBytes: 80 * GB })).toEqual({ glow: 'idle', label: 'Liberar espacio: 80,0 GB libres' });
    expect(bin(null)).toEqual({ glow: 'idle', label: 'Liberar espacio' });
  });
});

describe('skyPhase', () => {
  it.each([
    ['07:59', 'dusk'], ['08:00', 'day'], ['18:59', 'day'], ['19:00', 'dusk'], ['20:59', 'dusk'], ['21:00', 'night'],
    ['05:59', 'night'], ['06:00', 'dusk'],
  ])('%s is %s', (time, phase) => {
    expect(skyPhase(new Date(`2026-12-15T${time}:00`))).toBe(phase);
  });
});

describe('deskTargets', () => {
  it('lists every object in reading order, with the more-targets only on overflow', () => {
    const few = deskModel(input({ agents: [agentIn('a', 'working')], sessions: [session('s1')], prs: prState([pr()]) }));
    expect(deskTargets(few).map((t) => t.key)).toEqual(['calendar', 'prs', 'mech:a', 'dock', 'session:s1', 'inbox', 'bin']);

    const many = deskModel(input({
      agents: Array.from({ length: 7 }, (_, i) => agentIn(`a${i}`, 'working')),
      sessions: Array.from({ length: 7 }, (_, i) => session(`s${i}`)),
    }));
    const keys = deskTargets(many).map((t) => t.key);
    expect(keys).toContain('mechs-more');
    expect(keys.indexOf('mechs-more')).toBeLessThan(keys.indexOf('dock'));
    expect(keys.indexOf('sessions-more')).toBeGreaterThan(keys.indexOf('session:' + many.sessions.shown[5]!.id));
    expect(keys.slice(-2)).toEqual(['inbox', 'bin']);
  });

  it('targets agents, sessions and panels with their labels', () => {
    const model = deskModel(input({ agents: Array.from({ length: 7 }, (_, i) => agentIn(`a${i}`, 'working')) }));
    const by = Object.fromEntries(deskTargets(model).map((t) => [t.key, t]));
    expect(by['mechs-more']).toMatchObject({ label: '1 agentes más', target: { kind: 'panel', panel: 'agents' } });
    expect(by['dock']).toMatchObject({ label: 'Lanzar agente', target: { kind: 'panel', panel: 'launch' } });
    expect(by['calendar']!.target).toEqual({ kind: 'panel', panel: 'calendar' });
    expect(by['prs']!.target).toEqual({ kind: 'panel', panel: 'prs' });
    expect(by['inbox']!.target).toEqual({ kind: 'panel', panel: 'inbox' });
    expect(by['mech:a0']!.target).toEqual({ kind: 'agent', id: 'a0' });
  });

  it('targets the cleanup with the bin\'s label', () => {
    const model = deskModel(input({ disk: { low: true, freeBytes: 12.3 * GB } }));
    expect(deskTargets(model)).toContainEqual({ key: 'bin', label: 'Liberar espacio: 12,3 GB libres, poco espacio', target: { kind: 'cleanup' } });
  });
});

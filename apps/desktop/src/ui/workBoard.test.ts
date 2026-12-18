import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@relay/shared';
import { agentFixture, approvalFixture } from './agentFixtures';
import { BOARD_DAYS, boardState, claudeLink, sessionActivity, stepLine, ticketKey, workBoard } from './workBoard';

const run = (over = {}) => ({ states: {}, external: {}, approvals: [], questions: [], ...over });

describe('sessionActivity', () => {
  it('is working while Relay runs a turn or another Claude process is busy with it', () => {
    expect(sessionActivity('s1', run({ states: { s1: { state: 'running', error: null } } }))).toBe('working');
    expect(sessionActivity('s1', run({ external: { s1: 'busy' } }))).toBe('working');
  });

  it('needs you while a permission is pending, which wins over running', () => {
    expect(sessionActivity('s1', run({ states: { s1: { state: 'waiting-approval', error: null } } }))).toBe('needs-you');
    expect(sessionActivity('s1', run({ external: { s1: 'busy' }, approvals: [approvalFixture] }))).toBe('needs-you');
  });

  it('needs you while a question waits on your answer, even with the turn running', () => {
    const question = { id: 'q1', sessionId: 's1', questions: [], createdAt: '2026-12-11T00:00:00.000Z' };
    expect(sessionActivity('s1', run({ states: { s1: { state: 'running', error: null } }, questions: [question] }))).toBe('needs-you');
  });

  it('needs you while another Claude process waits on you', () => {
    expect(sessionActivity('s1', run({ external: { s1: 'waiting' } }))).toBe('needs-you');
  });

  it('has failed when its last turn here ended in an error', () => {
    expect(sessionActivity('s1', run({ states: { s1: { state: 'error', error: 'boom' } } }))).toBe('failed');
  });

  it('is open when another process holds it idle, and nothing when no one has it', () => {
    expect(sessionActivity('s1', run({ external: { s1: 'idle' } }))).toBe('open');
    expect(sessionActivity('s1', run({ states: { s1: { state: 'idle', error: null } } }))).toBeNull();
  });
});

const sess = (id: string, over: Partial<SessionSummary> = {}) =>
  ({ id, filePath: `/p/${id}.jsonl`, cwd: '/x/y', title: `Sesión ${id}`, branch: null, lastActivity: '2026-12-15T09:00:00Z', continuedIn: null, plan: null, ask: null, fromDesktop: false, ...over }) as SessionSummary;

describe('boardState', () => {
  it('turns an idle open session that asks you something into needs-you', () => {
    expect(boardState(sess('a', { ask: 'Q?' }), 'open')).toBe('needs-you');
    expect(boardState(sess('a', { ask: 'Q?' }), null)).toBeNull();
    expect(boardState(sess('a', { ask: 'Q?' }), 'working')).toBe('working');
    expect(boardState(sess('a'), 'failed')).toBe('failed');
    expect(boardState(sess('a'), 'needs-you')).toBe('needs-you');
  });
});

describe('ticketKey', () => {
  it('takes the first key from the title, else from the branch', () => {
    expect(ticketKey('FCT-71599 review', null)).toBe('FCT-71599');
    expect(ticketKey('Free up space', 'claude/FCT-76460-budgets')).toBe('FCT-76460');
    expect(ticketKey('Work items Phase 1', 'main')).toBeNull();
  });
});

describe('stepLine', () => {
  it('says which step the plan is on', () => {
    expect(stepLine({ done: 2, total: 5, current: 'Trace' })).toBe('Paso 3 de 5 · Trace');
    expect(stepLine({ done: 5, total: 5, current: null })).toBe('Plan terminado');
    expect(stepLine({ done: 1, total: 3, current: null })).toBe('Paso 1 de 3');
    expect(stepLine(null)).toBeNull();
  });
});

describe('claudeLink', () => {
  const id = '08b764a5-5fd3-4010-a5c1-ccbe504b275a';
  it('links only desktop sessions with a uuid id', () => {
    expect(claudeLink(sess(id, { fromDesktop: true }))).toBe(`claude://claude.ai/epitaxy/local_${id}`);
    expect(claudeLink(sess(id))).toBeNull();
    expect(claudeLink(sess('../x', { fromDesktop: true }))).toBeNull();
  });

  it('takes the id from the transcript file name', () => {
    const other = '1c0e2b7e-9d4a-4f51-8a3b-2f6d0c9e7a11';
    expect(claudeLink(sess(other, { filePath: `/p/${id}.jsonl`, fromDesktop: true }))).toBe(`claude://claude.ai/epitaxy/local_${id}`);
    expect(claudeLink(sess(id, { filePath: '/p/notes.jsonl', fromDesktop: true }))).toBeNull();
  });
});

describe('workBoard', () => {
  const now = new Date('2026-12-15T10:00:00Z');
  const acts = { b: 'open', c: 'working', d: 'failed', a: 'open' } as const;
  const activityOf = (id: string) => acts[id as 'a'] ?? null;

  it('orders needs-you, working, failed, open, then the rest', () => {
    const sessions = [
      sess('a', { lastActivity: '2026-12-15T09:00:00Z' }),
      sess('b', { lastActivity: '2026-12-14T09:00:00Z', ask: 'Q?' }),
      sess('c', { lastActivity: '2026-12-13T09:00:00Z' }),
      sess('d', { lastActivity: '2026-12-12T09:00:00Z' }),
      sess('e', { lastActivity: '2026-12-11T09:00:00Z' }),
    ];
    expect(workBoard(sessions, [], activityOf, now).map((r) => r.session.id)).toEqual(['b', 'c', 'd', 'a', 'e']);
  });

  it('keeps the newest first within a state', () => {
    const sessions = [sess('x', { lastActivity: '2026-12-10T09:00:00Z' }), sess('y', { lastActivity: '2026-12-14T09:00:00Z' })];
    expect(workBoard(sessions, [], () => null, now).map((r) => r.session.id)).toEqual(['y', 'x']);
  });

  it('drops sessions older than the window and leaves agents out', () => {
    const edge = new Date(now.getTime() - BOARD_DAYS * 86_400_000).toISOString();
    const sessions = [sess('in', { lastActivity: edge }), sess('out', { lastActivity: '2026-12-08T09:59:59Z' }), sess('ag')];
    const agents = [agentFixture({ sessionId: 'ag' })];
    expect(workBoard(sessions, agents, () => null, now).map((r) => r.session.id)).toEqual(['in']);
  });

  it('derives the ticket, step and link of each row', () => {
    const id = '08b764a5-5fd3-4010-a5c1-ccbe504b275a';
    const [row] = workBoard([sess(id, { title: 'FCT-1 fix', plan: { done: 0, total: 2, current: 'A' }, fromDesktop: true })], [], () => null, now);
    expect(row).toMatchObject({ ticket: 'FCT-1', step: 'Paso 1 de 2 · A', claudeLink: `claude://claude.ai/epitaxy/local_${id}` });
  });
});

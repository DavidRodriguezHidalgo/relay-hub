import { describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Agent, AgentWait, PendingQuestion } from '@relay/shared';
import { AgentDesk } from '../../src/agents/agent-desk';
import { SessionStore } from '../../src/store/session-store';

const clock = () => {
  let t = Date.parse('2026-12-09T10:00:00.000Z');
  return () => new Date((t += 1000));
};
const issue = (key = 'FCT-1') => ({ key, title: 'Fix it', task: { kind: 'issue' } as const });
const question = (id: string): PendingQuestion => ({ id, sessionId: 's1', questions: [], createdAt: '2026-12-09T10:00:00.000Z' });
const wait = (id: string, agentId = 'a'): AgentWait => ({ kind: 'question', agentId, question: question(id) });

describe('AgentDesk', () => {
  it('creates a starting agent with empty fields', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const a = desk.create(issue(), 'be quick', 'fct-1');
    expect(a).toMatchObject({
      key: 'FCT-1', title: 'Fix it', task: { kind: 'issue' }, note: 'be quick', branch: 'fct-1', state: 'starting',
      sessionId: null, cwd: null, summary: null, pr: null, failure: null,
    });
    expect(a.createdAt).toBe(a.updatedAt);
    expect(desk.get(a.id)).toEqual(a);
  });

  it('refuses a second active agent for the same issue, but allows one after retiring', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const a = desk.create(issue(), null, 'b');
    expect(() => desk.create(issue(), null, 'b')).toThrow('FCT-1 ya tiene un agente');
    expect(desk.activeFor('FCT-1')?.id).toBe(a.id);
    desk.update(a.id, { state: 'retired' });
    expect(desk.activeFor('FCT-1')).toBeNull();
    expect(() => desk.create(issue(), null, 'b')).not.toThrow();
  });

  it('lets two briefs share a key', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const brief = { key: 'Encargo', title: 'x', task: { kind: 'brief', text: 'x' } } as const;
    desk.create(brief, null, 'b1');
    expect(() => desk.create(brief, null, 'b2')).not.toThrow();
    expect(desk.list()).toHaveLength(2);
  });

  it('refuses a second active agent for the same pr', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const pr = { key: 'o/r#1', title: 'x', task: { kind: 'pr', repo: 'o/r', number: 1, headRefName: 'h' } } as const;
    desk.create(pr, null, 'b');
    expect(() => desk.create(pr, null, 'b')).toThrow('o/r#1 ya tiene un agente');
  });

  it('still counts a merged agent as active', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const a = desk.create(issue(), null, 'b');
    desk.update(a.id, { state: 'merged' });
    expect(() => desk.create(issue(), null, 'b')).toThrow('FCT-1 ya tiene un agente');
  });

  it('update bumps updatedAt and finds agents by session', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const a = desk.create(issue(), null, 'b');
    const u = desk.update(a.id, { state: 'working', sessionId: 's1' });
    expect(u.updatedAt > a.updatedAt).toBe(true);
    expect(u.createdAt).toBe(a.createdAt);
    expect(desk.bySession('s1')?.id).toBe(a.id);
    expect(desk.bySession('nope')).toBeNull();
    expect(() => desk.update('nope', {})).toThrow();
  });

  it('lists oldest first', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const a = desk.create(issue('FCT-1'), null, 'b');
    const b = desk.create(issue('FCT-2'), null, 'b');
    expect(desk.list().map((x) => x.id)).toEqual([a.id, b.id]);
  });

  it('marks working and waiting agents interrupted on start, leaving done and stuck alone', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const states = ['starting', 'working', 'needs-you', 'done', 'stuck'] as const;
    const ids = states.map((s, i) => {
      const a = desk.create(issue(`FCT-${i}`), null, 'b');
      desk.update(a.id, { state: s });
      return a.id;
    });
    desk.interruptAll();
    expect(ids.map((id) => desk.get(id)?.state)).toEqual(['interrupted', 'interrupted', 'interrupted', 'done', 'stuck']);
  });

  it('keeps agents and their waits across a reopened store', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'desk-')), 's.db');
    const first = new SessionStore(path);
    const d1 = new AgentDesk(first, clock());
    const a: Agent = d1.create(issue(), null, 'b');
    d1.addWait(wait('q1', a.id));
    first.close();

    const second = new SessionStore(path);
    const d2 = new AgentDesk(second, clock());
    expect(d2.list()).toEqual([a]);
    expect(d2.waits()).toEqual([wait('q1', a.id)]);
    d2.removeWait('q1');
    expect(d2.waits()).toEqual([]);
    second.close();
    const third = new SessionStore(path);
    expect(new AgentDesk(third, clock()).waits()).toEqual([]);
  });

  it('keys waits by the question or approval id', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    desk.addWait(wait('q1'));
    desk.addWait(wait('q1'));
    expect(desk.waits()).toHaveLength(1);
  });

  it('emits changed with the full list on create and update', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const seen: Agent[][] = [];
    desk.on('changed', (l) => seen.push(l));
    const a = desk.create(issue(), null, 'b');
    desk.update(a.id, { state: 'working' });
    expect(seen.map((l) => l.map((x) => x.state))).toEqual([['starting'], ['working']]);
  });

  it('emits changed when a wait is removed, so a listener sees the waits that are left', () => {
    const desk = new AgentDesk(new SessionStore(':memory:'), clock());
    const a = desk.create(issue(), null, 'b');
    desk.addWait(wait('q1', a.id));
    let seen = 0;
    desk.on('changed', () => seen++);
    desk.removeWait('q1');
    expect(seen).toBe(1);
  });
});

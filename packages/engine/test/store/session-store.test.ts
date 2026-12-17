import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionSummary } from '@relay/shared';
import { SessionStore } from '../../src/store/session-store';

const summary = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1', filePath: '/p/s1.jsonl', cwd: '/repo', cwdExists: true, repo: 'repo', branch: 'main',
  title: 'T', lastActivity: '2026-09-20T10:00:00.000Z', messageCount: 3, prNumber: null, prUrl: null,
  continuedIn: null, context: null, isStale: false, plan: null, recap: null, ask: null, fromDesktop: false, ...over,
});

describe('SessionStore', () => {
  it('round-trips a session and reports the cached file signature', () => {
    const store = new SessionStore(':memory:');
    store.upsert({ summary: summary(), mtimeMs: 10, size: 100 });
    expect(store.get('/p/s1.jsonl')).toEqual({ summary: summary(), mtimeMs: 10, size: 100 });
    expect(store.get('/p/none.jsonl')).toBeNull();
  });

  it('upsert replaces by file path', () => {
    const store = new SessionStore(':memory:');
    store.upsert({ summary: summary({ title: 'old' }), mtimeMs: 1, size: 1 });
    store.upsert({ summary: summary({ title: 'new' }), mtimeMs: 2, size: 2 });
    expect(store.all()).toHaveLength(1);
    expect(store.get('/p/s1.jsonl')?.summary.title).toBe('new');
  });

  it('removes sessions whose file is gone', () => {
    const store = new SessionStore(':memory:');
    store.upsert({ summary: summary(), mtimeMs: 1, size: 1 });
    store.upsert({ summary: summary({ id: 's2', filePath: '/p/s2.jsonl' }), mtimeMs: 1, size: 1 });
    store.removeMissing(['/p/s2.jsonl']);
    expect(store.all().map((c) => c.summary.id)).toEqual(['s2']);
  });

  it('stores, overwrites and deletes metadata values', () => {
    const store = new SessionStore(':memory:');
    expect(store.getMeta('orchestrator.sessionId')).toBeNull();
    store.setMeta('orchestrator.sessionId', 'a');
    store.setMeta('orchestrator.sessionId', 'b');
    expect(store.getMeta('orchestrator.sessionId')).toBe('b');
    store.setMeta('orchestrator.sessionId', null);
    expect(store.getMeta('orchestrator.sessionId')).toBeNull();
  });

  it('keeps metadata across reopen of the same file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'relay-store-'));
    const path = join(dir, 'relay.db');
    const a = new SessionStore(path);
    a.setMeta('k', 'v');
    a.close();
    const b = new SessionStore(path);
    expect(b.getMeta('k')).toBe('v');
    b.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('remembers which kinds of call a session allows, without duplicating them', () => {
    const store = new SessionStore(':memory:');
    store.allowPattern('s1', 'Bash path /repo');
    store.allowPattern('s1', 'Bash path /repo');
    store.allowPattern('s2', 'Bash git push');
    expect(store.allowedPatterns()).toEqual([
      { sessionId: 's1', patternKey: 'Bash path /repo' },
      { sessionId: 's2', patternKey: 'Bash git push' },
    ]);
    store.close();
  });
});

describe('SessionStore agents', () => {
  const agent = { id: 'a1', key: 'FCT-1', createdAt: '2026-12-09T10:00:00.000Z' } as unknown as import('@relay/shared').Agent;

  it('round-trips agents oldest first and replaces by id', () => {
    const store = new SessionStore(':memory:');
    store.saveAgent({ ...agent, id: 'a2', createdAt: '2026-12-09T11:00:00.000Z' });
    store.saveAgent(agent);
    store.saveAgent({ ...agent, key: 'FCT-9' });
    expect(store.loadAgents().map((a) => [a.id, a.key])).toEqual([['a1', 'FCT-9'], ['a2', 'FCT-1']]);
  });

  it('reads an agent saved before tasks as an issue agent', () => {
    const store = new SessionStore(':memory:');
    const raw = { id: 'a1', issueKey: 'FCT-1', issueTitle: 'T', createdAt: '2026-12-09T10:00:00.000Z' };
    (store as unknown as { db: { prepare(sql: string): { run(...a: unknown[]): void } } }).db
      .prepare('insert into agents (id, agent) values (?, ?)')
      .run('a1', JSON.stringify(raw));
    const [loaded] = store.loadAgents();
    expect(loaded).toMatchObject({ key: 'FCT-1', title: 'T', task: { kind: 'issue' } });
    expect(loaded).not.toHaveProperty('issueKey');
    expect(loaded).not.toHaveProperty('issueTitle');
    store.close();
  });

  it('round-trips and deletes waits', () => {
    const store = new SessionStore(':memory:');
    const w: import('@relay/shared').AgentWait = {
      kind: 'question', agentId: 'a1', question: { id: 'q', sessionId: 's', questions: [], createdAt: 'x' },
    };
    store.saveWait('q', w);
    expect(store.loadWaits()).toEqual([w]);
    store.deleteWait('q');
    expect(store.loadWaits()).toEqual([]);
  });

  it('keeps agent messages', () => {
    const store = new SessionStore(':memory:');
    const m: import('@relay/shared').AgentMessage = {
      id: 'm1', agentId: 'a1', text: 'Usa el reloj', at: '2026-12-10T10:00:00.000Z', state: 'waiting', sendId: 's1',
    };
    store.saveAgentMessage(m);
    store.saveAgentMessage({ ...m, state: 'delivered' });
    expect(store.loadAgentMessages()).toEqual([{ ...m, state: 'delivered' }]);
    store.deleteAgentMessage(m.id);
    expect(store.loadAgentMessages()).toEqual([]);
  });
});

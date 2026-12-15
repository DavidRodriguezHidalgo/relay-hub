import { describe, expect, it } from 'vitest';
import type { Agent, AgentWait, PendingApproval, SessionSummary } from '@relay/shared';
import { mySessions, sessionApprovals } from './officeData';

const approval = (id: string) => ({ id }) as PendingApproval;
const session = (id: string, over: Partial<SessionSummary> = {}) =>
  ({ id, cwd: '/x/y', lastActivity: '2026-01-01T00:00:00Z', continuedIn: null, ...over }) as SessionSummary;

describe('sessionApprovals', () => {
  it('drops an approval an agent waits on and keeps the rest', () => {
    const waits = [{ kind: 'approval', agentId: 'a', approval: approval('a1') }] as AgentWait[];
    expect(sessionApprovals([approval('a1'), approval('a2')], waits).map((a) => a.id)).toEqual(['a2']);
  });
});

describe('mySessions', () => {
  it('leaves out agents, continued and dot-folder sessions, newest first', () => {
    const agents = [{ sessionId: 'agent' }] as Agent[];
    const sessions = [
      session('old', { lastActivity: '2026-01-01T00:00:00Z' }),
      session('agent'),
      session('continued', { continuedIn: 'new' }),
      session('mem', { cwd: '/x/.claude-mem/y' }),
      session('new', { lastActivity: '2026-02-01T00:00:00Z' }),
    ];
    expect(mySessions(sessions, agents).map((s) => s.id)).toEqual(['new', 'old']);
  });

  it('caps at 30', () => {
    const sessions = Array.from({ length: 40 }, (_, i) => session(`s${i}`));
    expect(mySessions(sessions, [])).toHaveLength(30);
  });
});

import { describe, expect, it } from 'vitest';
import type { PendingApproval, RunnerEvent } from '@relay/shared';
import { sessionNotification } from './session-notification';

const approval = (sessionId: string): RunnerEvent => ({
  type: 'approval',
  approval: { id: 'p1', sessionId, toolName: 'Bash', input: {}, summary: 'git push', reason: 'ask' as never, cwd: '/', createdAt: '' } as PendingApproval,
});
const error = (sessionId: string): RunnerEvent => ({ type: 'state', sessionId, state: 'error', error: 'boom' });
const agents = [{ sessionId: 's-agent' }];

describe('sessionNotification', () => {
  it('tells approvals and errors of a session that is not an agent', () => {
    expect(sessionNotification(approval('s1'), agents)).toEqual({ title: 'Relay Hub: hace falta tu permiso', body: 'git push' });
    expect(sessionNotification(error('s1'), agents)).toEqual({ title: 'Relay Hub: error en una sesión', body: 'boom' });
  });

  it('leaves approvals and errors of an agent to the agent notification', () => {
    expect(sessionNotification(approval('s-agent'), agents)).toBeNull();
    expect(sessionNotification(error('s-agent'), agents)).toBeNull();
  });

  it('ignores other events', () => {
    expect(sessionNotification({ type: 'state', sessionId: 's1', state: 'idle', error: null }, agents)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import type { PendingApproval, RunnerEvent } from '@relay/shared';
import { sessionNotification } from './session-notification';

const approval = (sessionId: string): RunnerEvent => ({
  type: 'approval',
  approval: { id: 'p1', sessionId, toolName: 'Bash', input: {}, summary: 'git push', reason: 'ask' as never, cwd: '/', createdAt: '' } as PendingApproval,
});
const error = (sessionId: string): RunnerEvent => ({ type: 'state', sessionId, state: 'error', error: 'boom' });
const agents = [{ sessionId: 's-agent' }];
const sessions = [{ id: 's1', title: 'Mi sesión' }];

describe('sessionNotification', () => {
  it('tells approvals and errors of a session that is not an agent', () => {
    expect(sessionNotification(approval('s1'), agents, sessions)).toEqual({ title: 'Relay Hub: approval needed', body: 'git push' });
    expect(sessionNotification(error('s1'), agents, sessions)).toEqual({ title: 'Relay Hub: session error', body: 'boom' });
  });

  it('leaves approvals and errors of an agent to the agent notification', () => {
    expect(sessionNotification(approval('s-agent'), agents, sessions)).toBeNull();
    expect(sessionNotification(error('s-agent'), agents, sessions)).toBeNull();
  });

  it('tells PR events with the session title, also for agents', () => {
    const pr = (sessionId: string): RunnerEvent =>
      ({ type: 'pr-event', sessionId, watchId: 'w', event: { summary: 'CI falló' } }) as RunnerEvent;
    expect(sessionNotification(pr('s1'), agents, sessions)).toEqual({ title: 'Relay Hub: CI falló', body: 'Mi sesión' });
    expect(sessionNotification(pr('s-agent'), agents, sessions)).toEqual({ title: 'Relay Hub: CI falló', body: 's-agent' });
  });

  it('ignores other events', () => {
    expect(sessionNotification({ type: 'state', sessionId: 's1', state: 'idle', error: null }, agents, sessions)).toBeNull();
  });
});

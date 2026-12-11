import { describe, expect, it } from 'vitest';
import { approvalFixture } from './agentFixtures';
import { sessionActivity } from './SessionList';

const run = (over = {}) => ({
  states: {},
  external: {},
  approvals: [],
  ...over,
});

describe('sessionActivity', () => {
  it('is working while Relay runs a turn or another Claude process is busy with it', () => {
    expect(sessionActivity('s1', run({ states: { s1: { state: 'running', error: null } } }))).toBe('working');
    expect(sessionActivity('s1', run({ external: { s1: 'busy' } }))).toBe('working');
  });

  it('needs you while a permission is pending, which wins over running', () => {
    expect(sessionActivity('s1', run({ states: { s1: { state: 'waiting-approval', error: null } } }))).toBe('needs-you');
    expect(sessionActivity('s1', run({ external: { s1: 'busy' }, approvals: [approvalFixture] }))).toBe('needs-you');
  });

  it('is open when another process holds it idle, and nothing when no one has it', () => {
    expect(sessionActivity('s1', run({ external: { s1: 'idle' } }))).toBe('open');
    expect(sessionActivity('s1', run({ states: { s1: { state: 'idle', error: null } } }))).toBeNull();
  });
});

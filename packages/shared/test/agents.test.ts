import { describe, expect, it } from 'vitest';
import type { Agent } from '../src/agents';
import { agentOnPr } from '../src/agents';

const agent = (patch: Partial<Agent>): Agent => ({
  id: 'a1', key: 'FCT-1', title: 'T', task: { kind: 'issue' }, note: null, sessionId: null, cwd: null, branch: 'b', state: 'working',
  summary: null, pr: null, failure: null, createdAt: '', updatedAt: '', ...patch,
});
const pr = { repo: 'Org/Repo', number: 7, url: 'u' };

describe('agentOnPr', () => {
  it('finds the agent whose PR it is, whatever its task, comparing repos case-insensitively', () => {
    const a = agent({ pr });
    expect(agentOnPr([agent({ id: 'x' }), a], 'org/repo', 7)).toBe(a);
  });

  it('ignores retired agents and other PR numbers', () => {
    expect(agentOnPr([agent({ pr, state: 'retired' }), agent({ pr: { ...pr, number: 8 } })], 'org/repo', 7)).toBeNull();
  });
});

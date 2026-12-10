import type { Agent, PendingApproval, PendingQuestion } from '@relay/shared';

/** An agent for tests; anything given replaces the default. */
export function agentFixture(over: Partial<Agent> = {}): Agent {
  return {
    id: 'ag1', key: 'FCT-1', title: 'Validar IBAN en proveedores', task: { kind: 'issue' }, note: null, sessionId: 's1', cwd: '/code/wt/fct-1',
    branch: 'fct-1-ag1', state: 'working', summary: null, pr: null, failure: null,
    createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:00:00.000Z', ...over,
  };
}

export const questionFixture: PendingQuestion = {
  id: 'q1', sessionId: 's1', createdAt: '2026-12-09T09:00:00.000Z',
  questions: [{ question: '¿A o B?', header: 'Elige', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }],
};

export const approvalFixture: PendingApproval = {
  id: 'p1', sessionId: 's1', toolName: 'Bash', input: { command: 'git push -f' }, summary: 'git push -f', reason: 'destructive-git',
  cwd: '/code/wt/fct-1', createdAt: '2026-12-09T09:00:00.000Z',
};

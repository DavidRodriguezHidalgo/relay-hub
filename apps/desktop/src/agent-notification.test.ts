import { describe, expect, it } from 'vitest';
import type { Agent, AgentWait } from '@relay/shared';
import type { AgentEvent } from '@relay/engine';
import { agentNotification } from './agent-notification';

const agent = (patch: Partial<Agent> = {}): Agent => ({
  id: 'a1', key: 'FCT-1', title: 'Fix it', task: { kind: 'issue' }, note: null, sessionId: 's1', cwd: null, branch: 'b', state: 'working',
  summary: null, pr: null, failure: null, createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z', ...patch,
});
const event = (kind: AgentEvent['kind'], patch: Partial<Agent> = {}, question: string | null = null): AgentEvent => ({ kind, agent: agent(patch), question });
const question = (text: string): AgentWait => ({
  kind: 'question', agentId: 'a1',
  question: { id: 'q1', sessionId: 's1', createdAt: '', questions: [{ question: text, header: 'h', options: [], multiSelect: false }] },
});
const approval = (summary: string, agentId = 'a1'): AgentWait => ({
  kind: 'approval', agentId,
  approval: { id: 'p1', sessionId: 's1', toolName: 'Bash', input: {}, summary, reason: 'ask' as never, cwd: '/', createdAt: '' },
});

describe('agentNotification', () => {
  it('says what a waiting agent asks', () => {
    expect(agentNotification(event('needs-you'), [question('¿Qué rama uso?')])).toEqual({ title: 'FCT-1 te necesita', body: '¿Qué rama uso?' });
  });

  it('says the question of a closed turn instead of the summary', () => {
    expect(agentNotification(event('needs-you', { summary: 'Hecho' }, '¿Abro el PR?'), []).body).toBe('¿Abro el PR?');
  });

  it('says which permission a waiting agent wants', () => {
    expect(agentNotification(event('needs-you'), [approval('git push')]).body).toBe('git push');
  });

  it('ignores the waits of other agents and falls back to the last message', () => {
    const e = event('needs-you', { summary: 'He terminado, ¿lo abro?' });
    expect(agentNotification(e, [approval('git push', 'other')]).body).toBe('He terminado, ¿lo abro?');
  });

  it('shortens a long body to 120 characters ending in an ellipsis', () => {
    const body = agentNotification(event('needs-you', { summary: 'x'.repeat(300) }), []).body;
    expect(body).toHaveLength(120);
    expect(body.endsWith('…')).toBe(true);
  });

  it('announces a finished agent with its summary', () => {
    expect(agentNotification(event('done', { summary: 'PR abierto' }), [])).toEqual({ title: 'FCT-1 ha terminado', body: 'PR abierto' });
  });

  it('announces a stuck agent with the failure', () => {
    const failure = { kind: 'crash' as const, message: 'Se cayó', at: '' };
    expect(agentNotification(event('stuck', { failure }), [])).toEqual({ title: 'FCT-1 se ha atascado', body: 'Se cayó' });
  });

  it('names a brief agent by its title', () => {
    const e = event('needs-you', { key: 'Encargo', title: 'Mira el error de Sentry', task: { kind: 'brief', text: 'Mira el error de Sentry' } });
    expect(agentNotification(e, []).title).toBe('Mira el error de Sentry te necesita');
  });
});

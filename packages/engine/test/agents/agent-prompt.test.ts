import { describe, expect, it } from 'vitest';
import { agentBranch, agentPrompt } from '../../src/agents/agent-prompt';

const issue = { key: 'FCT-12', summary: 'Arreglar el PO', status: 'To Do', url: 'u', description: 'El PO falla al guardar.' };

describe('agentPrompt', () => {
  it('gives the issue and asks for a commit, a push and a draft PR titled with the key', () => {
    const p = agentPrompt(issue, null);
    for (const s of ['FCT-12', 'Arreglar el PO', 'El PO falla al guardar.', 'commit', 'git push', 'gh pr create --draft', 'AskUserQuestion']) {
      expect(p).toContain(s);
    }
  });

  it('includes the note only when there is one', () => {
    expect(agentPrompt(issue, 'solo backend')).toContain('solo backend');
    expect(agentPrompt(issue, null)).not.toContain('Instrucciones');
  });
});

describe('agentBranch', () => {
  it('names the branch after the key and the agent', () => {
    expect(agentBranch('FCT-12', 'abcdef123456')).toBe('agent/fct-12-abcdef');
  });
});

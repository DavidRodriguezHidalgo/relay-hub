import { describe, expect, it } from 'vitest';
import { agentBranch, agentPrompt, briefPrompt, prFixPrompt } from '../../src/agents/agent-prompt';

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

describe('prFixPrompt', () => {
  const p = prFixPrompt({ repo: 'org/repo', number: 7, title: 'Export CSV', headRefName: 'feat/x', failingChecks: ['lint', 'test (node 20)'] });

  it('gives the PR, its branch and its failing checks', () => {
    for (const s of ['org/repo#7', 'Export CSV', 'feat/x', 'lint', 'test (node 20)']) expect(p).toContain(s);
  });

  it('asks to read the logs, push to the PR branch without force, and stop after 3 rounds', () => {
    for (const s of ['--log-failed', 'gh pr checks', 'git push origin HEAD:feat/x', 'gh pr checks --watch', 'git pull --rebase', '3', 'AskUserQuestion']) {
      expect(p).toContain(s);
    }
    expect(p).toMatch(/[Nn]unca[^\n]*--force/);
  });
});

describe('briefPrompt', () => {
  it('gives the brief and asks for a report, not commits', () => {
    const p = briefPrompt('Mira este error de Sentry');
    for (const s of ['Mira este error de Sentry', 'informe', 'AskUserQuestion']) expect(p).toContain(s);
    expect(p).toMatch(/[Nn]o hagas commits/);
  });

  it('says what to do once asked for the fix: commit, push its branch and open a draft PR', () => {
    expect(briefPrompt('x')).toMatch(/Cuando te pida el arreglo.*commit.*empuja tu rama.*`gh pr create --draft`/s);
  });
});

describe('agentBranch', () => {
  it('names the branch after the key and the agent', () => {
    expect(agentBranch('FCT-12', 'abcdef123456')).toBe('agent/fct-12-abcdef');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentSeat } from './AgentSeat';
import { agentFixture } from './agentFixtures';

const api = () => ({
  resumeAgent: vi.fn().mockResolvedValue(undefined),
  feedback: vi.fn().mockResolvedValue(undefined),
  retireAgent: vi.fn().mockResolvedValue(undefined),
  deleteAgentWorktree: vi.fn().mockResolvedValue(undefined),
});

afterEach(() => vi.restoreAllMocks());

describe('AgentSeat', () => {
  it('offers Retomar to an interrupted agent, and no feedback', () => {
    render(<AgentSeat agent={agentFixture({ state: 'interrupted' })} api={api()} waits={0} prs={[]} />);
    expect(screen.getByRole('button', { name: 'Retomar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar feedback' })).not.toBeInTheDocument();
  });

  it('does not offer Retomar to an agent that never got a session', () => {
    render(<AgentSeat agent={agentFixture({ state: 'stuck', sessionId: null })} api={api()} waits={0} prs={[]} />);
    expect(screen.queryByRole('button', { name: 'Retomar' })).not.toBeInTheDocument();
  });

  it('points to Tu mesa instead of Retomar while the agent waits on you', () => {
    render(<AgentSeat agent={agentFixture({ state: 'interrupted' })} api={api()} waits={1} prs={[]} />);
    expect(screen.queryByRole('button', { name: 'Retomar' })).not.toBeInTheDocument();
    expect(screen.getByText('Contesta en Tu mesa para retomarlo')).toBeInTheDocument();
  });

  it('shows a finished agent’s summary and PR, and sends feedback', async () => {
    const a = api();
    const done = agentFixture({ state: 'done', summary: 'Validé el IBAN y abrí el PR', pr: { repo: 'o/r', number: 4830, url: 'https://github.com/o/r/pull/4830' } });
    render(<AgentSeat agent={done} api={a} waits={0} prs={[]} />);
    expect(screen.getByText('Validé el IBAN y abrí el PR')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PR #4830' })).toHaveAttribute('href', 'https://github.com/o/r/pull/4830');
    await userEvent.type(screen.getByLabelText('Feedback'), 'Añade un test');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar feedback' }));
    expect(a.feedback).toHaveBeenCalledWith('ag1', 'Añade un test');
  });

  it('says why a stuck agent stopped', () => {
    render(<AgentSeat agent={agentFixture({ state: 'stuck', failure: { kind: 'authentication', message: 'Not logged in', at: 'x' } })} api={api()} waits={0} prs={[]} />);
    expect(screen.getByText(/Not logged in/)).toBeInTheDocument();
  });

  it('does not offer Retirar while the agent works', () => {
    render(<AgentSeat agent={agentFixture({ state: 'working' })} api={api()} waits={0} prs={[]} />);
    expect(screen.queryByRole('button', { name: 'Retirar' })).not.toBeInTheDocument();
  });

  it('deletes nothing when the folder confirmation is cancelled', async () => {
    const a = api();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<AgentSeat agent={agentFixture({ state: 'retired' })} api={a} waits={0} prs={[]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Borrar carpeta…' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('/code/wt/fct-1'));
    expect(a.deleteAgentWorktree).not.toHaveBeenCalled();
  });

  it('shows why an action was refused', async () => {
    const a = api();
    a.resumeAgent.mockRejectedValue(new Error('Contesta primero lo que el agente tiene pendiente'));
    render(<AgentSeat agent={agentFixture({ state: 'interrupted' })} api={a} waits={0} prs={[]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Retomar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Contesta primero');
  });

  it('shows CI rojo when its PR is red', () => {
    const red = { kind: 'ci-failed' as const, repo: 'demo/relay', number: 7, url: 'u7', title: 't', author: 'me', headOid: 'x', failingChecks: ['CI / test'], headRefName: 'demo-12-login', crossRepository: false };
    render(<AgentSeat agent={agentFixture({ pr: { repo: 'demo/relay', number: 7, url: 'u7' } })} api={api()} waits={0} prs={[red]} />);
    expect(screen.getByText('CI rojo')).toBeInTheDocument();
  });
});

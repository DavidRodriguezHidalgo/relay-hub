import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentWait, PendingApproval, SessionSummary } from '@relay/shared';
import { Floor } from './Floor';
import { agentFixture, approvalFixture } from './agentFixtures';

const session: SessionSummary = {
  id: 'a', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'Alpha',
  lastActivity: '2026-09-20T00:00:00.000Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false,
};
const approval: PendingApproval = {
  id: '1', sessionId: 'a', toolName: 'Bash', input: { command: 'git push -f' }, summary: 'git push -f', reason: 'destructive-git', cwd: '/c',
  createdAt: '2026-09-23T00:00:00.000Z',
};

const agentApi = () => ({
  issues: vi.fn().mockResolvedValue({ issues: [{ key: 'FCT-9', summary: 'Export CSV', status: 'To Do', url: 'u' }], error: null }),
  launchAgent: vi.fn(),
  feedback: vi.fn(),
  resumeAgent: vi.fn(),
  answerAgentWait: vi.fn(),
  retireAgent: vi.fn(),
  deleteAgentWorktree: vi.fn(),
});

function renderFloor(over: Partial<Parameters<typeof Floor>[0]> = {}) {
  return render(
    <Floor
      meetings={null}
      prs={null}
      approvals={[]}
      sessions={[session]}
      onDecide={vi.fn()}
      agents={[]}
      waits={[]}
      focusedId={null}
      onSelectAgent={vi.fn()}
      agentApi={agentApi()}
      {...over}
    />,
  );
}

describe('Floor', () => {
  it('decides an approval from Tu mesa', async () => {
    const onDecide = vi.fn();
    renderFloor({ approvals: [approval], onDecide });
    const desk = screen.getByRole('region', { name: 'Tu mesa' });
    expect(desk).toHaveTextContent('git push -f');
    await userEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }));
    expect(onDecide).toHaveBeenCalledWith('1', { kind: 'allow-once' });
  });

  it('says nothing is pending when Tu mesa is empty', () => {
    renderFloor();
    expect(screen.getByText('Nada pendiente')).toBeInTheDocument();
  });

  it('does not say nothing is pending while a PR needs you', () => {
    const pr = { kind: 'review-requested' as const, repo: 'demo/relay', number: 9, url: 'u', title: 'Add export', author: 'ana', headOid: '', failingChecks: [], headRefName: '', crossRepository: false };
    renderFloor({ prs: { prs: [pr], error: null, checkedAt: null } });
    expect(screen.queryByText('Nada pendiente')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toHaveTextContent('demo/relay#9');
  });

  it('does not say nothing is pending while GitHub cannot be read', () => {
    renderFloor({ prs: { prs: [], error: 'gh: not logged in', checkedAt: null } });
    expect(screen.queryByText('Nada pendiente')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toHaveTextContent('No se pudo leer GitHub');
  });

  it('the ＋ seat opens the issue picker', async () => {
    const api = agentApi();
    renderFloor({ agentApi: api });
    await userEvent.click(screen.getByRole('button', { name: /Lanzar agente/ }));
    expect(await screen.findByRole('radio', { name: /FCT-9/ })).toBeInTheDocument();
    expect(api.issues).toHaveBeenCalled();
  });

  it('shows an agent’s permission once, as its wait, not also as a session approval', () => {
    const waits: AgentWait[] = [{ kind: 'approval', agentId: 'ag1', approval: approvalFixture }];
    renderFloor({ agents: [agentFixture()], waits, approvals: [approvalFixture] });
    expect(screen.getAllByText('git push -f')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toHaveTextContent('FCT-1');
  });

  it('shows the selected agent’s detail', () => {
    renderFloor({ agents: [agentFixture({ state: 'interrupted' })], focusedId: 'ag1' });
    expect(screen.getByRole('button', { name: 'Retomar' })).toBeInTheDocument();
  });

  it('tells the selected agent’s seat it waits on you', () => {
    const waits: AgentWait[] = [{ kind: 'approval', agentId: 'ag1', approval: approvalFixture }];
    renderFloor({ agents: [agentFixture({ state: 'interrupted' })], waits, focusedId: 'ag1' });
    expect(screen.queryByRole('button', { name: 'Retomar' })).not.toBeInTheDocument();
    expect(screen.getByText('Contesta en Tu mesa para retomarlo')).toBeInTheDocument();
  });

  it('still shows the approval of a retired agent, which has no wait on the desk', () => {
    renderFloor({ agents: [agentFixture({ state: 'retired' })], approvals: [approvalFixture] });
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toHaveTextContent('git push -f');
  });

  it('closes the issue picker when another agent is focused', async () => {
    const props = { agents: [agentFixture({ state: 'interrupted' })], agentApi: agentApi() };
    const { rerender } = renderFloor(props);
    await userEvent.click(screen.getByRole('button', { name: /Lanzar agente/ }));
    expect(screen.getByLabelText('Instrucciones (opcional)')).toBeInTheDocument();
    rerender(
      <Floor
        meetings={null}
        prs={null}
        approvals={[]}
        sessions={[session]}
        onDecide={vi.fn()}
        waits={[]}
        focusedId="ag1"
        onSelectAgent={vi.fn()}
        {...props}
      />,
    );
    expect(screen.queryByLabelText('Instrucciones (opcional)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retomar' })).toBeInTheDocument();
  });
});

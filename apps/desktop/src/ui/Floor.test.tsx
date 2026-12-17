import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AgentWait, PendingApproval, SessionSummary } from '@relay/shared';
import { Floor } from './Floor';
import { ownPrFixture } from './prFixtures';
import { agentFixture, approvalFixture } from './agentFixtures';

const session: SessionSummary = {
  id: 'a', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'Alpha',
  lastActivity: '2026-09-20T00:00:00.000Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false,
  plan: null,
  recap: null,
  ask: null,
  fromDesktop: false,
};
const approval: PendingApproval = {
  id: '1', sessionId: 'a', toolName: 'Bash', input: { command: 'git push -f' }, summary: 'git push -f', reason: 'destructive-git', cwd: '/c',
  createdAt: '2026-09-23T00:00:00.000Z',
};

const agentApi = () => ({
  issues: vi.fn().mockResolvedValue({ issues: [{ key: 'FCT-9', summary: 'Export CSV', status: 'To Do', url: 'u' }], error: null }),
  launchAgent: vi.fn(),
  launchPrAgent: vi.fn(),
  launchBriefAgent: vi.fn(),
  launchCleanupAgent: vi.fn(),
  answerAgentWait: vi.fn(),
});

function renderFloor(over: Partial<Parameters<typeof Floor>[0]> = {}) {
  return render(
    <Floor
      meetings={null}
      prs={null}
      autofix={[]}
      approvals={[]}
      sessions={[session]}
      onDecide={vi.fn()}
      agents={[]}
      waits={[]}
      focusedId={null}
      onSelectAgent={vi.fn()}
      onOpenPr={vi.fn()}
      onSelectSession={vi.fn()}
        activityOf={() => null}
      disk={null}
      agentApi={agentApi()}
      {...over}
    />,
  );
}

describe('Floor', () => {
  it('says which sessions are working, wait on a permission, or are open elsewhere', () => {
    const activity = { a: 'working', b: 'needs-you', c: 'open' } as const;
    renderFloor({
      sessions: ['a', 'b', 'c', 'd'].map((id, n) => ({ ...session, id, title: id.toUpperCase(), lastActivity: `2026-09-2${n}T00:00:00.000Z` })),
      activityOf: (id) => activity[id as keyof typeof activity] ?? null,
    });
    const list = screen.getByRole('region', { name: 'Sesiones' });
    expect(within(list).getByRole('button', { name: /^A/ })).toHaveTextContent('Trabajando');
    expect(within(list).getByRole('button', { name: /^B/ })).toHaveTextContent('Te espera');
    expect(within(list).getByRole('button', { name: /^C/ })).toHaveTextContent('Abierta, parada');
    expect(within(list).getByRole('button', { name: /^D/ })).not.toHaveTextContent(/Trabajando|Te espera|Abierta|Falló/);
  });

  it('lists your own sessions newest first, without agents\' sessions, ones continued elsewhere or ones in dot-folders', async () => {
    const onSelectSession = vi.fn();
    const at = (id: string, title: string, lastActivity: string, over = {}) => ({ ...session, id, title, lastActivity, ...over });
    renderFloor({
      onSelectSession,
      agents: [agentFixture({ sessionId: 'ag' })],
      sessions: [
        at('old', 'Vieja', '2026-09-01T00:00:00.000Z'),
        at('new', 'Nueva', '2026-09-10T00:00:00.000Z'),
        at('ag', 'Del agente', '2026-09-11T00:00:00.000Z'),
        at('moved', 'Seguida en otra', '2026-09-12T00:00:00.000Z', { continuedIn: 'new' }),
        at('mem', 'De claude-mem', '2026-09-13T00:00:00.000Z', { cwd: '/home/me/.claude-mem/observer-sessions' }),
      ],
    });
    const list = screen.getByRole('region', { name: 'Sesiones' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual([expect.stringContaining('Nueva'), expect.stringContaining('Vieja')]);
    await userEvent.click(within(list).getByRole('button', { name: /Nueva/ }));
    expect(onSelectSession).toHaveBeenCalledWith('new');
  });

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
    const pr = { kind: 'review-requested' as const, repo: 'demo/relay', number: 9, url: 'u', title: 'Add export', author: 'ana', headOid: '', failingChecks: [], headRefName: '', crossRepository: false, review: null };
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

  it('opens the view of one of your own PRs', async () => {
    const onOpenPr = vi.fn();
    const own = ownPrFixture();
    renderFloor({ onOpenPr, prs: { prs: [own], error: null, checkedAt: null } });
    await userEvent.click(screen.getByRole('button', { name: /DEMO-12 Fix flaky login/ }));
    expect(onOpenPr).toHaveBeenCalledWith(own.url);
  });

  it('fixes a red PR and selects the new agent', async () => {
    const api = agentApi();
    api.launchPrAgent.mockResolvedValue(agentFixture({ id: 'ag7' }));
    const onSelectAgent = vi.fn();
    const red = { kind: 'ci-failed' as const, repo: 'demo/relay', number: 7, url: 'u', title: 'Fix', author: 'me', headOid: 'abc', failingChecks: [], headRefName: 'feat/x', crossRepository: false, review: null };
    renderFloor({ agentApi: api, onSelectAgent, prs: { prs: [red], error: null, checkedAt: null } });
    await userEvent.click(screen.getByRole('button', { name: 'Arreglar con agente' }));
    expect(api.launchPrAgent).toHaveBeenCalledWith('demo/relay', 7);
    expect(onSelectAgent).toHaveBeenCalledWith('ag7');
  });

  it('launches an agent from a brief and selects it', async () => {
    const api = agentApi();
    api.launchBriefAgent.mockResolvedValue(agentFixture({ id: 'ag8' }));
    const onSelectAgent = vi.fn();
    renderFloor({ agentApi: api, onSelectAgent });
    await userEvent.click(screen.getByRole('button', { name: /Lanzar agente/ }));
    await userEvent.type(await screen.findByLabelText('O un encargo sin issue'), 'Mira el error X');
    await userEvent.click(screen.getByRole('button', { name: 'Lanzar con encargo' }));
    expect(api.launchBriefAgent).toHaveBeenCalledWith('Mira el error X');
    expect(onSelectAgent).toHaveBeenCalledWith('ag8');
  });

  it('the bin\'s button launches the cleanup agent once and opens its conversation', async () => {
    const api = agentApi();
    api.launchCleanupAgent.mockResolvedValue(agentFixture({ id: 'clean1', task: { kind: 'cleanup' } }));
    const onSelectAgent = vi.fn();
    renderFloor({ agentApi: api, onSelectAgent, disk: { low: true, freeBytes: 12.3 * 1024 ** 3 } });
    await userEvent.click(screen.getByRole('button', { name: 'Liberar espacio: 12,3 GB libres, poco espacio' }));
    expect(api.launchCleanupAgent).toHaveBeenCalledTimes(1);
    expect(onSelectAgent).toHaveBeenCalledWith('clean1');
  });

  it('names the bin\'s button without a reading while the disk has not been measured, and says why a launch failed', async () => {
    const api = agentApi();
    api.launchCleanupAgent.mockRejectedValue(new Error('No se pudo crear la carpeta'));
    renderFloor({ agentApi: api });
    await userEvent.click(screen.getByRole('button', { name: 'Liberar espacio' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo crear la carpeta');
  });

  it('shows an agent’s permission once, as its wait, not also as a session approval', () => {
    const waits: AgentWait[] = [{ kind: 'approval', agentId: 'ag1', approval: approvalFixture }];
    renderFloor({ agents: [agentFixture()], waits, approvals: [approvalFixture] });
    expect(screen.getAllByText('git push -f')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Tu mesa' })).toHaveTextContent('FCT-1');
  });

  it('has no seat panel of its own: a focused agent opens on its own screen', () => {
    renderFloor({ agents: [agentFixture({ state: 'done' })], focusedId: 'ag1' });
    expect(screen.queryByRole('button', { name: 'Retirar' })).not.toBeInTheDocument();
    expect(screen.queryByText('Feedback')).not.toBeInTheDocument();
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
        autofix={[]}
        approvals={[]}
        sessions={[session]}
        onDecide={vi.fn()}
        waits={[]}
        focusedId="ag1"
        onSelectAgent={vi.fn()}
        onOpenPr={vi.fn()}
        onSelectSession={vi.fn()}
        activityOf={() => null}
        disk={null}
        {...props}
      />,
    );
    expect(screen.queryByLabelText('Instrucciones (opcional)')).not.toBeInTheDocument();
  });
});

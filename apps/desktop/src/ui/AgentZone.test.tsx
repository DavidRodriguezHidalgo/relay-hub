import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentZone } from './AgentZone';
import { agentFixture } from './agentFixtures';

describe('AgentZone', () => {
  it('seats every agent not retired with its state, and selects one on click', async () => {
    const onSelect = vi.fn();
    const agents = [
      agentFixture({ id: 'a', key: 'FCT-1', state: 'needs-you' }),
      agentFixture({ id: 'b', key: 'FCT-2', state: 'retired' }),
    ];
    render(<AgentZone agents={agents} focusedId="a" prs={[]} onLaunch={vi.fn()} onSelect={onSelect} />);
    const seat = screen.getByRole('button', { name: /FCT-1/ });
    expect(seat).toHaveTextContent('Te necesita');
    expect(seat).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('FCT-2')).not.toBeInTheDocument();
    await userEvent.click(seat);
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('the ＋ seat asks to launch', async () => {
    const onLaunch = vi.fn();
    render(<AgentZone agents={[]} focusedId={null} prs={[]} onLaunch={onLaunch} onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /Lanzar agente/ }));
    expect(onLaunch).toHaveBeenCalled();
  });

  it('marks the seat of an agent whose PR has red CI, and only that one', () => {
    const red = { kind: 'ci-failed' as const, repo: 'demo/relay', number: 7, url: 'u7', title: 't', author: 'me', headOid: 'x', failingChecks: ['CI / test'], headRefName: 'demo-12-login', crossRepository: false, review: null };
    const agents = [
      agentFixture({ id: 'a', key: 'FCT-1', pr: { repo: 'demo/relay', number: 7, url: 'u7' } }),
      agentFixture({ id: 'b', key: 'FCT-2', pr: { repo: 'demo/relay', number: 8, url: 'u8' } }),
    ];
    render(<AgentZone agents={agents} focusedId={null} prs={[red]} onLaunch={vi.fn()} onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /FCT-1/ })).toHaveTextContent('CI rojo');
    expect(screen.getByRole('button', { name: /FCT-2/ })).not.toHaveTextContent('CI rojo');
  });
});

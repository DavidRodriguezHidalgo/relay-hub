import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentZone } from './AgentZone';
import { agentFixture } from './agentFixtures';

describe('AgentZone', () => {
  it('seats every agent not retired with its state, and selects one on click', async () => {
    const onSelect = vi.fn();
    const agents = [
      agentFixture({ id: 'a', issueKey: 'FCT-1', state: 'needs-you' }),
      agentFixture({ id: 'b', issueKey: 'FCT-2', state: 'retired' }),
    ];
    render(<AgentZone agents={agents} focusedId="a" onLaunch={vi.fn()} onSelect={onSelect} />);
    const seat = screen.getByRole('button', { name: /FCT-1/ });
    expect(seat).toHaveTextContent('Te necesita');
    expect(seat).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('FCT-2')).not.toBeInTheDocument();
    await userEvent.click(seat);
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('the ＋ seat asks to launch', async () => {
    const onLaunch = vi.fn();
    render(<AgentZone agents={[]} focusedId={null} onLaunch={onLaunch} onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /Lanzar agente/ }));
    expect(onLaunch).toHaveBeenCalled();
  });
});

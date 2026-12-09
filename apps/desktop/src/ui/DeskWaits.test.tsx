import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeskWaits } from './DeskWaits';
import { agentFixture, approvalFixture, questionFixture } from './agentFixtures';

describe('DeskWaits', () => {
  const agents = [agentFixture({ state: 'interrupted' })];
  const waits = [
    { kind: 'question' as const, agentId: 'ag1', question: questionFixture },
    { kind: 'approval' as const, agentId: 'ag1', approval: approvalFixture },
  ];

  it('answers a question and a permission by their ids', async () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    render(<DeskWaits waits={waits} agents={agents} answer={answer} onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(answer).toHaveBeenCalledWith('q1', { kind: 'question', answers: { '¿A o B?': 'B' } });
    await userEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }));
    expect(answer).toHaveBeenCalledWith('p1', { kind: 'approval', decision: { kind: 'allow-once' } });
  });

  it('selects the agent from its issue key', async () => {
    const onSelect = vi.fn();
    render(<DeskWaits waits={waits.slice(0, 1)} agents={agents} answer={vi.fn()} onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: 'FCT-1' }));
    expect(onSelect).toHaveBeenCalledWith('ag1');
  });

  it('shows why an answer did not reach the agent', async () => {
    const answer = vi.fn().mockRejectedValue(new Error('Esa espera ya no está'));
    render(<DeskWaits waits={waits.slice(0, 1)} agents={agents} answer={answer} onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Esa espera ya no está');
  });

  it('lets a question be answered again after a failed answer', async () => {
    const answer = vi.fn().mockRejectedValueOnce(new Error('No se pudo enviar')).mockResolvedValueOnce(undefined);
    render(<DeskWaits waits={waits.slice(0, 1)} agents={agents} answer={answer} onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo enviar');
    await userEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(answer).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('lets a permission be decided again after a failed answer', async () => {
    const answer = vi.fn().mockRejectedValueOnce(new Error('No se pudo enviar')).mockResolvedValueOnce(undefined);
    render(<DeskWaits waits={waits.slice(1)} agents={agents} answer={answer} onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Denegar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo enviar');
    await userEvent.click(screen.getByRole('button', { name: 'Permitir una vez' }));
    expect(answer).toHaveBeenLastCalledWith('p1', { kind: 'approval', decision: { kind: 'allow-once' } });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

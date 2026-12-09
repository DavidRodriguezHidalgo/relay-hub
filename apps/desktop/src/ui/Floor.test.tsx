import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PendingApproval, SessionSummary } from '@relay/shared';
import { Floor } from './Floor';

const session: SessionSummary = {
  id: 'a', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'Alpha',
  lastActivity: '2026-09-20T00:00:00.000Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false,
};
const approval: PendingApproval = {
  id: '1', sessionId: 'a', toolName: 'Bash', input: { command: 'git push -f' }, summary: 'git push -f', reason: 'destructive-git', cwd: '/c',
  createdAt: '2026-09-23T00:00:00.000Z',
};

describe('Floor', () => {
  it('decides an approval from Tu mesa', async () => {
    const onDecide = vi.fn();
    render(<Floor meetings={null} approvals={[approval]} sessions={[session]} onDecide={onDecide} onOpenSession={vi.fn()} />);
    const desk = screen.getByRole('region', { name: 'Tu mesa' });
    expect(desk).toHaveTextContent('git push -f');
    await userEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    expect(onDecide).toHaveBeenCalledWith('1', { kind: 'allow-once' });
  });

  it('says nothing is pending when Tu mesa is empty', () => {
    render(<Floor meetings={null} approvals={[]} sessions={[session]} onDecide={vi.fn()} onOpenSession={vi.fn()} />);
    expect(screen.getByText('Nada pendiente')).toBeInTheDocument();
  });
});

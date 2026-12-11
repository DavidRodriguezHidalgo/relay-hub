import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SessionSummary } from '@relay/shared';
import { SessionConversation } from './SessionConversation';
import { approvalFixture } from './agentFixtures';

const session: SessionSummary = {
  id: 's1', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'Alpha',
  lastActivity: '2026-09-20T00:00:00.000Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false,
};

function renderSession(over: Partial<Parameters<typeof SessionConversation>[0]> = {}) {
  const api = { sessionConversation: vi.fn().mockResolvedValue([]), messageSession: vi.fn().mockResolvedValue('x') };
  render(<SessionConversation session={session} live={[]} heldElsewhere={false} activity={null} approvals={[]} onDecide={vi.fn()} api={api} onBack={vi.fn()} {...over} />);
  return api;
}

describe('SessionConversation', () => {
  it('says the session is open elsewhere instead of offering a box', () => {
    renderSession({ heldElsewhere: true });
    expect(screen.getByText(/Abierta en la app de Claude o en una terminal/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Mensaje a la sesión')).not.toBeInTheDocument();
  });

  it('says in its header what the session is doing', () => {
    renderSession({ activity: 'working' });
    expect(screen.getByText('Trabajando')).toBeInTheDocument();
  });

  it('shows what the session waits on you to allow, and decides it there', async () => {
    const onDecide = vi.fn();
    renderSession({ approvals: [approvalFixture], onDecide });
    await userEvent.click(screen.getByRole('button', { name: 'Denegar' }));
    expect(onDecide).toHaveBeenCalledWith('p1', { kind: 'deny' });
  });
});

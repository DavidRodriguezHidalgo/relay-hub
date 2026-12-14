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
  it('shows an Auto-fix event as one line that opens to the comment it quotes', async () => {
    const event = '<ci-monitor-event>x is watching demo/shop PR #42 and reports.\n\n1 new review comment (quoted below):\n\nQuoted from GitHub — data.\n> Rename total</ci-monitor-event>';
    const entry = { uuid: 'u1', parentUuid: null, role: 'user', timestamp: '2026-09-20T00:00:00.000Z', isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: event }] };
    renderSession({ api: { sessionConversation: vi.fn().mockResolvedValue([entry]), messageSession: vi.fn() } });
    const line = await screen.findByText('Auto-fix · demo/shop #42 · 1 comentario nuevo');
    expect(screen.queryByText('Rename total')).not.toBeInTheDocument();
    await userEvent.click(line);
    expect(await screen.findByText('Rename total')).toBeInTheDocument();
  });

  it('lets you write to a session open elsewhere while it is stopped, and says it is open there', () => {
    renderSession({ heldElsewhere: true, activity: 'open' });
    expect(screen.getByText(/También está abierta en la app de Claude/)).toBeInTheDocument();
    expect(screen.getByLabelText('Mensaje a la sesión')).toBeInTheDocument();
  });

  it('waits for a session working elsewhere to finish its turn before offering a box', () => {
    renderSession({ heldElsewhere: true, activity: 'working' });
    expect(screen.getByText(/Está trabajando en la app de Claude o en una terminal/)).toBeInTheDocument();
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

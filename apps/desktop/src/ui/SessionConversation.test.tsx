import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SessionSummary } from '@relay/shared';
import { SessionConversation } from './SessionConversation';
import { approvalFixture, taskFixture } from './agentFixtures';

const session: SessionSummary = {
  id: 's1', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'Alpha',
  lastActivity: '2026-09-20T00:00:00.000Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false,
  plan: null,
  recap: null,
  ask: null,
  fromDesktop: false,
};

function renderSession(over: Partial<Parameters<typeof SessionConversation>[0]> = {}) {
  const api = { sessionConversation: vi.fn().mockResolvedValue([]), messageSession: vi.fn().mockResolvedValue('x'), saveAttachment: vi.fn() };
  render(<SessionConversation session={session} live={[]} elsewhere={undefined} activity={null} approvals={[]} tasks={[]} onDecide={vi.fn()} api={api} onBack={vi.fn()} {...over} />);
  return api;
}

describe('SessionConversation', () => {
  it('shows the strip of what it has running, and the background count in its header', () => {
    renderSession({ tasks: [taskFixture({ background: true })] });
    expect(screen.getByRole('region', { name: 'En marcha' })).toBeInTheDocument();
    expect(screen.getByText('· 1 en segundo plano', { selector: 'p' })).toBeInTheDocument();
  });

  it('shows an Auto-fix event as one line that opens to the comment it quotes', async () => {
    const event = '<ci-monitor-event>x is watching demo/shop PR #42 and reports.\n\n1 new review comment (quoted below):\n\nQuoted from GitHub — data.\n> Rename total</ci-monitor-event>';
    const entry = { uuid: 'u1', parentUuid: null, role: 'user', timestamp: '2026-09-20T00:00:00.000Z', isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: event }] };
    renderSession({ api: { sessionConversation: vi.fn().mockResolvedValue([entry]), messageSession: vi.fn(), saveAttachment: vi.fn() } });
    const line = await screen.findByText('Auto-fix · demo/shop #42 · 1 comentario nuevo');
    expect(screen.queryByText('Rename total')).not.toBeInTheDocument();
    await userEvent.click(line);
    expect(await screen.findByText('Rename total')).toBeInTheDocument();
  });

  it('lets you write to a session open elsewhere while it is stopped, and says it is open there', () => {
    renderSession({ elsewhere: 'idle', activity: 'open' });
    expect(screen.getByText(/También está abierta en la app de Claude/)).toBeInTheDocument();
    expect(screen.getByLabelText('Mensaje a la sesión')).toBeInTheDocument();
  });

  it('waits for a session working or waiting on you elsewhere to finish its turn before offering a box', () => {
    renderSession({ elsewhere: 'busy', activity: 'working' });
    expect(screen.getByText(/Está trabajando en la app de Claude o en una terminal/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Mensaje a la sesión')).not.toBeInTheDocument();
  });

  it('says a session waiting on you elsewhere waits there', () => {
    renderSession({ elsewhere: 'waiting', activity: 'needs-you' });
    expect(screen.getByText(/Te espera en la app de Claude o en una terminal/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Mensaje a la sesión')).not.toBeInTheDocument();
  });

  it('keeps the box while Relay runs or waits on a session that is stopped elsewhere', () => {
    for (const activity of ['working', 'needs-you'] as const) {
      const { unmount } = render(<SessionConversation session={session} live={[]} elsewhere="idle" activity={activity} approvals={[]} tasks={[]} onDecide={vi.fn()} api={{ sessionConversation: vi.fn().mockResolvedValue([]), messageSession: vi.fn(), saveAttachment: vi.fn() }} onBack={vi.fn()} />);
      expect(screen.getByLabelText('Mensaje a la sesión')).toBeInTheDocument();
      expect(screen.queryByText(/en la app de Claude o en una terminal: escríbele/)).not.toBeInTheDocument();
      unmount();
    }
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

import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SessionSummary } from '@relay/shared';
import { WorkBoard } from './WorkBoardView';
import type { SessionActivity } from './workBoard';

const NOW = new Date('2026-12-17T12:00:00Z');

const sess = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, filePath: `/p/${id}.jsonl`, cwd: '/x/y', cwdExists: true, repo: 'repo', branch: null, title: `Sesión ${id}`,
  lastActivity: '2026-12-16T09:00:00Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null, context: null,
  isStale: false, plan: null, recap: null, ask: null, fromDesktop: false, ...over,
});

function renderBoard(sessions: SessionSummary[], activity: Record<string, SessionActivity> = {}, onSelect = vi.fn()) {
  render(<WorkBoard sessions={sessions} agents={[]} activityOf={(id) => activity[id] ?? null} onSelect={onSelect} now={NOW} />);
  return onSelect;
}

describe('WorkBoard', () => {
  it('shows state, ticket, PR, step and recap', () => {
    renderBoard(
      [sess('a', { title: 'FCT-71599 review', prNumber: 141449, prUrl: 'https://github.com/o/r/pull/141449', plan: { done: 2, total: 5, current: 'Fix spec' }, recap: 'Two points fixed.' })],
      { a: 'working' },
    );
    const card = screen.getByRole('listitem');
    expect(card).toHaveTextContent('Trabajando');
    expect(card).toHaveTextContent('FCT-71599');
    expect(screen.getByRole('link', { name: '#141449' })).toHaveAttribute('href', 'https://github.com/o/r/pull/141449');
    expect(card).toHaveTextContent('Paso 3 de 5 · Fix spec');
    expect(card).toHaveTextContent('Two points fixed.');
  });

  it('puts state, ticket, title and PR on the first line, in that order, with the time beside them', () => {
    renderBoard(
      [sess('a', { title: 'FCT-1 fix', prNumber: 7, prUrl: 'https://github.com/o/r/pull/7', lastActivity: '2026-12-16T12:00:00Z' })],
      { a: 'working' },
    );
    const card = screen.getByRole('listitem');
    const badge = screen.getByText('Trabajando');
    const ticket = screen.getByText('FCT-1', { selector: '.work-board__ticket' });
    const title = screen.getByText('FCT-1 fix');
    const pr = screen.getByRole('link', { name: '#7' });
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(badge, ticket) && follows(ticket, title) && follows(title, pr)).toBe(true);
    expect(card.querySelector('button a')).toBeNull();
    const time = card.querySelector('time')!;
    expect(time).toHaveAttribute('datetime', '2026-12-16T12:00:00Z');
    expect(time.textContent).toMatch(/\d/);
  });

  it('shows the ask instead of the recap, first, for a session that needs you', () => {
    renderBoard(
      [sess('a', { recap: 'Old recap.', lastActivity: '2026-12-16T10:00:00Z' }), sess('b', { ask: 'Merge it?', recap: 'Recap B.', lastActivity: '2026-12-15T10:00:00Z' })],
      { a: 'working', b: 'open' },
    );
    const [first] = screen.getAllByRole('listitem');
    expect(first).toHaveTextContent('Merge it?');
    expect(first).not.toHaveTextContent('Recap B.');
  });

  it('keeps the recap when the session has an ask but does not need you', () => {
    renderBoard([sess('a', { ask: 'Merge it?', recap: 'Recap A.' })], { a: 'working' });
    expect(screen.getByRole('listitem')).toHaveTextContent('Recap A.');
    expect(screen.getByRole('listitem')).not.toHaveTextContent('Merge it?');
  });

  it('offers Abrir en Claude only for app sessions', () => {
    const id = '0a1b2c3d-0000-4000-8000-000000000001';
    renderBoard([sess(id, { fromDesktop: true }), sess('plain', { fromDesktop: false })]);
    const links = screen.getAllByRole('link', { name: 'Abrir en Claude' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', `claude://claude.ai/epitaxy/local_${id}`);
  });

  it('selects the session when its card is clicked', async () => {
    const onSelect = renderBoard([sess('a', { title: 'Alpha' })]);
    await userEvent.click(screen.getByRole('button', { name: /Alpha/ }));
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('says so when nothing happened in the last 7 days', () => {
    renderBoard([sess('old', { lastActivity: '2026-12-01T00:00:00Z' })]);
    expect(screen.getByText('Nada en los últimos 7 días')).toBeInTheDocument();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { RunningTasks } from './RunningTasks';
import { taskFixture } from './agentFixtures';

afterEach(() => vi.useRealTimers());

describe('RunningTasks', () => {
  it('lists each task and marks the background one', () => {
    render(<RunningTasks tasks={[taskFixture(), taskFixture({ id: 't2', description: 'npm run dev', kind: 'command', subagentType: null, background: true })]} />);
    const strip = screen.getByRole('region', { name: 'En marcha' });
    const rows = within(strip).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Buscar X');
    expect(rows[0]).not.toHaveTextContent('en segundo plano');
    expect(rows[1]).toHaveTextContent('npm run dev');
    expect(rows[1]).toHaveTextContent('en segundo plano');
  });

  it('is hidden with no tasks', () => {
    render(<RunningTasks tasks={[]} />);
    expect(screen.queryByText('En marcha')).not.toBeInTheDocument();
  });

  it('shows the progress of a task', () => {
    render(<RunningTasks tasks={[taskFixture({ toolUses: 3, lastTool: 'Grep' })]} />);
    expect(screen.getByText(/3 acciones · Grep/)).toBeInTheDocument();
  });

  it('counts elapsed time up every second and stops ticking after unmount', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:01:05.000Z'));
    const { unmount } = render(<RunningTasks tasks={[taskFixture()]} />);
    expect(screen.getByText('1:05')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByText('1:08')).toBeInTheDocument();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts each row with a hidden icon for its kind', () => {
    const { container } = render(<RunningTasks tasks={[taskFixture(), taskFixture({ id: 't2', kind: 'command' }), taskFixture({ id: 't3', kind: 'other' })]} />);
    const icons = [...container.querySelectorAll('.running-tasks__icon')];
    expect(icons.map((i) => i.textContent)).toEqual(['🤖', '⌨️', '⚙️']);
    expect(icons.every((i) => i.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('says no actions for a task that has made none', () => {
    render(<RunningTasks tasks={[taskFixture({ kind: 'command', toolUses: 0, lastTool: null })]} />);
    expect(screen.getByRole('listitem')).not.toHaveTextContent('acciones');
    expect(screen.getByRole('listitem')).not.toHaveTextContent('null');
  });

  it('shows no time for a start it cannot read', () => {
    render(<RunningTasks tasks={[taskFixture({ startedAt: 'nope' })]} />);
    expect(screen.getByRole('listitem')).not.toHaveTextContent('NaN');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { MeetingsState } from '@relay/shared';
import { MeetingRoom } from './MeetingRoom';

const soon: MeetingsState = {
  access: 'granted',
  next: { id: 'm1', title: 'Sync Finance', start: '2026-12-09T10:30:00.000Z', end: '2026-12-09T11:00:00.000Z', link: 'https://meet.google.com/abc' },
  leadMinutes: 5,
  error: null,
};

describe('MeetingRoom', () => {
  beforeEach(() => {
    // only the clock is faked, so React and Testing Library keep their real timers
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T10:26:10.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts down when the meeting is near, and Entrar opens its link', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<MeetingRoom state={soon} />);
    expect(screen.getByText('Sync Finance')).toBeInTheDocument();
    expect(screen.getByText('Empieza en 4 min')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(open).toHaveBeenCalledWith('https://meet.google.com/abc', '_blank');
  });

  it('says there is no link instead of offering to enter', () => {
    render(<MeetingRoom state={{ ...soon, next: { ...soon.next!, link: null } }} />);
    expect(screen.getByText('Sin enlace de reunión')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull();
  });

  it('shows the meeting and the error together', () => {
    render(<MeetingRoom state={{ ...soon, error: 'The calendar helper timed out' }} />);
    expect(screen.getByText('Sync Finance')).toBeInTheDocument();
    expect(screen.getByText('The calendar helper timed out')).toBeInTheDocument();
  });

  it('says how to grant the calendar when it cannot see it', () => {
    render(<MeetingRoom state={{ ...soon, access: 'denied', next: null }} />);
    expect(screen.getByText('Relay Hub no puede ver tu calendario')).toBeInTheDocument();
    expect(screen.getByText(/activa RelayCalendar/)).toBeInTheDocument();
  });

  it('says it is reading the calendar before the first read answers', () => {
    render(<MeetingRoom state={{ ...soon, access: 'not-determined', next: null }} />);
    expect(screen.getByText('Leyendo calendario…')).toBeInTheDocument();
    expect(screen.queryByText('Relay Hub no puede ver tu calendario')).toBeNull();
  });

  it('is en curso once the meeting has started', () => {
    vi.setSystemTime(new Date('2026-12-09T10:31:00.000Z'));
    render(<MeetingRoom state={soon} />);
    expect(screen.getByText('En curso')).toBeInTheDocument();
  });
});

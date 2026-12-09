import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IPC, type RelayApi, type RunnerEvent, type SessionSummary } from '@relay/shared';
import { App } from './App';
import { agentFixture } from './agentFixtures';

/** The window opens on the office floor; the session view is behind the header's toggle. */
const openSessions = async () => userEvent.click(await screen.findByRole('button', { name: 'Sesiones' }));

const s = (over: Partial<SessionSummary>): SessionSummary => ({
  id: 'x', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'T',
  lastActivity: '2026-09-20T00:00:00.000Z', messageCount: 1, prNumber: null, prUrl: null, continuedIn: null,
  context: null, isStale: false, ...over,
});

describe('App', () => {
  let listeners: Array<(sessions: SessionSummary[]) => void>;
  let relay: { [K in keyof RelayApi]: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    listeners = [];
    relay = {
      listSessions: vi.fn().mockResolvedValue([
        s({ id: 'a', title: 'Alpha', cwd: '/c/alpha', branch: 'feat/a' }),
        s({ id: 'b', title: 'Beta', cwd: '/c/beta', branch: 'feat/b' }),
      ]),
      getTranscript: vi.fn().mockResolvedValue([]),
      onSessionsChanged: vi.fn((l: (sessions: SessionSummary[]) => void) => {
        listeners.push(l);
        return () => undefined;
      }),
      send: vi.fn().mockResolvedValue('msg-1'),
      interrupt: vi.fn().mockResolvedValue(undefined),
      decide: vi.fn().mockResolvedValue(undefined),
      runState: vi.fn().mockResolvedValue({ states: {}, approvals: [], questions: [], watches: [], gh: { state: 'ok' }, external: {}, queue: {} }),
      onRunnerEvent: vi.fn(() => () => undefined),
      watchCreate: vi.fn(),
      watchDelete: vi.fn().mockResolvedValue(undefined),
      listProjects: vi.fn().mockResolvedValue([{ name: 'factorial', root: '/code/factorial', sessions: 2 }]),
      createSession: vi.fn().mockResolvedValue({ sessionId: 'n1', cwd: '/code/factorial-worktrees/feat-x' }),
      listCommands: vi.fn().mockResolvedValue([{ name: 'review', description: 'Review the diff', argumentHint: '[pr]' }]),
      pathForFile: vi.fn(() => '/shots/a.png'),
      settings: vi.fn().mockResolvedValue({ allowAllActions: false, newSessionModel: null, claudeDefaultModel: null, claudeSettingsPath: '/home/.claude/settings.json' }),
      setNewSessionModel: vi.fn().mockResolvedValue(undefined),
        accountUsage: vi.fn(async () => ({ available: false, plan: null, windows: [], checkedAt: null })),
      newSessionModel: vi.fn(async () => ({ id: null, resolvedModel: null, source: 'unknown' })),
      availableModels: vi.fn().mockResolvedValue([]),
      setAllowAllActions: vi.fn().mockResolvedValue(undefined),
      channels: vi.fn().mockResolvedValue(Object.values(IPC)),
      aside: vi.fn().mockResolvedValue('an answer'),
      listModels: vi.fn().mockResolvedValue([]),
      setModel: vi.fn().mockResolvedValue(undefined),
      checkForUpdate: vi.fn().mockResolvedValue({ current: '0.1.0', latest: '0.1.0', newer: false, url: null, notes: null, publishedAt: null, assetUrl: null, assetName: null, error: null }),
      sessionStatus: vi.fn().mockResolvedValue({ branch: null, lastCommit: null, uncommitted: 0, unpushed: 0, upstream: null, pr: null, checks: null, note: null }),
      accomplished: vi.fn().mockResolvedValue({ commits: [], files: [], moreFiles: 0, base: null, open: [], note: null }),
      downloadUpdate: vi.fn().mockResolvedValue('/Users/me/Downloads/Relay.zip'),
      crashReports: vi.fn().mockResolvedValue(false),
      setCrashReports: vi.fn().mockResolvedValue(undefined),
      updateMode: vi.fn().mockResolvedValue('packaged'),
      checkoutPlan: vi.fn().mockResolvedValue({ kind: 'up-to-date' as const, reason: null, branch: 'main', upstream: 'origin/main', commits: [], needsInstall: false }),
      applyCheckout: vi.fn().mockResolvedValue({ pulled: [], installed: false, error: null }),
      screenshots: vi.fn().mockResolvedValue([]),
      contextUse: vi.fn().mockResolvedValue(null),
      meetings: vi.fn().mockResolvedValue({ access: 'unavailable', next: null, leadMinutes: 5, error: null }),
      onMeetingsChanged: vi.fn(() => () => undefined),
      setMeetingLeadMinutes: vi.fn(),
      issues: vi.fn().mockResolvedValue({ issues: [], error: null }),
      agents: vi.fn().mockResolvedValue([]),
      agentWaits: vi.fn().mockResolvedValue([]),
      onAgentsChanged: vi.fn(() => () => undefined),
      onFocusAgent: vi.fn(() => () => undefined),
      launchAgent: vi.fn(),
      feedback: vi.fn(),
      resumeAgent: vi.fn(),
      answerAgentWait: vi.fn(),
      retireAgent: vi.fn(),
      deleteAgentWorktree: vi.fn(),
      setAgentRepo: vi.fn(),
      pickAgentRepo: vi.fn(),
      takeFocusAgent: vi.fn().mockResolvedValue(null),
    };
    Object.assign(window, { relay });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'relay');
  });

  it('opens on the office floor and toggles to the sessions and back', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: /Sala de reuniones/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Tu mesa/ })).toBeInTheDocument();
    expect(screen.getByText('Nada pendiente')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Zona de agentes/ })).toBeInTheDocument();
    await openSessions();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Oficina' }));
    expect(screen.getByRole('heading', { name: /Sala de reuniones/ })).toBeInTheDocument();
  });

  it("offers the selected session's own commands when the user types a slash", async () => {
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    expect(relay.listCommands).toHaveBeenCalledWith('a');
    await userEvent.click(screen.getByPlaceholderText('Send to this session'));
    await userEvent.keyboard('/rev');
    const menu = await screen.findByRole('listbox');
    expect(menu.querySelector('.slash-menu__name')?.textContent).toBe('/review [pr]');
    expect(menu).toHaveTextContent('Review the diff');
    // a different session is asked about separately
    await userEvent.click(screen.getByText('Beta'));
    expect(relay.listCommands).toHaveBeenLastCalledWith('b');
  });

  it('Watch PR asks the engine, shows a failure, and a gh outage shows a banner', async () => {
    let emit: ((e: RunnerEvent) => void) | null = null;
    relay.onRunnerEvent.mockImplementation((l: (e: RunnerEvent) => void) => {
      emit = l;
      return () => undefined;
    });
    relay.watchCreate.mockRejectedValue(new Error('No pull request found for session "Alpha" (branch main)'));
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    await userEvent.click(screen.getByRole('button', { name: 'Watch PR' }));
    expect(relay.watchCreate).toHaveBeenCalledWith('a');
    expect(await screen.findByText(/No pull request found for session/)).toBeInTheDocument();
    await act(async () => {
      emit!({
        type: 'watch',
        watch: { id: 'w1', sessionId: 'b', repo: 'o/r', prNumber: 1, prUrl: 'u', active: true, createdAt: 'x', lastPolledAt: null, lastError: 'gh: not logged in' },
        gh: { state: 'unavailable', message: 'gh: not logged in' },
      });
    });
    expect(screen.getByText(/GitHub CLI unavailable/)).toHaveTextContent('gh: not logged in');
  });

  it('a removed watch disappears from the panel and Watch PR comes back', async () => {
    let emit: ((e: RunnerEvent) => void) | null = null;
    relay.onRunnerEvent.mockImplementation((l: (e: RunnerEvent) => void) => {
      emit = l;
      return () => undefined;
    });
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    await act(async () => {
      emit!({
        type: 'watch',
        watch: { id: 'w1', sessionId: 'a', repo: 'o/r', prNumber: 9, prUrl: 'u', active: true, createdAt: 'x', lastPolledAt: null, lastError: null },
        gh: { state: 'ok' },
      });
    });
    expect(screen.getByText(/Watching PR #9/)).toBeInTheDocument();
    await act(async () => {
      emit!({ type: 'watch-removed', watchId: 'w1', gh: { state: 'ok' } });
    });
    expect(screen.queryByText(/Watching PR #9/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Watch PR' })).toBeInTheDocument();
  });

  it('an event that arrives before the initial snapshot is not overwritten by it', async () => {
    let emit: ((e: RunnerEvent) => void) | null = null;
    relay.onRunnerEvent.mockImplementation((l: (e: RunnerEvent) => void) => {
      emit = l;
      return () => undefined;
    });
    let resolveSnapshot!: (v: unknown) => void;
    relay.runState.mockReturnValue(new Promise((r) => (resolveSnapshot = r)));
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    await act(async () => {
      emit!({ type: 'state', sessionId: 'a', state: 'running', error: null });
    });
    await act(async () => {
      resolveSnapshot({ states: { a: { state: 'idle', error: null } }, approvals: [], questions: [], watches: [], gh: { state: 'ok' }, external: {}, queue: {} });
    });
    expect(screen.getByLabelText('Session panel')).toHaveTextContent('running');
  });

  it('keeps at most 500 live entries per session', async () => {
    let emit: ((e: RunnerEvent) => void) | null = null;
    relay.onRunnerEvent.mockImplementation((l: (e: RunnerEvent) => void) => {
      emit = l;
      return () => undefined;
    });
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    await act(async () => {
      for (let i = 0; i < 520; i += 1) {
        emit!({ type: 'entry', sessionId: 'a', entry: { uuid: 'l' + i, role: 'assistant', timestamp: '2026-09-23T00:00:00.000Z', isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: 'line ' + i }], origin: 'user' } });
      }
    });
    expect(screen.queryByText('line 0')).not.toBeInTheDocument();
    expect(screen.getByText('line 519')).toBeInTheDocument();
  });

  it('New session opens the form and creates through the engine', async () => {
    render(<App />);
    await openSessions();
    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: 'New session' }));
    await userEvent.selectOptions(await screen.findByLabelText('Project'), '/code/factorial');
    await userEvent.type(screen.getByLabelText('Branch'), 'feat/x');
    await userEvent.type(screen.getByLabelText('First instruction'), 'Add a CSV export');
    await userEvent.click(screen.getByRole('button', { name: 'Create session' }));
    expect(relay.createSession).toHaveBeenCalledWith({ project: '/code/factorial', branch: 'feat/x', prompt: 'Add a CSV export', inPlace: false });
    expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument();
  });

  it('re-fetches the transcript only when the selected session itself changed', async () => {
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    expect(relay.getTranscript).toHaveBeenCalledTimes(1);

    // another session changes: no refetch
    await act(async () => {
      for (const l of listeners) l([s({ id: 'a', title: 'Alpha' }), s({ id: 'b', title: 'Beta', messageCount: 9 })]);
    });
    expect(relay.getTranscript).toHaveBeenCalledTimes(1);

    // the selected session grows: refetch
    await act(async () => {
      for (const l of listeners) l([s({ id: 'a', title: 'Alpha', messageCount: 2, lastActivity: '2026-09-21T00:00:00.000Z' }), s({ id: 'b', title: 'Beta' })]);
    });
    expect(relay.getTranscript).toHaveBeenCalledTimes(2);
  });

  it('appends runner entries for the selected session live', async () => {
    let emit: ((e: RunnerEvent) => void) | null = null;
    relay.onRunnerEvent.mockImplementation((l: (e: RunnerEvent) => void) => {
      emit = l;
      return () => undefined;
    });
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    const liveEntry = (uuid: string, text: string) => ({
      uuid, role: 'assistant' as const, timestamp: '2026-09-23T00:00:00.000Z', isSidechain: false, isMeta: false,
      blocks: [{ kind: 'text' as const, text }], origin: 'user' as const,
    });
    await act(async () => {
      emit!({ type: 'entry', sessionId: 'a', entry: liveEntry('live1', 'streamed now') });
      emit!({ type: 'entry', sessionId: 'b', entry: liveEntry('live2', 'other session') });
      emit!({ type: 'state', sessionId: 'a', state: 'running', error: null });
    });
    expect(screen.getByText('streamed now')).toBeInTheDocument();
    expect(screen.queryByText('other session')).not.toBeInTheDocument();
    expect(screen.getAllByText('running').length).toBeGreaterThan(0);
  });

  it('opens a transcript scrolled to the bottom and follows updates unless the user scrolled up', async () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 300 });
    const entry = (uuid: string) => ({
      uuid, role: 'assistant' as const, timestamp: '2026-09-20T00:00:00.000Z', isSidechain: false, isMeta: false,
      blocks: [{ kind: 'text' as const, text: uuid }],
    });
    relay.getTranscript.mockResolvedValue([entry('e1')]);
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    const panel = screen.getByLabelText('Session panel');
    await screen.findByText('e1');
    expect(panel.scrollTop).toBe(1000);

    // user scrolls up, then the session grows: position is kept
    panel.scrollTop = 100;
    fireEvent.scroll(panel);
    relay.getTranscript.mockResolvedValue([entry('e1'), entry('e2')]);
    await act(async () => {
      for (const l of listeners) l([s({ id: 'a', title: 'Alpha', messageCount: 2 }), s({ id: 'b', title: 'Beta' })]);
    });
    await screen.findByText('e2');
    expect(panel.scrollTop).toBe(100);

    // back at the bottom, the next update follows
    panel.scrollTop = 700;
    fireEvent.scroll(panel);
    relay.getTranscript.mockResolvedValue([entry('e1'), entry('e2'), entry('e3')]);
    await act(async () => {
      for (const l of listeners) l([s({ id: 'a', title: 'Alpha', messageCount: 3 }), s({ id: 'b', title: 'Beta' })]);
    });
    await screen.findByText('e3');
    expect(panel.scrollTop).toBe(1000);
  });
  it('gives the window a strip to drag it by', async () => {
    const { container } = render(<App />);
    await openSessions();
    await screen.findByText('Alpha');
    expect(container.querySelector('.titlebar')).toBeInTheDocument();
  });

  it('widens the session list and keeps that width for next time', async () => {
    render(<App />);
    await openSessions();
    await screen.findByText('Alpha');
    const divider = screen.getByRole('separator', { name: 'Resize list column' });
    divider.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.querySelector('.app')).toHaveAttribute('style', expect.stringContaining('316px'));
    expect(JSON.parse(localStorage.getItem('relay.columnWidths') ?? '{}').left).toBe(316);
    localStorage.clear();
  });

  it('never shows one session’s transcript under another while the new one loads', async () => {
    const entry = (uuid: string, text: string) => ({
      uuid, role: 'assistant' as const, timestamp: '2026-09-24T10:00:00.000Z',
      isSidechain: false, isMeta: false, blocks: [{ kind: 'text' as const, text }],
    });
    let arriveBeta: ((v: unknown) => void) | null = null;
    relay.getTranscript.mockImplementation((id: string) =>
      id === 'a'
        ? Promise.resolve([entry('a1', 'belongs to Alpha')])
        : new Promise((resolve) => {
            arriveBeta = resolve;
          }),
    );
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    expect(await screen.findByText('belongs to Alpha')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Beta'));
    expect(screen.queryByText('belongs to Alpha')).not.toBeInTheDocument();

    await act(async () => arriveBeta?.([entry('b1', 'belongs to Beta')]));
    expect(await screen.findByText('belongs to Beta')).toBeInTheDocument();
  });

  it('opens settings, switches the theme, and shows when everything is allowed', async () => {
    render(<App />);
    await openSessions();
    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('relay.theme')).toBe('light');

    await userEvent.click(screen.getByRole('checkbox', { name: /Allow all actions/ }));
    expect(relay.setAllowAllActions).toHaveBeenCalledWith(true);
    expect(await screen.findByText(/allowing every action/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(relay.setAllowAllActions).toHaveBeenLastCalledWith(false);
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  it('says plainly when the process behind the window is older than the window', async () => {
    relay.channels.mockResolvedValue(Object.values(IPC).filter((c) => c !== IPC.setAllowAllActions));
    render(<App />);
    await openSessions();
    expect(await screen.findByRole('alert')).toHaveTextContent(/newer than the app process.*Restart/);
  });

  it('does not count push channels, which main sends and never handles, as missing', async () => {
    const push: string[] = [IPC.sessionsChanged, IPC.runnerEvent, IPC.meetingsChanged];
    relay.channels.mockResolvedValue(Object.values(IPC).filter((c) => !push.includes(c)));
    render(<App />);
    await openSessions();
    await waitFor(() => expect(relay.channels).toHaveBeenCalled());
    expect(screen.queryByText(/newer than the app process/)).not.toBeInTheDocument();
  });

  it('treats a process that cannot even list its channels as older too', async () => {
    relay.channels.mockRejectedValue(new Error("No handler registered for 'relay:channels'"));
    render(<App />);
    await openSessions();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Restart the app/);
  });
  it('points at a newer release as soon as it starts', async () => {
    relay.checkForUpdate.mockResolvedValue({ current: '0.1.0', latest: '0.2.0', newer: true, url: 'https://github.com/o/r/releases/tag/v0.2.0', notes: 'x', publishedAt: null, assetUrl: null, assetName: null, error: null });
    render(<App />);
    await openSessions();
    expect(await screen.findByText(/Relay Hub 0\.2\.0 is available/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the release' })).toHaveAttribute('href', 'https://github.com/o/r/releases/tag/v0.2.0');
  });

  it('says plainly when a session has moved to another directory under it', async () => {
    let push: ((s: SessionSummary[]) => void) | null = null;
    relay.onSessionsChanged.mockImplementation((l: (s: SessionSummary[]) => void) => {
      push = l;
      return () => undefined;
    });
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => push?.([s({ id: 'a', title: 'Alpha', cwd: '/moved/elsewhere' }), s({ id: 'b', title: 'Beta' })]));
    expect(await screen.findByRole('alert')).toHaveTextContent('/moved/elsewhere');
  });

  it('still puts the app process first, since nothing works until it restarts', async () => {
    relay.channels.mockResolvedValue(Object.values(IPC).filter((c) => c !== IPC.sessionStatus));
    render(<App />);
    await openSessions();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Restart the app/);
  });

  it('selects the agent a notification click names', async () => {
    let focus: ((id: string) => void) | null = null;
    relay.onFocusAgent.mockImplementation((l: (id: string) => void) => {
      focus = l;
      return () => undefined;
    });
    relay.agents.mockResolvedValue([agentFixture({ id: 'a1', issueKey: 'FCT-1' }), agentFixture({ id: 'a2', issueKey: 'FCT-2' })]);
    render(<App />);
    const seat = await screen.findByRole('button', { name: /FCT-2/ });
    expect(seat).toHaveAttribute('aria-pressed', 'false');
    act(() => focus!('a2'));
    expect(seat).toHaveAttribute('aria-pressed', 'true');
  });

  it('selects the agent a click named before the window was listening', async () => {
    relay.takeFocusAgent.mockResolvedValue('a2');
    relay.agents.mockResolvedValue([agentFixture({ id: 'a2', issueKey: 'FCT-2' })]);
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: /FCT-2/ })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('picks the agents repo from Settings and saves it', async () => {
    relay.pickAgentRepo.mockResolvedValue('/code/factorial');
    relay.setAgentRepo.mockResolvedValue(undefined);
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    await userEvent.click(screen.getByRole('button', { name: 'Elegir carpeta…' }));
    expect(relay.setAgentRepo).toHaveBeenCalledWith('/code/factorial');
    expect(await screen.findByText('/code/factorial')).toBeInTheDocument();
  });
});

describe('App collisions', () => {
  let relay: { [K in keyof RelayApi]: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    relay = {
      listSessions: vi.fn().mockResolvedValue([
        // both worked here moments ago: this is the clash that loses edits
        s({ id: 'a', title: 'Alpha', cwd: '/code/app', lastActivity: new Date().toISOString() }),
        s({ id: 'b', title: 'Beta', cwd: '/code/app', lastActivity: new Date().toISOString() }),
      ]),
      getTranscript: vi.fn().mockResolvedValue([]),
      onSessionsChanged: vi.fn(() => () => undefined),
      send: vi.fn(), interrupt: vi.fn(), decide: vi.fn(),
      runState: vi.fn().mockResolvedValue({ states: {}, approvals: [], questions: [], watches: [], gh: { state: 'ok' }, external: {}, queue: {} }),
      onRunnerEvent: vi.fn(() => () => undefined),
      watchCreate: vi.fn(), watchDelete: vi.fn(),
      listProjects: vi.fn().mockResolvedValue([]), createSession: vi.fn(),
      listCommands: vi.fn().mockResolvedValue([]),
      settings: vi.fn().mockResolvedValue({ allowAllActions: false, newSessionModel: null, claudeDefaultModel: null, claudeSettingsPath: '/home/.claude/settings.json' }), setAllowAllActions: vi.fn(),
      setNewSessionModel: vi.fn().mockResolvedValue(undefined), accountUsage: vi.fn(async () => ({ available: false, plan: null, windows: [], checkedAt: null })),
      newSessionModel: vi.fn(async () => ({ id: null, resolvedModel: null, source: 'unknown' })),
      availableModels: vi.fn().mockResolvedValue([]),
      pathForFile: vi.fn(() => ''), channels: vi.fn().mockResolvedValue(Object.values(IPC)),
      aside: vi.fn(), listModels: vi.fn().mockResolvedValue([]), setModel: vi.fn(),
      checkForUpdate: vi.fn().mockResolvedValue({ current: '0.1.0', latest: null, newer: false, url: null, notes: null, publishedAt: null, assetUrl: null, assetName: null, error: null }),
      sessionStatus: vi.fn().mockResolvedValue({ branch: null, lastCommit: null, uncommitted: 0, unpushed: 0, upstream: null, pr: null, checks: null, note: null }),
      accomplished: vi.fn().mockResolvedValue({ commits: [], files: [], moreFiles: 0, base: null, open: [], note: null }),
      downloadUpdate: vi.fn().mockResolvedValue('/Users/me/Downloads/Relay.zip'),
      crashReports: vi.fn().mockResolvedValue(false),
      setCrashReports: vi.fn().mockResolvedValue(undefined),
      updateMode: vi.fn().mockResolvedValue('packaged'),
      checkoutPlan: vi.fn().mockResolvedValue({ kind: 'up-to-date' as const, reason: null, branch: 'main', upstream: 'origin/main', commits: [], needsInstall: false }),
      applyCheckout: vi.fn().mockResolvedValue({ pulled: [], installed: false, error: null }),
      screenshots: vi.fn().mockResolvedValue([]),
      contextUse: vi.fn().mockResolvedValue(null),
      meetings: vi.fn().mockResolvedValue({ access: 'unavailable', next: null, leadMinutes: 5, error: null }),
      onMeetingsChanged: vi.fn(() => () => undefined),
      setMeetingLeadMinutes: vi.fn(),
      issues: vi.fn().mockResolvedValue({ issues: [], error: null }),
      agents: vi.fn().mockResolvedValue([]),
      agentWaits: vi.fn().mockResolvedValue([]),
      onAgentsChanged: vi.fn(() => () => undefined),
      onFocusAgent: vi.fn(() => () => undefined),
      launchAgent: vi.fn(),
      feedback: vi.fn(),
      resumeAgent: vi.fn(),
      answerAgentWait: vi.fn(),
      retireAgent: vi.fn(),
      deleteAgentWorktree: vi.fn(),
      setAgentRepo: vi.fn(),
      pickAgentRepo: vi.fn(),
      takeFocusAgent: vi.fn().mockResolvedValue(null),
    };
    Object.assign(window, { relay });
  });

  afterEach(() => Reflect.deleteProperty(window, 'relay'));

  it('warns as soon as a session sharing its directory is opened', async () => {
    render(<App />);
    await openSessions();
    await userEvent.click(await screen.findByText('Alpha'));
    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent(/same directory/i);
    expect(warning).toHaveTextContent('/code/app');
  });

});


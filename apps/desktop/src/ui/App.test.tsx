import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IPC, PUSH_CHANNELS, type RelayApi, type SessionSummary } from '@relay/shared';
import { App } from './App';
import { agentFixture } from './agentFixtures';
import { ownPrFixture, previewFixture } from './prFixtures';

const s = (over: Partial<SessionSummary>): SessionSummary => ({
  id: 'x', filePath: '/f', cwd: '/c', cwdExists: true, repo: 'repo', branch: 'main', title: 'T',
  lastActivity: new Date(Date.now() - 86_400_000).toISOString(), messageCount: 1, prNumber: null, prUrl: null, continuedIn: null,
  context: null, isStale: false, plan: null, recap: null, ask: null, fromDesktop: false, ...over,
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
      onSessionsChanged: vi.fn((l: (sessions: SessionSummary[]) => void) => {
        listeners.push(l);
        return () => undefined;
      }),
      decide: vi.fn().mockResolvedValue(undefined),
      runState: vi.fn().mockResolvedValue({ states: {}, approvals: [], questions: [], external: {}, queue: {} }),
      onRunnerEvent: vi.fn(() => () => undefined),
      settings: vi.fn().mockResolvedValue({ allowAllActions: false, newSessionModel: null, claudeDefaultModel: null, claudeSettingsPath: '/home/.claude/settings.json' }),
      setNewSessionModel: vi.fn().mockResolvedValue(undefined),
        accountUsage: vi.fn(async () => ({ available: false, plan: null, windows: [], checkedAt: null })),
      newSessionModel: vi.fn(async () => ({ id: null, resolvedModel: null, source: 'unknown' })),
      availableModels: vi.fn().mockResolvedValue([]),
      setAllowAllActions: vi.fn().mockResolvedValue(undefined),
      channels: vi.fn().mockResolvedValue(Object.values(IPC)),
      checkForUpdate: vi.fn().mockResolvedValue({ current: '0.1.0', latest: '0.1.0', newer: false, url: null, notes: null, publishedAt: null, assetUrl: null, assetName: null, error: null }),
      downloadUpdate: vi.fn().mockResolvedValue('/Users/me/Downloads/Relay.zip'),
      crashReports: vi.fn().mockResolvedValue(false),
      setCrashReports: vi.fn().mockResolvedValue(undefined),
      updateMode: vi.fn().mockResolvedValue('packaged'),
      checkoutPlan: vi.fn().mockResolvedValue({ kind: 'up-to-date' as const, reason: null, branch: 'main', upstream: 'origin/main', commits: [], needsInstall: false }),
      applyCheckout: vi.fn().mockResolvedValue({ pulled: [], installed: false, error: null }),
      meetings: vi.fn().mockResolvedValue({ access: 'unavailable', next: null, leadMinutes: 5, error: null }),
      onMeetingsChanged: vi.fn(() => () => undefined),
      prs: vi.fn().mockResolvedValue({ prs: [], error: null, checkedAt: null }),
      connections: vi.fn().mockResolvedValue({
        calendar: { ok: true, detail: 'Acceso concedido' },
        gh: { ok: true, detail: 'Sesión iniciada' },
        acli: { ok: true, detail: 'Sesión iniciada' },
      }),
      onPrsChanged: vi.fn(() => () => undefined),
      getAutofix: vi.fn().mockResolvedValue([]),
      setAutofix: vi.fn(),
      onAutofixChanged: vi.fn(() => () => undefined),
      setMeetingLeadMinutes: vi.fn(),
      issues: vi.fn().mockResolvedValue({ issues: [], error: null }),
      agents: vi.fn().mockResolvedValue([]),
      agentWaits: vi.fn().mockResolvedValue([]),
      agentMessages: vi.fn().mockResolvedValue([]),
      agentConversation: vi.fn().mockResolvedValue([]),
      sessionConversation: vi.fn().mockResolvedValue([
        { uuid: 'u1', role: 'assistant', timestamp: '2026-09-20T00:00:00.000Z', isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: 'Hecho en Alpha' }] },
      ]),
      messageSession: vi.fn().mockResolvedValue('send-1'),
      messageAgent: vi.fn(),
      saveAttachment: vi.fn(),
      resendAgentMessage: vi.fn(),
      onAgentsChanged: vi.fn(() => () => undefined),
      onFocusAgent: vi.fn(() => () => undefined),
      onFocusPr: vi.fn(() => () => undefined),
      onWindowShown: vi.fn(() => () => undefined),
      launchAgent: vi.fn(),
      launchPrAgent: vi.fn(),
      launchBriefAgent: vi.fn(),
      launchCleanupAgent: vi.fn(),
      getDiskSpace: vi.fn().mockResolvedValue(null),
      onDiskSpace: vi.fn(() => () => undefined),
      resumeAgent: vi.fn(),
      answerAgentWait: vi.fn(),
      retireAgent: vi.fn(),
      deleteAgentWorktree: vi.fn(),
      setAgentRepo: vi.fn(),
      pickAgentRepo: vi.fn(),
      takeFocusAgent: vi.fn().mockResolvedValue(null),
      takeFocusPr: vi.fn().mockResolvedValue(null),
      refreshPrs: vi.fn(),
      askReviewPreview: vi.fn(),
      askReviewSend: vi.fn(),
      setReviewChannelsPath: vi.fn(),
    };
    Object.assign(window, { relay });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'relay');
  });

  it('opens on the office floor', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: /Sala de reuniones/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Tu mesa/ })).toBeInTheDocument();
    expect(screen.getByText('Nada pendiente')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Zona de agentes/ })).toBeInTheDocument();
  });

  it('names the bin by the free space the app last read, and by each reading after it', async () => {
    const GB = 1024 ** 3;
    relay.getDiskSpace.mockResolvedValue({ freeBytes: 80 * GB, low: false });
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Liberar espacio: 80,0 GB libres' })).toBeInTheDocument();
    const push = relay.onDiskSpace.mock.calls[0]![0] as Parameters<RelayApi['onDiskSpace']>[0];
    act(() => push({ freeBytes: 12.3 * GB, low: true }));
    expect(screen.getByRole('button', { name: 'Liberar espacio: 12,3 GB libres, poco espacio' })).toBeInTheDocument();
  });

  it('gives the window a strip to drag it by', async () => {
    const { container } = render(<App />);
    expect(container.querySelector('.titlebar')).toBeInTheDocument();
  });

  it('checks the connections when Settings opens, and again only on request', async () => {
    render(<App />);
    expect(relay.connections).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    expect(await screen.findAllByText('Sesión iniciada')).toHaveLength(2);
    expect(relay.connections).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Comprobar de nuevo' }));
    expect(relay.connections).toHaveBeenCalledTimes(2);
  });

  it('says so when the connection check fails, and a retry replaces it', async () => {
    relay.connections.mockRejectedValueOnce(new Error('boom'));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    expect(await screen.findByText('No se pudo comprobar las conexiones')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Comprobar de nuevo' }));
    expect(await screen.findAllByText('Sesión iniciada')).toHaveLength(2);
    expect(screen.queryByText('No se pudo comprobar las conexiones')).not.toBeInTheDocument();
  });

  it('does not start a second check while one is running', async () => {
    let resolve!: (v: unknown) => void;
    relay.connections.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    expect(relay.connections).toHaveBeenCalledTimes(1);
    resolve({ calendar: { ok: true, detail: 'x' }, gh: { ok: true, detail: 'x' }, acli: { ok: true, detail: 'x' } });
  });

  it('opens settings, switches the theme, and shows when everything is allowed', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajustes' });
    expect(dialog).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Claro' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('relay.theme')).toBe('light');

    await userEvent.click(screen.getByRole('checkbox', { name: /Permitir todas las acciones/ }));
    expect(relay.setAllowAllActions).toHaveBeenCalledWith(true);
    expect(await screen.findByText(/permitiendo todas las acciones/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    expect(relay.setAllowAllActions).toHaveBeenLastCalledWith(false);
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  it('says plainly when the process behind the window is older than the window', async () => {
    relay.channels.mockResolvedValue(Object.values(IPC).filter((c) => c !== IPC.setAllowAllActions));
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/más nueva que el proceso de la app.*Reinicia/);
  });

  it('does not count push channels, which main sends and never handles, as missing', async () => {
    relay.channels.mockResolvedValue(Object.values(IPC).filter((c) => !PUSH_CHANNELS.includes(c)));
    render(<App />);
    await waitFor(() => expect(relay.channels).toHaveBeenCalled());
    expect(screen.queryByText(/más nueva que el proceso de la app/)).not.toBeInTheDocument();
  });

  it('treats a process that cannot even list its channels as older too', async () => {
    relay.channels.mockRejectedValue(new Error("No handler registered for 'relay:channels'"));
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Reinicia la app/);
  });
  it('points at a newer release as soon as it starts', async () => {
    relay.checkForUpdate.mockResolvedValue({ current: '0.1.0', latest: '0.2.0', newer: true, url: 'https://github.com/o/r/releases/tag/v0.2.0', notes: 'x', publishedAt: null, assetUrl: null, assetName: null, error: null });
    render(<App />);
    expect(await screen.findByText(/Relay Hub 0\.2\.0 está disponible/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Abrir la versión' })).toHaveAttribute('href', 'https://github.com/o/r/releases/tag/v0.2.0');
  });

  it('opens an agent’s conversation from its seat, and «← Oficina» goes back', async () => {
    relay.agents.mockResolvedValue([agentFixture({ id: 'a1', key: 'FCT-1' })]);
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /FCT-1/ }));
    expect(screen.getByRole('region', { name: 'Conversación de FCT-1' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Sala de reuniones/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '← Oficina' }));
    expect(screen.getByRole('heading', { name: /Sala de reuniones/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '← Oficina' })).not.toBeInTheDocument();
  });

  it('opens one of your sessions from the list, writes to it, and «← Oficina» goes back', async () => {
    render(<App />);
    const list = await screen.findByRole('region', { name: 'Sesiones' });
    await userEvent.click(await within(list).findByRole('button', { name: /Alpha/ }));
    const conversation = screen.getByRole('region', { name: 'Conversación de Alpha' });
    expect(await within(conversation).findByText('Hecho en Alpha')).toBeInTheDocument();
    expect(relay.sessionConversation).toHaveBeenCalledWith('a');
    await userEvent.type(screen.getByLabelText('Mensaje a la sesión'), 'sigue');
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(relay.messageSession).toHaveBeenCalledWith('a', 'sigue');
    await userEvent.click(screen.getByRole('button', { name: '← Oficina' }));
    expect(screen.getByRole('heading', { name: /Sala de reuniones/ })).toBeInTheDocument();
  });

  it('opens the conversation of the agent a notification click names', async () => {
    let focus: ((id: string) => void) | null = null;
    relay.onFocusAgent.mockImplementation((l: (id: string) => void) => {
      focus = l;
      return () => undefined;
    });
    relay.agents.mockResolvedValue([agentFixture({ id: 'a1', key: 'FCT-1' }), agentFixture({ id: 'a2', key: 'FCT-2' })]);
    render(<App />);
    await screen.findByRole('button', { name: /FCT-2/ });
    act(() => focus!('a1'));
    expect(screen.getByRole('region', { name: 'Conversación de FCT-1' })).toBeInTheDocument();
  });

  it('opens the conversation a click named before the window was listening', async () => {
    relay.takeFocusAgent.mockResolvedValue('a2');
    relay.agents.mockResolvedValue([agentFixture({ id: 'a2', key: 'FCT-2' })]);
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Conversación de FCT-2' })).toBeInTheDocument();
  });

  it('picks the agents repo from Settings and saves it', async () => {
    relay.pickAgentRepo.mockResolvedValue('/code/factorial');
    relay.setAgentRepo.mockResolvedValue(undefined);
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ajustes' }));
    await userEvent.click(screen.getByRole('button', { name: 'Elegir carpeta…' }));
    expect(relay.setAgentRepo).toHaveBeenCalledWith('/code/factorial');
    expect(await screen.findByText('/code/factorial')).toBeInTheDocument();
  });

  it('opens the view of one of your PRs from «Tu mesa» and goes back to the office', async () => {
    relay.prs.mockResolvedValue({ prs: [ownPrFixture()], error: null, checkedAt: null });
    relay.askReviewPreview.mockResolvedValue(previewFixture());
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ }));
    expect(screen.getByRole('region', { name: 'PR demo/relay#7' })).toBeInTheDocument();
    expect(relay.askReviewPreview).toHaveBeenCalledWith('demo/relay', 7);
    await userEvent.click(screen.getByRole('button', { name: '← Oficina' }));
    expect(screen.queryByRole('region', { name: 'PR demo/relay#7' })).toBeNull();
  });

  it('opens the PR view when a review notification is clicked', async () => {
    let focus: ((url: string) => void) | null = null;
    relay.onFocusPr.mockImplementation((l: (url: string) => void) => {
      focus = l;
      return () => undefined;
    });
    relay.prs.mockResolvedValue({ prs: [ownPrFixture()], error: null, checkedAt: null });
    relay.askReviewPreview.mockResolvedValue(previewFixture());
    render(<App />);
    await screen.findByRole('button', { name: /demo\/relay#7/ });
    act(() => focus!(ownPrFixture().url));
    expect(await screen.findByRole('button', { name: 'Pedir review' })).toBeInTheDocument();
  });

  it('a review notification shows the PR over an open agent, and leaves the agent when the PR is gone', async () => {
    let focusPr: ((url: string) => void) | null = null;
    let focusAgent: ((id: string) => void) | null = null;
    relay.onFocusPr.mockImplementation((l: (url: string) => void) => {
      focusPr = l;
      return () => undefined;
    });
    relay.onFocusAgent.mockImplementation((l: (id: string) => void) => {
      focusAgent = l;
      return () => undefined;
    });
    relay.agents.mockResolvedValue([agentFixture({ id: 'a1', key: 'FCT-1' })]);
    relay.prs.mockResolvedValue({ prs: [ownPrFixture()], error: null, checkedAt: null });
    relay.askReviewPreview.mockResolvedValue(previewFixture());
    render(<App />);
    await screen.findByRole('button', { name: /FCT-1/ });
    act(() => focusAgent!('a1'));
    act(() => focusPr!('https://github.com/demo/relay/pull/999'));
    expect(screen.getByRole('region', { name: 'Conversación de FCT-1' })).toBeInTheDocument();
    act(() => focusPr!(ownPrFixture().url));
    expect(await screen.findByRole('button', { name: 'Pedir review' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Conversación de FCT-1' })).toBeNull();
    act(() => focusAgent!('a1'));
    expect(screen.getByRole('region', { name: 'Conversación de FCT-1' })).toBeInTheDocument();
    act(() => focusPr!(ownPrFixture().url));
    expect(await screen.findByRole('button', { name: 'Pedir review' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Conversación de FCT-1' })).toBeNull();
  });

  it('opens the PR view a notification asked for before the window loaded', async () => {
    relay.takeFocusPr.mockResolvedValue(ownPrFixture().url);
    relay.prs.mockResolvedValue({ prs: [ownPrFixture()], error: null, checkedAt: null });
    relay.askReviewPreview.mockResolvedValue(previewFixture());
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Pedir review' })).toBeInTheDocument();
  });

  it('closes the PR view when the PR leaves the desk', async () => {
    let push: Parameters<RelayApi['onPrsChanged']>[0] = () => undefined;
    relay.onPrsChanged.mockImplementation((l: typeof push) => {
      push = l;
      return () => undefined;
    });
    relay.prs.mockResolvedValue({ prs: [ownPrFixture()], error: null, checkedAt: null });
    relay.askReviewPreview.mockResolvedValue(previewFixture());
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: /demo\/relay#7/ }));
    act(() => push({ prs: [], error: null, checkedAt: null }));
    expect(screen.queryByRole('region', { name: 'PR demo/relay#7' })).toBeNull();
  });

  it('shows the Slack token status and saves the review-channels path from Settings', async () => {
    relay.settings.mockResolvedValue({ allowAllActions: false, claudeDefaultModel: null, claudeSettingsPath: '/s.json', agentRepo: null, reviewChannelsPath: '/home/me/review-channels.json', slackTokenPresent: false });
    relay.setReviewChannelsPath.mockResolvedValue(undefined);
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ajustes' }));
    expect(await screen.findByText('Token de Slack: no')).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: 'Archivo review-channels.json' });
    expect(field).toHaveValue('/home/me/review-channels.json');
    await userEvent.clear(field);
    await userEvent.type(field, '/tmp/c.json');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar ruta' }));
    expect(relay.setReviewChannelsPath).toHaveBeenCalledWith('/tmp/c.json');
  });
});

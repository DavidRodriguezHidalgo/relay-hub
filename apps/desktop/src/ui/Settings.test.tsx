import { describe, expect, it, vi } from 'vitest';
import type { Agent, CheckoutPlan, ConnectionsState, MeetingsState, NewSessionModel } from '@relay/shared';
import { agentFixture } from './agentFixtures';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from './Settings';

const base = {
  usage: null,
  now: new Date('2026-10-02T08:30:00.000Z'),
  onRefreshUsage: vi.fn(),
  refreshingUsage: false,
  newSessionModel: null as NewSessionModel | null,
  onNewSessionModel: vi.fn(),
  claudeDefaultModel: null,
  claudeSettingsPath: '/home/.claude/settings.json',
  models: [],
  theme: 'dark' as const,
  onTheme: vi.fn(),
  allowAllActions: false, crashReports: false, onCrashReports: vi.fn(),
  onAllowAllActions: vi.fn(),
  onClose: vi.fn(),
  error: null,
  update: null,
  checkingUpdate: false,
  onCheckForUpdate: vi.fn(),
  downloadedTo: null,
  downloading: false,
  downloadError: null,
  onDownloadUpdate: vi.fn(),
  updateMode: 'packaged' as const,
  checkoutPlan: null,
  checkoutResult: null,
  pulling: false,
  onPull: vi.fn(),
  meetings: null as MeetingsState | null,
  connections: null as ConnectionsState | null,
  checkingConnections: false,
  connectionsFailed: false,
  onCheckConnections: vi.fn(),
  onMeetingLeadMinutes: vi.fn(),
  agentRepo: null as string | null,
  onPickAgentRepo: vi.fn(),
  retiredAgents: [] as Agent[],
  onDeleteAgentWorktree: vi.fn(),
  reviewChannelsPath: '/home/me/review-channels.json' as string | null,
  slackTokenPresent: null as boolean | null,
  onReviewChannelsPath: vi.fn(),
};

describe('Settings', () => {
  it('switches the theme', async () => {
    const onTheme = vi.fn();
    render(<Settings {...base} onTheme={onTheme} />);
    expect(screen.getByRole('radio', { name: 'Oscuro' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Claro' }));
    expect(onTheme).toHaveBeenCalledWith('light');
  });

  it('turns allowing everything on and off, and says what it covers', async () => {
    const onAllowAllActions = vi.fn();
    const { rerender } = render(<Settings {...base} onAllowAllActions={onAllowAllActions} />);
    const toggle = screen.getByRole('checkbox', { name: /Permitir todas las acciones/ });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(onAllowAllActions).toHaveBeenCalledWith(true);

    rerender(<Settings {...base} initialTab="about" allowAllActions onAllowAllActions={onAllowAllActions} />);
    expect(screen.getByRole('checkbox', { name: /Permitir todas las acciones/ })).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: /Permitir todas las acciones/ }));
    expect(onAllowAllActions).toHaveBeenLastCalledWith(false);
  });

  it('closes', async () => {
    const onClose = vi.fn();
    render(<Settings {...base} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('says why a change did not take, instead of leaving a dead control', () => {
    render(<Settings {...base} error="No handler registered for 'relay:setAllowAllActions'" />);
    expect(screen.getByRole('alert')).toHaveTextContent('relay:setAllowAllActions');
  });
  it('checks for updates on request and says where the app stands', async () => {
    const onCheckForUpdate = vi.fn();
    const { rerender } = render(<Settings {...base} initialTab="about" onCheckForUpdate={onCheckForUpdate} />);
    await userEvent.click(screen.getByRole('button', { name: 'Buscar actualizaciones' }));
    expect(onCheckForUpdate).toHaveBeenCalled();

    const done = { current: '0.1.0', latest: '0.1.0', newer: false, url: 'u', notes: null, publishedAt: null, assetUrl: null, assetName: null, error: null };
    rerender(<Settings {...base} initialTab="about" update={done} />);
    expect(screen.getByRole('status')).toHaveTextContent('Estás al día');
    expect(screen.getByText(/Relay Hub 0\.1\.0/)).toBeInTheDocument();

    rerender(<Settings {...base} initialTab="about" update={{ ...done, latest: '0.2.0', newer: true, notes: '- faster' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('La versión 0.2.0 está disponible');
    expect(screen.getByRole('link', { name: 'Abrir la versión' })).toHaveAttribute('target', '_blank');
    expect(screen.getByText('- faster')).toBeInTheDocument();

    rerender(<Settings {...base} initialTab="about" update={{ ...done, latest: null }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Todavía no se ha publicado ninguna versión');

    rerender(<Settings {...base} initialTab="about" update={{ ...done, error: 'GitHub answered 403' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('No se ha podido comprobar: GitHub answered 403');
  });
});

describe('Settings update button', () => {
  const offered = {
    current: '0.1.0', latest: '0.2.0', newer: true, url: 'https://github.com/o/r/releases/tag/v0.2.0',
    notes: '- faster', publishedAt: null, assetUrl: 'https://x/relay.zip', assetName: 'Relay-0.2.0.zip', error: null,
  };

  it('offers the download, shows the version on offer and what is new', async () => {
    const onDownloadUpdate = vi.fn();
    render(<Settings {...base} initialTab="about" update={offered} onDownloadUpdate={onDownloadUpdate} />);
    expect(screen.getByRole('status')).toHaveTextContent('La versión 0.2.0 está disponible');
    expect(screen.getByText('- faster')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Descargar la nueva versión' }));
    expect(onDownloadUpdate).toHaveBeenCalled();
  });

  it('says where the build landed and that it cannot replace itself', () => {
    render(<Settings {...base} initialTab="about" update={offered} downloadedTo="/Users/me/Downloads/Relay-0.2.0.zip" />);
    const done = screen.getAllByRole('status').map((n) => n.textContent).join(' ');
    expect(done).toContain('/Users/me/Downloads/Relay-0.2.0.zip');
    expect(done).toMatch(/no puede reemplazarse a sí misma/);
  });

  it('reports a download that failed rather than looking like it worked', () => {
    render(<Settings {...base} initialTab="about" update={offered} downloadError="the download answered 404" />);
    expect(screen.getByRole('alert')).toHaveTextContent('answered 404');
  });

  it('says so when the release has no build attached, instead of a button that does nothing', () => {
    render(<Settings {...base} initialTab="about" update={{ ...offered, assetUrl: null, assetName: null }} />);
    expect(screen.queryByRole('button', { name: /Descargar/ })).not.toBeInTheDocument();
    expect(screen.getByText(/no tiene ninguna build adjunta/)).toBeInTheDocument();
  });

  it('always says which version is running', () => {
    render(<Settings {...base} initialTab="about" update={{ ...offered, newer: false, latest: '0.1.0' }} />);
    expect(screen.getByText(/Relay Hub 0\.1\.0/)).toBeInTheDocument();
  });
});

describe('Settings in a git working copy', () => {
  const checkout = { updateMode: 'checkout' as const };
  const ready = {
    kind: 'ready' as const, reason: null, branch: 'main', upstream: 'origin/main',
    commits: [{ sha: 'aaaaaaaaaa', subject: 'first thing' }, { sha: 'bbbbbbbbbb', subject: 'second thing' }],
    needsInstall: false,
  };

  it('says what it will pull, and from where, before doing it', async () => {
    const onPull = vi.fn();
    render(<Settings {...base} initialTab="about" {...checkout} checkoutPlan={ready} onPull={onPull} />);
    expect(screen.getByText(/2 commits para traer de/)).toBeInTheDocument();
    expect(screen.getByText(/first thing/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hacer pull y actualizar esta copia de trabajo' }));
    expect(onPull).toHaveBeenCalled();
  });

  it('warns that the dependencies will be reinstalled when they changed', () => {
    render(<Settings {...base} initialTab="about" {...checkout} checkoutPlan={{ ...ready, needsInstall: true }} />);
    expect(screen.getByText(/se volverán a instalar las dependencias/)).toBeInTheDocument();
  });

  it('refuses with the reason, and offers no button at all', () => {
    render(<Settings {...base} initialTab="about" {...checkout} checkoutPlan={{
      ...ready, kind: 'refused', commits: [],
      reason: '2 files changed but not committed. Commit or put them aside yourself first — Relay will not touch them.',
    }} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/not committed/);
    expect(screen.queryByRole('button', { name: /pull/ })).not.toBeInTheDocument();
  });

  it('says what was pulled and to restart', () => {
    render(<Settings {...base} initialTab="about" {...checkout} checkoutPlan={{ ...ready, kind: 'up-to-date', commits: [] }}
      checkoutResult={{ pulled: [{ sha: 'a', subject: 'x' }], installed: true, error: null }} />);
    const said = screen.getAllByRole('status').map((n) => n.textContent).join(' ');
    expect(said).toMatch(/Se ha traído 1 commit/);
    expect(said).toMatch(/se han instalado las dependencias/);
    expect(said).toMatch(/Reinicia Relay/);
  });

  it('says when the pull worked but installing did not', () => {
    render(<Settings {...base} initialTab="about" {...checkout} checkoutPlan={{ ...ready, kind: 'up-to-date', commits: [] }}
      checkoutResult={{ pulled: [{ sha: 'a', subject: 'x' }], installed: false, error: 'The changes were pulled, but installing the dependencies failed: network down. Run pnpm install yourself.' }} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/pulled, but installing/);
  });

  it('never offers the packaged path in a working copy', () => {
    render(<Settings {...base} initialTab="about" {...checkout} checkoutPlan={{ ...ready, kind: 'up-to-date', commits: [] }}
      update={{ current: '0.1.0', latest: '0.2.0', newer: true, url: 'u', notes: null, publishedAt: null, assetUrl: 'https://x/z.zip', assetName: 'z.zip', error: null }} />);
    expect(screen.queryByRole('button', { name: /Descargar/ })).not.toBeInTheDocument();
    expect(screen.getByText(/al día con origin\/main/)).toBeInTheDocument();
  });
});

describe('Settings says which kind of copy this is', () => {
  it('names a checkout, and how a checkout updates', () => {
    render(<Settings {...base} initialTab="about" updateMode="checkout" />);
    expect(screen.getByText('ejecutando desde un checkout')).toBeInTheDocument();
    expect(screen.getByText(/se actualiza trayendo los commits de su rama/)).toBeInTheDocument();
    expect(screen.queryByText(/chat de Relay/)).not.toBeInTheDocument();
  });

  it('names an installed build, without the checkout note', () => {
    render(<Settings {...base} initialTab="about" updateMode="packaged" />);
    expect(screen.getByText('versión instalada')).toBeInTheDocument();
    expect(screen.queryByText(/se actualiza trayendo los commits de su rama/)).not.toBeInTheDocument();
  });
});

describe('Settings tells apart pulling, rebuilding and an unmerged change', () => {
  const plan = (over: Partial<CheckoutPlan>): CheckoutPlan => ({
    kind: 'up-to-date' as const, reason: null, branch: 'main', upstream: 'origin/main',
    commits: [], needsInstall: false, runningSha: 'aaaaaaa', headSha: 'aaaaaaa', ...over,
  });

  it('says to pull when commits are waiting', () => {
    render(<Settings {...base} initialTab="about" updateMode="checkout" checkoutPlan={plan({ commits: [{ sha: 'a', subject: 'x' }] })} />);
    expect(screen.getByText(/1 commit esperando en main/)).toBeInTheDocument();
  });

  it('says to restart when the checkout moved under the running app', () => {
    render(<Settings {...base} initialTab="about" updateMode="checkout" checkoutPlan={plan({ runningSha: 'old1234', headSha: 'new5678' })} />);
    expect(screen.getByText(/reiníciala para ejecutar new5678/)).toBeInTheDocument();
  });

  it('says nothing is missing locally, which leaves only an unmerged change', () => {
    render(<Settings {...base} initialTab="about" updateMode="checkout" checkoutPlan={plan({})} />);
    expect(screen.getByText(/aún no se ha fusionado/)).toBeInTheDocument();
  });
});

describe('Settings and the model new sessions start on', () => {
  const MODELS = [
    { id: 'default', name: 'Default (recommended)', description: '', resolvedModel: 'claude-opus-5[1m]', current: true },
    { id: 'sonnet', name: 'Sonnet', description: 'fast', resolvedModel: 'claude-sonnet-5', current: false },
  ];
  const RECOMMENDED = { id: 'default', resolvedModel: 'claude-opus-5[1m]', source: 'recommended' as const };

  it('says what a new session will run on, so it is not a surprise found out later', () => {
    render(<Settings {...base} models={MODELS} newSessionModel={RECOMMENDED} />);
    expect(screen.getByText(/Las sesiones nuevas usan Opus 5 \[1m\]/)).toBeInTheDocument();
  });

  it('says it ignores the saved default and leaves that file alone, naming both', () => {
    render(
      <Settings
        {...base}
        models={MODELS}
        newSessionModel={RECOMMENDED}
        claudeDefaultModel="claude-fable-5-1[1m]"
        claudeSettingsPath="/Users/someone/.claude/settings.json"
      />,
    );
    const note = screen.getByText(/Fable 5\.1/);
    expect(note).toHaveTextContent('/Users/someone/.claude/settings.json');
    expect(note).toHaveTextContent(/nunca escribe/);
  });

  it('offers only models the real source listed, with the one in use selected', () => {
    render(<Settings {...base} models={MODELS} newSessionModel={RECOMMENDED} />);
    const picker = screen.getByLabelText('Modelo para sesiones nuevas');
    expect(picker).toHaveValue('default');
    expect([...picker.querySelectorAll('option')].map((o) => o.value)).toEqual(['default', 'sonnet']);
  });

  it('names the recommended option in Spanish, and the others as the source does', () => {
    render(<Settings {...base} models={MODELS} newSessionModel={RECOMMENDED} />);
    const picker = screen.getByLabelText('Modelo para sesiones nuevas');
    expect([...picker.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Predeterminado (recomendado)', 'Sonnet']);
  });

  it('lets a model be chosen for new sessions', async () => {
    const onNewSessionModel = vi.fn();
    render(<Settings {...base} models={MODELS} newSessionModel={RECOMMENDED} onNewSessionModel={onNewSessionModel} />);
    await userEvent.selectOptions(screen.getByLabelText('Modelo para sesiones nuevas'), 'sonnet');
    expect(onNewSessionModel).toHaveBeenCalledWith('sonnet');
  });

  it('says so plainly when the model list could not be read, rather than naming a model it is not sure of', () => {
    render(<Settings {...base} models={[]} newSessionModel={{ id: null, resolvedModel: null, source: 'unknown' }} />);
    expect(screen.getByText(/No se ha podido leer la lista/)).toBeInTheDocument();
  });
});

describe('Settings tabs and the usage tab', () => {
  const usage = {
    available: true,
    plan: 'team',
    checkedAt: '2026-10-02T08:30:00.000Z',
    windows: [
      { kind: 'five-hour' as const, percent: 26, resetsAt: '2026-10-02T12:29:59.000Z' },
      { kind: 'seven-day' as const, percent: 53, resetsAt: '2026-10-06T03:59:59.000Z' },
    ],
  };

  it('has three tabs and starts on the one it was opened for', () => {
    render(<Settings {...base} initialTab="usage" usage={usage} />);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByRole('tab', { name: 'Uso' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Uso' })).toBeVisible();
  });

  it('opens on General when nothing asked for a particular tab', () => {
    render(<Settings {...base} usage={usage} />);
    expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true');
  });

  it('switches between tabs', async () => {
    render(<Settings {...base} usage={usage} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Uso' }));
    expect(screen.getByRole('tab', { name: 'Uso' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'false');
  });

  it('shows every window with its share and when it comes back', () => {
    render(<Settings {...base} initialTab="usage" usage={usage} />);
    const panel = within(screen.getByRole('tabpanel', { name: 'Uso' }));
    expect(panel.getByRole('meter', { name: 'Uso de sesión actual' })).toHaveAttribute('aria-valuenow', '26');
    expect(panel.getByRole('meter', { name: 'Uso de esta semana' })).toHaveAttribute('aria-valuenow', '53');
    expect(panel.getByText(/53% usado/)).toBeInTheDocument();
  });

  it('says where the figure comes from, since that is what the room here is for', () => {
    render(<Settings {...base} initialTab="usage" usage={usage} />);
    const panel = within(screen.getByRole('tabpanel', { name: 'Uso' }));
    expect(panel.getByText(/nada de aquí se estima ni se deduce/)).toBeInTheDocument();
    expect(panel.getByText(/experimental/)).toBeInTheDocument();
  });

  it('says it cannot read them rather than drawing an empty bar', () => {
    render(
      <Settings {...base} initialTab="usage" usage={{ available: false, plan: null, windows: [], checkedAt: 'x' }} />,
    );
    const panel = within(screen.getByRole('tabpanel', { name: 'Uso' }));
    expect(panel.getByText(/no puede leer tus límites de uso/)).toBeInTheDocument();
    expect(panel.queryByRole('meter')).toBeNull();
  });

  it('can be asked to check again', async () => {
    const onRefreshUsage = vi.fn();
    render(<Settings {...base} initialTab="usage" usage={usage} onRefreshUsage={onRefreshUsage} />);
    await userEvent.click(screen.getByRole('button', { name: 'Comprobar ahora' }));
    expect(onRefreshUsage).toHaveBeenCalled();
  });
});

describe('Settings › Reuniones', () => {
  const meetings = { access: 'granted' as const, next: null, leadMinutes: 5, error: null };

  it('saves a new lead time', () => {
    const onMeetingLeadMinutes = vi.fn();
    render(<Settings {...base} meetings={meetings} onMeetingLeadMinutes={onMeetingLeadMinutes} />);
    const field = screen.getByRole('spinbutton', { name: /Avisar con/ });
    expect(field).toHaveValue(5);
    fireEvent.change(field, { target: { value: '10' } });
    expect(onMeetingLeadMinutes).toHaveBeenCalledWith(10);
  });

  it('refuses a lead time outside 1–30 without asking the engine', () => {
    const onMeetingLeadMinutes = vi.fn();
    render(<Settings {...base} meetings={meetings} onMeetingLeadMinutes={onMeetingLeadMinutes} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: /Avisar con/ }), { target: { value: '31' } });
    expect(onMeetingLeadMinutes).not.toHaveBeenCalled();
    expect(screen.getByText('Entre 1 y 30 minutos')).toBeInTheDocument();
  });
});

describe('Settings › Conexiones', () => {
  const connections: ConnectionsState = {
    calendar: { ok: true, detail: 'Acceso concedido' },
    gh: { ok: false, detail: 'Sin sesión', fix: 'Ejecuta gh auth login' },
    acli: { ok: true, detail: 'Sesión iniciada' },
  };

  it('shows each connection with its detail, and what to do only for those that fail', () => {
    render(<Settings {...base} connections={connections} />);
    const section = screen.getByRole('region', { name: 'Conexiones' });
    expect(within(section).getByText('Calendario')).toBeInTheDocument();
    expect(within(section).getByText('Acceso concedido')).toBeInTheDocument();
    expect(within(section).getByText('Sin sesión')).toBeInTheDocument();
    expect(within(section).getByText('Ejecuta gh auth login')).toBeInTheDocument();
    expect(within(section).getByText('Sesión iniciada')).toBeInTheDocument();
    expect(within(section).getAllByText(/Ejecuta/)).toHaveLength(1);
  });

  it('says it is checking before the first answer', () => {
    render(<Settings {...base} connections={null} checkingConnections />);
    expect(within(screen.getByRole('region', { name: 'Conexiones' })).getByText('Comprobando…')).toBeInTheDocument();
  });

  it('says the check failed, and lets it be retried', async () => {
    const onCheckConnections = vi.fn();
    render(<Settings {...base} connections={null} connectionsFailed onCheckConnections={onCheckConnections} />);
    const section = screen.getByRole('region', { name: 'Conexiones' });
    expect(within(section).getByText('No se pudo comprobar las conexiones')).toBeInTheDocument();
    expect(within(section).queryByText('Comprobando…')).not.toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: 'Comprobar de nuevo' }));
    expect(onCheckConnections).toHaveBeenCalledOnce();
  });

  it('checks again on request', async () => {
    const onCheckConnections = vi.fn();
    render(<Settings {...base} connections={connections} onCheckConnections={onCheckConnections} />);
    await userEvent.click(screen.getByRole('button', { name: 'Comprobar de nuevo' }));
    expect(onCheckConnections).toHaveBeenCalledOnce();
  });

  it('no longer shows the calendar permission under Reuniones', () => {
    render(<Settings {...base} meetings={{ access: 'granted', next: null, leadMinutes: 5, error: null }} connections={connections} />);
    expect(screen.queryByText(/Permiso de calendario/)).not.toBeInTheDocument();
  });
});

describe('Settings › Agentes', () => {
  it('shows the agents’ repo and asks for a folder', async () => {
    const onPickAgentRepo = vi.fn();
    render(<Settings {...base} agentRepo="/code/factorial" onPickAgentRepo={onPickAgentRepo} />);
    expect(screen.getByText('/code/factorial')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Elegir carpeta…' }));
    expect(onPickAgentRepo).toHaveBeenCalled();
  });
});

describe('Settings › Agentes › retired folders', () => {
  const retired = agentFixture({ id: 'r1', key: 'FCT-7', title: 'Export CSV', state: 'retired', cwd: '/code/wt/fct-7' });

  it('lists a retired agent with its folder and deletes nothing when the confirm is cancelled', async () => {
    const onDeleteAgentWorktree = vi.fn().mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Settings {...base} retiredAgents={[retired]} onDeleteAgentWorktree={onDeleteAgentWorktree} />);
    expect(screen.getByText(/FCT-7 · Export CSV/)).toBeInTheDocument();
    expect(screen.getByText('/code/wt/fct-7')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Borrar carpeta…' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('/code/wt/fct-7'));
    expect(onDeleteAgentWorktree).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('deletes the folder once confirmed, and shows why git refused', async () => {
    const onDeleteAgentWorktree = vi.fn().mockRejectedValue(new Error('contains modified or untracked files'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<Settings {...base} retiredAgents={[retired]} onDeleteAgentWorktree={onDeleteAgentWorktree} />);
    await userEvent.click(screen.getByRole('button', { name: 'Borrar carpeta…' }));
    expect(onDeleteAgentWorktree).toHaveBeenCalledWith('r1');
    expect(await screen.findByRole('alert')).toHaveTextContent('contains modified or untracked files');
    confirm.mockRestore();
  });
});

describe('Settings review requests', () => {
  it('says a Slack token is saved, without any setup help', () => {
    render(<Settings {...base} slackTokenPresent />);
    expect(screen.getByText('Token de Slack: sí')).toBeInTheDocument();
    expect(screen.queryByText(/llavero/)).toBeNull();
  });

  it('says there is no Slack token and gives the steps, with the command and no token', () => {
    const { container } = render(<Settings {...base} slackTokenPresent={false} />);
    expect(screen.getByText('Token de Slack: no')).toBeInTheDocument();
    expect(screen.getByText(/Sin token, Relay envía con un agente de Claude y el conector de Slack/)).toBeInTheDocument();
    expect(screen.getByText(/api\.slack\.com\/apps/)).toBeInTheDocument();
    expect(screen.getByText(/User Token Scopes/)).toBeInTheDocument();
    expect(screen.getByText(/User OAuth Token/)).toBeInTheDocument();
    expect(screen.getByText('security add-generic-password -U -s factorial-office-slack -a "$USER" -w').tagName).toBe('CODE');
    expect(container.textContent).not.toMatch(/xoxp-[A-Za-z0-9]/);
  });

  it('says nothing about the token before it is known', () => {
    render(<Settings {...base} />);
    expect(screen.queryByText(/Token de Slack/)).toBeNull();
  });

  it('shows the review-channels file and saves a new path', async () => {
    const onReviewChannelsPath = vi.fn();
    render(<Settings {...base} onReviewChannelsPath={onReviewChannelsPath} />);
    const field = screen.getByRole('textbox', { name: 'Archivo review-channels.json' });
    expect(field).toHaveValue('/home/me/review-channels.json');
    await userEvent.clear(field);
    await userEvent.type(field, '/tmp/channels.json');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar ruta' }));
    expect(onReviewChannelsPath).toHaveBeenCalledWith('/tmp/channels.json');
  });

  it('goes back to the default file when the path is left empty', async () => {
    const onReviewChannelsPath = vi.fn();
    render(<Settings {...base} onReviewChannelsPath={onReviewChannelsPath} />);
    await userEvent.clear(screen.getByRole('textbox', { name: 'Archivo review-channels.json' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar ruta' }));
    expect(onReviewChannelsPath).toHaveBeenCalledWith(null);
  });
});

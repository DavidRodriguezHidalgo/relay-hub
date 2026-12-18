import { app, BrowserWindow, dialog, Notification, shell } from 'electron';
import type { DiskSpace, MeetingsState } from '@relay/shared';
import { applyCheckout, downloadRelease, inspectCheckout, repoFromPackage } from '@relay/engine';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { ipcMain } from 'electron';
import { IPC, mayOpenExternally } from '@relay/shared';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { agentsDisabledSender, JiraClient, RelayEngine, type AgentClient } from '@relay/engine';
import { registerEngineIpc } from './ipc';
import { readSlackToken } from './slack-token';
import { loadWhenServing } from './dev-server-load';
import { createCalendarReader } from './calendar-reader';
import { meetingNotification } from './meeting-notification';
import { prNotification } from './pr-notification';
import { reviewNotification } from './review-notification';
import { agentNotification } from './agent-notification';
import { sessionNotification } from './session-notification';
import { nextDiskState, readDiskSpace, sameDiskView } from './disk-space';
import { createTray } from './tray';
import { calendarAlert, trayTitle } from './calendar-status';
import { startCrashReporting, reportingChoice, setReportingChoice } from './telemetry';
import { withHomebrewPath } from './homebrew-path';
import { quitLabel, quitTitle } from './quit-warning';

// MAIN_WINDOW_VITE_DEV_SERVER_URL and MAIN_WINDOW_VITE_NAME are declared by forge.env.d.ts.

// before anything runs gh, acli or open
process.env.PATH = withHomebrewPath(process.env.PATH);

/**
 * Set by the e2e runs: no Claude Code process starts, since one signs in to the real Claude account.
 * Usage and the model list read as unknown, and launching an agent fails; the Slack sender starts no agent either,
 * and the Slack token is never read from the Keychain.
 */
const noAgentRuntime: AgentClient | undefined = process.env.RELAY_NO_AGENT_RUNTIME
  ? {
      start: () => {
        throw new Error('RELAY_NO_AGENT_RUNTIME is set: Claude Code is not started');
      },
    }
  : undefined;

let engine: RelayEngine | null = null;
// Notifications stay referenced until clicked or closed; Electron drops the handlers of collected ones.
const liveNotifications = new Set<Notification>();
/** The agent the last notification click named, kept until the window takes it: a window the click creates is not listening yet. */
let focusAgentId: string | null = null;
let focusPrUrl: string | null = null;

/** A bundled file: in the app's Resources folder when packaged, under apps/desktop when run from the checkout. */
function bundledFile(checkoutPath: string, name: string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : join(__dirname, '..', '..', checkoutPath, name);
}

/**
 * Crash reporting starts before anything else, because a failure during startup is exactly the
 * one nobody can report by hand — the window never appears to report it from.
 */
function beginReporting(): void {
  startCrashReporting({
    userDataDir: app.getPath('userData'),
    home: homedir(),
    release: `relay-hub@${app.getVersion()}`,
    packaged: app.isPackaged,
  });
}
beginReporting();

/** Links leave the app through the system browser; the renderer never navigates away. */
function keepNavigationInside(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (mayOpenExternally(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) {
      event.preventDefault();
      if (mayOpenExternally(url)) void shell.openExternal(url);
    }
  });
}

/** Version and repository from the app's own package.json; releases live there. */
function releasesFor(application: typeof app): { repo: string; currentVersion: string } | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(application.getAppPath(), 'package.json'), 'utf8')) as { repository?: unknown };
    const repo = repoFromPackage(pkg.repository);
    return repo ? { repo, currentVersion: application.getVersion() } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Shows the app icon in the Dock when running from the checkout. The icon named in
 * forge.config only reaches a packaged build, so a `pnpm dev` run would otherwise carry
 * Electron's own icon.
 */
function showDockIcon(): void {
  if (app.isPackaged || !app.dock) return;
  const icon = join(__dirname, '..', '..', 'assets', 'icon.png');
  if (existsSync(icon)) app.dock.setIcon(icon);
}

function showWindow(): BrowserWindow {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    titleBarStyle: 'hiddenInset',
    webPreferences: { preload: join(__dirname, 'preload.js') },
  });
  keepNavigationInside(win);
  const tellShown = (shown: boolean) => () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.windowShown, shown);
  };
  win.on('minimize', tellShown(false));
  win.on('hide', tellShown(false));
  win.on('restore', tellShown(true));
  win.on('show', tellShown(true));
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    // Forge starts Electron before Vite is listening; a load that fails once must not stay blank
    void loadWhenServing(win, MAIN_WINDOW_VITE_DEV_SERVER_URL).catch((err: unknown) =>
      dialog.showErrorBox('Relay Hub no ha podido conectar con el servidor de desarrollo', err instanceof Error ? err.message : String(err)),
    );
  } else {
    void win.loadFile(join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }
  return win;
}

/** Shows a notification that runs `onClick` when clicked, kept referenced until clicked or closed. */
function notify(title: string, body: string, onClick: () => void): void {
  const notification = new Notification({ title, body });
  const release = () => liveNotifications.delete(notification);
  notification.on('click', () => {
    release();
    onClick();
  });
  notification.on('close', release);
  liveNotifications.add(notification);
  notification.show();
}

/** Notifies when an agent needs the user, finishes or gets stuck; a click shows that agent in the window. */
function watchAgents(current: RelayEngine): void {
  current.onAgentEvent((e) => {
    const { title, body } = agentNotification(e, current.agentWaits());
    notify(title, body, () => {
      focusAgentId = e.agent.id;
      showWindow().webContents.send(IPC.focusAgent, e.agent.id);
    });
  });
}

/** Notifies for each PR that newly needs the user, and for each new review on the user's PRs. A click opens the PR on GitHub or its view in the window. */
function watchPrs(current: RelayEngine): void {
  current.onPrAlert((pr) => {
    const { title, body } = prNotification(pr);
    notify(title, body, () => void shell.openExternal(pr.url));
  });
  current.onPrReview((a) => {
    const { title, body } = reviewNotification(a);
    notify(title, body, () => {
      focusPrUrl = a.pr.url;
      showWindow().webContents.send(IPC.focusPr, a.pr.url);
    });
  });
}

/** Measures the home disk at start, every five minutes and when the window gains focus; warns once when it turns low. */
function watchDisk(): void {
  let last: DiskSpace | null = null;
  let known: DiskSpace | null = null;
  ipcMain.handle(IPC.getDiskSpace, () => last);
  const measure = async () => {
    const next = await readDiskSpace(homedir());
    const state = nextDiskState(known, next);
    const changed = !sameDiskView(last, next);
    known = state.known;
    last = next;
    if (state.notice) notify(state.notice.title, state.notice.body, showWindow);
    if (changed) for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IPC.diskSpace, next);
  };
  void measure();
  setInterval(() => void measure(), 5 * 60_000);
  app.on('browser-window-focus', () => void measure());
}

/** Meeting reminders, the menu bar line and the lost-calendar warning; called before the first read can answer. */
function watchMeetings(current: RelayEngine): void {
  current.onReminder((reminder) => {
    const { title, body } = meetingNotification(reminder, new Date());
    const { link } = reminder.meeting;
    notify(title, body, () => {
      if (link) void shell.openExternal(link);
      else showWindow();
    });
  });
  const tray = createTray({ icon: bundledFile('assets', 'trayTemplate.png'), onOpen: showWindow, onQuit: () => app.quit() });
  let armed = true;
  const show = (state: MeetingsState) => {
    tray.setTitle(trayTitle(state));
    const alert = calendarAlert(armed, state);
    armed = alert.armed;
    if (alert.notify) {
      notify('Relay Hub no puede ver tu calendario', 'Activa RelayCalendar en Ajustes del Sistema → Privacidad y seguridad → Calendarios', showWindow);
    }
  };
  show(current.meetings());
  current.onMeetings(show);
}

async function start(): Promise<void> {
  const runCommand = promisify(execFile);
  engine = await RelayEngine.start({
    projectsDir: process.env.RELAY_PROJECTS_DIR ?? join(homedir(), '.claude', 'projects'),
    dbPath: join(app.getPath('userData'), 'relay.db'),
    attachmentsDir: join(app.getPath('userData'), 'attachments'),
    updates: releasesFor(app),
    jira: new JiraClient(),
    agent: noAgentRuntime,
    viaAgent: noAgentRuntime ? agentsDisabledSender : undefined,
    readToken: noAgentRuntime ? async () => null : () => readSlackToken(),
    // transcripts of the removed central chat
    hiddenCwds: [join(app.getPath('userData'), 'orchestrator')],
    readCalendar: createCalendarReader({
      helperApp: bundledFile('native/build', 'RelayCalendar.app'),
      exec: async (cmd, args, timeoutMs) => {
        await runCommand(cmd, args, { timeout: timeoutMs, killSignal: 'SIGKILL' });
      },
      readFile: (path) => readFile(path, 'utf8'),
      removeFile: (path) => rm(path, { force: true }),
      tempFile: () => join(app.getPath('temp'), `relay-calendar-${randomUUID()}.json`),
    }),
  });
  watchMeetings(engine);
  watchAgents(engine);
  watchPrs(engine);
  watchDisk();
  engine.onError((err) => console.error('[relay] indexing problem:', err.message));
  registerEngineIpc(engine);
  // unsigned builds cannot install over themselves, so this fetches the build and shows it
  // a working copy updates by pulling; a packaged build by being replaced
  const checkoutDir = app.getAppPath();
  const run = async (cmd: string, args: string[], cwd: string) => {
    const { stdout } = await runCommand(cmd, args, { cwd, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
    return { stdout };
  };
  ipcMain.handle(IPC.takeFocusAgent, () => {
    const id = focusAgentId;
    focusAgentId = null;
    return id;
  });
  ipcMain.handle(IPC.takeFocusPr, () => {
    const url = focusPrUrl;
    focusPrUrl = null;
    return url;
  });
  ipcMain.handle(IPC.pickAgentRepo, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return canceled ? null : (filePaths[0] ?? null);
  });
  ipcMain.handle(IPC.crashReports, () => reportingChoice(app.getPath('userData')) === 'yes');
  // only the choice is written: the SDK cannot be started once the app is ready, so it is read
  // at the next launch rather than re-initialised into an error of its own
  ipcMain.handle(IPC.setCrashReports, (_event, on: boolean) => setReportingChoice(app.getPath('userData'), on));
  ipcMain.handle(IPC.updateMode, () => (app.isPackaged ? 'packaged' : 'checkout'));
  // the commit this process started from: a pull afterwards leaves the window showing old code,
  // which is indistinguishable from an unmerged change unless we say which it is
  const shaNow = async () => {
    try {
      return (await run('git', ['rev-parse', 'HEAD'], checkoutDir)).stdout.trim() || null;
    } catch {
      return null;
    }
  };
  const runningSha = await shaNow();
  ipcMain.handle(IPC.checkoutPlan, async () => ({
    ...(await inspectCheckout(checkoutDir, run)),
    runningSha,
    headSha: await shaNow(),
  }));
  ipcMain.handle(IPC.applyCheckout, () => applyCheckout(checkoutDir, run));
  ipcMain.handle(IPC.downloadUpdate, async (_event, url: string, name: string) => {
    const path = await downloadRelease({
      url,
      name,
      directory: app.getPath('downloads'),
      join,
      fetch: (u) => fetch(u),
      writeFile: (p, data) => writeFile(p, data),
    });
    shell.showItemInFolder(path);
    return path;
  });
  engine.onEvent((event) => {
    if (!engine) return;
    const note = sessionNotification(event, engine.agents());
    if (note) new Notification(note).show();
  });
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true });
  showDockIcon();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

void app.whenReady().then(() =>
  start().catch((err: unknown) => {
    dialog.showErrorBox('Relay Hub no ha podido arrancar', err instanceof Error ? err.message : String(err));
    app.quit();
  }),
);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Interrupt driven sessions and wait for them before exiting, so transcripts stay resumable
// and no `claude` process is left orphaned mid-write.
let quitting = false;
let confirming = false;

/** Asks before quitting while sessions are mid-turn; quitting interrupts them. */
async function confirmQuit(active: { title: string; state: string; background: number }[]): Promise<boolean> {
  if (active.length === 0) return true;
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Salir', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    message: quitTitle(active),
    detail: `${active.map((s) => `• ${s.title} (${quitLabel(s)})`).join('\n')}\n\nSalir los interrumpe.`,
  });
  return response === 0;
}

app.on('before-quit', (event) => {
  if (quitting || !engine) return;
  event.preventDefault();
  if (confirming) return;
  confirming = true;
  const current = engine;
  void confirmQuit(current.activeSessions()).then((ok) => {
    confirming = false;
    if (!ok) return;
    quitting = true;
    void current.close().finally(() => app.exit(0));
  });
});

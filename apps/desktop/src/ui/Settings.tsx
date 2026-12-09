import type { Agent, CheckoutPlan, CheckoutResult, ConnectionCheck, ConnectionsState, MeetingsState, UpdateCheck, UpdateMode } from '@relay/shared';
import { modelLabel, newSessionModelSentence, type ModelChoice, type NewSessionModel } from '@relay/shared';
import { useState } from 'react';
import type { AccountUsage } from '@relay/shared';
import { UsageTab } from './UsageTab';
import type { Theme } from './theme';
import { checkoutStanding } from './checkoutStanding';
import { deleteFolderQuestion } from './agentStates';

interface Props {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  allowAllActions: boolean;
  onAllowAllActions: (on: boolean) => void;
  crashReports: boolean;
  onCrashReports: (on: boolean) => void;
  /** What a new session will run on, or null before it has been looked up. */
  newSessionModel: NewSessionModel | null;
  onNewSessionModel: (model: string) => void;
  /** What Claude Code would pick on its own, and where that is saved. */
  claudeDefaultModel: string | null;
  claudeSettingsPath: string;
  /** Models a new session could run on; empty until they have been asked for. */
  models: ModelChoice[];
  /** Which tab to open on; the usage pill in the title strip opens straight onto Usage. */
  initialTab?: 'general' | 'usage' | 'about';
  usage: AccountUsage | null;
  now: Date;
  onRefreshUsage: () => void;
  refreshingUsage: boolean;
  /** Why the last change did not take, when it did not. */
  error: string | null;
  onClose: () => void;
  /** The last update check, or null before one has run. */
  update: UpdateCheck | null;
  checkingUpdate: boolean;
  onCheckForUpdate: () => void;
  /** Where the downloaded build landed, once it has been fetched. */
  downloadedTo: string | null;
  downloading: boolean;
  downloadError: string | null;
  onDownloadUpdate: () => void;
  /** How this copy updates; the other path is not offered. */
  updateMode: UpdateMode;
  checkoutPlan: CheckoutPlan | null;
  checkoutResult: CheckoutResult | null;
  pulling: boolean;
  onPull: () => void;
  /** The calendar's state, or null before it has been read. */
  meetings: MeetingsState | null;
  onMeetingLeadMinutes: (minutes: number) => void;
  /** Whether the calendar, gh and acli work, or null before the first check has answered. */
  connections: ConnectionsState | null;
  checkingConnections: boolean;
  /** The last check could not run at all; shown until a check answers. */
  connectionsFailed: boolean;
  onCheckConnections: () => void;
  /** Where agents make their worktrees; null until one is chosen. */
  agentRepo: string | null;
  onPickAgentRepo: () => void;
  /** Retired agents whose folder is still on disk. */
  retiredAgents: Agent[];
  /** Rejects with the reason git refused. */
  onDeleteAgentWorktree: (agentId: string) => Promise<void>;
}

/** The order the connections are listed in, with the name each answers to. */
const CONNECTION_ROWS = [
  { id: 'calendar', label: 'Calendario' },
  { id: 'gh', label: 'gh' },
  { id: 'acli', label: 'acli' },
] as const;

function ConnectionRow({ label, check }: { label: string; check: ConnectionCheck }) {
  return (
    <li className="settings__row">
      <strong>{label}</strong>
      <span>{check.detail}</span>
      {!check.ok && <span className="settings__note">{check.fix}</span>}
    </li>
  );
}

/** One line saying where the app stands against its releases. */
function updateLine(u: UpdateCheck): string {
  if (u.error) return `Couldn’t check: ${u.error}`;
  if (u.latest === null) return 'No release has been published yet.';
  if (u.newer) return `Version ${u.latest} is available.`;
  return `You’re up to date (${u.latest} is the newest release).`;
}

/** Three, so Settings has structure without becoming somewhere you have to navigate. */
const TABS = [
  { id: 'general', label: 'General' },
  { id: 'usage', label: 'Usage' },
  { id: 'about', label: 'About' },
] as const;

export type SettingsTab = (typeof TABS)[number]['id'];

export function Settings(p: Props) {
  const [tab, setTab] = useState<SettingsTab>(p.initialTab ?? 'general');
  /** What was last typed in the lead-time field; null until it is edited, so the saved value shows. */
  const [leadDraft, setLeadDraft] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteFolder = (a: Agent) => {
    if (!a.cwd || !window.confirm(deleteFolderQuestion(a.cwd))) return;
    setDeleteError(null);
    p.onDeleteAgentWorktree(a.id).catch((e: unknown) => setDeleteError(e instanceof Error ? e.message : String(e)));
  };
  const leadValid = (v: string) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 30;
  return (
    <div className="settings-backdrop" onClick={p.onClose}>
      <div className="settings" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <header className="settings__header">
          <h2>Settings</h2>
          <button type="button" onClick={p.onClose}>
            Close
          </button>
        </header>

        {p.error && (
          <p role="alert" className="error">
            {p.error}
          </p>
        )}

        <nav className="settings__tabs" role="tablist" aria-label="Settings sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`settings-panel-${t.id}`}
              className={tab === t.id ? 'settings__tab settings__tab--on' : 'settings__tab'}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div role="tabpanel" id="settings-panel-general" aria-labelledby="settings-tab-general" hidden={tab !== 'general'}>
        <section className="settings__section">
          <h3>Appearance</h3>
          {(['dark', 'light'] as const).map((t) => (
            <label key={t} className="settings__row">
              <input type="radio" name="theme" checked={p.theme === t} onChange={() => p.onTheme(t)} />
              {t === 'dark' ? 'Dark' : 'Light'}
            </label>
          ))}
        </section>

        <section className="settings__section">
          <h3>Actions</h3>
          <label className="settings__row">
            <input
              type="checkbox"
              checked={p.allowAllActions}
              onChange={(e) => p.onAllowAllActions(e.target.checked)}
            />
            Allow all actions without asking
          </label>
          <p className="settings__note">
            Sessions Relay drives will run everything, including destructive commands and work outside their own
            folder, without stopping for you. It does not change a session you run yourself in a terminal, and does not
            override a session’s own settings. It applies to every session Relay drives.
          </p>
        </section>
        <section className="settings__section">
          <h3>New sessions</h3>
          <label className="settings__row">
            Model
            <select
              aria-label="Model for new sessions"
              value={p.newSessionModel?.id ?? ''}
              onChange={(e) => p.onNewSessionModel(e.target.value)}
            >
              {/* a stored choice the list no longer offers matches no option; without this the
                  select would show nothing while the note underneath names a model */}
              {!p.models.some((m) => m.id === p.newSessionModel?.id) && <option value="">—</option>}
              {p.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <p className="settings__note">{newSessionModelSentence(p.newSessionModel)}</p>
          <p className="settings__note">
            {p.claudeDefaultModel
              ? `Relay asks for this model by name every time it starts a session. Your own saved default (${modelLabel(
                  p.claudeDefaultModel,
                )}, in ${p.claudeSettingsPath}) is left to the sessions you start yourself — Relay does not use it and never writes to that file.`
              : `Relay asks for this model by name every time it starts a session, so nothing it starts depends on the saved default in ${p.claudeSettingsPath}. Relay never writes to that file.`}
          </p>
        </section>
        <section className="settings__section">
          <h3>Crash reports</h3>
          <label className="settings__row">
            <input type="checkbox" checked={p.crashReports} onChange={(e) => p.onCrashReports(e.target.checked)} />
            Send crash reports
          </label>
          <p className="settings__note">
            A report says what failed and where in Relay it happened. File paths, branch names and session titles are
            removed first, and nothing from your conversations is included. This takes effect the next time Relay
            starts, and a copy run from a checkout never reports at all.
          </p>
        </section>
        <section className="settings__section">
          <h3>Reuniones</h3>
          <label className="settings__row">
            Avisar con
            <input
              type="number"
              min={1}
              max={30}
              className="settings__minutes"
              value={leadDraft ?? String(p.meetings?.leadMinutes ?? '')}
              onChange={(e) => {
                const v = e.target.value;
                setLeadDraft(v);
                if (leadValid(v)) p.onMeetingLeadMinutes(Number(v));
              }}
            />
            minutos de antelación
          </label>
          {leadDraft !== null && !leadValid(leadDraft) && (
            <p role="alert" className="error">
              Entre 1 y 30 minutos
            </p>
          )}
        </section>
        <section className="settings__section" aria-labelledby="settings-connections">
          <h3 id="settings-connections">Conexiones</h3>
          {p.connections ? (
            <ul className="settings__list">
              {CONNECTION_ROWS.map((r) => (
                <ConnectionRow key={r.id} label={r.label} check={p.connections![r.id]} />
              ))}
            </ul>
          ) : (
            <p className="settings__note">
              {p.connectionsFailed && !p.checkingConnections ? 'No se pudo comprobar las conexiones' : 'Comprobando…'}
            </p>
          )}
          <button type="button" disabled={p.checkingConnections} onClick={p.onCheckConnections}>
            Comprobar de nuevo
          </button>
        </section>
        <section className="settings__section">
          <h3>Agentes</h3>
          <p className="settings__row">
            Repo
            <code>{p.agentRepo ?? '—'}</code>
            <button type="button" onClick={p.onPickAgentRepo}>
              Elegir carpeta…
            </button>
          </p>
          {p.retiredAgents.length > 0 && <p className="settings__note">Agentes retirados con carpeta</p>}
          {p.retiredAgents.map((a) => (
            <p key={a.id} className="settings__row">
              <span>
                {a.issueKey} · {a.issueTitle}
              </span>
              <code>{a.cwd}</code>
              <button type="button" onClick={() => deleteFolder(a)}>
                Borrar carpeta…
              </button>
            </p>
          ))}
          {deleteError && (
            <p role="alert" className="error">
              {deleteError}
            </p>
          )}
        </section>
        </div>

        <div role="tabpanel" id="settings-panel-usage" aria-labelledby="settings-tab-usage" hidden={tab !== 'usage'}>
          <UsageTab usage={p.usage} now={p.now} onRefresh={p.onRefreshUsage} refreshing={p.refreshingUsage} />
        </div>

        <div role="tabpanel" id="settings-panel-about" aria-labelledby="settings-tab-about" hidden={tab !== 'about'}>
        <section className="settings__section">
          <h3>About</h3>
          <p className="settings__row">
            Relay Hub {p.update ? p.update.current : ''}
            <span className="settings__build">
              {p.updateMode === 'checkout' ? 'running from a checkout' : 'installed build'}
            </span>
            <button type="button" disabled={p.checkingUpdate} onClick={p.onCheckForUpdate}>
              {p.checkingUpdate ? 'Checking…' : 'Check for updates'}
            </button>
          </p>
          {p.updateMode === 'checkout' && (
            <p className="settings__note">
              A checkout also gives each session its own message box and its “/” menu. An installed build
              does not: sessions are driven from the Relay chat there.
            </p>
          )}
          {p.update && (
            <p role="status" className="settings__note">
              {updateLine(p.update)}
              {p.update.newer && p.update.url && (
                <>
                  {' '}
                  <a href={p.update.url} target="_blank" rel="noreferrer">
                    Open the release
                  </a>
                </>
              )}
            </p>
          )}
          {p.update?.newer && p.update.notes && <pre className="settings__notes">{p.update.notes}</pre>}
          {p.updateMode === 'checkout' && checkoutStanding(p.checkoutPlan) && (
            <p className={`settings__standing settings__standing--${checkoutStanding(p.checkoutPlan)!.kind}`}>
              {checkoutStanding(p.checkoutPlan)!.message}
            </p>
          )}
          {p.updateMode === 'checkout' && p.checkoutPlan && (
            <div className="settings__update">
              {p.checkoutPlan.kind === 'up-to-date' && (
                <span className="settings__note">This working copy is level with {p.checkoutPlan.upstream}.</span>
              )}
              {p.checkoutPlan.kind === 'refused' && (
                <p role="alert" className="error">
                  {p.checkoutPlan.reason}
                </p>
              )}
              {p.checkoutPlan.kind === 'ready' && (
                <>
                  <p className="settings__note">
                    {p.checkoutPlan.commits.length} commit{p.checkoutPlan.commits.length === 1 ? '' : 's'} to pull from{' '}
                    {p.checkoutPlan.upstream} into {p.checkoutPlan.branch}
                    {p.checkoutPlan.needsInstall ? ', and the dependencies will be installed again' : ''}.
                  </p>
                  <ul className="settings__commits">
                    {p.checkoutPlan.commits.map((c) => (
                      <li key={c.sha}>
                        <code>{c.sha.slice(0, 7)}</code> {c.subject}
                      </li>
                    ))}
                  </ul>
                  <button type="button" disabled={p.pulling} onClick={p.onPull}>
                    {p.pulling ? 'Pulling…' : 'Pull and update this working copy'}
                  </button>
                </>
              )}
              {p.checkoutResult && (
                <p role="status" className="settings__note">
                  Pulled {p.checkoutResult.pulled.length} commit
                  {p.checkoutResult.pulled.length === 1 ? '' : 's'}
                  {p.checkoutResult.installed ? ' and installed the dependencies' : ''}. Restart Relay to run it.
                </p>
              )}
              {p.checkoutResult?.error && (
                <p role="alert" className="error">
                  {p.checkoutResult.error}
                </p>
              )}
            </div>
          )}
          {p.updateMode === 'packaged' && p.update?.newer && (
            <div className="settings__update">
              {p.update.assetUrl ? (
                <button type="button" disabled={p.downloading} onClick={p.onDownloadUpdate}>
                  {p.downloading ? 'Downloading\u2026' : 'Download the new version'}
                </button>
              ) : (
                <span className="settings__note">That release has no build attached to download.</span>
              )}
              {p.downloadedTo && (
                <p role="status" className="settings__note">
                  Downloaded to {p.downloadedTo} and shown in Finder. Quit Relay, drag the new app over the old
                  one, and open it again — an unsigned app cannot replace itself while running.
                </p>
              )}
              {p.downloadError && (
                <p role="alert" className="error">
                  {p.downloadError}
                </p>
              )}
            </div>
          )}
        </section>
        </div>
      </div>
    </div>
  );
}
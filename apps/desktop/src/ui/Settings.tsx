import type { Agent, CheckoutPlan, CheckoutResult, ConnectionCheck, ConnectionsState, MeetingsState, UpdateCheck, UpdateMode } from '@relay/shared';
import { modelLabel, newSessionModelSentence, RECOMMENDED_MODEL_ID, type ModelChoice, type NewSessionModel } from '@relay/shared';
import { useId, useState } from 'react';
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
  /** The file mapping teams to Slack channels, or null before it has been read. */
  reviewChannelsPath: string | null;
  /** Whether a Slack token is saved, or null before it has been read. */
  slackTokenPresent: boolean | null;
  /** Null goes back to the default file. */
  onReviewChannelsPath: (path: string | null) => void;
}

/** The path field of «Review en Slack»; the field keeps what is typed until it is saved. */
function ReviewChannelsPath({ path, onSave }: { path: string | null; onSave: (path: string | null) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? path ?? '';
  return (
    <p className="settings__row">
      <label htmlFor={id}>Archivo review-channels.json</label>
      <input id={id} type="text" value={shown} onChange={(e) => setDraft(e.target.value)} />
      <button
        type="button"
        onClick={() => {
          onSave(shown.trim() || null);
          setDraft(null);
        }}
      >
        Guardar ruta
      </button>
    </p>
  );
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
  if (u.error) return `No se ha podido comprobar: ${u.error}`;
  if (u.latest === null) return 'Todavía no se ha publicado ninguna versión.';
  if (u.newer) return `La versión ${u.latest} está disponible.`;
  return `Estás al día (${u.latest} es la versión más reciente).`;
}

/** Three, so Settings has structure without becoming somewhere you have to navigate. */
const TABS = [
  { id: 'general', label: 'General' },
  { id: 'usage', label: 'Uso' },
  { id: 'about', label: 'Acerca de' },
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
      <div className="settings" role="dialog" aria-label="Ajustes" onClick={(e) => e.stopPropagation()}>
        <header className="settings__header">
          <h2>Ajustes</h2>
          <button type="button" onClick={p.onClose}>
            Cerrar
          </button>
        </header>

        {p.error && (
          <p role="alert" className="error">
            {p.error}
          </p>
        )}

        <nav className="settings__tabs" role="tablist" aria-label="Secciones de Ajustes">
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
          <h3>Apariencia</h3>
          {(['dark', 'light'] as const).map((t) => (
            <label key={t} className="settings__row">
              <input type="radio" name="theme" checked={p.theme === t} onChange={() => p.onTheme(t)} />
              {t === 'dark' ? 'Oscuro' : 'Claro'}
            </label>
          ))}
        </section>

        <section className="settings__section">
          <h3>Acciones</h3>
          <label className="settings__row">
            <input
              type="checkbox"
              checked={p.allowAllActions}
              onChange={(e) => p.onAllowAllActions(e.target.checked)}
            />
            Permitir todas las acciones sin preguntar
          </label>
          <p className="settings__note">
            Las sesiones que maneja Relay ejecutarán todo, incluidos los comandos destructivos y el trabajo fuera de
            su propia carpeta, sin detenerse a preguntarte. No cambia una sesión que ejecutes tú en una terminal ni
            anula los ajustes propios de una sesión. Se aplica a todas las sesiones que maneja Relay. El agente de
            «Liberar espacio» sigue preguntándote antes de borrar, salvo dentro de las cachés y en los worktrees de
            agentes retirados.
          </p>
        </section>
        <section className="settings__section">
          <h3>Sesiones nuevas</h3>
          <label className="settings__row">
            Modelo
            <select
              aria-label="Modelo para sesiones nuevas"
              value={p.newSessionModel?.id ?? ''}
              onChange={(e) => p.onNewSessionModel(e.target.value)}
            >
              {/* a stored choice the list no longer offers matches no option; without this the
                  select would show nothing while the note underneath names a model */}
              {!p.models.some((m) => m.id === p.newSessionModel?.id) && <option value="">—</option>}
              {p.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id === RECOMMENDED_MODEL_ID ? 'Predeterminado (recomendado)' : m.name}
                </option>
              ))}
            </select>
          </label>
          <p className="settings__note">{newSessionModelSentence(p.newSessionModel)}</p>
          <p className="settings__note">
            {p.claudeDefaultModel
              ? `Relay pide este modelo por su nombre cada vez que arranca una sesión. Tu valor guardado (${modelLabel(
                  p.claudeDefaultModel,
                )}, en ${p.claudeSettingsPath}) queda para las sesiones que arrancas tú: Relay no lo usa y nunca escribe en ese archivo.`
              : `Relay pide este modelo por su nombre cada vez que arranca una sesión, así que nada de lo que arranca depende del valor guardado en ${p.claudeSettingsPath}. Relay nunca escribe en ese archivo.`}
          </p>
        </section>
        <section className="settings__section">
          <h3>Informes de fallos</h3>
          <label className="settings__row">
            <input type="checkbox" checked={p.crashReports} onChange={(e) => p.onCrashReports(e.target.checked)} />
            Enviar informes de fallos
          </label>
          <p className="settings__note">
            Un informe dice qué ha fallado y en qué parte de Relay. Antes se eliminan las rutas de archivos, los
            nombres de rama y los títulos de sesión, y no se incluye nada de tus conversaciones. Surte efecto la
            próxima vez que arranque Relay, y una copia ejecutada desde un checkout nunca envía informes.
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
                {a.key} · {a.title}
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
        <section className="settings__section">
          <h3>Review en Slack</h3>
          <ReviewChannelsPath path={p.reviewChannelsPath} onSave={p.onReviewChannelsPath} />
          {p.slackTokenPresent !== null && <p className="settings__row">Token de Slack: {p.slackTokenPresent ? 'sí' : 'no'}</p>}
          {p.slackTokenPresent === false && (
            <>
              <p className="settings__note">Sin token, Relay envía con un agente de Claude y el conector de Slack. Para enviar directo:</p>
              <ol className="settings__note settings__steps">
                <li>En api.slack.com/apps: Create New App → From scratch, en el workspace de Factorial.</li>
                <li>
                  OAuth &amp; Permissions → User Token Scopes → <code>chat:write</code>. Instálala en el workspace (puede pedir
                  aprobación de un admin).
                </li>
                <li>
                  Copia el User OAuth Token (xoxp-…) y guárdalo en el llavero con el comando siguiente, que lo pide sin dejarlo
                  en el historial.
                </li>
              </ol>
              <code className="settings__command">{'security add-generic-password -U -s factorial-office-slack -a "$USER" -w'}</code>
            </>
          )}
        </section>
        </div>

        <div role="tabpanel" id="settings-panel-usage" aria-labelledby="settings-tab-usage" hidden={tab !== 'usage'}>
          <UsageTab usage={p.usage} now={p.now} onRefresh={p.onRefreshUsage} refreshing={p.refreshingUsage} />
        </div>

        <div role="tabpanel" id="settings-panel-about" aria-labelledby="settings-tab-about" hidden={tab !== 'about'}>
        <section className="settings__section">
          <h3>Acerca de</h3>
          <p className="settings__row">
            Relay Hub {p.update ? p.update.current : ''}
            <span className="settings__build">
              {p.updateMode === 'checkout' ? 'ejecutando desde un checkout' : 'versión instalada'}
            </span>
            <button type="button" disabled={p.checkingUpdate} onClick={p.onCheckForUpdate}>
              {p.checkingUpdate ? 'Comprobando…' : 'Buscar actualizaciones'}
            </button>
          </p>
          {p.updateMode === 'checkout' && (
            <p className="settings__note">
              Un checkout se actualiza trayendo los commits de su rama; una versión instalada, descargando la
              versión nueva.
            </p>
          )}
          {p.update && (
            <p role="status" className="settings__note">
              {updateLine(p.update)}
              {p.update.newer && p.update.url && (
                <>
                  {' '}
                  <a href={p.update.url} target="_blank" rel="noreferrer">
                    Abrir la versión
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
                <span className="settings__note">Esta copia de trabajo está al día con {p.checkoutPlan.upstream}.</span>
              )}
              {p.checkoutPlan.kind === 'refused' && (
                <p role="alert" className="error">
                  {p.checkoutPlan.reason}
                </p>
              )}
              {p.checkoutPlan.kind === 'ready' && (
                <>
                  <p className="settings__note">
                    {p.checkoutPlan.commits.length} {p.checkoutPlan.commits.length === 1 ? 'commit' : 'commits'} para traer de{' '}
                    {p.checkoutPlan.upstream} a {p.checkoutPlan.branch}
                    {p.checkoutPlan.needsInstall ? ', y se volverán a instalar las dependencias' : ''}.
                  </p>
                  <ul className="settings__commits">
                    {p.checkoutPlan.commits.map((c) => (
                      <li key={c.sha}>
                        <code>{c.sha.slice(0, 7)}</code> {c.subject}
                      </li>
                    ))}
                  </ul>
                  <button type="button" disabled={p.pulling} onClick={p.onPull}>
                    {p.pulling ? 'Haciendo pull…' : 'Hacer pull y actualizar esta copia de trabajo'}
                  </button>
                </>
              )}
              {p.checkoutResult && (
                <p role="status" className="settings__note">
                  Se {p.checkoutResult.pulled.length === 1 ? 'ha traído' : 'han traído'} {p.checkoutResult.pulled.length}{' '}
                  {p.checkoutResult.pulled.length === 1 ? 'commit' : 'commits'}
                  {p.checkoutResult.installed ? ' y se han instalado las dependencias' : ''}. Reinicia Relay para ejecutarlo.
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
                  {p.downloading ? 'Descargando…' : 'Descargar la nueva versión'}
                </button>
              ) : (
                <span className="settings__note">Esa versión no tiene ninguna build adjunta para descargar.</span>
              )}
              {p.downloadedTo && (
                <p role="status" className="settings__note">
                  Descargada en {p.downloadedTo} y mostrada en el Finder. Cierra Relay, arrastra la app nueva sobre
                  la antigua y ábrela de nuevo: una app sin firmar no puede reemplazarse a sí misma mientras se ejecuta.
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
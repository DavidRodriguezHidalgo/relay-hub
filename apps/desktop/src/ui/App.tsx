import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IPC,
  agentOnPr,
  PUSH_CHANNELS,
  type SessionSummary,
  type UpdateCheck,
  type ModelChoice,
  type NewSessionModel,
  type AccountUsage,
  type CheckoutPlan,
  type CheckoutResult,
  type UpdateMode,
  type ConnectionsState,
} from '@relay/shared';
import { Settings, type SettingsTab } from './Settings';
import { UsageMeter } from './UsageMeter';
import { pollUsage } from './usagePoller';
import { applyTheme, loadTheme, saveTheme, systemTheme, type Theme } from './theme';
import { useRunState } from './useRunState';
import { useMeetings } from './useMeetings';
import { useAutofix } from './useAutofix';
import { usePrs } from './usePrs';
import { useAgents } from './useAgents';
import { useDisk } from './useDisk';
import { Office } from './Office';
import { AgentConversation } from './AgentConversation';
import { PrView } from './PrView';
import { SessionConversation } from './SessionConversation';
import { sessionActivity } from './SessionList';

/** Usage barely moves minute to minute, and the engine caches anyway; this is a slow background check. */
const USAGE_POLL_MS = 5 * 60 * 1_000;

export function App() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [openSessionId, setOpenSessionId] = useState<string | null>(null);
  const [reviewChannelsPath, setReviewChannelsPath] = useState<string | null>(null);
  const [slackTokenPresent, setSlackTokenPresent] = useState<boolean | null>(null);
  const openSession = sessions.find((s) => s.id === openSessionId) ?? null;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [usage, setUsage] = useState<AccountUsage | null>(null);
  const [checkingUsage, setCheckingUsage] = useState(false);
  /** Set when the process behind this window cannot answer for usage at all. */
  const [usageUnreadable, setUsageUnreadable] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  /** Set when the process behind this window does not answer everything the window will ask. */
  /** Channels the app process does not answer; 0 once it has been asked and agreed. */
  const [missingChannels, setMissingChannels] = useState(0);
  const [update, setUpdate] = useState<UpdateCheck | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadedTo, setDownloadedTo] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [updateMode, setUpdateMode] = useState<UpdateMode>('packaged');
  const [checkoutPlan, setCheckoutPlan] = useState<CheckoutPlan | null>(null);
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult | null>(null);
  const [pulling, setPulling] = useState(false);
  const [connections, setConnections] = useState<ConnectionsState | null>(null);
  const [checkingConnections, setCheckingConnections] = useState(false);
  const [connectionsFailed, setConnectionsFailed] = useState(false);
  const checkRunning = useRef(false);
  /** Runs gh and acli, so it is asked for when Settings opens and when the user asks, never on a timer. */
  const checkConnections = useCallback(async () => {
    if (checkRunning.current) return;
    checkRunning.current = true;
    setCheckingConnections(true);
    try {
      setConnections(await window.relay.connections());
      setConnectionsFailed(false);
    } catch {
      setConnectionsFailed(true);
    } finally {
      checkRunning.current = false;
      setCheckingConnections(false);
    }
  }, []);
  useEffect(() => {
    if (settingsOpen) void checkConnections();
  }, [settingsOpen, checkConnections]);
  const pull = async () => {
    setPulling(true);
    try {
      setCheckoutResult(await window.relay.applyCheckout());
      setCheckoutPlan(await window.relay.checkoutPlan());
    } catch (e: unknown) {
      setCheckoutResult({ pulled: [], installed: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setPulling(false);
    }
  };
  const downloadUpdate = async () => {
    if (!update?.assetUrl || !update.assetName) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      setDownloadedTo(await window.relay.downloadUpdate(update.assetUrl, update.assetName));
    } catch (e: unknown) {
      setDownloadError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(false);
    }
  };
  const checkForUpdate = async () => {
    setCheckingUpdate(true);
    try {
      setUpdate(await window.relay.checkForUpdate());
    } finally {
      setCheckingUpdate(false);
    }
  };

  // once at startup, so a newer release is noticed without anyone asking
  useEffect(() => {
    void checkForUpdate();
    // a working copy is pulled, a packaged build replaced: only the right one is offered
    void window.relay.updateMode().then((mode) => {
      setUpdateMode(mode);
      if (mode === 'checkout') void window.relay.checkoutPlan().then(setCheckoutPlan, () => undefined);
    }, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const wanted = Object.values(IPC).filter((c) => !PUSH_CHANNELS.includes(c));
    window.relay.channels().then(
      (have) => {
        setMissingChannels(wanted.filter((c) => !have.includes(c)).length);
      },
      () => setMissingChannels(1),
    );
  }, []);
  /** Null until the user picks one, so the app keeps following the system before then. */
  const [theme, setTheme] = useState<Theme | null>(loadTheme);
  const [allowAllActions, setAllowAllActions] = useState(false);
  const [crashReports, setCrashReports] = useState(false);
  const [newSessionModel, setNewSessionModel] = useState<NewSessionModel | null>(null);
  const [claudeDefault, setClaudeDefault] = useState<{ model: string | null; path: string }>({ model: null, path: '' });
  const [modelChoices, setModelChoices] = useState<ModelChoice[]>([]);

  useEffect(() => {
    applyTheme(theme);
    if (theme) saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    void window.relay.settings().then((s) => {
      setAllowAllActions(s.allowAllActions);
      setClaudeDefault({ model: s.claudeDefaultModel, path: s.claudeSettingsPath });
      setAgentRepo(s.agentRepo ?? null);
    });
    void window.relay.availableModels().then(setModelChoices, () => undefined);
    void window.relay.newSessionModel().then(setNewSessionModel, () => undefined);
    // stops asking after one failure: against a main process older than this window there is no
    // handler for this channel, and retrying on every focus buries its log in the same error
    const stopUsage = pollUsage({
      read: () => window.relay.accountUsage(),
      onValue: setUsage,
      onGiveUp: () => setUsageUnreadable(true),
      intervalMs: USAGE_POLL_MS,
    });
    void window.relay.crashReports().then(setCrashReports, () => undefined);
    return stopUsage;
  }, []);

  /** Asked for on demand; the engine's own cache keeps a quick second press from costing anything. */
  const refreshUsage = async () => {
    setCheckingUsage(true);
    try {
      setUsage(await window.relay.accountUsage());
      setUsageUnreadable(false);
    } catch {
      // a failed check leaves the last answer and its timestamp, which the tab shows honestly
    } finally {
      setCheckingUsage(false);
    }
  };

  /** The engine resolves what the choice means, so it is asked again rather than guessed at here. */
  const changeNewSessionModel = async (model: string) => {
    try {
      await window.relay.setNewSessionModel(model);
      setNewSessionModel(await window.relay.newSessionModel());
      setSettingsError(null);
    } catch (e) {
      setSettingsError(e instanceof Error ? e.message : String(e));
    }
  };

  /** The main process owns the choice, so it is set there first and only then shown as on. */
  const changeCrashReports = async (on: boolean) => {
    try {
      await window.relay.setCrashReports(on);
      setCrashReports(on);
      setSettingsError(null);
    } catch (e: unknown) {
      setSettingsError(e instanceof Error ? e.message : String(e));
    }
  };
  const run = useRunState();
  const meetings = useMeetings();
  const prs = usePrs();
  const autofix = useAutofix() ?? [];
  const [focusedPr, setFocusedPr] = useState<string | null>(null);
  /** The PR view shows only while the PR is still on the desk and is one of yours. */
  const openPr = prs?.prs.find((p) => p.url === focusedPr);
  useEffect(() => {
    if (focusedPr && prs && !openPr?.review) setFocusedPr(null);
  }, [focusedPr, prs, openPr]);
  const disk = useDisk();
  const { agents, waits, messages } = useAgents();
  const [focusedAgent, setFocusedAgent] = useState<string | null>(null);
  const focused = agents.find((a) => a.id === focusedAgent) ?? null;
  const [agentRepo, setAgentRepo] = useState<string | null>(null);
  // a notification click names an agent; one made before this window listened is kept by main
  useEffect(() => {
    void window.relay.takeFocusAgent().then((id) => id && setFocusedAgent(id), () => undefined);
    return window.relay.onFocusAgent(setFocusedAgent);
  }, []);
  // a review notification click names a PR; one made before this window listened is kept by main
  const [prClicks, setPrClicks] = useState(0);
  useEffect(() => {
    const open = (url: string) => {
      setFocusedPr(url);
      setPrClicks((n) => n + 1);
    };
    void window.relay.takeFocusPr().then((url) => url && open(url), () => undefined);
    return window.relay.onFocusPr(open);
  }, []);
  // the agent view comes first, so each click clears it once the PR view can show; a PR no longer on the desk leaves it open
  const shownPr = openPr?.review ? openPr.url : null;
  useEffect(() => {
    if (shownPr) setFocusedAgent(null);
  }, [shownPr, prClicks]);
  /** Read each time Settings opens: the token can be saved while the app runs. */
  const readReviewSettings = useCallback(
    () =>
      window.relay.settings().then(
        (s) => {
          setReviewChannelsPath(s.reviewChannelsPath);
          setSlackTokenPresent(s.slackTokenPresent);
        },
        () => undefined,
      ),
    [],
  );
  useEffect(() => {
    if (settingsOpen) void readReviewSettings();
  }, [settingsOpen, readReviewSettings]);
  /** The engine resolves null to the default file, so what is shown is read back. */
  const changeReviewChannelsPath = async (path: string | null) => {
    try {
      await window.relay.setReviewChannelsPath(path);
      setSettingsError(null);
      await readReviewSettings();
    } catch (e: unknown) {
      setSettingsError(e instanceof Error ? e.message : String(e));
    }
  };
  /** Shown only once the engine has accepted it; it refuses a folder that is not a git checkout. */
  const pickAgentRepo = async () => {
    try {
      const path = await window.relay.pickAgentRepo();
      if (!path) return;
      await window.relay.setAgentRepo(path);
      setAgentRepo(path);
      setSettingsError(null);
    } catch (e: unknown) {
      setSettingsError(e instanceof Error ? e.message : String(e));
    }
  };
  /** The engine broadcasts the new state once it has saved it. */
  const changeMeetingLead = async (minutes: number) => {
    try {
      await window.relay.setMeetingLeadMinutes(minutes);
      setSettingsError(null);
    } catch (e: unknown) {
      setSettingsError(e instanceof Error ? e.message : String(e));
    }
  };
  /** The engine owns this one, so it is set there first and only then shown as on. */
  const changeAllowAll = async (on: boolean) => {
    try {
      await window.relay.setAllowAllActions(on);
      setAllowAllActions(on);
      setSettingsError(null);
    } catch (e: unknown) {
      // e.g. an app whose main process is older than this window: the control must not just sit there
      setSettingsError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    void window.relay.listSessions().then(setSessions);
    return window.relay.onSessionsChanged(setSessions);
  }, []);

  return (
    <div className="shell">
      {/* the window has no frame of its own, so this strip is what you drag it by */}
      <div className="titlebar">
        <UsageMeter
          usage={usageUnreadable ? null : usage}
          now={new Date()}
          onOpen={() => {
            setSettingsTab('usage');
            setSettingsOpen(true);
          }}
        />
        <button
          type="button"
          className="titlebar__settings"
          onClick={() => {
            setSettingsTab('general');
            setSettingsOpen(true);
          }}
        >
          Ajustes
        </button>
      </div>
      {update?.newer && (
        <div role="status" className="update-banner">
          Relay Hub {update.latest} está disponible.
          {update.url && (
            <a href={update.url} target="_blank" rel="noreferrer">
              Abrir la versión
            </a>
          )}
        </div>
      )}
      {missingChannels > 0 && (
        <div role="alert" className="stale-banner">
          Esta ventana es más nueva que el proceso de la app que hay detrás. Reinicia la app.
        </div>
      )}
      {allowAllActions && (
        <div role="status" className="allow-all-banner">
          Relay está permitiendo todas las acciones sin preguntar.
          <button type="button" onClick={() => void changeAllowAll(false)}>
            Desactivar
          </button>
        </div>
      )}
      {settingsOpen && (
        <Settings
          initialTab={settingsTab}
          usage={usageUnreadable ? { available: false, plan: null, windows: [], checkedAt: null } : usage}
          now={new Date()}
          refreshingUsage={checkingUsage}
          onRefreshUsage={() => void refreshUsage()}
          theme={theme ?? systemTheme()}
          onTheme={setTheme}
          allowAllActions={allowAllActions}
          onAllowAllActions={(on) => void changeAllowAll(on)}
          newSessionModel={newSessionModel}
          onNewSessionModel={(model) => void changeNewSessionModel(model)}
          claudeDefaultModel={claudeDefault.model}
          claudeSettingsPath={claudeDefault.path}
          models={modelChoices}
          crashReports={crashReports}
          onCrashReports={(on) => void changeCrashReports(on)}
          error={settingsError}
          update={update}
          checkingUpdate={checkingUpdate}
          onCheckForUpdate={() => void checkForUpdate()}
          downloadedTo={downloadedTo}
          downloading={downloading}
          downloadError={downloadError}
          onDownloadUpdate={() => void downloadUpdate()}
          updateMode={updateMode}
          checkoutPlan={checkoutPlan}
          checkoutResult={checkoutResult}
          pulling={pulling}
          onPull={() => void pull()}
          meetings={meetings}
          onMeetingLeadMinutes={(minutes) => void changeMeetingLead(minutes)}
          connections={connections}
          checkingConnections={checkingConnections}
          connectionsFailed={connectionsFailed}
          onCheckConnections={() => void checkConnections()}
          agentRepo={agentRepo}
          onPickAgentRepo={() => void pickAgentRepo()}
          retiredAgents={agents.filter((a) => a.state === 'retired' && a.cwd)}
          onDeleteAgentWorktree={(id) => window.relay.deleteAgentWorktree(id)}
          reviewChannelsPath={reviewChannelsPath}
          slackTokenPresent={slackTokenPresent}
          onReviewChannelsPath={(path) => void changeReviewChannelsPath(path)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {focused ? (
        <AgentConversation
          key={focused.id}
          agent={focused}
          live={(focused.sessionId && run.liveEntries[focused.sessionId]) || []}
          waits={waits.filter((w) => w.agentId === focused.id)}
          messages={messages.filter((m) => m.agentId === focused.id)}
          prs={prs?.prs ?? []}
          tasks={(focused.sessionId ? run.tasks[focused.sessionId] : undefined) ?? []}
          api={window.relay}
          onBack={() => setFocusedAgent(null)}
        />
      ) : openPr?.review ? (
        <PrView
          key={openPr.url}
          pr={{ ...openPr, review: openPr.review }}
          api={window.relay}
          autofix={autofix.find((a) => a.url === openPr.url) ?? null}
          agent={agentOnPr(agents, openPr.repo, openPr.number)}
          onSelectAgent={setFocusedAgent}
          onBack={() => setFocusedPr(null)}
        />
      ) : openSession ? (
        <SessionConversation
          key={openSession.id}
          session={openSession}
          live={run.liveEntries[openSession.id] ?? []}
          elsewhere={run.external[openSession.id]}
          activity={sessionActivity(openSession.id, run)}
          approvals={run.approvals.filter((a) => a.sessionId === openSession.id)}
          tasks={run.tasks[openSession.id] ?? []}
          onDecide={(id, d) => void window.relay.decide(id, d)}
          api={window.relay}
          onBack={() => setOpenSessionId(null)}
        />
      ) : null}
      <Office
        hidden={Boolean(focused || openPr?.review || openSession)}
        meetings={meetings}
        prs={prs}
        autofix={autofix}
        approvals={run.approvals}
        sessions={sessions}
        onDecide={(id, d) => void window.relay.decide(id, d)}
        agents={agents}
        waits={waits}
        focusedId={focusedAgent}
        onSelectAgent={setFocusedAgent}
        onOpenPr={setFocusedPr}
        onSelectSession={setOpenSessionId}
        activityOf={(id) => sessionActivity(id, run)}
        disk={disk}
        agentApi={window.relay}
        onWindowShown={window.relay.onWindowShown}
      />
    </div>
  );
}

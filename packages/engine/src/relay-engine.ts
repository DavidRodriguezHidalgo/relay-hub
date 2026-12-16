import { randomUUID } from 'node:crypto';
import { access, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { parseChannel, type ApprovalDecision, type DeskPr, type ExternalSessions, type PrDeskState, type SessionState, type DeliveryMode, type MessageOrigin, type RunnerEvent, type RunState, type SessionSummary, type TranscriptEntry, type UpdateCheck, type ModelChoice, type AccountUsage, type SessionFailure, type NewSessionModel, type RelaySettings, type MeetingReminder, type MeetingsState, type ConnectionsState, type Agent, type AgentMessage, type AgentWait, type QueuedMessage, type IssuesState, type LiveEntry, type AskPreview, type AskRecipient, type AskResult, type PrReviewAlert, type AutofixEntry, type AutofixTrigger } from '@relay/shared';
import { MeetingWatcher, type ReadCalendar } from './meetings/meeting-watcher';
import { ApprovalQueue } from './approvals/approval-queue';
import { classifyCleanupToolUse, DEFAULT_CLEANUP_DIR } from './approvals/cleanup-rules';
import { isUnder } from './approvals/rules';
import { QuestionQueue } from './questions/question-queue';
import { ExecGitInfoProvider, type GitInfoProvider } from './git/git-info';
import { SessionIndex } from './index/session-index';
import { branchOnOrigin, createWorktree, originRepo, removeWorktree, repoRoot } from './git/worktrees';
import { AgentDesk, agentWaitId } from './agents/agent-desk';
import { agentBranch, agentPrompt, briefPrompt, cleanupPrompt, prFixPrompt } from './agents/agent-prompt';
import { turnOutcome } from './agents/turn-outcome';
import { JiraClient } from './jira/jira-client';
import { ExecGhClient, type GhClient } from './pr/gh-client';
import { PrDesk } from './pr/pr-desk';
import { Autofix } from './pr/autofix';
import { channelIds, loadCurated, loadYamlTeams, resolveTeams } from './slack/review-channels';
import { sendAsk, askLabel } from './slack/slack-sender';
import { createAgentSender } from './slack/agent-sender';
import { checkConnections, execRunCommand, type RunCommand } from './connections/connections';
import type { AgentClient } from './runner/agent-client';
import { SdkAgentClient } from './runner/sdk-agent-client';
import { SessionBusyError } from './runner/session-busy-error';
import { ClaudeSessionRegistry, type SessionRegistry } from './runner/session-registry';
import { CommandCatalog } from './commands/command-catalog';
import { checkForUpdate, type UpdateSource } from './updates/update-check';
import { SessionRunner, type TurnEnd } from './runner/session-runner';
import { SessionStore } from './store/session-store';
import { accountUsageFrom } from './usage/account-usage';
import { describeFailure } from './failures/classify';
import { claudeDefaultModel, claudeSettingsPath } from './models/default-model';
import { newSessionModel as resolveNewSessionModel } from './models/new-session-model';
import { MAX_ATTACHMENT_BYTES, agentOnPr, attachmentExtension, attachmentTooLarge, modelInEffect } from '@relay/shared';

/** A transcript written more recently than this is assumed to have another writer. */
const BUSY_WINDOW_MS = 15_000;
/** Writes this soon after Relay's own run went idle are Relay's, not a terminal's. */
const OWN_WRITE_GRACE_MS = 1_000;
/** An idle runner (and its `claude` process) is closed after this long without a send. */
/** Meta key for the one setting the engine owns. */
const ALLOW_ALL_KEY = 'settings.allowAllActions';

/** Meta key holding the model a session was switched to. */
const modelKey = (sessionId: string) => `model.${sessionId}`;

/**
 * Meta key for a session's last failure.
 *
 * Run state lives only as long as its runner, and an idle runner is closed after ten minutes, so a
 * failed session used to read back as idle within the hour — and as idle again after a restart. A
 * failure is kept because the question "what is broken" outlives the process that hit it.
 */
const FAILURE_PREFIX = 'failure.';
const failureKey = (sessionId: string) => `${FAILURE_PREFIX}${sessionId}`;

/** Meta key for the model Relay asks for when it starts a session; absent means the recommended one. */
const NEW_SESSION_MODEL_KEY = 'settings.newSessionModel';

/** Meta key for how many minutes before a meeting its "soon" reminder fires. */
const MEETING_LEAD_KEY = 'meetingLeadMinutes';
const DEFAULT_MEETING_LEAD_MINUTES = 5;

/** Usage moves slowly enough that a minute-old answer is still true, and each one costs a process. */
const USAGE_CACHE_MS = 60_000;

const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60 * 1_000;

/** Meta key for the repo agents make their worktrees in. */
const AGENT_REPO_KEY = 'settings.agentRepo';
/** Meta key for the file mapping teams to their review channels. */
const REVIEW_CHANNELS_KEY = 'settings.reviewChannelsPath';
const DEFAULT_REVIEW_CHANNELS = ['code', 'factorial-personal-v-office', 'review-channels.json'];
const ASK_MESSAGE = 'Please if you can review this when you have a moment: <pr_link>';
const ASK_TEXT_LIMIT = 3000;
const askKey = (url: string) => `prAsk.${url}`;

/** The remembered ask as stored; null when there is none or the stored value is not an ask. */
function parseLastAsk(stored: string | null): AskPreview['lastAsk'] {
  try {
    const v = stored ? (JSON.parse(stored) as { at?: unknown; to?: unknown } | null) : null;
    return v && typeof v.at === 'string' && Array.isArray(v.to) && v.to.every((t) => typeof t === 'string') ? { at: v.at, to: v.to as string[] } : null;
  } catch {
    return null;
  }
}
/** How often the PRs of done agents, and of those that need you, are checked for a merge. */
const DEFAULT_AGENT_PR_POLL_MS = 300_000;
const AGENT_RESUME_TEXT: Partial<Record<Agent['state'], string>> = {
  interrupted: 'Se cerró la app mientras trabajabas. Continúa donde lo dejaste.',
  stuck: 'Te quedaste atascado; sigue con la tarea donde la dejaste.',
};
const AGENT_RESUME_STATES: Agent['state'][] = ['interrupted', 'stuck'];
const AGENT_PR_POLL_STATES: Agent['state'][] = ['done', 'needs-you'];
const AGENT_RETIRED_ERROR = 'Este agente está retirado';
const AGENT_NO_SESSION_ERROR = 'Este agente no llegó a tener sesión; retíralo y lánzalo de nuevo';

/** Where images attached to a message are saved unless the engine is given another folder. */
const DEFAULT_ATTACHMENTS_DIR = join(tmpdir(), 'relay-attachments');

export { DEFAULT_CLEANUP_DIR };

/** Something about an agent worth telling the user. */
/** `question` is what the agent's closing `cerrar_turno` asked, when it asked one. */
export type AgentEvent = { kind: 'needs-you' | 'done' | 'stuck'; agent: Agent; question: string | null };
/**
 * Refuses to start where there is nothing to work in.
 *
 * A worktree removed under a running session used to surface as a failure from inside the runtime
 * — a native binary error that said nothing about the directory — because the process was simply
 * spawned into somewhere that no longer existed.
 */
async function assertDirectory(cwd: string): Promise<void> {
  try {
    await access(cwd);
  } catch {
    throw new Error(
      `${cwd} no longer exists. The worktree it was in was probably removed; start a session elsewhere, or restore it.`,
    );
  }
}

export interface RelayEngineOptions {
  projectsDir: string;
  dbPath: string;
  git?: GitInfoProvider;
  agent?: AgentClient;
  now?: () => Date;
  idleTimeoutMs?: number;
  registry?: SessionRegistry;
  gh?: GhClient;
  /** How often to look for PRs that need the user. */
  prDeskPollMs?: number;
  worktrees?: Worktrees;
  /** How often to look for sessions open in other Claude processes. */
  externalPollMs?: number;
  /** How long createSession waits for a new session to report its id. */
  createTimeoutMs?: number;
  /** Where releases are published and what version this is; without it, checks report that. */
  updates?: UpdateSource;
  /** Sessions working in any of these directories are neither listed nor sent to; missing ones are fine. */
  hiddenCwds?: string[];
  /** Reads the user's calendar; without it there is no meeting watcher and the calendar reads as unavailable. */
  readCalendar?: ReadCalendar;
  /** Reads Jira; the real one shells out to acli. */
  jira?: JiraClient;
  /** How often the PRs of done agents, and of those that need you, are checked for a merge. */
  agentPrPollMs?: number;
  /** Reads the Slack user token; null when there is none. Without it every review request goes through the agent. */
  readToken?: () => Promise<string | null>;
  /** `fetch` for Slack's API. */
  slackFetch?: typeof fetch;
  /** Sends review requests through the Slack connector in Claude; the real one runs an agent. */
  viaAgent?: (rest: AskRecipient[], text: string) => Promise<AskResult[]>;
  /** Runs gh and acli for the connection checks; the real one shells out. */
  runCommand?: RunCommand;
  /** How long a connection check waits for a fresh calendar read before reporting the access it last read. */
  calendarCheckWaitMs?: number;
  /** Where each cleanup agent gets its own folder; defaults to `DEFAULT_CLEANUP_DIR`. */
  cleanupDir?: string;
  /** Where `saveAttachment` writes; agents may read files here without asking. Defaults to `DEFAULT_ATTACHMENTS_DIR`. */
  attachmentsDir?: string;
}

/** Git operations createSession needs; injectable for tests. */
export interface Worktrees {
  repoRoot(cwd: string): Promise<string | null>;
  createWorktree(root: string, branch: string, from?: string): Promise<string>;
  originRepo(root: string): Promise<string | null>;
  branchOnOrigin(root: string, branch: string): Promise<boolean>;
  removeWorktree(path: string): Promise<void>;
}

export interface Project {
  name: string;
  root: string;
  sessions: number;
}

const DEFAULT_CREATE_TIMEOUT_MS = 60_000;
const DEFAULT_CALENDAR_CHECK_WAIT_MS = 3_000;
/** A new session's title until its transcript is indexed: its first prompt, shortened. */
const NEW_TITLE_MAX = 80;

export interface SendOptions {
  sessionId: string;
  prompt: string;
  mode: DeliveryMode;
  origin: MessageOrigin;
}


export class RelayEngine {
  private readonly runners = new Map<string, SessionRunner>();
  private readonly creating = new Map<string, Promise<SessionRunner>>();
  private readonly idleTimers = new Map<string, NodeJS.Timeout>();
  private readonly listeners = new Set<(e: RunnerEvent) => void>();
  private readonly prDesk: PrDesk;
  private readonly prAutofix: Autofix;
  private closing = false;
  private updates: UpdateSource | null = null;
  private external: ExternalSessions = {};
  /** The cleanup agent being opened, so concurrent launches share it instead of each making one. */
  private cleanupLaunch: Promise<Agent> | null = null;
  /** `hiddenCwds` as given and with symlinks resolved, since transcripts record the real path. */
  private readonly hidden = new Set<string>();
  private readonly commands: CommandCatalog;
  private externalTimer: NodeJS.Timeout | null = null;
  /** The last usage answer and when it was taken, so polling does not spawn a process each time. */
  private usage: { at: number; value: AccountUsage } | null = null;
  private meetingWatcher: MeetingWatcher | null = null;
  private readonly meetingListeners = new Set<(s: MeetingsState) => void>();
  private readonly desk: AgentDesk;
  private jira = new JiraClient();
  private runCommand: RunCommand = execRunCommand;
  private calendarCheckWaitMs = DEFAULT_CALENDAR_CHECK_WAIT_MS;
  private readonly agentEventListeners = new Set<(e: AgentEvent) => void>();
  private readonly agentMessageListeners = new Set<(messages: AgentMessage[]) => void>();
  private agentPrTimer: NodeJS.Timeout | null = null;
  private readToken: () => Promise<string | null> = async () => null;
  private slackFetch: typeof fetch = (...args) => fetch(...args);
  private viaAgent = createAgentSender(homedir());
  private cleanupDir = '';
  private attachmentsDir = DEFAULT_ATTACHMENTS_DIR;

  private constructor(
    private readonly store: SessionStore,
    private readonly index: SessionIndex,
    private readonly agent: AgentClient,
    private readonly approvals: ApprovalQueue,
    private readonly questions: QuestionQueue,
    private readonly now: () => Date,
    private readonly idleTimeoutMs: number,
    private readonly registry: SessionRegistry,
    private readonly gh: GhClient,
    prDeskPollMs: number | undefined,
    private readonly worktrees: Worktrees,
    private readonly createTimeoutMs: number,
  ) {
    this.commands = new CommandCatalog(agent.describe?.bind(agent));
    this.approvals.setAllowAll(store.getMeta(ALLOW_ALL_KEY) === 'true');
    this.prDesk = new PrDesk({ gh, store, intervalMs: prDeskPollMs });
    this.prAutofix = new Autofix({
      store,
      viewPr: (r, n) => this.gh.viewPr(r, n),
      agentOnPr: (r, n) => agentOnPr(this.desk.list(), r, n),
      launch: async (r, n, t) => {
        // a launch that fails once the agent exists resolves with it stuck
        const agent = await this.launchPrAgent(r, n, t);
        if (agent.state === 'stuck') throw new Error(agent.failure?.message ?? 'El agente no pudo arrancar');
      },
      message: (id, text) => this.deliverToAgent(id, text),
    });
    this.prDesk.on('state', (state) => {
      const viewer = this.prDesk.viewerLogin();
      // a failed poll carries the PRs of the last good one, from before the agent's latest pushes
      if (viewer && !state.error) this.prAutofix.run(state.prs, viewer).catch((err: unknown) => console.error('Autofix run failed', err));
    });
    approvals.setMaxListeners(0); // every runner listens for its own approvals; they unsubscribe on close
    approvals.on('pending', (approval) => this.publish({ type: 'approval', approval }));
    approvals.on('resolved', (approvalId, decision) =>
      this.publish({ type: 'approval-resolved', approvalId, decision }),
    );
    questions.setMaxListeners(0);
    questions.on('pending', (question) => this.publish({ type: 'question', question }));
    questions.on('resolved', (questionId) => this.publish({ type: 'question-resolved', questionId }));
    this.desk = new AgentDesk(store, now);
    approvals.on('pending', (approval) => this.agentWaiting(approval.sessionId, (agentId) => ({ kind: 'approval', agentId, approval })));
    approvals.on('resolved', (approvalId, _kind, cancelled) => this.agentWaitSettled(approvalId, cancelled));
    questions.on('pending', (question) => this.agentWaiting(question.sessionId, (agentId) => ({ kind: 'question', agentId, question })));
    questions.on('resolved', (questionId, cancelled) => this.agentWaitSettled(questionId, cancelled));
  }

  static async start(opts: RelayEngineOptions): Promise<RelayEngine> {
    const store = new SessionStore(opts.dbPath);
    const index = new SessionIndex({
      projectsDir: opts.projectsDir,
      store,
      git: opts.git ?? new ExecGitInfoProvider(),
    });
    await index.scan();
    index.watch();
    const engine = new RelayEngine(
      store,
      index,
      opts.agent ?? new SdkAgentClient(),
      new ApprovalQueue(store),
      new QuestionQueue(),
      opts.now ?? (() => new Date()),
      opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
      opts.registry ?? new ClaudeSessionRegistry(),
      opts.gh ?? new ExecGhClient(),
      opts.prDeskPollMs,
      opts.worktrees ?? { repoRoot, createWorktree, originRepo, branchOnOrigin, removeWorktree },
      opts.createTimeoutMs ?? DEFAULT_CREATE_TIMEOUT_MS,
    );
    for (const dir of opts.hiddenCwds ?? []) {
      engine.hidden.add(resolve(dir));
      engine.hidden.add(await realpath(dir).catch(() => resolve(dir)));
    }
    // nothing runs yet, so whatever was in flight when the app last quit was cut off
    engine.desk.interruptAll();
    // a resent message only hides its old copy among this run's live entries
    for (const m of store.loadAgentMessages()) {
      if (m.state === 'waiting') store.saveAgentMessage({ ...m, state: 'lost' });
      else if (m.state === 'resent') store.deleteAgentMessage(m.id);
    }
    if (opts.jira) engine.jira = opts.jira;
    if (opts.runCommand) engine.runCommand = opts.runCommand;
    if (opts.readToken) engine.readToken = opts.readToken;
    if (opts.slackFetch) engine.slackFetch = opts.slackFetch;
    if (opts.viaAgent) engine.viaAgent = opts.viaAgent;
    if (opts.calendarCheckWaitMs !== undefined) engine.calendarCheckWaitMs = opts.calendarCheckWaitMs;
    engine.cleanupDir = opts.cleanupDir ?? DEFAULT_CLEANUP_DIR;
    engine.attachmentsDir = resolve(opts.attachmentsDir ?? DEFAULT_ATTACHMENTS_DIR);
    engine.approvals.allowReadsUnder(engine.attachmentsDir);
    for (const a of engine.desk.list()) {
      if (a.task.kind === 'cleanup' && a.state !== 'retired' && a.sessionId) engine.approvals.useCleanupRules(a.sessionId, engine.retiredWorktrees());
    }
    engine.agentPrTimer = setInterval(() => void engine.pollAgentPrs(), opts.agentPrPollMs ?? DEFAULT_AGENT_PR_POLL_MS);
    engine.agentPrTimer.unref?.();
    engine.prDesk.start();
    engine.updates = opts.updates ?? null;
    engine.watchExternal(opts.externalPollMs ?? 3_000);
    if (opts.readCalendar) {
      const watcher = new MeetingWatcher({ read: opts.readCalendar, leadMinutes: () => engine.meetingLeadMinutes(), now: opts.now });
      watcher.on('state', (s) => engine.publishMeetings(s));
      watcher.start();
      engine.meetingWatcher = watcher;
    }
    return engine;
  }

  listSessions(): SessionSummary[] {
    // a model chosen for one session lives in the store; what it last ran on came off its transcript
    const chosen = this.store.metaByPrefix('model.');
    return this.index
      .list()
      .filter((s) => !this.hidden.has(resolve(s.cwd)))
      .map((s) => ({ ...s, model: modelInEffect(chosen.get(s.id) ?? null, s.context?.model ?? null) }));
  }

  getTranscript(id: string): Promise<TranscriptEntry[]> {
    return this.index.getTranscript(id);
  }

  onSessionsChanged(listener: (sessions: SessionSummary[]) => void): () => void {
    const filtered = () => listener(this.listSessions());
    this.index.on('changed', filtered);
    return () => this.index.off('changed', filtered);
  }

  /** Non-fatal indexing problems (an unreadable transcript, a failed rescan). */
  onError(listener: (error: Error) => void): () => void {
    this.index.on('error', listener);
    return () => this.index.off('error', listener);
  }

  onEvent(listener: (event: RunnerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Refuses when another process is writing the transcript; a runner is created on first use. */
  async send(opts: SendOptions): Promise<string> {
    const existing = this.runners.get(opts.sessionId);
    if (existing) {
      if (existing.state === 'idle' || existing.state === 'error') {
        await this.assertNotBusy(opts.sessionId, existing.idleSince + OWN_WRITE_GRACE_MS);
      }
      return existing.send(opts.prompt, { mode: opts.mode, origin: opts.origin });
    }
    const runner = await this.runnerFor(opts.sessionId);
    return runner.send(opts.prompt, { mode: opts.mode, origin: opts.origin });
  }

  /** Whether a newer release exists than the one running. Never throws; failures come back in `error`. */
  checkForUpdate(): Promise<UpdateCheck> {
    if (!this.updates) {
      return Promise.resolve({
        current: 'unknown', latest: null, newer: false, url: null, notes: null, publishedAt: null,
        assetUrl: null, assetName: null, error: 'this build does not know where its releases live',
      });
    }
    return checkForUpdate(this.updates);
  }

  /**
   * How much of the account's allowance is gone.
   *
   * Cached briefly because each answer costs a runtime round trip, and the window polls. A runtime
   * that cannot answer, or an experimental call that has changed under us, both come back as "not
   * known" rather than as a number or an exception.
   */
  async accountUsage(): Promise<AccountUsage> {
    const now = this.now().getTime();
    if (this.usage && now - this.usage.at < USAGE_CACHE_MS) return this.usage.value;
    let raw: unknown = null;
    try {
      raw = (await this.agent.accountUsage?.()) ?? null;
    } catch {
      // an experimental API that has moved is a thing Relay does not know, not a crash
    }
    const value = accountUsageFrom(raw, this.now().toISOString());
    this.usage = { at: now, value };
    return value;
  }

  /** What the user has turned on for themselves; kept across restarts. */
  async settings(): Promise<RelaySettings> {
    return {
      allowAllActions: this.store.getMeta(ALLOW_ALL_KEY) === 'true',
      claudeDefaultModel: claudeDefaultModel(homedir(), (path) => readFileSync(path, 'utf8')),
      claudeSettingsPath: claudeSettingsPath(homedir()),
      meetingLeadMinutes: this.meetingLeadMinutes(),
      agentRepo: this.store.getMeta(AGENT_REPO_KEY),
      reviewChannelsPath: this.reviewChannelsPath(),
      slackTokenPresent: (await this.readToken().catch(() => null)) !== null,
    };
  }

  private reviewChannelsPath(): string {
    return this.store.getMeta(REVIEW_CHANNELS_KEY) ?? join(homedir(), ...DEFAULT_REVIEW_CHANNELS);
  }

  /** Null, or a blank string, goes back to the default file; a leading `~/` is the home folder. Anything but a string or null throws. */
  setReviewChannelsPath(path: string | null): void {
    if (path !== null && typeof path !== 'string') throw new TypeError('La ruta debe ser texto');
    const clean = path?.trim() || null;
    this.store.setMeta(REVIEW_CHANNELS_KEY, clean === null ? null : clean.startsWith('~/') ? join(homedir(), clean.slice(2)) : clean);
  }

  /** Null forgets the choice; anything else must be a git checkout. */
  setAgentRepo(path: string | null): void {
    if (path !== null && !existsSync(join(path, '.git'))) throw new Error(`${path} no es un repo git`);
    this.store.setMeta(AGENT_REPO_KEY, path);
  }

  /** The user's open Jira issues; a failure comes back in `error`, never as a throw. */
  async issues(): Promise<IssuesState> {
    try {
      return { issues: await this.jira.listAssigned(), error: null };
    } catch (err) {
      return { issues: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  agents(): Agent[] {
    return this.desk.list();
  }

  /** Questions and permissions agents are waiting on, including those asked before the last restart. */
  agentWaits(): AgentWait[] {
    return this.desk.waits();
  }

  onAgents(listener: (agents: Agent[]) => void): () => void {
    this.desk.on('changed', listener);
    return () => this.desk.off('changed', listener);
  }

  onAgentEvent(listener: (e: AgentEvent) => void): () => void {
    this.agentEventListeners.add(listener);
    return () => this.agentEventListeners.delete(listener);
  }

  /**
   * Starts an agent on a Jira issue, in a new worktree of the agents' repo.
   *
   * Rejects only when no repo is chosen or the issue already has an agent; any later failure
   * leaves the agent `stuck` with the reason, keeping whatever worktree was made.
   */
  async launchAgent(issueKey: string, note: string | null): Promise<Agent> {
    const repo = this.agentRepoOrThrow();
    // recorded before any await, so a second launch of the same issue is refused
    const created = this.desk.create({ key: issueKey, title: issueKey, task: { kind: 'issue' } }, note, '');
    const agent = this.desk.update(created.id, { branch: agentBranch(issueKey, created.id) });
    return this.startAgent(agent, async () => {
      const issue = await this.jira.issue(issueKey);
      this.desk.update(agent.id, { title: issue.summary });
      return agentPrompt(issue, note);
    }, () => this.agentWorktree(repo, agent.branch));
  }

  /**
   * Starts an agent that fixes a PR, on its own branch off the PR's, in a local clone of the PR's repo.
   * Without `triggers` it fixes the PR's failing checks.
   *
   * Rejects, creating nothing, when no clone of the PR's repo is found, the PR is from a fork, its branch
   * is gone from origin, or it already has an agent; later failures leave the agent `stuck`, as with
   * `launchAgent`.
   */
  async launchPrAgent(repo: string, number: number, triggers?: AutofixTrigger[]): Promise<Agent> {
    const [pr, root] = await Promise.all([this.gh.viewPr(repo, number), this.cloneOf(repo)]);
    if (pr.isCrossRepository) throw new Error('Este PR viene de un fork; el agente no puede empujar a su rama');
    if (!(await this.worktrees.branchOnOrigin(root, pr.headRefName))) {
      throw new Error(`La rama ${pr.headRefName} ya no está en origin`);
    }
    if (agentOnPr(this.desk.list(), repo, number)) throw new Error(`${repo}#${number} ya tiene un agente`);
    const task = { kind: 'pr' as const, repo, number, headRefName: pr.headRefName };
    const created = this.desk.create({ key: `${repo}#${number}`, title: pr.title, task }, null, '');
    const agent = this.desk.update(created.id, {
      branch: agentBranch(`pr-${number}`, created.id), pr: { repo, number, url: pr.url },
    });
    const failingChecks = this.prDesk.state().prs.find((p) => p.repo === repo && p.number === number)?.failingChecks ?? [];
    const prompt = prFixPrompt({ repo, number, title: pr.title, headRefName: pr.headRefName }, triggers ?? [{ kind: 'ci', checks: failingChecks }]);
    return this.startAgent(agent, async () => prompt, () => this.agentWorktree(root, agent.branch, pr.headRefName));
  }

  /** Starts an agent on a brief written by the user; it reports before it changes anything. */
  async launchBriefAgent(text: string): Promise<Agent> {
    const repo = this.agentRepoOrThrow();
    const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '');
    if (!line) throw new Error('Escribe el encargo');
    const title = line.length > 80 ? `${line.slice(0, 79)}…` : line;
    const created = this.desk.create({ key: 'Encargo', title, task: { kind: 'brief', text } }, null, '');
    const agent = this.desk.update(created.id, { branch: agentBranch('encargo', created.id) });
    return this.startAgent(agent, async () => briefPrompt(text), () => this.agentWorktree(repo, agent.branch));
  }

  /**
   * Opens the cleanup agent: the live one if there is one, else a new one in its own empty folder,
   * whose session is judged by the cleanup rules. A done one is retired first. Launches that come
   * while one is opening get the same agent.
   */
  launchCleanupAgent(): Promise<Agent> {
    this.cleanupLaunch ??= this.openCleanupAgent().finally(() => {
      this.cleanupLaunch = null;
    });
    return this.cleanupLaunch;
  }

  private async openCleanupAgent(): Promise<Agent> {
    const live = this.desk.list().find((a) => a.task.kind === 'cleanup' && a.state !== 'retired');
    if (live && live.state !== 'done') return live;
    if (live) await this.retireAgent(live.id);
    const agent = this.desk.create({ key: 'Limpieza', title: 'Liberar espacio', task: { kind: 'cleanup' } }, null, '');
    const retired = this.retiredWorktrees();
    return this.startAgent(agent, async () => cleanupPrompt(retired), async () => {
      const cwd = join(this.cleanupDir, agent.id);
      await mkdir(cwd, { recursive: true });
      return cwd;
    });
  }

  /** Worktrees of agents retired from the desk that are still on disk: the ones the cleanup agent may remove. */
  private retiredWorktrees(): string[] {
    // a worktree the cleanup rules deny, such as factorial's, is never offered
    return this.desk
      .list()
      .filter((a) => a.state === 'retired' && a.task.kind !== 'cleanup' && a.cwd && existsSync(a.cwd))
      .map((a) => a.cwd!)
      .filter((p) => classifyCleanupToolUse('Read', { file_path: p }, this.cleanupDir).outcome !== 'deny');
  }

  /**
   * A local clone whose origin is `repo` (`owner/name`, any case): the agents' repo from Ajustes if it
   * is one, else the folder of a Claude session that is.
   */
  private async cloneOf(repo: string): Promise<string> {
    const chosen = this.store.getMeta(AGENT_REPO_KEY);
    const folders = new Set([...(chosen ? [chosen] : []), ...this.index.list().filter((s) => s.cwdExists).map((s) => s.cwd)]);
    const tried = new Set<string>();
    for (const folder of folders) {
      const root = await this.worktrees.repoRoot(folder);
      if (!root || tried.has(root)) continue;
      tried.add(root);
      if ((await this.worktrees.originRepo(root))?.toLowerCase() === repo.toLowerCase()) return root;
    }
    throw new Error(`No encuentro ${repo} en este Mac: abre su carpeta una vez con Claude Code`);
  }

  private agentRepoOrThrow(): string {
    const repo = this.store.getMeta(AGENT_REPO_KEY);
    if (!repo) throw new Error('Elige en Ajustes el repo donde trabajan los agentes');
    return repo;
  }

  /** A new worktree of `repo` on `branch`, off origin/`from` when given. */
  private async agentWorktree(repo: string, branch: string, from?: string): Promise<string> {
    return this.worktrees.createWorktree((await this.worktrees.repoRoot(repo)) ?? repo, branch, from);
  }

  /**
   * Gives a new agent the folder `workdir` makes and a session started there with the text `prompt`
   * resolves to; any failure leaves the agent `stuck` with the reason, keeping whatever folder was made.
   */
  private async startAgent(agent: Agent, prompt: () => Promise<string>, workdir: () => Promise<string>): Promise<Agent> {
    const { id } = agent;
    try {
      const text = await prompt();
      const cwd = await workdir();
      this.desk.update(id, { cwd });
      await this.createSession({
        project: cwd, prompt: text, origin: 'user', inPlace: true, replyBox: true,
        onSessionId: (sessionId) => {
          if (agent.task.kind === 'cleanup') this.approvals.useCleanupRules(sessionId, this.retiredWorktrees());
          this.desk.update(id, { sessionId, state: 'working' });
        },
      });
      // read back: the session may already have moved the agent on, e.g. to stuck
      return this.agentOrThrow(id);
    } catch (err) {
      const failure = describeFailure(err instanceof Error ? err.message : String(err), this.now().toISOString());
      return this.emitAgentEvent('stuck', this.desk.update(id, { state: 'stuck', failure }));
    }
  }

  /** Every message sent to an agent, oldest first. */
  agentMessages(): AgentMessage[] {
    return this.store.loadAgentMessages();
  }

  onAgentMessages(listener: (messages: AgentMessage[]) => void): () => void {
    this.agentMessageListeners.add(listener);
    return () => this.agentMessageListeners.delete(listener);
  }

  /** Saves an image the user attached and returns its absolute path, where agents can read it. */
  async saveAttachment(name: string, bytes: Uint8Array): Promise<string> {
    const ext = attachmentExtension(name);
    if (ext === null) throw new Error(`Solo se pueden adjuntar imágenes png, jpg, jpeg, gif o webp: ${name}`);
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error(attachmentTooLarge(name));
    await mkdir(this.attachmentsDir, { recursive: true });
    const path = join(this.attachmentsDir, `${randomUUID()}${ext}`);
    await writeFile(path, bytes);
    return path;
  }

  /**
   * Sends the user's words to an agent. A run that is mid-turn, or stopped on a question or
   * permission, gets it queued behind its turn; any other agent gets it now and goes back to work.
   */
  async messageAgent(agentId: string, text: string): Promise<AgentMessage> {
    const message = await this.deliverToAgent(agentId, text);
    this.userSpokeTo(agentId);
    return message;
  }

  /** Resets the autofix brake on the PR of the agent the user just spoke to. */
  private userSpokeTo(agentId: string): void {
    const pr = this.desk.list().find((a) => a.id === agentId)?.pr;
    if (pr) this.prAutofix.userSpoke(pr.repo, pr.number).catch((err: unknown) => console.error('Autofix reset failed', err));
  }

  /** messageAgent without resetting the autofix brake, for the messages autofix itself sends. */
  private async deliverToAgent(agentId: string, text: string): Promise<AgentMessage> {
    const agent = this.agentOrThrow(agentId);
    if (agent.state === 'retired') throw new Error(AGENT_RETIRED_ERROR);
    if (!agent.sessionId) throw new Error(AGENT_NO_SESSION_ERROR);
    const prompt = text.trim();
    if (!prompt) throw new Error('Escribe el mensaje');
    const message = { id: randomUUID(), agentId, text: prompt, at: this.now().toISOString() };
    const runner = this.runners.get(agent.sessionId);
    if (runner && (runner.state === 'running' || runner.state === 'waiting-approval')) {
      const sendId = await this.send({ sessionId: agent.sessionId, prompt, mode: 'queue', origin: 'user' });
      return this.putAgentMessage({ ...message, state: 'waiting', sendId });
    }
    const sendId = await this.sendToAgent(agent, prompt);
    return this.putAgentMessage({ ...message, state: 'delivered', sendId });
  }

  /**
   * Sends the user's words to one of their own sessions: queued behind a turn Relay is running, at once
   * otherwise. Refuses, like send, while another process is writing the session.
   */
  async messageSession(sessionId: string, text: string): Promise<string> {
    if (this.desk.bySession(sessionId)) throw new Error('Es la sesión de un agente: escríbele desde su puesto');
    const prompt = text.trim();
    if (!prompt) throw new Error('Escribe el mensaje');
    const state = this.runners.get(sessionId)?.state;
    const mode = state === 'running' || state === 'waiting-approval' ? 'queue' : 'steer';
    return this.send({ sessionId, prompt, mode, origin: 'user' });
  }

  /** Sends a lost message again as a new one, and marks the lost one resent. */
  async resendAgentMessage(messageId: string): Promise<AgentMessage> {
    const lost = this.store.loadAgentMessages().find((m) => m.id === messageId);
    if (lost?.state !== 'lost') throw new Error('Solo se reenvía un mensaje que no le llegó');
    const message = await this.messageAgent(lost.agentId, lost.text);
    this.putAgentMessage({ ...lost, state: 'resent' });
    return message;
  }

  /** What the agent's session holds on disk; nothing for an agent that never had one. */
  agentConversation(agentId: string): Promise<TranscriptEntry[]> {
    const agent = this.agentOrThrow(agentId);
    return agent.sessionId ? this.getTranscript(agent.sessionId) : Promise.resolve([]);
  }

  /** Continues an interrupted or stuck agent in its own session; its waits are answered instead. */
  async resumeAgent(agentId: string): Promise<void> {
    const agent = this.agentOrThrow(agentId);
    if (!AGENT_RESUME_STATES.includes(agent.state)) throw new Error('Solo se retoma un agente interrumpido o atascado');
    if (this.desk.waits().some((w) => w.agentId === agentId)) throw new Error('Contesta primero lo que el agente tiene pendiente');
    await this.sendToAgent(agent, AGENT_RESUME_TEXT[agent.state]!);
    this.userSpokeTo(agentId);
  }

  /**
   * Answers what an agent is waiting on. A wait still held by a live run is settled in its queue;
   * one asked by a run that is gone is told to the agent's session as a message, which resumes it.
   */
  async answerAgentWait(
    waitId: string,
    answer: { kind: 'question'; answers: Record<string, string> } | { kind: 'approval'; decision: ApprovalDecision },
  ): Promise<void> {
    const wait = this.desk.waits().find((w) => agentWaitId(w) === waitId);
    if (!wait) throw new Error('Esa espera ya no está');
    if (this.agentOrThrow(wait.agentId).state === 'retired') throw new Error(AGENT_RETIRED_ERROR);
    this.userSpokeTo(wait.agentId);
    let text: string;
    if (wait.kind === 'question' && answer.kind === 'question') {
      if (this.questions.pending().some((q) => q.id === waitId)) return this.questions.answer(waitId, answer.answers);
      text = wait.question.questions
        .map((q) => `Respuesta a tu pregunta «${q.question}»: ${answer.answers[q.question] ?? ''}`)
        .join('\n');
    } else if (wait.kind === 'approval' && answer.kind === 'approval') {
      if (this.approvals.pending().some((a) => a.id === waitId)) return this.approvals.decide(waitId, answer.decision);
      const allowed = answer.decision.kind !== 'deny';
      if (answer.decision.kind === 'allow-pattern') this.approvals.allowLike(wait.approval);
      text = allowed
        ? `Te doy permiso para: ${wait.approval.summary}. Continúa.`
        : `No te doy permiso para: ${wait.approval.summary}. Sigue sin ello.`;
    } else {
      throw new Error(`Esa espera es ${wait.kind === 'question' ? 'una pregunta' : 'un permiso'}`);
    }
    await this.sendToAgent(this.agentOrThrow(wait.agentId), text, waitId);
  }

  /**
   * Takes an agent off the floor, stopping its run and dropping its waits; its worktree and branch stay
   * on disk, but a cleanup agent's own folder is removed.
   */
  async retireAgent(agentId: string): Promise<void> {
    const agent = this.agentOrThrow(agentId);
    this.desk.update(agentId, { state: 'retired' });
    for (const w of this.desk.waits()) if (w.agentId === agentId) this.desk.removeWait(agentWaitId(w));
    // the interrupt withdraws the run's questions and permissions as cancelled, which leave the state alone
    if (agent.sessionId && this.runners.has(agent.sessionId)) await this.interrupt(agent.sessionId);
    if (agent.task.kind === 'cleanup' && agent.cwd && isUnder(agent.cwd, this.cleanupDir)) {
      await rm(agent.cwd, { recursive: true, force: true });
      this.desk.update(agentId, { cwd: null });
    }
  }

  /** Removes a retired agent's worktree; git refuses when it holds changes not committed, and one already gone counts as removed. */
  async deleteAgentWorktree(agentId: string): Promise<void> {
    const agent = this.agentOrThrow(agentId);
    if (agent.state !== 'retired') throw new Error('Retira el agente antes de borrar su carpeta');
    if (!agent.cwd) return;
    if (existsSync(agent.cwd)) await this.worktrees.removeWorktree(agent.cwd);
    this.desk.update(agentId, { cwd: null });
  }

  private agentOrThrow(agentId: string): Agent {
    const agent = this.desk.get(agentId);
    if (!agent) throw new Error(`No hay agente ${agentId}`);
    return agent;
  }

  /**
   * Sends to the agent's session and returns the send id; `answers` is the wait it settles, removed
   * only once the session has it.
   */
  private async sendToAgent(agent: Agent, text: string, answers?: string): Promise<string> {
    if (!agent.sessionId) throw new Error(AGENT_NO_SESSION_ERROR);
    const sendId = await this.send({ sessionId: agent.sessionId, prompt: text, mode: 'steer', origin: 'user' });
    if (answers) this.desk.removeWait(answers);
    const waiting = this.desk.waits().some((w) => w.agentId === agent.id);
    this.desk.update(agent.id, { state: waiting ? 'needs-you' : 'working', failure: null });
    return sendId;
  }

  /** A delivered message is in the session's transcript, so Relay stops keeping it. */
  private putAgentMessage(m: AgentMessage): AgentMessage {
    if (m.state === 'delivered') this.store.deleteAgentMessage(m.id);
    else this.store.saveAgentMessage(m);
    this.emitAgentMessages();
    return m;
  }

  private emitAgentMessages(): void {
    const messages = this.agentMessages();
    for (const l of this.agentMessageListeners) l(messages);
  }

  /**
   * A waiting message is lost once its send is dropped, and delivered once no send queued before it
   * is still pending.
   */
  private agentQueueChanged(sessionId: string, queue: QueuedMessage[]): void {
    const agent = this.desk.bySession(sessionId);
    if (!agent) return;
    for (const m of this.store.loadAgentMessages()) {
      if (m.agentId !== agent.id || m.state !== 'waiting') continue;
      const i = queue.findIndex((q) => q.id === m.sendId);
      if (i < 0) continue;
      if (queue[i]!.state === 'dropped') this.putAgentMessage({ ...m, state: 'lost' });
      else if (!queue.slice(0, i).some((q) => q.state === 'pending')) this.putAgentMessage({ ...m, state: 'delivered' });
    }
  }

  private emitAgentEvent(kind: AgentEvent['kind'], agent: Agent, question: string | null = null): Agent {
    for (const l of this.agentEventListeners) l({ kind, agent, question });
    return agent;
  }

  /** A question or permission from an agent's session is kept on the desk until it is settled. */
  private agentWaiting(sessionId: string, wait: (agentId: string) => AgentWait): void {
    const agent = this.desk.bySession(sessionId);
    if (!agent || agent.state === 'retired') return;
    this.desk.addWait(wait(agent.id));
    this.emitAgentEvent('needs-you', this.desk.update(agent.id, { state: 'needs-you' }));
  }

  private agentWaitSettled(waitId: string, cancelled: boolean): void {
    // withdrawn by the run dying, an interrupt or quitting: still unanswered, so the wait stays
    if (cancelled) return;
    const wait = this.desk.waits().find((w) => agentWaitId(w) === waitId);
    if (!wait) return;
    this.desk.removeWait(waitId);
    const agent = this.desk.get(wait.agentId);
    if (agent?.state === 'needs-you' && !this.desk.waits().some((w) => w.agentId === agent.id)) {
      this.desk.update(agent.id, { state: 'working' });
    }
  }

  /** Judges an agent's finished turn: stuck on error, else done or needs-you from its PR and last words. */
  private async agentTurnEnded(sessionId: string, end: TurnEnd): Promise<void> {
    if (this.closing) return;
    const agent = this.desk.bySession(sessionId);
    if (!agent || agent.state === 'retired') return;
    if (end.error) {
      const failure = describeFailure(end.error, this.now().toISOString(), end.apiError);
      this.emitAgentEvent('stuck', this.desk.update(agent.id, { state: 'stuck', failure }));
      return;
    }
    // a PR agent's PR is the one it fixes
    const pr = agent.task.kind === 'pr'
      ? agent.pr
      : agent.task.kind !== 'cleanup' && agent.cwd ? await this.gh.findPrForBranch(agent.cwd, agent.branch).catch(() => null) : null;
    if (this.closing || this.desk.get(agent.id)?.state === 'retired') return;
    const state = turnOutcome(end.lastText, pr !== null, agent.task.kind === 'issue' || agent.task.kind === 'pr', end.asked);
    const next = this.desk.update(agent.id, {
      state, summary: end.lastText, pr: pr && { repo: pr.repo, number: pr.number, url: pr.url }, failure: null,
    });
    this.emitAgentEvent(state, next, end.question);
  }

  /** Done agents, and those that need you, whose PR has merged leave the floor as merged. */
  private async pollAgentPrs(): Promise<void> {
    for (const a of this.desk.list()) {
      if (!AGENT_PR_POLL_STATES.includes(a.state) || !a.pr) continue;
      const pr = await this.gh.viewPr(a.pr.repo, a.pr.number).catch(() => null);
      if (this.closing) return;
      const now = this.desk.get(a.id)?.state;
      if (pr?.state === 'MERGED' && now && AGENT_PR_POLL_STATES.includes(now)) this.desk.update(a.id, { state: 'merged' });
    }
  }

  meetings(): MeetingsState {
    return this.meetingWatcher?.state() ?? { access: 'unavailable', next: null, leadMinutes: this.meetingLeadMinutes(), error: null };
  }

  /** Runs gh and acli and reads the calendar access each time it is called; a slow calendar read leaves the access it last read. */
  connections(): Promise<ConnectionsState> {
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<void>((done) => {
      timer = setTimeout(done, this.calendarCheckWaitMs);
    });
    const calendar = Promise.race([this.meetingWatcher?.refresh(), waited]).then(() => {
      clearTimeout(timer);
      return this.meetings().access;
    });
    return checkConnections(this.runCommand, calendar);
  }

  onMeetings(listener: (s: MeetingsState) => void): () => void {
    this.meetingListeners.add(listener);
    return () => this.meetingListeners.delete(listener);
  }

  prs(): PrDeskState {
    return this.prDesk.state();
  }

  /** Polls GitHub now; a poll already running is shared. */
  async refreshPrs(): Promise<PrDeskState> {
    await this.prDesk.poll();
    return this.prDesk.state();
  }

  /** One of the user's own PRs on the desk; the ones awaiting the user's review carry no review data and are not askable. */
  private askablePr(repo: string, number: number): DeskPr & { review: NonNullable<DeskPr['review']> } {
    const pr = this.prDesk.state().prs.find((p) => p.repo === repo && p.number === number);
    if (!pr?.review) throw new Error('PR no encontrado');
    return { ...pr, review: pr.review };
  }

  /** Who to ask for review of a PR, in which channels, and the message. */
  async askReviewPreview(repo: string, number: number): Promise<AskPreview> {
    const pr = this.askablePr(repo, number);
    const clone = await this.cloneOf(repo).catch(() => null);
    const [curated, yamlTeams] = await Promise.all([
      loadCurated(this.reviewChannelsPath()),
      clone ? loadYamlTeams(join(clone, 'ownership', 'teams')) : [],
    ]);
    const last = this.store.getMeta(askKey(pr.url));
    return {
      url: pr.url,
      teams: resolveTeams(pr.review.requests, yamlTeams, curated),
      people: pr.review.requests.flatMap((r) => (r.kind === 'user' ? [{ login: r.login, name: r.name }] : [])),
      message: ASK_MESSAGE.replaceAll('<pr_link>', pr.url),
      lastAsk: parseLastAsk(last),
    };
  }

  /** Posts `text` to each recipient; the result says for each whether it arrived. */
  async askReviewSend(repo: string, number: number, ask: { to: AskRecipient[]; text: string }): Promise<AskResult[]> {
    const pr = this.askablePr(repo, number);
    const seen = new Set<string>();
    const to = (Array.isArray(ask?.to) ? ask.to : []).flatMap((r): AskRecipient[] => {
      const channel = 'channel' in r && r.channel ? parseChannel(String(r.channel)) : null;
      const dm = 'dm' in r && r.dm ? String(r.dm).trim() : '';
      const name = 'name' in r ? String(r.name ?? '').trim() : '';
      const recipient: AskRecipient | null = channel ? { channel } : /^[A-Za-z0-9-]{1,39}$/.test(dm) ? { dm, name: name || dm } : null;
      return recipient && !seen.has(askLabel(recipient)) && seen.add(askLabel(recipient)) ? [recipient] : [];
    });
    const text = String(ask?.text ?? '').trim();
    if (!to.length || !text || text.length > ASK_TEXT_LIMIT) throw new Error('Elige a quién pedírselo y escribe el mensaje');
    const results = await sendAsk(to, text, {
      readToken: this.readToken,
      fetch: this.slackFetch,
      ids: channelIds(await loadCurated(this.reviewChannelsPath())),
      viaAgent: this.viaAgent,
    });
    const sent = results.filter((r) => r.sent).map((r) => r.to);
    if (sent.length) this.store.setMeta(askKey(pr.url), JSON.stringify({ at: this.now().toISOString(), to: sent }));
    return results;
  }

  /** The PRs with autofix on. */
  autofix(): AutofixEntry[] {
    return this.prAutofix.entries();
  }

  /** Switches autofix on or off for a PR on the desk; rejects when the PR is no longer there. */
  async setAutofix(url: string, on: boolean): Promise<void> {
    const pr = this.prDesk.state().prs.find((p) => p.url === url);
    if (!pr) throw new Error('Ese PR ya no está en tu mesa');
    await this.prAutofix.set(pr, on, this.prDesk.viewerLogin() ?? '');
  }

  onAutofix(listener: (entries: AutofixEntry[]) => void): () => void {
    this.prAutofix.on('changed', listener);
    return () => this.prAutofix.off('changed', listener);
  }

  onPrs(listener: (s: PrDeskState) => void): () => void {
    this.prDesk.on('state', listener);
    return () => this.prDesk.off('state', listener);
  }

  /** Fires once for each PR that newly needs the user. */
  onPrAlert(listener: (pr: DeskPr) => void): () => void {
    this.prDesk.on('alert', listener);
    return () => this.prDesk.off('alert', listener);
  }

  /** Fires once for each new review by someone else on one of the user's own PRs. */
  onPrReview(listener: (a: PrReviewAlert) => void): () => void {
    this.prDesk.on('review', listener);
    return () => this.prDesk.off('review', listener);
  }

  onReminder(listener: (r: MeetingReminder) => void): () => void {
    const watcher = this.meetingWatcher;
    watcher?.on('reminder', listener);
    return () => watcher?.off('reminder', listener);
  }

  /** Whole minutes from 1 to 30; anything else throws a RangeError. */
  setMeetingLeadMinutes(minutes: number): void {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30) {
      throw new RangeError(`Meeting lead time must be a whole number of minutes from 1 to 30, not ${minutes}`);
    }
    this.store.setMeta(MEETING_LEAD_KEY, String(minutes));
    if (this.meetingWatcher) this.meetingWatcher.tick();
    else this.publishMeetings(this.meetings());
  }

  private meetingLeadMinutes(): number {
    const stored = Number(this.store.getMeta(MEETING_LEAD_KEY));
    return Number.isInteger(stored) && stored >= 1 && stored <= 30 ? stored : DEFAULT_MEETING_LEAD_MINUTES;
  }

  private publishMeetings(state: MeetingsState): void {
    for (const l of this.meetingListeners) l(state);
  }

  /** Null goes back to the recommended option, which is still asked for by name. */
  setNewSessionModel(model: string | null): void {
    this.store.setMeta(NEW_SESSION_MODEL_KEY, model);
  }

  /**
   * What a new session will run on, before one is started.
   *
   * Resolved live rather than stored, so the answer follows the model list instead of freezing
   * whatever was recommended on the day the setting was first written.
   */
  async newSessionModel(): Promise<NewSessionModel> {
    return resolveNewSessionModel(this.store.getMeta(NEW_SESSION_MODEL_KEY), await this.offeredModels());
  }

  /** The model list, asked of the home directory since Settings has no session to ask about. */
  private async offeredModels(): Promise<ModelChoice[]> {
    const { models } = await this.commands.list(homedir());
    return models;
  }

  /** The models a session could run on, asked of the home directory. */
  async availableModels(): Promise<ModelChoice[]> {
    const models = await this.offeredModels();
    // marks what a new session will actually use, which with no choice stored is the recommended one
    const inUse = resolveNewSessionModel(this.store.getMeta(NEW_SESSION_MODEL_KEY), models).id;
    return models.map((m) => ({ ...m, current: m.id === inUse }));
  }

  /**
   * Lets sessions Relay drives act without asking. It covers Relay's own approvals only:
   * a session's own settings still apply.
   */
  setAllowAllActions(on: boolean): void {
    this.store.setMeta(ALLOW_ALL_KEY, on ? 'true' : null);
    this.approvals.setAllowAll(on);
  }

  /** Sessions with a turn in flight or tasks running in the background, for the quit confirmation. */
  activeSessions(): { id: string; title: string; state: SessionState; background: number }[] {
    const titles = new Map(this.listSessions().map((s) => [s.id, s.title]));
    return [...this.runners.entries()]
      .map(([id, r]) => ({ id, title: titles.get(id) ?? id, state: r.state, background: r.tasks.filter((t) => t.background).length }))
      .filter((s) => s.state === 'running' || s.state === 'waiting-approval' || s.background > 0);
  }

  /** Main-repo roots of the sessions on this machine, with how many sessions each has. */
  async listProjects(): Promise<Project[]> {
    const cwds = [...new Set(this.listSessions().filter((s) => s.cwdExists).map((s) => s.cwd))];
    const counts = new Map<string, number>();
    const perCwd = new Map(this.listSessions().map((s) => [s.cwd, 0]));
    for (const s of this.listSessions()) perCwd.set(s.cwd, (perCwd.get(s.cwd) ?? 0) + 1);
    const roots = await Promise.all(cwds.map((cwd) => this.worktrees.repoRoot(cwd)));
    cwds.forEach((cwd, i) => {
      const root = roots[i];
      if (root) counts.set(root, (counts.get(root) ?? 0) + (perCwd.get(cwd) ?? 0));
    });
    return [...counts.entries()]
      .map(([root, sessions]) => ({ name: basename(root), root, sessions }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root));
  }

  /**
   * Starts a fresh Claude session: in a new worktree on `branch` when given, else in the project
   * directory itself. Resolves once the session reports its id.
   */
  async createSession(req: {
    project: string;
    branch?: string;
    prompt: string;
    origin: MessageOrigin;
    /**
     * Told the session's id as soon as it reports it, before the session's next message is read, so
     * a caller can record it before anything the session does reaches the engine.
     */
    onSessionId?: (sessionId: string) => void;
    /**
     * Work in `project` as it stands instead of making a worktree, main checkout included.
     *
     * Off by default, and deliberately so: two sessions editing one directory is what produces
     * double-applied edits and a dirty tree. It is here because the alternative was worse — a
     * branch held by a worktree cannot be checked out to try it, and removing that worktree kills
     * the session living in it.
     */
    inPlace?: boolean;
    /** Gives the session the `cerrar_turno` tool. */
    replyBox?: boolean;
  }): Promise<{ sessionId: string; cwd: string }> {
    const dir = await this.resolveProject(req.project);
    if (!req.branch && !req.inPlace) await this.refuseMainCheckout(dir);
    // resolved before anything is created on disk: it does not depend on the worktree, and a slow
    // model lookup should not leave a branch and a directory behind it
    const model = (await this.newSessionModel()).id ?? undefined;
    // a new branch gets a worktree of the main repo; without one the session runs exactly where asked
    const cwd = req.branch
      ? await this.worktrees.createWorktree((await this.worktrees.repoRoot(dir)) ?? dir, req.branch)
      : dir;
    await assertDirectory(cwd);
    const runner = new SessionRunner({
      sessionId: `new:${randomUUID()}`,
      resume: null,
      cwd,
      client: this.agent,
      approvals: this.approvals,
      questions: this.questions,
      // always asked for, so a new session never inherits whatever a past /model command saved
      model,
      replyBox: req.replyBox,
    });
    // what the runner says before it has an id, the first prompt among it, is published once it is wired
    const early: LiveEntry[] = [];
    const hold = (entry: LiveEntry) => early.push(entry);
    runner.on('entry', hold);
    let sessionId: string;
    try {
      sessionId = await new Promise<string>((resolveId, reject) => {
        const done = (err: Error | null, id?: string) => {
          clearTimeout(timer);
          runner.off('session-id', onId);
          runner.off('state', onState);
          if (err) reject(err);
          else resolveId(id!);
        };
        const onId = (id: string) => {
          // wired while the runner reports its id, so no later message of the session goes unseen
          runner.rekey(id);
          req.onSessionId?.(id);
          this.wire(runner, { id, title: req.prompt.trim().slice(0, NEW_TITLE_MAX), branch: req.branch ?? null });
          runner.off('entry', hold);
          for (const entry of early) this.publish({ type: 'entry', sessionId: id, entry });
          done(null, id);
        };
        const onState = (state: SessionState, error: string | null) => {
          if (state === 'error') done(new Error(error ?? 'unknown error'));
        };
        const timer = setTimeout(() => done(new Error('timed out waiting for the session to start')), this.createTimeoutMs);
        runner.on('session-id', onId);
        runner.on('state', onState);
        runner.send(req.prompt, { mode: 'steer', origin: req.origin }).catch((err: unknown) => done(err as Error));
      });
    } catch (err) {
      await runner.close();
      throw new Error(`Could not start a session in ${cwd}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // Kept for this session, so every later run asks for it again by name.
    //
    // A runner is closed ten minutes after its last turn and rebuilt on the next send, and rebuilt
    // again after a restart. Without this, those runs ask for nothing. Resuming happens to restore
    // the model from the session's own transcript — measured, not assumed — but that is
    // undocumented behaviour to lean on for the one thing this change exists to guarantee.
    //
    // Written only for sessions Relay started. A session Relay merely found keeps no record, so it
    // stays on whatever it was last set to, including from a terminal.
    if (model) this.store.setMeta(modelKey(sessionId), model);
    this.publish({ type: 'state', sessionId, state: runner.state, error: runner.error });
    return { sessionId, cwd };
  }

  /** Stops a session's current turn; false when it was not running. */
  async interrupt(sessionId: string): Promise<boolean> {
    if (!this.listSessions().some((s) => s.id === sessionId) && !this.runners.has(sessionId)) {
      throw new Error(`Unknown session ${sessionId}`);
    }
    const runner = this.runners.get(sessionId);
    if (!runner || runner.state === 'idle' || runner.state === 'error') return false;
    await runner.interrupt();
    return true;
  }

  answer(questionId: string, answers: Record<string, string>): void {
    this.questions.answer(questionId, answers);
  }

  decide(approvalId: string, decision: ApprovalDecision): void {
    this.approvals.decide(approvalId, decision);
  }

  /**
   * The last failure of each session that has one, whether or not its runner is still alive.
   *
   * A session held by another Claude process is deliberately not in here. It has not failed — it
   * is simply not Relay's to drive — and calling that an error would put a red mark on every
   * session the user has open in a terminal. `runState().external` is where that is answered.
   */
  failures(): Record<string, SessionFailure> {
    const out: Record<string, SessionFailure> = {};
    // one query for the lot, like listSessions does for models; this is read on every tool call
    const stored = this.store.metaByPrefix(FAILURE_PREFIX);
    if (stored.size === 0) return out;
    const known = new Set(this.listSessions().map((s) => s.id));
    for (const [id, value] of stored) {
      // a record whose session has gone is left in place but never reported, since nothing can act on it
      if (!known.has(id)) continue;
      try {
        out[id] = JSON.parse(value) as SessionFailure;
      } catch {
        // an unreadable record is no record; better silent than a fabricated failure
      }
    }
    return out;
  }

  runState(): RunState {
    const states: RunState['states'] = {};
    for (const [id, r] of this.runners) states[id] = { state: r.state, error: r.error };
    return {
      states,
      approvals: this.approvals.pending(),
      questions: this.questions.pending(),
      external: this.external,
      queue: Object.fromEntries([...this.runners].map(([id, r]) => [id, r.queue])),
      tasks: Object.fromEntries([...this.runners].map(([id, r]) => [id, r.tasks])),
    };
  }

  async close(): Promise<void> {
    for (const t of this.idleTimers.values()) clearTimeout(t);
    this.idleTimers.clear();
    // set first, so turns interrupted by closing are not recorded as failures
    this.closing = true;
    if (this.externalTimer) clearInterval(this.externalTimer);
    if (this.agentPrTimer) clearInterval(this.agentPrTimer);
    this.prDesk.stop();
    this.meetingWatcher?.stop();
    await Promise.all([...this.runners.values()].map((r) => r.close()));
    this.runners.clear();
    await this.index.close();
    this.store.close();
  }

  /** One creation per session at a time, so two quick sends share a single run. */
  private runnerFor(sessionId: string): Promise<SessionRunner> {
    let creating = this.creating.get(sessionId);
    if (!creating) {
      creating = this.createRunner(sessionId).finally(() => this.creating.delete(sessionId));
      this.creating.set(sessionId, creating);
    }
    return creating;
  }

  private async createRunner(sessionId: string): Promise<SessionRunner> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    await assertDirectory(session.cwd);
    await this.assertNotBusy(sessionId, 0);
    const runner = new SessionRunner({
      sessionId,
      cwd: session.cwd,
      client: this.agent,
      approvals: this.approvals,
      questions: this.questions,
      model: this.store.getMeta(modelKey(sessionId)) ?? undefined,
      replyBox: this.desk.bySession(sessionId) ? true : undefined,
    });
    this.wire(runner, session);
    return runner;
  }

  /** Registers a runner under its session id and connects it to events and the idle reaper. */
  private wire(runner: SessionRunner, session: Pick<SessionSummary, 'id' | 'title' | 'branch'>): void {
    const sessionId = session.id;
    runner.on('state', (state, error) => {
      this.publish({ type: 'state', sessionId, state, error });
      this.scheduleIdleClose(sessionId, state);
    });
    runner.on('entry', (entry) => this.publish({ type: 'entry', sessionId, entry }));
    runner.on('tasks', (tasks) => this.publish({ type: 'tasks', sessionId, tasks }));
    runner.on('queue', (queue) => {
      this.publish({ type: 'queue', sessionId, queue });
      this.agentQueueChanged(sessionId, queue);
    });
    runner.on('turn-end', (end) => {
      if (!end.aborted) return;
      this.publish({
        type: 'entry',
        sessionId,
        entry: {
          uuid: randomUUID(),
          role: 'assistant',
          timestamp: this.now().toISOString(),
          isSidechain: false,
          isMeta: false,
          blocks: [],
          origin: null,
          notice: 'Se paró este turno.',
        },
      });
    });
    runner.on('turn-end', (end) => {
      // quitting is not a failure: closing interrupts running turns, and an SDK iterator that
      // rejects on the way out would otherwise persist an error for a session that was fine
      if (this.closing) return;
      // a stopped turn is not a fault: only a real error is kept, and a good turn clears the last one
      if (end.error) {
        this.store.setMeta(
          failureKey(sessionId),
          JSON.stringify(describeFailure(end.error, this.now().toISOString(), end.apiError)),
        );
      } else if (!end.aborted) {
        this.store.setMeta(failureKey(sessionId), null);
      }
    });
    runner.on('turn-end', (end) => this.publishTurnEnd(sessionId, end));
    runner.on('turn-end', (end) => void this.agentTurnEnded(sessionId, end));
    this.runners.set(sessionId, runner);
  }

  /**
   * Throws when another live Claude process holds the session and Claude Code's own registry does not say it is
   * stopped, or, when no process holds it, as a fallback, when its transcript was written recently by someone
   * other than Relay. A holder the registry reports stopped leaves the session free to write to.
   */
  private async assertNotBusy(sessionId: string, ownWritesUntil: number): Promise<void> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const holders = await this.registry.foreignHolders(sessionId);
    if (holders.length > 0) {
      if ((await this.registry.openSessions?.())?.[sessionId] !== 'idle') throw new SessionBusyError(sessionId, holders);
      return;
    }
    const { mtimeMs } = await stat(session.filePath);
    const recent = this.now().getTime() - mtimeMs < BUSY_WINDOW_MS;
    if (recent && mtimeMs > ownWritesUntil) throw new SessionBusyError(sessionId);
  }

  private scheduleIdleClose(sessionId: string, state: SessionRunner['state']): void {
    const existing = this.idleTimers.get(sessionId);
    if (existing) clearTimeout(existing);
    this.idleTimers.delete(sessionId);
    if (state !== 'idle' && state !== 'error') return;
    const timer = setTimeout(() => {
      this.idleTimers.delete(sessionId);
      const runner = this.runners.get(sessionId);
      if (!runner || (runner.state !== 'idle' && runner.state !== 'error')) return;
      // closing would end the subagents and background commands it still lists
      if (runner.tasks.length > 0) {
        this.scheduleIdleClose(sessionId, 'idle');
        return;
      }
      this.runners.delete(sessionId);
      void runner.close();
    }, this.idleTimeoutMs);
    timer.unref?.();
    this.idleTimers.set(sessionId, timer);
  }

  /** Says a turn ended, whoever started it. */
  private publishTurnEnd(sessionId: string, end: TurnEnd): void {
    if (this.closing) return;
    this.publish({ type: 'turn-end', sessionId, origins: end.origins, lastText: end.lastText, error: end.error, aborted: end.aborted });
  }

  /** Polls Claude Code's process registry so sessions busy in a terminal show as running too. */
  private async refreshExternal(): Promise<void> {
    const read = this.registry.openSessions?.bind(this.registry);
    if (!read) return;
    const next = await read().catch(() => this.external);
    if (JSON.stringify(next) === JSON.stringify(this.external)) return;
    this.external = next;
    this.publish({ type: 'external', external: next });
  }

  private watchExternal(intervalMs: number): void {
    if (!this.registry.openSessions) return;
    void this.refreshExternal();
    this.externalTimer = setInterval(() => void this.refreshExternal(), intervalMs);
    this.externalTimer.unref?.();
  }

  /** The user works live in main clones: a session there would auto-accept edits under their feet. */
  private async refuseMainCheckout(dir: string): Promise<void> {
    const root = await this.worktrees.repoRoot(dir);
    const real = await realpath(dir).catch(() => dir);
    if (root && (resolve(root) === resolve(dir) || resolve(root) === resolve(real))) {
      throw new Error(
        `${dir} is the main checkout; give a new branch (a worktree will be created) or the path of an existing worktree`,
      );
    }
  }

  /** An existing absolute directory as given, or a project name that must match exactly one known repo root. */
  private async resolveProject(project: string): Promise<string> {
    if (isAbsolute(project)) {
      const found = await access(project).then(() => true, () => false);
      if (!found) throw new Error(`No such directory: ${project}`);
      return project;
    }
    const matches = (await this.listProjects()).filter((p) => p.name === project);
    if (matches.length === 0) throw new Error(`Unknown project ${project}`);
    if (matches.length > 1) {
      throw new Error(`Several projects are called ${project}: ${matches.map((m) => m.root).join(', ')}`);
    }
    return matches[0]!.root;
  }

  private publish(event: RunnerEvent): void {
    for (const l of this.listeners) l(event);
  }
}

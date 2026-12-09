import { randomUUID } from 'node:crypto';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { type ApprovalDecision, type PrEvent, type PrWatch, type SessionState, type DeliveryMode, type Invocable, type MessageOrigin, type RunnerEvent, type RunState, type SessionSummary, type TranscriptEntry, type UpdateCheck, type ModelChoice, type SessionStatus, type Accomplished, type Screenshot, type ContextUse, type AccountUsage, type SessionFailure, type NewSessionModel, type RelaySettings, type MeetingReminder, type MeetingsState, type Agent, type AgentWait, type IssuesState } from '@relay/shared';
import { MeetingWatcher, type ReadCalendar } from './meetings/meeting-watcher';
import { ApprovalQueue } from './approvals/approval-queue';
import { QuestionQueue } from './questions/question-queue';
import { ExecGitInfoProvider, type GitInfoProvider } from './git/git-info';
import { branchWork, commitsInSpan, type BranchWork } from './git/branch-work';
import { attribute, filesOf, filesWrittenIn, spanOf, COMMITS_SHOWN, FILES_SHOWN } from './attribution/session-work';
import { workState, type WorkState } from './git/work-state';
import { SessionIndex } from './index/session-index';
import { createWorktree, removeWorktree, repoRoot } from './git/worktrees';
import { AgentDesk, agentWaitId } from './agents/agent-desk';
import { agentBranch, agentPrompt } from './agents/agent-prompt';
import { turnOutcome } from './agents/turn-outcome';
import { JiraClient } from './jira/jira-client';
import { ExecGhClient, repoFromPrUrl, type GhClient, type PrRef } from './pr/gh-client';
import { PrWatcher } from './pr/pr-watcher';
import type { AgentClient } from './runner/agent-client';
import { SdkAgentClient } from './runner/sdk-agent-client';
import { SessionBusyError } from './runner/session-busy-error';
import { ClaudeSessionRegistry, type SessionRegistry } from './runner/session-registry';
import { CommandCatalog } from './commands/command-catalog';
import { RELAY_COMMANDS } from './commands/relay-commands';
import { checkForUpdate, type UpdateSource } from './updates/update-check';
import { AsyncQueue } from './runner/async-queue';
import type { AgentInput } from './runner/agent-client';
import { SessionRunner, type TurnEnd } from './runner/session-runner';
import { SessionStore } from './store/session-store';
import { imagesIn, mediaTypeOf } from './visual/screenshots';
import { contextUseFrom } from './context/context-use';
import { accountUsageFrom } from './usage/account-usage';
import { describeFailure } from './failures/classify';
import { claudeDefaultModel, claudeSettingsPath } from './models/default-model';
import { newSessionModel as resolveNewSessionModel } from './models/new-session-model';
import { modelInEffect } from '@relay/shared';

/** At most this many images are reported for one session, newest first. */
const SCREENSHOTS_MAX = 8;
/** Larger than this is left on disk rather than inlined into the window. */
const SCREENSHOT_INLINE_MAX = 4 * 1024 * 1024;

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
/** How often done agents' PRs are checked for a merge. */
const DEFAULT_AGENT_PR_POLL_MS = 300_000;
const AGENT_RESUME_TEXT = 'Se cerró la app mientras trabajabas. Continúa donde lo dejaste.';
const AGENT_FEEDBACK_STATES: Agent['state'][] = ['done', 'needs-you', 'merged'];
const AGENT_RESUME_STATES: Agent['state'][] = ['interrupted', 'stuck'];

/** Something about an agent worth telling the user. */
export type AgentEvent = { kind: 'needs-you' | 'done' | 'stuck'; agent: Agent };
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
  prPollIntervalMs?: number;
  worktrees?: Worktrees;
  /** How often to look for sessions open in other Claude processes. */
  externalPollMs?: number;
  /** How long createSession waits for a new session to report its id. */
  createTimeoutMs?: number;
  /** Reads git facts about a directory; the real one shells out to git. */
  workState?: (cwd: string) => Promise<WorkState>;
  /** Reads what a branch added over its base; the real one shells out to git. */
  branchWork?: (cwd: string) => Promise<BranchWork>;
  /** Where releases are published and what version this is; without it, checks report that. */
  updates?: UpdateSource;
  /** Sessions working in any of these directories are neither listed nor sent to; missing ones are fine. */
  hiddenCwds?: string[];
  /** Reads the user's calendar; without it there is no meeting watcher and the calendar reads as unavailable. */
  readCalendar?: ReadCalendar;
  /** Reads Jira; the real one shells out to acli. */
  jira?: JiraClient;
  /** How often done agents' PRs are checked for a merge. */
  agentPrPollMs?: number;
}

/** Git operations createSession needs; injectable for tests. */
export interface Worktrees {
  repoRoot(cwd: string): Promise<string | null>;
  createWorktree(root: string, branch: string): Promise<string>;
  removeWorktree(path: string): Promise<void>;
}

export interface Project {
  name: string;
  root: string;
  sessions: number;
}

const DEFAULT_CREATE_TIMEOUT_MS = 60_000;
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
  private readonly watcher: PrWatcher;
  private closing = false;
  private updates: UpdateSource | null = null;
  private readState: (cwd: string) => Promise<WorkState> = workState;
  private readBranchWork: (cwd: string) => Promise<BranchWork> = branchWork;
  private external: Record<string, 'busy' | 'idle'> = {};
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
  private readonly agentEventListeners = new Set<(e: AgentEvent) => void>();
  private agentPrTimer: NodeJS.Timeout | null = null;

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
    prPollIntervalMs: number | undefined,
    private readonly worktrees: Worktrees,
    private readonly createTimeoutMs: number,
  ) {
    this.commands = new CommandCatalog(agent.describe?.bind(agent));
    this.approvals.setAllowAll(store.getMeta(ALLOW_ALL_KEY) === 'true');
    this.watcher = new PrWatcher({ gh, store, intervalMs: prPollIntervalMs });
    this.watcher.on('watch', (watch) => this.publish({ type: 'watch', watch, gh: this.watcher.ghStatus }));
    this.watcher.on('event', (watch, event) => this.onPrEvent(watch, event));
    this.watcher.on('removed', (watchId) => this.publish({ type: 'watch-removed', watchId, gh: this.watcher.ghStatus }));
    // a watch whose session is gone (deleted, or its worktree removed) can never wake anything
    index.on('changed', () => this.pruneWatches());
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
      opts.prPollIntervalMs,
      opts.worktrees ?? { repoRoot, createWorktree, removeWorktree },
      opts.createTimeoutMs ?? DEFAULT_CREATE_TIMEOUT_MS,
    );
    for (const dir of opts.hiddenCwds ?? []) {
      engine.hidden.add(resolve(dir));
      engine.hidden.add(await realpath(dir).catch(() => resolve(dir)));
    }
    // nothing runs yet, so whatever was in flight when the app last quit was cut off
    engine.desk.interruptAll();
    if (opts.jira) engine.jira = opts.jira;
    engine.agentPrTimer = setInterval(() => void engine.pollAgentPrs(), opts.agentPrPollMs ?? DEFAULT_AGENT_PR_POLL_MS);
    engine.agentPrTimer.unref?.();
    engine.pruneWatches();
    engine.watcher.start();
    engine.updates = opts.updates ?? null;
    if (opts.workState) engine.readState = opts.workState;
    if (opts.branchWork) engine.readBranchWork = opts.branchWork;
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

  /**
   * Answers a question about a session without touching it. The question runs against a fork of
   * the conversation as saved so far, kept off disk, so the session's own turn carries on and its
   * history never contains the aside. Both halves are shown under the session as a side thread.
   * Mid-turn, the fork knows the conversation only up to its last saved line.
   */
  async aside(sessionId: string, question: string): Promise<string> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const cwd = session.cwd;
    const input = new AsyncQueue<AgentInput>();
    const run = this.agent.start({
      sessionId,
      cwd,
      input,
      fork: true,
      persist: false,
      canUseTool: (toolName, args, blockedPath, signal) =>
        toolName === 'AskUserQuestion'
          ? this.questions.ask(sessionId, args, signal)
          : this.approvals.request({ sessionId, toolName, input: args, cwd, blockedPath, signal }),
      needsApproval: (toolName, args) => this.approvals.needsApproval({ sessionId, toolName, input: args, cwd }),
    });
    const asked = this.now().toISOString();
    this.publish({
      type: 'entry',
      sessionId,
      entry: { uuid: randomUUID(), role: 'user', timestamp: asked, isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: question }], origin: 'aside' },
    });
    input.push({ id: randomUUID(), text: question, priority: 'now', origin: 'aside' });
    let answer = '';
    try {
      for await (const m of run.messages) {
        if (m.type === 'init') continue; // the fork announcing its own id: nothing to show
        if (m.type === 'result') {
          if (m.isError) throw new Error(m.error ?? 'the side question failed');
          break;
        }
        this.publish({
          type: 'entry',
          sessionId,
          entry: { uuid: m.uuid, role: m.type === 'assistant' ? 'assistant' : 'user', timestamp: m.timestamp, isSidechain: m.sidechain, isMeta: false, blocks: m.blocks, origin: 'aside' },
        });
        if (m.type === 'assistant') {
          const text = m.blocks.flatMap((b) => (b.kind === 'text' ? [b.text] : [])).join('\n').trim();
          if (text) answer = text;
        }
      }
    } finally {
      input.end();
    }
    return answer;
  }

  /**
   * Where a session's work actually stands, read from git and the forge rather than narrated.
   *
   * Checks come from the pull request, which is the only place Relay can see whether the
   * typecheck, tests and end-to-end run passed. Without one there is nothing to report, and
   * `note` says so instead of leaving a blank that looks like a pass.
   */
  async sessionStatus(sessionId: string): Promise<SessionStatus> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const git = await this.readState(session.cwd);
    const base: SessionStatus = { ...git, pr: null, checks: null, note: null };

    const repo = session.prUrl?.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1];
    if (!session.prNumber || !repo) {
      return { ...base, note: 'No pull request for this branch, so there are no checks to report.' };
    }
    try {
      const pr = await this.gh.viewPr(repo, session.prNumber);
      return {
        ...base,
        pr: { number: pr.number, url: pr.url, state: pr.state },
        checks: pr.checks.map((c) => ({ name: c.name, conclusion: c.conclusion ?? c.status ?? 'pending' })),
        note: pr.checks.length === 0 ? 'No checks have run on this pull request.' : null,
      };
    } catch (err) {
      return { ...base, note: `Could not ask GitHub: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  /**
   * What a session produced, and what it still has open.
   *
   * The commits and files come from git; the open threads are what Relay itself is holding —
   * approvals waiting on the user, instructions never answered, and a watch that could not
   * wake its session. Test status is not repeated here: it belongs to the pull request and is
   * shown by sessionStatus, which reads it from the forge rather than guessing.
   */
  async accomplished(sessionId: string): Promise<Accomplished> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const work = await this.readBranchWork(session.cwd);
    // what the session itself wrote, from its own tool calls: the branch is not evidence of authorship
    const entries = await this.getTranscript(sessionId);
    const written = filesWrittenIn(entries, session.cwd);
    const span = spanOf(entries);
    const mine =
      span.from && span.to && written.length > 0
        ? attribute(await commitsInSpan(session.cwd, span.from, span.to), written)
        : [];
    const open: string[] = [];

    const waiting = this.approvals.pending().filter((a) => a.sessionId === sessionId).length;
    if (waiting > 0) open.push(`${waiting} approval${waiting === 1 ? '' : 's'} waiting on you`);

    const unanswered = (this.runners.get(sessionId)?.queue ?? []).filter((m) => m.state === 'pending').length;
    if (unanswered > 0) open.push(`${unanswered} instruction${unanswered === 1 ? '' : 's'} not answered yet`);

    const lost = (this.runners.get(sessionId)?.queue ?? []).filter((m) => m.state === 'dropped').length;
    if (lost > 0) open.push(`${lost} instruction${lost === 1 ? '' : 's'} never answered`);

    for (const watch of this.watcher.list()) {
      if (watch.sessionId !== sessionId) continue;
      if (watch.wakeError) open.push(`a PR update could not reach this session: ${watch.wakeError}`);
    }

    return {
      base: work.base,
      note: work.note,
      commits: mine.slice(0, COMMITS_SHOWN).map(({ sha, subject, at }) => ({ sha, subject, at })),
      moreCommits: Math.max(0, mine.length - COMMITS_SHOWN),
      files: filesOf(written, mine).slice(0, FILES_SHOWN),
      moreFiles: Math.max(0, filesOf(written, mine).length - FILES_SHOWN),
      open,
    };
  }

  /** The models this session can run on, with the one it is on marked. */
  async listModels(sessionId: string): Promise<ModelChoice[]> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const { models } = await this.commands.list(session.cwd);
    const current = this.runners.get(sessionId)?.currentModel ?? this.store.getMeta(modelKey(sessionId));
    return models.map((m) => ({ ...m, current: current !== null && (m.id === current || m.name === current) }));
  }

  /** Switches a session to another model, now and for its later runs. */
  async setModel(sessionId: string, model: string): Promise<void> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    this.store.setMeta(modelKey(sessionId), model);
    await this.runners.get(sessionId)?.setModel(model);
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
  settings(): RelaySettings {
    return {
      allowAllActions: this.store.getMeta(ALLOW_ALL_KEY) === 'true',
      claudeDefaultModel: claudeDefaultModel(homedir(), (path) => readFileSync(path, 'utf8')),
      claudeSettingsPath: claudeSettingsPath(homedir()),
      meetingLeadMinutes: this.meetingLeadMinutes(),
      agentRepo: this.store.getMeta(AGENT_REPO_KEY),
    };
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
    const repo = this.store.getMeta(AGENT_REPO_KEY);
    if (!repo) throw new Error('Elige en Ajustes el repo donde trabajan los agentes');
    // recorded before any await, so a second launch of the same issue is refused
    const created = this.desk.create({ key: issueKey, summary: issueKey }, note, '');
    const { id, branch } = this.desk.update(created.id, { branch: agentBranch(issueKey, created.id) });
    try {
      const issue = await this.jira.issue(issueKey);
      this.desk.update(id, { issueTitle: issue.summary });
      const cwd = await this.worktrees.createWorktree((await this.worktrees.repoRoot(repo)) ?? repo, branch);
      this.desk.update(id, { cwd });
      await this.createSession({
        project: cwd, prompt: agentPrompt(issue, note), origin: 'user', inPlace: true,
        onSessionId: (sessionId) => this.desk.update(id, { sessionId, state: 'working' }),
      });
      // read back: the session may already have moved the agent on, e.g. to stuck
      return this.agentOrThrow(id);
    } catch (err) {
      const failure = describeFailure(err instanceof Error ? err.message : String(err), this.now().toISOString());
      return this.emitAgentEvent('stuck', this.desk.update(id, { state: 'stuck', failure }));
    }
  }

  /** Sends the user's words as they are to an agent that has finished or is waiting on them. */
  async feedback(agentId: string, text: string): Promise<void> {
    const agent = this.agentOrThrow(agentId);
    if (!AGENT_FEEDBACK_STATES.includes(agent.state)) {
      throw new Error('Solo se le da feedback a un agente terminado, que te necesita o con el PR fusionado');
    }
    await this.sendToAgent(agent, text);
  }

  /** Continues an interrupted or stuck agent in its own session; its waits are answered instead. */
  async resumeAgent(agentId: string): Promise<void> {
    const agent = this.agentOrThrow(agentId);
    if (!AGENT_RESUME_STATES.includes(agent.state)) throw new Error('Solo se retoma un agente interrumpido o atascado');
    if (this.desk.waits().some((w) => w.agentId === agentId)) throw new Error('Contesta primero lo que el agente tiene pendiente');
    await this.sendToAgent(agent, AGENT_RESUME_TEXT);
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
    let text: string;
    if (wait.kind === 'question' && answer.kind === 'question') {
      if (this.questions.pending().some((q) => q.id === waitId)) return this.questions.answer(waitId, answer.answers);
      text = wait.question.questions
        .map((q) => `Respuesta a tu pregunta «${q.question}»: ${answer.answers[q.question] ?? ''}`)
        .join('\n');
    } else if (wait.kind === 'approval' && answer.kind === 'approval') {
      if (this.approvals.pending().some((a) => a.id === waitId)) return this.approvals.decide(waitId, answer.decision);
      const allowed = answer.decision.kind !== 'deny';
      if (allowed) this.approvals.allowLike(wait.approval);
      text = allowed
        ? `Te doy permiso para: ${wait.approval.summary}. Continúa.`
        : `No te doy permiso para: ${wait.approval.summary}. Sigue sin ello.`;
    } else {
      throw new Error(`Esa espera es ${wait.kind === 'question' ? 'una pregunta' : 'un permiso'}`);
    }
    // removed only once the session has it, so a failed send leaves the wait on the desk
    await this.sendToAgent(this.agentOrThrow(wait.agentId), text);
    this.desk.removeWait(waitId);
  }

  /** Takes an agent off the floor; its worktree and branch stay on disk. */
  retireAgent(agentId: string): void {
    this.agentOrThrow(agentId);
    this.desk.update(agentId, { state: 'retired' });
  }

  /** Removes a retired agent's worktree; git refuses when it holds changes not committed. */
  async deleteAgentWorktree(agentId: string): Promise<void> {
    const agent = this.agentOrThrow(agentId);
    if (agent.state !== 'retired') throw new Error('Retira el agente antes de borrar su carpeta');
    if (!agent.cwd) return;
    await this.worktrees.removeWorktree(agent.cwd);
    this.desk.update(agentId, { cwd: null });
  }

  private agentOrThrow(agentId: string): Agent {
    const agent = this.desk.get(agentId);
    if (!agent) throw new Error(`No hay agente ${agentId}`);
    return agent;
  }

  private async sendToAgent(agent: Agent, text: string): Promise<void> {
    if (!agent.sessionId) throw new Error('Este agente no llegó a tener sesión; lánzalo de nuevo');
    await this.send({ sessionId: agent.sessionId, prompt: text, mode: 'steer', origin: 'user' });
    this.desk.update(agent.id, { state: 'working', failure: null });
  }

  private emitAgentEvent(kind: AgentEvent['kind'], agent: Agent): Agent {
    for (const l of this.agentEventListeners) l({ kind, agent });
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
    const pr = agent.cwd ? await this.gh.findPrForBranch(agent.cwd, agent.branch).catch(() => null) : null;
    if (this.closing || this.desk.get(agent.id)?.state === 'retired') return;
    const state = turnOutcome(end.lastText, pr !== null);
    const next = this.desk.update(agent.id, {
      state, summary: end.lastText, pr: pr && { repo: pr.repo, number: pr.number, url: pr.url }, failure: null,
    });
    this.emitAgentEvent(state, next);
  }

  /** Done agents whose PR has merged leave the floor as merged. */
  private async pollAgentPrs(): Promise<void> {
    for (const a of this.desk.list()) {
      if (a.state !== 'done' || !a.pr) continue;
      const pr = await this.gh.viewPr(a.pr.repo, a.pr.number).catch(() => null);
      if (this.closing) return;
      if (pr?.state === 'MERGED' && this.desk.get(a.id)?.state === 'done') this.desk.update(a.id, { state: 'merged' });
    }
  }

  meetings(): MeetingsState {
    return this.meetingWatcher?.state() ?? { access: 'unavailable', next: null, leadMinutes: this.meetingLeadMinutes(), error: null };
  }

  onMeetings(listener: (s: MeetingsState) => void): () => void {
    this.meetingListeners.add(listener);
    return () => this.meetingListeners.delete(listener);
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

  /** Watches the session's PR: the one recorded in its transcript, else the open PR for its branch. */
  async watchCreate(sessionId: string): Promise<PrWatch> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    let ref: PrRef | null = null;
    let closedRecorded: string | null = null;
    const recordedRepo = session.prUrl ? repoFromPrUrl(session.prUrl) : null;
    if (session.prUrl && session.prNumber !== null && recordedRepo) {
      // the transcript remembers the last PR it linked; it may be merged and the branch moved on
      const recorded = await this.gh.viewPr(recordedRepo, session.prNumber);
      if (recorded.state === 'OPEN') ref = { repo: recordedRepo, number: session.prNumber, url: session.prUrl };
      else closedRecorded = `PR #${session.prNumber} is ${recorded.state.toLowerCase()}`;
    }
    if (!ref && session.branch && session.cwdExists) {
      ref = await this.gh.findPrForBranch(session.cwd, session.branch);
    }
    if (!ref) {
      const branch = `branch ${session.branch ?? 'none'}`;
      throw new Error(
        closedRecorded
          ? `${closedRecorded} and there is no open pull request for session "${session.title}" (${branch})`
          : `No pull request found for session "${session.title}" (${branch})`,
      );
    }
    return this.watcher.add({ sessionId, repo: ref.repo, prNumber: ref.number, prUrl: ref.url });
  }

  /** What this session can be asked to run: its slash commands, skills and plugin commands. */
  async listCommands(sessionId: string): Promise<Invocable[]> {
    const session = this.listSessions().find((x) => x.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    return [...RELAY_COMMANDS, ...(await this.commands.list(session.cwd)).commands];
  }

  watchDelete(watchId: string): void {
    this.watcher.remove(watchId);
  }

  /** Sessions with a turn in flight, for the quit confirmation. */
  activeSessions(): { id: string; title: string; state: SessionState }[] {
    const titles = new Map(this.listSessions().map((s) => [s.id, s.title]));
    return [...this.runners.entries()]
      .filter(([, r]) => r.state === 'running' || r.state === 'waiting-approval')
      .map(([id, r]) => ({ id, title: titles.get(id) ?? id, state: r.state }));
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
      profile: { kind: 'session' },
      // always asked for, so a new session never inherits whatever a past /model command saved
      model,
    });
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

  /**
   * How full this session's context was when it last called the model.
   *
   * Read straight from the transcript's own usage records, so the token counts are the model's
   * and not a guess; only the size of the window is assumed.
   */
  async contextUse(sessionId: string): Promise<ContextUse | null> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) return null;
    try {
      const text = await readFile(session.filePath, 'utf8');
      const records = text.split('\n').filter(Boolean).map((line) => {
        try {
          return JSON.parse(line) as unknown;
        } catch {
          return null;
        }
      });
      return contextUseFrom(records);
    } catch {
      return null;
    }
  }

  /**
   * Images this session produced, newest first.
   *
   * Relay takes no screenshots of its own: these are files the agent wrote and that are still on
   * disk. Small ones are inlined so the window can show them without file access.
   */
  async screenshots(sessionId: string): Promise<Screenshot[]> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) return [];
    const entries = await this.getTranscript(sessionId);
    const shots: Screenshot[] = [];
    for (const image of imagesIn(entries, session.cwd)) {
      if (shots.length >= SCREENSHOTS_MAX) break;
      try {
        const info = await stat(image.path);
        if (!info.isFile()) continue;
        const inlineable = info.size <= SCREENSHOT_INLINE_MAX;
        shots.push({
          ...image,
          dataUrl: inlineable ? `data:${mediaTypeOf(image.name)};base64,${(await readFile(image.path)).toString('base64')}` : null,
        });
      } catch {
        // written earlier in the run and since removed, or never written at all: not evidence
      }
    }
    return shots;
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
      watches: this.watcher.list(),
      gh: this.watcher.ghStatus,
      external: this.external,
      queue: Object.fromEntries([...this.runners].map(([id, r]) => [id, r.queue])),
    };
  }

  async close(): Promise<void> {
    for (const t of this.idleTimers.values()) clearTimeout(t);
    this.idleTimers.clear();
    // set first, so turns interrupted by closing are not recorded as failures
    this.closing = true;
    if (this.externalTimer) clearInterval(this.externalTimer);
    if (this.agentPrTimer) clearInterval(this.agentPrTimer);
    this.watcher.stop();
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
    runner.on('queue', (queue) => this.publish({ type: 'queue', sessionId, queue }));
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
          notice: 'You stopped this turn.',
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
   * Throws when another live Claude process holds the session (Claude Code's own registry),
   * or, as a fallback, when its transcript was written recently by someone other than Relay.
   */
  private async assertNotBusy(sessionId: string, ownWritesUntil: number): Promise<void> {
    const session = this.listSessions().find((s) => s.id === sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const holders = await this.registry.foreignHolders(sessionId);
    if (holders.length > 0) throw new SessionBusyError(sessionId, holders);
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

  /** A PR event is published; unless it is a merge, the session is woken with it as a queued message. */
  private onPrEvent(watch: PrWatch, event: PrEvent): void {
    this.publish({ type: 'pr-event', sessionId: watch.sessionId, watchId: watch.id, event });
    if (event.kind === 'merged' || this.closing) return;
    this.send({ sessionId: watch.sessionId, prompt: event.details, mode: 'queue', origin: `watch:${event.kind}` }).then(
      () => this.watcher.clearWakeError(watch.id),
      (err: unknown) => this.watcher.noteWakeError(watch.id, err instanceof Error ? err.message : String(err)),
    );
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

  private pruneWatches(): void {
    const live = new Set(this.listSessions().filter((s) => s.cwdExists).map((s) => s.id));
    for (const w of this.watcher.list()) if (!live.has(w.sessionId)) this.watcher.remove(w.id);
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

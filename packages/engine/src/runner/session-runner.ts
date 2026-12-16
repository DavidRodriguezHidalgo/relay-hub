import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type {
  DeliveryMode,
  LiveEntry,
  MessageOrigin,
  PendingApproval,
  QueuedMessage,
  SessionState,
  SessionTask,
} from '@relay/shared';
import { explainApiError, REPLY_TOOL } from '@relay/shared';
import type { ApprovalQueue } from '../approvals/approval-queue';
import type { QuestionQueue } from '../questions/question-queue';
import type { AgentClient, AgentInput, AgentRun, TaskEvent } from './agent-client';
import { AsyncQueue } from './async-queue';

export interface SessionRunnerOptions {
  sessionId: string;
  cwd: string;
  client: AgentClient;
  approvals: ApprovalQueue;
  questions: QuestionQueue;
  /** Session to resume; defaults to `sessionId`. `null` starts a fresh session. */
  resume?: string | null;
  /** How long `close()` waits for the run to wind down after interrupting it. */
  closeTimeoutMs?: number;
  /** Model every run of this session starts on; a switch replaces it. */
  model?: string;
  /** Gives the agent the `cerrar_turno` tool. */
  replyBox?: boolean;
}

/** A finished turn: who caused it, its last reply, and the error if it failed. */
export interface TurnEnd {
  origins: MessageOrigin[];
  lastText: string | null;
  error: string | null;
  /** The turn was interrupted before it completed. */
  aborted: boolean;
  /** The turn's last tool call was `cerrar_turno` with a question. */
  asked: boolean;
  /** That question; null when `asked` is false. */
  question: string | null;
  /** The code Claude Code attached when the request itself failed, so the cause is not guessed from wording. */
  apiError?: string;
}

type RunnerEvents = {
  state: [SessionState, string | null];
  entry: [LiveEntry];
  'session-id': [string];
  'turn-end': [TurnEnd];
  queue: [QueuedMessage[]];
  tasks: [SessionTask[]];
};

/** How many instructions are kept; older ones are of no interest once answered. */
const QUEUE_KEPT = 20;
/** Enough of an instruction to recognise it by. */
const QUEUE_TEXT_MAX = 200;

/** Drives one session: owns the agent run, tracks its state and relays its output. */
export class SessionRunner extends EventEmitter<RunnerEvents> {
  private _sessionId: string;
  private readonly cwd: string;
  private readonly client: AgentClient;
  private readonly approvals: ApprovalQueue;
  private readonly questions: QuestionQueue;
  private readonly closeTimeoutMs: number;
  private resumeId: string | null;
  private model: string | undefined;
  private readonly replyBox: boolean | undefined;
  private running: string | null = null;
  private readonly originsById = new Map<string, MessageOrigin>();
  /** Origins settled since the last turn-end. */
  private settledOrigins: MessageOrigin[] = [];
  /** The text of the last assistant message of the turn's main thread. */
  private lastText: string | null = null;
  /** The recap of a trailing `cerrar_turno` call: the turn's last words while no text or other tool call follows it. */
  private replyRecap: string | null = null;
  /** The last tool call of the turn's main thread, and whether its result was an error. */
  private lastToolUse: { id: string; name: string; input: unknown; failed: boolean } | null = null;
  private input: AsyncQueue<AgentInput> | null = null;
  private run: AgentRun | null = null;
  private consuming: Promise<void> | null = null;
  /** Sends no turn result has settled yet. */
  private readonly outstanding = new Set<string>();
  /** Sends in flight when the current interrupt fired; the aborted turn's result settles only these. */
  private aborting: Set<string> | null = null;
  /** What has been sent and what became of it, newest last. */
  private readonly sent: QueuedMessage[] = [];
  /** Subagents and background commands the run reports as live, by task id. */
  private readonly taskMap = new Map<string, SessionTask>();
  /** Ids of the last background set the runtime reported. */
  private backgroundIds = new Set<string>();
  /** Who started the turn in progress: its entries carry this origin. */
  private turnOrigin: MessageOrigin | null = null;
  /** Set while fail() tears down, so cancelled approvals do not flip the state back to running. */
  private failing = false;
  /** Ids of this session's approvals still waiting for a decision. */
  private readonly pendingIds = new Set<string>();
  private _state: SessionState = 'idle';
  private _error: string | null = null;
  /** When the runner last became idle; lets the engine tell Relay's own transcript writes from a terminal's. */
  private _idleSince: number = Date.now();
  private readonly onPending = (p: PendingApproval) => {
    if (p.sessionId !== this.sessionId) return;
    this.pendingIds.add(p.id);
    this.setState('waiting-approval');
  };
  private readonly onResolved = (id: string) => {
    if (!this.pendingIds.delete(id) || this.failing) return;
    if (this.pendingIds.size === 0 && this._state === 'waiting-approval') this.setState('running');
  };

  constructor(opts: SessionRunnerOptions) {
    super();
    this._sessionId = opts.sessionId;
    this.cwd = opts.cwd;
    this.client = opts.client;
    this.approvals = opts.approvals;
    this.questions = opts.questions;
    this.closeTimeoutMs = opts.closeTimeoutMs ?? 5_000;
    this.resumeId = opts.resume === undefined ? opts.sessionId : opts.resume;
    this.model = opts.model;
    this.replyBox = opts.replyBox;
    this.approvals.on('pending', this.onPending);
    this.approvals.on('resolved', this.onResolved);
  }

  get sessionId(): string {
    return this._sessionId;
  }

  /** A runner started for a new session gets its real id once the agent reports it. */
  rekey(sessionId: string): void {
    this._sessionId = sessionId;
  }

  get state(): SessionState {
    return this._state;
  }

  get error(): string | null {
    return this._error;
  }

  get idleSince(): number {
    return this._idleSince;
  }

  /** The model this session is running on, once a run has said so. */
  get currentModel(): string | null {
    return this.running;
  }

  /** Switches the model now if a run is live, and for every run after this one. */
  async setModel(model: string): Promise<void> {
    this.model = model;
    this.running = model;
    await this.run?.setModel?.(model);
  }

  /** The agent session this runner resumes, once known. */
  get resumeSessionId(): string | null {
    return this.resumeId;
  }

  /** Origins of sends no turn has settled yet. */
  /** The recent instructions and what became of each. */
  get queue(): QueuedMessage[] {
    return [...this.sent];
  }

  /** What the run has going in subagents and in the background. */
  get tasks(): SessionTask[] {
    return [...this.taskMap.values()];
  }

  /** Applies what the runtime said about a task; an id it never announced adds nothing. */
  private applyTask(e: TaskEvent): void {
    const next = new Map(this.taskMap);
    const task = e.kind === 'background-set' ? undefined : next.get(e.id);
    switch (e.kind) {
      case 'started':
        next.set(e.id, {
          id: e.id,
          toolUseId: e.toolUseId,
          kind: e.taskKind,
          description: e.description,
          subagentType: e.subagentType,
          background: e.background || this.backgroundIds.has(e.id),
          startedAt: new Date().toISOString(),
          toolUses: 0,
          lastTool: null,
          summary: null,
        });
        break;
      case 'progress':
        if (task) next.set(e.id, { ...task, toolUses: e.toolUses, lastTool: e.lastTool, summary: e.summary, description: e.description });
        break;
      case 'updated':
        if (!task) break;
        if (e.status === 'completed' || e.status === 'failed' || e.status === 'killed') next.delete(e.id);
        else next.set(e.id, { ...task, background: e.background ?? task.background, description: e.description ?? task.description });
        break;
      case 'ended':
        next.delete(e.id);
        break;
      case 'background-set': {
        const live = new Set(e.ids);
        this.backgroundIds = live;
        for (const t of next.values()) {
          if (live.has(t.id)) next.set(t.id, { ...t, background: true });
          else if (t.background) next.delete(t.id);
        }
        break;
      }
    }
    if (JSON.stringify([...next.values()]) === JSON.stringify(this.tasks)) return;
    this.taskMap.clear();
    for (const [id, t] of next) this.taskMap.set(id, t);
    this.emit('tasks', this.tasks);
  }

  /** A foreground task cannot outlive its turn. */
  private dropForegroundTasks(): void {
    const kept = [...this.taskMap.values()].filter((t) => t.background);
    if (kept.length === this.taskMap.size) return;
    this.taskMap.clear();
    for (const t of kept) this.taskMap.set(t.id, t);
    this.emit('tasks', this.tasks);
  }

  /** Forgets every task: the process that ran them is gone. */
  private clearTasks(): void {
    this.backgroundIds = new Set();
    if (this.taskMap.size === 0) return;
    this.taskMap.clear();
    this.emit('tasks', []);
  }

  /** Marks everything still unanswered, since those instructions were lost. */
  private dropPending(): void {
    let changed = false;
    for (const m of this.sent) {
      if (m.state === 'pending') {
        m.state = 'dropped';
        changed = true;
      }
    }
    if (changed) this.emit('queue', this.queue);
  }

  get outstandingOrigins(): MessageOrigin[] {
    return [...this.outstanding].flatMap((id) => {
      const o = this.originsById.get(id);
      return o ? [o] : [];
    });
  }

  /** Forget the session id so the next run starts a fresh session. */
  resetSession(): void {
    this.resumeId = null;
  }

  /** The first send starts the run; later sends reuse it. Returns the send id. */
  async send(prompt: string, opts: { mode: DeliveryMode; origin: MessageOrigin }): Promise<string> {
    if (!this.run) this.startRun();
    if (opts.mode === 'interrupt') await this.interrupt();
    const id = randomUUID();
    this.outstanding.add(id);
    this.originsById.set(id, opts.origin);
    // a send to an idle session starts its turn; one sent mid-turn waits (or folds in) and is re-attributed later
    if (this.outstanding.size === 1 || this.turnOrigin === null) this.turnOrigin = opts.origin;
    this.emit('entry', {
      uuid: id,
      role: 'user',
      timestamp: new Date().toISOString(),
      isSidechain: false,
      isMeta: false,
      blocks: [{ kind: 'text', text: prompt }],
      origin: opts.origin,
    });
    this.sent.push({
      id,
      text: prompt.length > QUEUE_TEXT_MAX ? prompt.slice(0, QUEUE_TEXT_MAX) + '\u2026' : prompt,
      origin: opts.origin,
      at: new Date().toISOString(),
      state: 'pending',
    });
    // a pending send stays listed until it settles, so whoever follows it learns its fate
    while (this.sent.length > QUEUE_KEPT && this.sent[0]!.state !== 'pending') this.sent.shift();
    this.emit('queue', this.queue);
    this.input!.push({ id, text: prompt, priority: opts.mode === 'queue' ? 'next' : 'now', origin: opts.origin });
    this.setState('running');
    return id;
  }

  async interrupt(): Promise<void> {
    if (!this.run) return;
    this.approvals.cancelSession(this.sessionId, 'interrupted');
    this.questions.cancelSession(this.sessionId, 'interrupted');
    if (this.outstanding.size > 0) this.aborting = new Set(this.outstanding);
    await this.run.interrupt();
  }

  /** Interrupts the run, ends its input and waits (bounded) for it to wind down. */
  async close(): Promise<void> {
    this.dropPending();
    this.approvals.cancelSession(this.sessionId, 'session closed');
    this.questions.cancelSession(this.sessionId, 'session closed');
    this.approvals.off('pending', this.onPending);
    this.approvals.off('resolved', this.onResolved);
    const bounded = (p: Promise<unknown>) =>
      Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, this.closeTimeoutMs))]);
    if (this.run && this._state !== 'idle') await bounded(this.run.interrupt());
    this.input?.end();
    if (this.consuming) await bounded(this.consuming);
    this.run = null;
    this.input = null;
    this.clearTasks();
  }

  private startRun(): void {
    this._error = null;
    this.clearTasks();
    this.input = new AsyncQueue<AgentInput>();
    this.run = this.client.start({
      sessionId: this.resumeId,
      model: this.model,
      replyBox: this.replyBox,
      cwd: this.cwd,
      input: this.input,
      canUseTool: (toolName, input, blockedPath, signal) =>
        toolName === 'AskUserQuestion'
          ? this.questions.ask(this.sessionId, input, signal)
          : this.approvals.request({ sessionId: this.sessionId, toolName, input, cwd: this.cwd, blockedPath, signal }),
      needsApproval: (toolName, input) =>
        this.approvals.needsApproval({ sessionId: this.sessionId, toolName, input, cwd: this.cwd }),
    });
    const run = this.run;
    this.consuming = this.consume(run).then(
      // the stream ended on its own: the process that ran the tasks is gone (fail() already cleared a failed run)
      () => {
        if (this.run === run) this.clearTasks();
      },
      (err: unknown) => this.fail(err instanceof Error ? err.message : String(err)),
    );
  }

  private async consume(run: AgentRun): Promise<void> {
    for await (const m of run.messages) {
      switch (m.type) {
        case 'task':
          this.applyTask(m.event);
          break;
        case 'assistant':
        case 'tool-results':
          // Output means a turn is in progress, whatever the last result said.
          if (this._state === 'idle') this.setState('running');
          if (m.sendId) this.turnOrigin = this.originsById.get(m.sendId) ?? this.turnOrigin;
          if (m.type === 'assistant' && !m.sidechain) {
            const text = m.blocks.flatMap((b) => (b.kind === 'text' && b.text.trim() ? [b.text] : [])).join('\n');
            if (text) this.lastText = text;
            for (const b of m.blocks) {
              if (b.kind === 'text' && b.text.trim()) this.replyRecap = null;
              if (b.kind !== 'tool_use') continue;
              this.lastToolUse = { id: b.id, name: b.name, input: b.input, failed: false };
              const recap = b.name === REPLY_TOOL ? (b.input as { recap?: unknown } | null)?.recap : null;
              this.replyRecap = typeof recap === 'string' && recap.trim() !== '' ? recap : null;
            }
          }
          if (m.type === 'tool-results' && !m.sidechain && this.lastToolUse) {
            for (const b of m.blocks) {
              if (b.kind === 'tool_result' && b.isError && b.toolUseId === this.lastToolUse.id) {
                this.lastToolUse.failed = true;
                if (this.lastToolUse.name === REPLY_TOOL) this.replyRecap = null;
              }
            }
          }
          this.emit('entry', {
            uuid: m.uuid,
            role: m.type === 'assistant' ? 'assistant' : 'user',
            timestamp: m.timestamp,
            isSidechain: m.sidechain,
            isMeta: false,
            blocks: m.blocks,
            origin: this.turnOrigin,
            ...(m.apiError ? { apiError: m.apiError } : {}),
          });
          if (m.apiError) {
            // the request itself failed, e.g. an expired login: the process is no use now, and dropping it
            // means the next send starts a fresh one that reads whatever credentials are there by then
            const text = m.blocks.flatMap((b) => (b.kind === 'text' ? [b.text] : [])).join('\n');
            this.fail(explainApiError(m.apiError, text || m.apiError), m.apiError);
            return;
          }
          break;
        case 'result':
          if (m.isError) {
            this.fail(m.error ?? 'unknown error');
            return;
          }
          this.settleTurn(m.settledSendIds, m.queuedTurns, m.aborted);
          break;
        case 'init':
          // emitted on every init: it also proves a resumed id is alive
          this.resumeId = m.sessionId;
          this.running = m.model ?? this.running;
          this.emit('session-id', m.sessionId);
          break;
      }
    }
  }

  /**
   * One result ends one turn. Sends the runtime names are settled; when it reports no
   * queued turns, every earlier send was folded into this turn and is settled too.
   */
  private settleTurn(settledSendIds: string[], queuedTurns: number | null, aborted: boolean): void {
    this.dropForegroundTasks();
    const interrupted = aborted || this.aborting !== null;
    // stopped, not answered: they are shown as lost rather than done, and never emitted as done first
    const stopped = this.aborting ? [...this.aborting] : [];
    for (const m of this.sent) if (stopped.includes(m.id)) m.state = 'dropped';
    for (const id of settledSendIds) this.settle(id);
    if (this.aborting) {
      // the interrupted turn ends: it settles what it was running, not what was sent after the interrupt
      for (const id of stopped) this.settle(id);
      this.emit('queue', this.queue);
      this.aborting = null;
    } else if (settledSendIds.length === 0 && (queuedTurns === null || queuedTurns === 0)) {
      // no names from the runtime: a turn with nothing queued behind it consumed everything sent so far
      for (const id of [...this.outstanding]) this.settle(id);
    }
    // the next turn, if any, answers the oldest send still waiting
    const next = this.outstanding.values().next();
    this.turnOrigin = next.done ? null : (this.originsById.get(next.value) ?? null);
    if (this.outstanding.size === 0 && this.pendingIds.size === 0) {
      this.setState('idle');
      this.emitTurnEnd(null, interrupted);
    }
  }

  private settle(id: string): void {
    if (!this.outstanding.delete(id)) return;
    const record = this.sent.find((m) => m.id === id);
    if (record && record.state === 'pending') {
      record.state = 'done';
      this.emit('queue', this.queue);
    }
    const origin = this.originsById.get(id);
    this.originsById.delete(id);
    if (origin && !this.settledOrigins.includes(origin)) this.settledOrigins.push(origin);
  }

  private emitTurnEnd(error: string | null, aborted = false, apiError?: string): void {
    const end: TurnEnd = { origins: this.settledOrigins, lastText: this.replyRecap ?? this.lastText, error, aborted, asked: this.question() !== null, question: this.question(), ...(apiError ? { apiError } : {}) };
    this.settledOrigins = [];
    this.lastText = null;
    this.replyRecap = null;
    this.lastToolUse = null;
    this.emit('turn-end', end);
  }

  private question(): string | null {
    const call = this.lastToolUse;
    if (call?.name !== REPLY_TOOL || call.failed) return null;
    const question = (call.input as { question?: unknown } | null)?.question;
    return typeof question === 'string' && question.trim() !== '' ? question : null;
  }

  /** Drops the run so the next send starts a fresh one; pending approvals are denied first. */
  private fail(reason: string, apiError?: string): void {
    const dropped = this.outstanding.size;
    const unanswered = [...this.outstanding];
    // marked dropped before settling, so the queue is never emitted with them done
    for (const m of this.sent) if (unanswered.includes(m.id)) m.state = 'dropped';
    for (const id of unanswered) this.settle(id);
    if (unanswered.length > 0) this.emit('queue', this.queue);
    this.failing = true;
    this.approvals.cancelSession(this.sessionId, reason);
    this.questions.cancelSession(this.sessionId, reason);
    this.failing = false;
    this.clearTasks();
    this.input?.end();
    this.run = null;
    this.input = null;
    this.outstanding.clear();
    this.aborting = null;
    this.pendingIds.clear();
    this._error = dropped > 1 ? `${reason} (${dropped - 1} queued message${dropped > 2 ? 's' : ''} dropped)` : reason;
    this.setState('error');
    this.emitTurnEnd(this._error, false, apiError);
  }

  private setState(state: SessionState): void {
    if (state === this._state) return;
    this._state = state;
    if (state === 'idle') this._idleSince = Date.now();
    this.emit('state', state, this._error);
  }
}

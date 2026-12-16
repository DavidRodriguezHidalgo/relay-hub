import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { REPLY_TOOL, type ApprovalDecision, type PendingApproval } from '@relay/shared';
import { classifyCleanupToolUse } from './cleanup-rules';
import { classifyToolUse, isUnder, tooBroadPattern, type Verdict } from './rules';

/** Where allowed kinds are kept, so a decision outlives the runner and the app. */
export interface AllowedPatternStore {
  allowedPatterns(): { sessionId: string; patternKey: string }[];
  allowPattern(sessionId: string, patternKey: string): void;
}

export type PermissionOutcome = { behavior: 'allow'; updatedInput?: Record<string, unknown> } | { behavior: 'deny'; message: string };

export interface ApprovalRequest {
  sessionId: string;
  toolName: string;
  input: Record<string, unknown>;
  cwd: string;
  blockedPath?: string;
  signal: AbortSignal;
}

type AskVerdict = Extract<Verdict, { outcome: 'ask' }>;

type Waiting = {
  approval: PendingApproval;
  patternKey: string;
  verdict: AskVerdict;
  resolve: (o: PermissionOutcome) => void;
  signal: AbortSignal;
  onAbort: () => void;
};

/** `cancelled` is true when the approval was withdrawn (run died, interrupted, closed), not decided. */
type QueueEvents = { pending: [PendingApproval]; resolved: [string, ApprovalDecision['kind'], boolean] };

/** Turns `canUseTool` callbacks into pending decisions; safe calls pass straight through. */
export class ApprovalQueue extends EventEmitter<QueueEvents> {
  private readonly waiting = new Map<string, Waiting>();
  /** Per session: kinds of call the user allowed, kept for good rather than for one run. */
  private readonly allowed = new Map<string, Set<string>>();
  /**
   * When on, nothing is asked and only what the rules deny is held back, except in a cleanup session,
   * where only a known cleanup form skips its card; the user turns this on deliberately.
   */
  private allowAll = false;
  /** Sessions of the cleanup agent, whose calls follow the cleanup rules, with the retired worktrees each may remove. */
  private readonly cleanupSessions = new Map<string, string[]>();
  private readonly readableDirs: string[] = [];

  constructor(
    private readonly store?: AllowedPatternStore,
    private readonly classifyCleanup: (toolName: string, input: Record<string, unknown>, cwd: string, retiredWorktrees: string[]) => Verdict = (
      toolName,
      input,
      cwd,
      retiredWorktrees,
    ) => classifyCleanupToolUse(toolName, input, cwd, undefined, undefined, { retiredWorktrees }),
  ) {
    super();
    for (const { sessionId, patternKey } of store?.allowedPatterns() ?? []) {
      // one stored by an earlier version could cover the whole disk; it is not honoured again
      if (!tooBroadPattern(patternKey)) this.remember(sessionId, patternKey);
    }
  }

  private remember(sessionId: string, patternKey: string): void {
    const set = this.allowed.get(sessionId) ?? new Set<string>();
    set.add(patternKey);
    this.allowed.set(sessionId, set);
  }

  /** From now on the session's calls are judged by the cleanup rules, and its cards are for one call only. */
  useCleanupRules(sessionId: string, retiredWorktrees: string[] = []): void {
    this.cleanupSessions.set(sessionId, retiredWorktrees);
  }

  /** From now on a Read of a file under `dir` needs no card, in any session. */
  allowReadsUnder(dir: string): void {
    this.readableDirs.push(resolve(dir));
  }

  private classify(req: Omit<ApprovalRequest, 'signal'>): Verdict {
    if (req.toolName === REPLY_TOOL) return { outcome: 'allow' };
    const file = req.toolName === 'Read' ? req.input.file_path : undefined;
    if (typeof file === 'string' && this.readableDirs.some((dir) => isUnder(resolve(req.cwd, file), dir))) return { outcome: 'allow' };
    const retired = this.cleanupSessions.get(req.sessionId);
    return retired
      ? this.classifyCleanup(req.toolName, req.input, req.cwd, retired)
      : classifyToolUse(req.toolName, req.input, req.cwd, req.blockedPath);
  }

  /** Lets calls through as `allowAll` says, and releases what was already waiting that it covers; off again restores the rules. */
  setAllowAll(on: boolean): void {
    this.allowAll = on;
    if (!on) return;
    for (const [id, w] of [...this.waiting]) if (this.skipsCard(w.approval.sessionId, w.verdict)) this.settle(id, { behavior: 'allow' }, 'allow-once');
  }

  /** True when allow-all lets a call the rules would ask about go ahead without a card. */
  private skipsCard(sessionId: string, verdict: AskVerdict): boolean {
    return this.allowAll && (!this.cleanupSessions.has(sessionId) || verdict.known === true);
  }

  /** True when the call must reach `request` (through `canUseTool`) to be asked or denied, whatever the session's own settings allow. */
  needsApproval(req: Omit<ApprovalRequest, 'signal'>): boolean {
    // the question has to reach canUseTool to be answered, whatever settings or allow-all say
    if (req.toolName === 'AskUserQuestion') return true;
    const verdict = this.classify(req);
    // only `request` denies, so a denied call has to reach it even with allow-all on
    if (verdict.outcome === 'deny') return true;
    if (verdict.outcome === 'allow' || this.skipsCard(req.sessionId, verdict)) return false;
    return this.cleanupSessions.has(req.sessionId) || !this.allowed.get(req.sessionId)?.has(verdict.patternKey);
  }

  request(req: ApprovalRequest): Promise<PermissionOutcome> {
    const verdict = this.classify(req);
    if (verdict.outcome === 'deny') return Promise.resolve({ behavior: 'deny', message: verdict.message });
    if (verdict.outcome === 'allow' || this.skipsCard(req.sessionId, verdict)) return Promise.resolve({ behavior: 'allow' });
    const once = this.cleanupSessions.has(req.sessionId);
    if (!once && this.allowed.get(req.sessionId)?.has(verdict.patternKey)) return Promise.resolve({ behavior: 'allow' });
    if (req.signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'aborted' });
    const approval: PendingApproval = {
      id: randomUUID(),
      sessionId: req.sessionId,
      toolName: req.toolName,
      input: req.input,
      summary: verdict.summary,
      reason: verdict.reason,
      cwd: req.cwd,
      createdAt: new Date().toISOString(),
      ...(once && { once }),
    };
    return new Promise((resolve) => {
      const onAbort = () => this.settle(approval.id, { behavior: 'deny', message: 'aborted' }, 'deny', true);
      req.signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.set(approval.id, { approval, patternKey: verdict.patternKey, verdict, resolve, signal: req.signal, onAbort });
      this.emit('pending', approval);
    });
  }

  decide(approvalId: string, decision: ApprovalDecision): void {
    const w = this.waiting.get(approvalId);
    if (!w) throw new Error(`Unknown approval ${approvalId}`);
    switch (decision.kind) {
      case 'allow-once':
        this.settle(approvalId, { behavior: 'allow' }, 'allow-once');
        break;
      case 'allow-pattern': {
        if (w.approval.once) {
          this.settle(approvalId, { behavior: 'allow' }, 'allow-once');
          break;
        }
        this.remember(w.approval.sessionId, w.patternKey);
        this.store?.allowPattern(w.approval.sessionId, w.patternKey);
        this.settle(approvalId, { behavior: 'allow' }, 'allow-pattern');
        break;
      }
      case 'deny':
        this.settle(approvalId, { behavior: 'deny', message: decision.message ?? 'denied by user' }, 'deny');
        break;
    }
  }

  /** Allows again what an approval asked by an earlier run asked for, as `allow-pattern` would have. */
  allowLike(a: PendingApproval): void {
    if (a.once) return;
    const verdict = classifyToolUse(a.toolName, a.input, a.cwd, a.reason === 'blocked-path' ? a.summary : undefined);
    if (verdict.outcome !== 'ask') return;
    this.remember(a.sessionId, verdict.patternKey);
    this.store?.allowPattern(a.sessionId, verdict.patternKey);
  }

  pending(): PendingApproval[] {
    return [...this.waiting.values()].map((w) => w.approval);
  }

  /** Denies every pending item of a session, e.g. on interrupt or when its run dies. */
  cancelSession(sessionId: string, message: string): void {
    for (const [id, w] of this.waiting) {
      if (w.approval.sessionId === sessionId) this.settle(id, { behavior: 'deny', message }, 'deny', true);
    }
  }


  private settle(id: string, outcome: PermissionOutcome, kind: ApprovalDecision['kind'], cancelled = false): void {
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    w.signal.removeEventListener('abort', w.onAbort);
    w.resolve(outcome);
    this.emit('resolved', id, kind, cancelled);
  }
}

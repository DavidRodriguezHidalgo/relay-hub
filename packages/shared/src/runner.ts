import type { QueuedMessage } from './queue';
import type { TranscriptEntry } from './transcript';

export type SessionState = 'idle' | 'running' | 'waiting-approval' | 'error';

export type DeliveryMode = 'steer' | 'queue' | 'interrupt';

export type MessageOrigin = 'user' | 'aside' | `watch:${string}`;

/** A transcript entry produced while Relay drives the session; `origin` names who caused the turn. */
export interface LiveEntry extends TranscriptEntry {
  origin: MessageOrigin | null;
  /** Relay's own words about the turn, such as it having been stopped; not the agent's. */
  notice?: string;
}

export type ApprovalReason = 'destructive-git' | 'outside-cwd' | 'blocked-path';

export interface PendingApproval {
  id: string;
  sessionId: string;
  toolName: string;
  input: Record<string, unknown>;
  /** One line for the UI, e.g. the shell command or the file path. */
  summary: string;
  reason: ApprovalReason;
  cwd: string;
  createdAt: string;
}

/** An `AskUserQuestion` call from the agent, waiting for the user's answers. */
export interface PendingQuestion {
  id: string;
  sessionId: string;
  questions: { question: string; header: string; options: { label: string; description: string }[]; multiSelect: boolean }[];
  createdAt: string;
}

export type ApprovalDecision =
  | { kind: 'allow-once' }
  | { kind: 'deny'; message?: string }
  /** Allow this tool + command head again without asking, for the life of the current runner. */
  | { kind: 'allow-pattern' };

export type PrEventKind = 'ci_failed' | 'review_comment' | 'base_moved' | 'merged';

/** Something that changed on a watched PR; `details` is the message the session is woken with. */
export interface PrEvent {
  kind: PrEventKind;
  summary: string;
  details: string;
}

export interface PrWatch {
  id: string;
  sessionId: string;
  /** owner/name */
  repo: string;
  prNumber: number;
  prUrl: string;
  active: boolean;
  createdAt: string;
  lastPolledAt: string | null;
  /** The last poll failed (gh unavailable, PR not found...). */
  lastError: string | null;
  /** The last wake-up was refused (e.g. the session is open elsewhere); kept until a wake succeeds. */
  wakeError?: string | null;
}

/** Sessions open in another Claude process (a terminal, the desktop app), by id: busy or idle. */
export type ExternalSessions = Record<string, 'busy' | 'idle'>;

export type GhStatus = { state: 'ok' } | { state: 'unavailable'; message: string };

export type RunnerEvent =
  | { type: 'state'; sessionId: string; state: SessionState; error: string | null }
  | { type: 'entry'; sessionId: string; entry: LiveEntry }
  | { type: 'approval'; approval: PendingApproval }
  | { type: 'approval-resolved'; approvalId: string; decision: ApprovalDecision['kind'] }
  | { type: 'question'; question: PendingQuestion }
  | { type: 'question-resolved'; questionId: string }
  | { type: 'watch'; watch: PrWatch; gh: GhStatus }
  | { type: 'watch-removed'; watchId: string; gh: GhStatus }
  | { type: 'external'; external: ExternalSessions }
  | { type: 'queue'; sessionId: string; queue: QueuedMessage[] }
  | { type: 'pr-event'; sessionId: string; watchId: string; event: PrEvent }
  /** A turn ended: who started it, its last reply, and how it ended. */
  | { type: 'turn-end'; sessionId: string; origins: MessageOrigin[]; lastText: string | null; error: string | null; aborted: boolean };

export interface RunState {
  states: Record<string, { state: SessionState; error: string | null }>;
  approvals: PendingApproval[];
  questions: PendingQuestion[];
  watches: PrWatch[];
  gh: GhStatus;
  external: ExternalSessions;
  /** Recent instructions per session, and what became of each. */
  queue: Record<string, QueuedMessage[]>;
}

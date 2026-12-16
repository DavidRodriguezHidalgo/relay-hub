import type { QueuedMessage } from './queue';
import type { TranscriptEntry } from './transcript';

/** The file extensions of the images a message can carry, in lower case with the dot. */
export const ATTACHMENT_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

/** The most an image can weigh: Claude rejects larger ones. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** Why an image over `MAX_ATTACHMENT_BYTES` is refused. */
export const attachmentTooLarge = (name: string): string => `La imagen pesa más de ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB: ${name}`;

/** The lower-case extension, with its dot, of an attachable image name; null when the name has no base or is not an image. */
export function attachmentExtension(name: string): string | null {
  const dot = name.lastIndexOf('.');
  const ext = name.slice(dot).toLowerCase();
  return dot > 0 && ATTACHMENT_EXTENSIONS.includes(ext) ? ext : null;
}

/** The tool an agent calls to close its turn; the UI draws the reply box from the call. */
export const REPLY_TOOL = 'mcp__relay__cerrar_turno';

export type SessionState = 'idle' | 'running' | 'waiting-approval' | 'error';

export type DeliveryMode = 'steer' | 'queue' | 'interrupt';

export type MessageOrigin = 'user' | 'aside' | `watch:${string}`;

/** A transcript entry produced while Relay drives the session; `origin` names who caused the turn. */
export interface LiveEntry extends TranscriptEntry {
  origin: MessageOrigin | null;
  /** Relay's own words about the turn, such as it having been stopped; not the agent's. */
  notice?: string;
}

export type ApprovalReason = 'destructive-git' | 'outside-cwd' | 'blocked-path' | 'cleanup';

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
  /** Answers only this call: the card offers no "allow this kind". */
  once?: boolean;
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

/**
 * Sessions open in another Claude process (a terminal, the desktop app), by id: busy, waiting on its
 * user (a permission prompt, a question), or idle.
 */
export type ExternalState = 'busy' | 'waiting' | 'idle';
export type ExternalSessions = Record<string, ExternalState>;

/** A subagent or background command a session is running right now. */
export interface SessionTask {
  id: string;
  toolUseId: string | null;
  kind: 'agent' | 'command' | 'other';
  description: string;
  subagentType: string | null;
  background: boolean;
  startedAt: string;
  toolUses: number;
  lastTool: string | null;
  summary: string | null;
}

export type RunnerEvent =
  | { type: 'state'; sessionId: string; state: SessionState; error: string | null }
  | { type: 'entry'; sessionId: string; entry: LiveEntry }
  | { type: 'approval'; approval: PendingApproval }
  | { type: 'approval-resolved'; approvalId: string; decision: ApprovalDecision['kind'] }
  | { type: 'question'; question: PendingQuestion }
  | { type: 'question-resolved'; questionId: string }
  | { type: 'external'; external: ExternalSessions }
  | { type: 'queue'; sessionId: string; queue: QueuedMessage[] }
  /** The running subagents and background commands of a session, whole. */
  | { type: 'tasks'; sessionId: string; tasks: SessionTask[] }
  /** A turn ended: who started it, its last reply, and how it ended. */
  | { type: 'turn-end'; sessionId: string; origins: MessageOrigin[]; lastText: string | null; error: string | null; aborted: boolean };

export interface RunState {
  states: Record<string, { state: SessionState; error: string | null }>;
  approvals: PendingApproval[];
  questions: PendingQuestion[];
  external: ExternalSessions;
  /** Recent instructions per session, and what became of each. */
  queue: Record<string, QueuedMessage[]>;
  /** What each session is running in subagents and in the background. */
  tasks: Record<string, SessionTask[]>;
}

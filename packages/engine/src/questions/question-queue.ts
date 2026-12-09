import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { PendingQuestion } from '@relay/shared';
import type { PermissionOutcome } from '../approvals/approval-queue';

type Waiting = {
  question: PendingQuestion;
  input: Record<string, unknown>;
  resolve: (o: PermissionOutcome) => void;
  signal: AbortSignal;
  onAbort: () => void;
};

/** `cancelled` is true when the question was withdrawn (run died, interrupted, closed), not answered. */
type QueueEvents = { pending: [PendingQuestion]; resolved: [string, boolean] };

/** Holds the agent's `AskUserQuestion` calls until the user answers them. */
export class QuestionQueue extends EventEmitter<QueueEvents> {
  private readonly waiting = new Map<string, Waiting>();

  ask(sessionId: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionOutcome> {
    if (!Array.isArray(input.questions) || input.questions.length === 0) {
      return Promise.resolve({ behavior: 'deny', message: 'AskUserQuestion needs at least one question' });
    }
    if (signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'aborted' });
    const question: PendingQuestion = {
      id: randomUUID(),
      sessionId,
      questions: input.questions as PendingQuestion['questions'],
      createdAt: new Date().toISOString(),
    };
    return new Promise((resolve) => {
      const onAbort = () => this.settle(question.id, { behavior: 'deny', message: 'aborted' }, true);
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.set(question.id, { question, input, resolve, signal, onAbort });
      this.emit('pending', question);
    });
  }

  answer(id: string, answers: Record<string, string>): void {
    const w = this.waiting.get(id);
    if (!w) throw new Error(`Unknown question ${id}`);
    this.settle(id, { behavior: 'allow', updatedInput: { ...w.input, answers } });
  }

  pending(): PendingQuestion[] {
    return [...this.waiting.values()].map((w) => w.question);
  }

  /** Denies every pending question of a session, e.g. on interrupt or when its run dies. */
  cancelSession(sessionId: string, message: string): void {
    for (const [id, w] of this.waiting) {
      if (w.question.sessionId === sessionId) this.settle(id, { behavior: 'deny', message }, true);
    }
  }

  private settle(id: string, outcome: PermissionOutcome, cancelled = false): void {
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    w.signal.removeEventListener('abort', w.onAbort);
    w.resolve(outcome);
    this.emit('resolved', id, cancelled);
  }
}

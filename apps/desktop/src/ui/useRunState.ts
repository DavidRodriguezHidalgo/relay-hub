import { useEffect, useState } from 'react';
import type { ExternalSessions, LiveEntry, PendingApproval, PendingQuestion, QueuedMessage, RunState, RunnerEvent, SessionTask } from '@relay/shared';

export interface RunView {
  states: RunState['states'];
  approvals: PendingApproval[];
  questions: PendingQuestion[];
  liveEntries: Record<string, LiveEntry[]>;
  external: ExternalSessions;
  queue: Record<string, QueuedMessage[]>;
  tasks: Record<string, SessionTask[]>;
}

/** Mirrors the engine's run state in the renderer: initial snapshot, then events. */
export function useRunState(): RunView {
  const [view, setView] = useState<RunView>({ states: {}, approvals: [], questions: [], liveEntries: {}, external: {}, queue: {}, tasks: {} });
  useEffect(() => {
    // events that arrive before the snapshot are replayed on top of it, so the snapshot never undoes them
    let early: RunnerEvent[] | null = [];
    void window.relay.runState().then((s) => {
      const replay = early ?? [];
      early = null;
      setView((v) =>
        replay.reduce(apply, { ...v, states: s.states, approvals: s.approvals, questions: s.questions ?? [], external: s.external ?? {}, queue: s.queue ?? {}, tasks: s.tasks ?? {} }),
      );
    });
    return window.relay.onRunnerEvent((event: RunnerEvent) => {
      early?.push(event);
      setView((v) => apply(v, event));
    });
  }, []);
  return view;
}

/** Live entries kept per session; the transcript file holds the full history. */
const LIVE_MAX = 500;

function apply(v: RunView, event: RunnerEvent): RunView {
      {
        switch (event.type) {
          case 'state':
            return { ...v, states: { ...v.states, [event.sessionId]: { state: event.state, error: event.error } } };
          case 'entry':
            return {
              ...v,
              liveEntries: {
                ...v.liveEntries,
                [event.sessionId]: [...(v.liveEntries[event.sessionId] ?? []), event.entry].slice(-LIVE_MAX),
              },
            };
          case 'approval':
            return { ...v, approvals: [...v.approvals, event.approval] };
          case 'question':
            return { ...v, questions: [...v.questions, event.question] };
          case 'question-resolved':
            return { ...v, questions: v.questions.filter((q) => q.id !== event.questionId) };
          case 'approval-resolved':
            return { ...v, approvals: v.approvals.filter((a) => a.id !== event.approvalId) };
          case 'external':
            return { ...v, external: event.external };
          case 'queue':
            return { ...v, queue: { ...v.queue, [event.sessionId]: event.queue } };
          case 'tasks':
            return { ...v, tasks: { ...v.tasks, [event.sessionId]: event.tasks } };
          case 'turn-end':
            return v;
        }
      }
}

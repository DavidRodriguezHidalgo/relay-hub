import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { RunState, RunnerEvent, SessionTask } from '@relay/shared';
import { useRunState } from './useRunState';

const task = (id: string): SessionTask => ({
  id, toolUseId: null, kind: 'agent', description: 'revisar', subagentType: null, background: false,
  startedAt: '2026-12-16T10:00:00.000Z', toolUses: 0, lastTool: null, summary: null,
});

function mountRelay(snapshot: Partial<RunState>) {
  let emit: (e: RunnerEvent) => void = () => undefined;
  const state: RunState = { states: {}, approvals: [], questions: [], external: {}, queue: {}, tasks: {}, ...snapshot };
  Object.assign(window, {
    relay: {
      runState: vi.fn().mockResolvedValue(state),
      onRunnerEvent: (cb: (e: RunnerEvent) => void) => {
        emit = cb;
        return () => undefined;
      },
    },
  });
  return (e: RunnerEvent) => emit(e);
}

describe('useRunState tasks', () => {
  it('starts from the snapshot, so a window opened later sees running tasks', async () => {
    mountRelay({ tasks: { s1: [task('k1')] } });
    const { result } = renderHook(() => useRunState());
    await waitFor(() => expect(result.current.tasks).toEqual({ s1: [task('k1')] }));
  });

  it('replaces a session\'s list with each tasks event', async () => {
    const emit = mountRelay({ tasks: { s1: [task('k1')], s2: [task('k9')] } });
    const { result } = renderHook(() => useRunState());
    await waitFor(() => expect(result.current.tasks.s1).toHaveLength(1));
    act(() => emit({ type: 'tasks', sessionId: 's1', tasks: [task('k1'), task('k2')] }));
    expect(result.current.tasks.s1!.map((t) => t.id)).toEqual(['k1', 'k2']);
    act(() => emit({ type: 'tasks', sessionId: 's1', tasks: [] }));
    expect(result.current.tasks).toEqual({ s1: [], s2: [task('k9')] });
  });
});

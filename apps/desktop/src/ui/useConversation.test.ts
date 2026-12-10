import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { LiveEntry, TranscriptEntry } from '@relay/shared';
import { useConversation } from './useConversation';

const entry = (uuid: string, role: 'user' | 'assistant', text: string, timestamp: string): TranscriptEntry => ({
  uuid,
  isSidechain: false,
  isMeta: false,
  role,
  timestamp,
  blocks: [{ kind: 'text', text }],
});
const live = (uuid: string, text: string): LiveEntry => ({ ...entry(uuid, 'assistant', text, '2026-12-10T10:00:05Z'), origin: null });

const agentConversation = vi.fn();
beforeEach(() => {
  agentConversation.mockReset();
});

describe('useConversation', () => {
  it('shows live entries when the session has no file yet', async () => {
    agentConversation.mockRejectedValue(new Error('Unknown session s1'));
    const entries = [live('l1', 'hola')];
    const { result } = renderHook(() => useConversation(agentConversation, 'a1', 's1', entries, 'working'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.entries).toEqual(entries);
    expect(result.current.error).toBeNull();
  });

  it('loads the file once while the state holds and adds live entries after it', async () => {
    agentConversation.mockResolvedValue([entry('f1', 'user', 'hecho', '2026-12-10T10:00:00Z')]);
    const { result, rerender } = renderHook(({ l }) => useConversation(agentConversation, 'a1', 's1', l, 'working'), {
      initialProps: { l: [live('l1', 'uno')] },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.entries.map((e) => e.uuid)).toEqual(['f1', 'l1']);
    rerender({ l: [live('l1', 'uno'), live('l2', 'dos')] });
    expect(result.current.entries.map((e) => e.uuid)).toEqual(['f1', 'l1', 'l2']);
    expect(agentConversation).toHaveBeenCalledTimes(1);
  });

  it('reads the file again when the state changes, so entries live ones dropped come back', async () => {
    agentConversation.mockResolvedValue([entry('f1', 'user', 'hecho', '2026-12-10T10:00:00Z')]);
    const { result, rerender } = renderHook(({ l, state }) => useConversation(agentConversation, 'a1', 's1', l, state), {
      initialProps: { l: [] as LiveEntry[], state: 'working' },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    agentConversation.mockResolvedValue([entry('f1', 'user', 'hecho', '2026-12-10T10:00:00Z'), entry('f2', 'assistant', 'dropped', '2026-12-10T10:00:01Z')]);
    rerender({ l: [live('l9', 'last')], state: 'done' });
    await waitFor(() => expect(result.current.entries.map((e) => e.uuid)).toEqual(['f1', 'f2', 'l9']));
    expect(agentConversation).toHaveBeenCalledTimes(2);
  });

  it('returns any other failure as error', async () => {
    agentConversation.mockRejectedValue(new Error('disco roto'));
    const { result } = renderHook(() => useConversation(agentConversation, 'a1', 's1', [], 'working'));
    await waitFor(() => expect(result.current.error).toBe('disco roto'));
  });
});

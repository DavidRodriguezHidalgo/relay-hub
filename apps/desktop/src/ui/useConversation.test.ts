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
  Object.assign(window, { relay: { agentConversation } });
});

describe('useConversation', () => {
  it('shows live entries when the session has no file yet', async () => {
    agentConversation.mockRejectedValue(new Error('Unknown session s1'));
    const entries = [live('l1', 'hola')];
    const { result } = renderHook(() => useConversation('a1', 's1', entries));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.entries).toEqual(entries);
    expect(result.current.error).toBeNull();
  });

  it('loads the file once and adds live entries after it', async () => {
    agentConversation.mockResolvedValue([entry('f1', 'user', 'hecho', '2026-12-10T10:00:00Z')]);
    const { result, rerender } = renderHook(({ l }) => useConversation('a1', 's1', l), { initialProps: { l: [live('l1', 'uno')] } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.entries.map((e) => e.uuid)).toEqual(['f1', 'l1']);
    rerender({ l: [live('l1', 'uno'), live('l2', 'dos')] });
    expect(result.current.entries.map((e) => e.uuid)).toEqual(['f1', 'l1', 'l2']);
    expect(agentConversation).toHaveBeenCalledTimes(1);
  });

  it('returns any other failure as error', async () => {
    agentConversation.mockRejectedValue(new Error('disco roto'));
    const { result } = renderHook(() => useConversation('a1', 's1', []));
    await waitFor(() => expect(result.current.error).toBe('disco roto'));
  });
});

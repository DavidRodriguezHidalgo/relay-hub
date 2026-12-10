import { useEffect, useState } from 'react';
import type { LiveEntry, RelayApi, TranscriptEntry } from '@relay/shared';
import { mergeEntries, type ViewEntry } from './conversationItems';

export interface Conversation {
  entries: ViewEntry[];
  loading: boolean;
  error: string | null;
}

/**
 * An agent's conversation: its session file, followed by the live entries the file lacks.
 * The file is read again whenever the agent's state changes, so a turn that ends is taken from the file
 * rather than from the live entries, which keep only the latest ones.
 */
export function useConversation(
  load: RelayApi['agentConversation'],
  agentId: string,
  sessionId: string | null,
  live: LiveEntry[],
  state: string,
): Conversation {
  const [file, setFile] = useState<{ agentId: string; entries: TranscriptEntry[]; error: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    load(agentId).then(
      (entries) => current && setFile({ agentId, entries, error: null }),
      (e: unknown) => {
        if (!current) return;
        const message = e instanceof Error ? e.message : String(e);
        // no file yet: the conversation is whatever is live
        setFile({ agentId, entries: [], error: message.includes('Unknown session') ? null : message });
      },
    );
    return () => {
      current = false;
    };
  }, [agentId, sessionId, state]);
  const loaded = file?.agentId === agentId ? file : null;
  return { entries: mergeEntries(loaded?.entries ?? [], live), loading: loaded === null, error: loaded?.error ?? null };
}

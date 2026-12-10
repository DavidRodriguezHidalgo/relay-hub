import { useEffect, useState } from 'react';
import type { LiveEntry, RelayApi, TranscriptEntry } from '@relay/shared';
import { mergeEntries, type ViewEntry } from './conversationItems';

export interface Conversation {
  entries: ViewEntry[];
  loading: boolean;
  error: string | null;
}

/** An agent's conversation: its session file, loaded once per agent, followed by the live entries the file lacks. */
export function useConversation(
  load: RelayApi['agentConversation'],
  agentId: string,
  sessionId: string | null,
  live: LiveEntry[],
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
    // the file is read again when the agent gets its session, not on every live entry
  }, [agentId, sessionId]);
  const loaded = file?.agentId === agentId ? file : null;
  return { entries: mergeEntries(loaded?.entries ?? [], live), loading: loaded === null, error: loaded?.error ?? null };
}

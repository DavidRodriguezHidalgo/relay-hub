import { useEffect, useState } from 'react';
import type { LiveEntry, TranscriptEntry } from '@relay/shared';
import { mergeEntries, type ViewEntry } from './conversationItems';

export interface Conversation {
  entries: ViewEntry[];
  loading: boolean;
  error: string | null;
}

/**
 * A session's conversation, an agent's or your own: its file, followed by the live entries the file lacks.
 * The file is read again whenever `changed` changes (an agent's state, a session's last activity), so a
 * finished turn is taken from the file rather than from the live entries, which keep only the latest ones.
 */
export function useConversation(
  load: (id: string) => Promise<TranscriptEntry[]>,
  id: string,
  sessionId: string | null,
  live: LiveEntry[],
  changed: string,
): Conversation {
  const [file, setFile] = useState<{ id: string; entries: TranscriptEntry[]; error: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    load(id).then(
      (entries) => current && setFile({ id, entries, error: null }),
      (e: unknown) => {
        if (!current) return;
        const message = e instanceof Error ? e.message : String(e);
        // no file yet: the conversation is whatever is live
        setFile({ id, entries: [], error: message.includes('Unknown session') ? null : message });
      },
    );
    return () => {
      current = false;
    };
  }, [id, sessionId, changed]);
  const loaded = file?.id === id ? file : null;
  return { entries: mergeEntries(loaded?.entries ?? [], live), loading: loaded === null, error: loaded?.error ?? null };
}

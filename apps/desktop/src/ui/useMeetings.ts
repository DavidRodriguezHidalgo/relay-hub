import { useEffect, useState } from 'react';
import type { MeetingsState } from '@relay/shared';

/** The calendar's state from the main process: null until the first answer arrives. */
export function useMeetings(): MeetingsState | null {
  const [state, setState] = useState<MeetingsState | null>(null);
  useEffect(() => {
    // a change that lands before the snapshot is newer than it, so the snapshot must not replace it
    let changed = false;
    const stop = window.relay.onMeetingsChanged((s) => {
      changed = true;
      setState(s);
    });
    void window.relay.meetings().then(
      (s) => {
        if (!changed) setState(s);
      },
      () => undefined,
    );
    return stop;
  }, []);
  return state;
}

import { useEffect, useState } from 'react';
import type { PrDeskState } from '@relay/shared';

/** The PRs that need you, from the main process: null until the first answer arrives. */
export function usePrs(): PrDeskState | null {
  const [state, setState] = useState<PrDeskState | null>(null);
  useEffect(() => {
    // a change that lands before the snapshot is newer than it, so the snapshot must not replace it
    let changed = false;
    const stop = window.relay.onPrsChanged((s) => {
      changed = true;
      setState(s);
    });
    void window.relay.prs().then(
      (s) => {
        if (!changed) setState(s);
      },
      () => undefined,
    );
    return stop;
  }, []);
  return state;
}

import { useEffect, useState } from 'react';

/**
 * A value the main process keeps: read once, then replaced by each change the process sends; null until the first answer arrives.
 * `read` and `subscribe` must keep their identity between renders.
 */
export function usePushed<T>(read: () => Promise<T>, subscribe: (listener: (value: T) => void) => () => void): T | null {
  const [state, setState] = useState<T | null>(null);
  useEffect(() => {
    // a change that lands before the snapshot is newer than it, so the snapshot must not replace it
    let changed = false;
    const stop = subscribe((value) => {
      changed = true;
      setState(value);
    });
    void read().then(
      (value) => {
        if (!changed) setState(value);
      },
      () => undefined,
    );
    return stop;
  }, [read, subscribe]);
  return state;
}

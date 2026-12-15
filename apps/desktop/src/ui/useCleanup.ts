import { useRef, useState } from 'react';
import type { FloorProps } from './Floor';
import { launchHandlers } from './officeData';

/** Pressing the bin: `press` launches the cleanup agent, or reopens the live one, and selects it; `error` is why the last press could not. */
export function useCleanup({ agentApi, agents, onSelectAgent }: Pick<FloorProps, 'agentApi' | 'agents' | 'onSelectAgent'>) {
  const [error, setError] = useState<string | null>(null);
  /** A second press while the first is being answered would launch a second agent. */
  const launching = useRef(false);
  const press = async () => {
    if (launching.current) return;
    launching.current = true;
    setError(null);
    try {
      await launchHandlers(agentApi, agents, onSelectAgent).onCleanup();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      launching.current = false;
    }
  };
  return { press, error };
}

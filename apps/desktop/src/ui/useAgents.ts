import { useEffect, useState } from 'react';
import type { Agent, AgentWait } from '@relay/shared';

export interface AgentsState {
  agents: Agent[];
  waits: AgentWait[];
}

/** The agents and what they wait on, from the main process; empty until the first answer arrives. */
export function useAgents(): AgentsState {
  const [state, setState] = useState<AgentsState>({ agents: [], waits: [] });
  useEffect(() => {
    // a change that lands before the snapshot is newer than it, so the snapshot must not replace it
    let changed = false;
    const stop = window.relay.onAgentsChanged((s) => {
      changed = true;
      setState(s);
    });
    void Promise.all([window.relay.agents(), window.relay.agentWaits()]).then(
      ([agents, waits]) => {
        if (!changed) setState({ agents, waits });
      },
      () => undefined,
    );
    return stop;
  }, []);
  return state;
}

import { useEffect, useState } from 'react';
import type { Agent, AgentMessage, AgentWait } from '@relay/shared';

export interface AgentsState {
  agents: Agent[];
  waits: AgentWait[];
  messages: AgentMessage[];
}

/** The agents, what they wait on and the messages sent to them, from the main process; empty until the first answer arrives. */
export function useAgents(): AgentsState {
  const [state, setState] = useState<AgentsState>({ agents: [], waits: [], messages: [] });
  useEffect(() => {
    // a change that lands before the snapshot is newer than it, so the snapshot must not replace it
    let changed = false;
    const stop = window.relay.onAgentsChanged((s) => {
      changed = true;
      setState(s);
    });
    void Promise.all([window.relay.agents(), window.relay.agentWaits(), window.relay.agentMessages()]).then(
      ([agents, waits, messages]) => {
        if (!changed) setState({ agents, waits, messages });
      },
      () => undefined,
    );
    return stop;
  }, []);
  return state;
}

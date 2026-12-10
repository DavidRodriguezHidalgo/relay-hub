import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { Agent, AgentState, AgentTask, AgentWait } from '@relay/shared';
import type { SessionStore } from '../store/session-store';

const IN_FLIGHT: AgentState[] = ['starting', 'working', 'needs-you'];

/** The question or approval id an agent wait is kept under. */
export const agentWaitId = (w: AgentWait): string => (w.kind === 'question' ? w.question.id : w.approval.id);

/** The agents (one per Jira issue or pull request) and what each is waiting on, persisted in the store. */
export class AgentDesk extends EventEmitter<{ changed: [Agent[]] }> {
  private readonly agents: Agent[];

  constructor(
    private readonly store: SessionStore,
    private readonly now: () => Date,
  ) {
    super();
    this.agents = store.loadAgents();
  }

  list(): Agent[] {
    return [...this.agents];
  }

  get(id: string): Agent | null {
    return this.agents.find((a) => a.id === id) ?? null;
  }

  bySession(sessionId: string): Agent | null {
    return this.agents.find((a) => a.sessionId === sessionId) ?? null;
  }

  /** The agent on `key` that has not been retired. */
  activeFor(key: string): Agent | null {
    return this.agents.find((a) => a.key === key && a.state !== 'retired') ?? null;
  }

  /** Briefs may share a key; an issue or pull request may have only one live agent. */
  create(what: { key: string; title: string; task: AgentTask }, note: string | null, branch: string): Agent {
    if (what.task.kind !== 'brief' && this.activeFor(what.key)) throw new Error(`${what.key} ya tiene un agente`);
    const at = this.now().toISOString();
    const agent: Agent = {
      id: randomUUID(), key: what.key, title: what.title, task: what.task, note, sessionId: null, cwd: null, branch,
      state: 'starting', summary: null, pr: null, failure: null, createdAt: at, updatedAt: at,
    };
    this.agents.push(agent);
    this.store.saveAgent(agent);
    this.emit('changed', this.list());
    return agent;
  }

  update(id: string, patch: Partial<Agent>): Agent {
    const i = this.agents.findIndex((a) => a.id === id);
    if (i < 0) throw new Error(`No hay agente ${id}`);
    const next: Agent = { ...this.agents[i]!, ...patch, id, updatedAt: this.now().toISOString() };
    this.agents[i] = next;
    this.store.saveAgent(next);
    this.emit('changed', this.list());
    return next;
  }

  /** Agents that were mid-flight when the app last quit cannot still be running. */
  interruptAll(): void {
    for (const a of this.agents) if (IN_FLIGHT.includes(a.state)) this.update(a.id, { state: 'interrupted' });
  }

  waits(): AgentWait[] {
    return this.store.loadWaits();
  }

  addWait(w: AgentWait): void {
    this.store.saveWait(agentWaitId(w), w);
  }

  removeWait(id: string): void {
    this.store.deleteWait(id);
    this.emit('changed', this.list());
  }
}

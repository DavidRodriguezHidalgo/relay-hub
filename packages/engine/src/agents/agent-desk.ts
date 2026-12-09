import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { Agent, AgentState, AgentWait } from '@relay/shared';
import type { SessionStore } from '../store/session-store';

const INACTIVE: AgentState[] = ['retired', 'merged'];
const IN_FLIGHT: AgentState[] = ['starting', 'working', 'needs-you'];

const waitId = (w: AgentWait): string => (w.kind === 'question' ? w.question.id : w.approval.id);

/** The agents (one per Jira issue) and what each is waiting on, persisted in the store. */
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

  /** The agent on `issueKey` that has not been retired or merged. */
  activeFor(issueKey: string): Agent | null {
    return this.agents.find((a) => a.issueKey === issueKey && !INACTIVE.includes(a.state)) ?? null;
  }

  create(issue: { key: string; summary: string }, note: string | null, branch: string): Agent {
    if (this.activeFor(issue.key)) throw new Error(`${issue.key} ya tiene un agente`);
    const at = this.now().toISOString();
    const agent: Agent = {
      id: randomUUID(), issueKey: issue.key, issueTitle: issue.summary, note, sessionId: null, cwd: null, branch,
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
    this.store.saveWait(waitId(w), w);
  }

  removeWait(id: string): void {
    this.store.deleteWait(id);
  }
}

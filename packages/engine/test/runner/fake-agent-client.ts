import type { Invocable, ModelChoice } from '@relay/shared';
import { AsyncQueue } from '../../src/runner/async-queue';
import type { AgentCapabilities, AgentClient, AgentInput, AgentMessage, AgentRun, AgentStartOptions, TaskEvent } from '../../src/runner/agent-client';

/**
 * A hand-driven agent that behaves like the SDK where it matters for state:
 * one `result` per turn (sends close together fold into one turn), and an
 * interrupt ends the current turn with a non-error result.
 */
export class FakeAgentClient implements AgentClient {
  starts: AgentStartOptions[] = [];
  received: AgentInput[] = [];
  out = new AsyncQueue<AgentMessage>();
  interrupts = 0;
  failWith: Error | null = null;
  lastOpts: AgentStartOptions | null = null;
  /** Makes interrupt() never resolve, like an SDK that stopped answering. */
  hangInterrupt = false;
  /** Ids of sends the fake has received and not yet settled with a result. */
  private unsettled: string[] = [];
  /** What describe() reports, and the directories it was asked about. */
  invocables: Invocable[] = [];
  models: ModelChoice[] = [];
  modelChanges: string[] = [];
  described: string[] = [];

  async describe(cwd: string): Promise<AgentCapabilities> {
    this.described.push(cwd);
    return { commands: this.invocables, models: this.models };
  }

  start(opts: AgentStartOptions): AgentRun {
    this.starts.push(opts);
    this.lastOpts = opts;
    const out = new AsyncQueue<AgentMessage>();
    this.out = out;
    // Like the SDK: once the input stream ends, the output generator completes.
    void (async () => {
      for await (const m of opts.input) {
        this.received.push(m);
        this.unsettled.push(m.id);
      }
      out.end();
    })();
    const self = this;
    async function* messages() {
      for await (const m of self.out) {
        if (self.failWith) throw self.failWith;
        yield m;
      }
    }
    return {
      messages: messages(),
      setModel: async (model: string) => {
        self.modelChanges.push(model);
      },
      interrupt: async () => {
        self.interrupts += 1;
        if (self.hangInterrupt) return new Promise<void>(() => undefined);
        self.result(null, 0, undefined, true);
      },
    };
  }

  /** Simulates the agent asking permission; resolves with the queue's decision. */
  askTool(toolName: string, input: Record<string, unknown>) {
    return this.lastOpts!.canUseTool(toolName, input, undefined, new AbortController().signal);
  }

  init(sessionId: string, model?: string) {
    this.out.push({ type: 'init', sessionId, model });
  }

  assistant(uuid: string, text: string) {
    this.out.push({
      type: 'assistant', uuid, timestamp: '2026-09-23T00:00:00.000Z', blocks: [{ kind: 'text', text }], sendId: null, sidechain: false,
    });
  }

  toolUse(uuid: string, name: string, input: unknown) {
    this.out.push({
      type: 'assistant', uuid, timestamp: '2026-09-23T00:00:00.000Z', blocks: [{ kind: 'tool_use', id: `t-${uuid}`, name, input }], sendId: null, sidechain: false,
    });
  }

  /** The result of the tool call `toolUse(uuid, …)` made. */
  toolResult(uuid: string, isError: boolean) {
    this.out.push({
      type: 'tool-results', uuid: `r-${uuid}`, timestamp: '2026-09-23T00:00:00.000Z', blocks: [{ kind: 'tool_result', toolUseId: `t-${uuid}`, text: isError ? 'fallo' : 'ok', isError }], sendId: null, sidechain: false,
    });
  }

  /** The runtime reporting on a subagent or background command. */
  task(event: TaskEvent) {
    this.out.push({ type: 'task', event });
  }

  /** A subagent starting, in the foreground unless said otherwise. */
  taskStarted(id: string, description = 'revisar', over: Partial<Extract<TaskEvent, { kind: 'started' }>> = {}) {
    this.task({ kind: 'started', id, toolUseId: `tu-${id}`, taskKind: 'agent', description, subagentType: 'Explore', background: false, ...over });
  }

  /** Claude Code reporting that the request failed, in place of a reply. */
  apiError(uuid: string, code: string, text: string) {
    this.out.push({
      type: 'assistant', uuid, timestamp: '2026-09-23T00:00:00.000Z', blocks: [{ kind: 'text', text }], sendId: null, sidechain: false, apiError: code,
    });
  }

  /** Ends the current turn; every send received so far is settled unless `queuedTurns` says otherwise. */
  result(error: string | null = null, queuedTurns = 0, settledSendIds: string[] = this.unsettled, aborted = false) {
    this.unsettled = this.unsettled.filter((id) => !settledSendIds.includes(id));
    this.out.push({ type: 'result', isError: error !== null, aborted, error, queuedTurns, settledSendIds });
  }

  die(err: Error) {
    this.failWith = err;
    this.out.push({ type: 'result', isError: false, aborted: false, error: null, queuedTurns: 0, settledSendIds: [] }); // wake the consumer
  }
}

export const tick = () => new Promise((r) => setTimeout(r, 0));

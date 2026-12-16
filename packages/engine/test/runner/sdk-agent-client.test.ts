import { describe, expect, it } from 'vitest';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { SdkAgentClient, type SdkQueryFn } from '../../src/runner/sdk-agent-client';
import { AsyncQueue } from '../../src/runner/async-queue';
import type { AgentInput } from '../../src/runner/agent-client';

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

type FakeGen = AsyncGenerator<unknown, void> & {
  interrupt: () => Promise<void>;
  close?: () => void;
  supportedCommands?: () => Promise<{ name: string; description: string; argumentHint: string }[]>;
};

describe('SdkAgentClient', () => {
  it('maps the five task messages, and drops ambient tasks', async () => {
    const fakeQuery = (() => {
      const base = { session_id: 's', uuid: 'u' };
      async function* gen() {
        yield { ...base, type: 'system', subtype: 'task_started', task_id: 'k1', tool_use_id: 'tu1', description: 'revisar', subagent_type: 'Explore', is_backgrounded: true, task_type: 'local_agent' };
        yield { ...base, type: 'system', subtype: 'task_started', task_id: 'k2', description: 'npm run dev', task_type: 'local_bash' };
        yield { ...base, type: 'system', subtype: 'task_started', task_id: 'k3', description: 'flujo', task_type: 'local_workflow' };
        yield { ...base, type: 'system', subtype: 'task_started', task_id: 'k4', description: 'vigilar', task_type: 'local_bash', ambient: true };
        yield { ...base, type: 'system', subtype: 'task_started', task_id: 'k5', description: 'oculto', skip_transcript: true };
        yield { ...base, type: 'system', subtype: 'task_progress', task_id: 'k1', description: 'revisando', usage: { total_tokens: 9, tool_uses: 3, duration_ms: 5 }, last_tool_name: 'Grep', summary: 'mirando tests' };
        yield { ...base, type: 'system', subtype: 'task_progress', task_id: 'k2', description: 'npm run dev', usage: { total_tokens: 9, tool_uses: 1, duration_ms: 5 } };
        yield { ...base, type: 'system', subtype: 'task_updated', task_id: 'k1', patch: { status: 'completed', is_backgrounded: false, description: 'hecho' } };
        yield { ...base, type: 'system', subtype: 'task_updated', task_id: 'k2', patch: { end_time: 1 } };
        yield { ...base, type: 'system', subtype: 'task_notification', task_id: 'k1', status: 'completed', output_file: '', summary: 'ok' };
        yield { ...base, type: 'system', subtype: 'task_notification', task_id: 'k4', status: 'completed', output_file: '', summary: '', ambient: true };
        yield { ...base, type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'k2', task_type: 'local_bash', description: 'x' }, { task_id: 'k4', task_type: 'local_bash', description: 'y', ambient: true }] };
      }
      return Object.assign(gen(), { interrupt: async () => undefined });
    }) as unknown as SdkQueryFn;
    const run = new SdkAgentClient(fakeQuery).start({ sessionId: null, cwd: '/x', input: new AsyncQueue(), canUseTool: async () => ({ behavior: 'allow' }) });
    expect((await collect(run.messages)).map((m) => (m.type === 'task' ? m.event : m))).toEqual([
      { kind: 'started', id: 'k1', toolUseId: 'tu1', taskKind: 'agent', description: 'revisar', subagentType: 'Explore', background: true },
      { kind: 'started', id: 'k2', toolUseId: null, taskKind: 'command', description: 'npm run dev', subagentType: null, background: false },
      { kind: 'started', id: 'k3', toolUseId: null, taskKind: 'other', description: 'flujo', subagentType: null, background: false },
      { kind: 'progress', id: 'k1', toolUses: 3, lastTool: 'Grep', summary: 'mirando tests', description: 'revisando' },
      { kind: 'progress', id: 'k2', toolUses: 1, lastTool: null, summary: null, description: 'npm run dev' },
      { kind: 'updated', id: 'k1', status: 'completed', background: false, description: 'hecho' },
      { kind: 'updated', id: 'k2', status: null, background: null, description: null },
      { kind: 'ended', id: 'k1' },
      { kind: 'background-set', ids: ['k2'] },
    ]);
  });

  it('passes updatedInput from an allow outcome to the SDK', async () => {
    let seen: { options?: Options } | undefined;
    const fakeQuery = ((args: { options?: Options }) => {
      seen = args;
      async function* gen() {}
      return Object.assign(gen(), { interrupt: async () => undefined });
    }) as unknown as SdkQueryFn;
    const run = new SdkAgentClient(fakeQuery).start({
      sessionId: null,
      cwd: '/x',
      input: new AsyncQueue(),
      canUseTool: async (_t, input) => ({ behavior: 'allow', updatedInput: { ...input, answers: { q: 'a' } } }),
    });
    await collect(run.messages);
    const toolOpts = { signal: new AbortController().signal } as Parameters<NonNullable<Options['canUseTool']>>[2];
    expect(await seen!.options!.canUseTool!('AskUserQuestion', { questions: [] }, toolOpts)).toEqual({
      behavior: 'allow',
      updatedInput: { questions: [], answers: { q: 'a' } },
    });
  });

  it('passes resume, cwd, acceptEdits and a canUseTool bridge to query(), and maps messages', async () => {
    let seen: Parameters<SdkQueryFn>[0] | null = null;
    let interrupted = false;
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      seen = params;
      async function* gen() {
        yield { type: 'system', subtype: 'init', session_id: 'abc', cwd: '/r', model: 'm', permissionMode: 'acceptEdits' };
        yield {
          type: 'assistant', uuid: 'a1', session_id: 'abc', parent_tool_use_id: null,
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }],
          },
        };
        yield {
          type: 'user', uuid: 'u1', session_id: 'abc', parent_tool_use_id: null,
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] },
        };
        yield { type: 'result', subtype: 'success', is_error: false, session_id: 'abc', result: 'done' };
      }
      const g = gen() as FakeGen;
      g.interrupt = async () => {
        interrupted = true;
      };
      return g;
    }) as unknown as SdkQueryFn;
    const client = new SdkAgentClient(fakeQuery);
    const input = new AsyncQueue<AgentInput>();
    const run = client.start({ sessionId: 'abc', cwd: '/r', input, canUseTool: async () => ({ behavior: 'allow' }) });
    const msgs = await collect(run.messages);
    await run.interrupt();

    expect(seen!.options).toMatchObject({ resume: 'abc', cwd: '/r', permissionMode: 'acceptEdits', settingSources: ['user', 'project', 'local'], agentProgressSummaries: true });
    expect(typeof seen!.options!.canUseTool).toBe('function');
    expect(msgs).toEqual([
      { type: 'init', sessionId: 'abc', model: 'm' },
      {
        type: 'assistant', uuid: 'a1', timestamp: expect.any(String),
        blocks: [{ kind: 'text', text: 'hi' }, { kind: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }],
        sendId: null, sidechain: false,
      },
      {
        type: 'tool-results', uuid: 'u1', timestamp: expect.any(String),
        blocks: [{ kind: 'tool_result', toolUseId: 't', text: 'ok', isError: false }],
        sendId: null, sidechain: false,
      },
      { type: 'result', isError: false, aborted: false, error: null, queuedTurns: null, settledSendIds: [] },
    ]);
    expect(interrupted).toBe(true);
  });

  it('stamps each send id as the SDK user message uuid and reads turn accounting back from results', async () => {
    const received: unknown[] = [];
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      async function* gen() {
        for await (const m of params.prompt as AsyncIterable<{ uuid?: string }>) received.push(m.uuid);
        yield {
          type: 'result', subtype: 'success', is_error: false, session_id: 's', result: 'ok',
          user_message_uuids: ['id-1'], queued_turn_count: 1,
        };
        // an interrupted turn, exactly as the SDK reports it
        yield { type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 's', terminal_reason: 'aborted_streaming', user_message_uuids: ['id-1'], queued_turn_count: 0 };
      }
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const input = new AsyncQueue<AgentInput>();
    input.push({ id: 'id-1', text: 'a', priority: 'now', origin: 'user' });
    input.push({ id: 'id-2', text: 'b', priority: 'next', origin: 'user' });
    input.end();
    const run = new SdkAgentClient(fakeQuery).start({
      sessionId: 's', cwd: '/r', input, canUseTool: async () => ({ behavior: 'allow' }),
    });
    const msgs = await collect(run.messages);
    expect(received).toEqual(['id-1', 'id-2']);
    expect(msgs).toEqual([
      { type: 'result', isError: false, aborted: false, error: null, queuedTurns: 1, settledSendIds: ['id-1'] },
      // what the SDK really sends for an interrupted turn: is_error true, terminal_reason aborted_*
      { type: 'result', isError: false, aborted: true, error: null, queuedTurns: 0, settledSendIds: ['id-1'] },
    ]);
  });

  it('turns AgentInput into SDK user messages with priority and a human origin', async () => {
    const received: unknown[] = [];
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      async function* gen() {
        for await (const m of params.prompt as AsyncIterable<unknown>) received.push(m);
      }
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const input = new AsyncQueue<AgentInput>();
    input.push({ id: 'u1', text: 'do x', priority: 'now', origin: 'user' });
    input.push({ id: 'u2', text: 'then y', priority: 'next', origin: 'watch:ci_failed' });
    input.end();
    const run = new SdkAgentClient(fakeQuery).start({
      sessionId: 's', cwd: '/r', input, canUseTool: async () => ({ behavior: 'allow' }),
    });
    await collect(run.messages);
    expect(received).toEqual([
      { type: 'user', uuid: 'u1', message: { role: 'user', content: 'do x' }, parent_tool_use_id: null, priority: 'now', origin: { kind: 'human' } },
      { type: 'user', uuid: 'u2', message: { role: 'user', content: 'then y' }, parent_tool_use_id: null, priority: 'next', origin: { kind: 'human' } },
    ]);
  });

  it("loads the user's skills, commands and plugins, and sends calls Relay must approve to canUseTool even when settings allow them", async () => {
    let seen: Parameters<SdkQueryFn>[0] | null = null;
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      seen = params;
      async function* gen() {}
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const asked: unknown[] = [];
    new SdkAgentClient(fakeQuery).start({
      sessionId: 's', cwd: '/r', input: new AsyncQueue(), canUseTool: async () => ({ behavior: 'allow' }),
      needsApproval: (toolName, input) => {
        asked.push([toolName, input]);
        return input.command === 'git reset --hard';
      },
    });
    const [matcher] = seen!.options!.hooks!.PreToolUse!;
    const hook = (command: string) =>
      matcher!.hooks[0]!(
        { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 't' } as never,
        't',
        { signal: new AbortController().signal },
      );
    expect(await hook('git reset --hard')).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Relay approval' },
    });
    expect(await hook('ls')).toEqual({});
    expect(asked).toEqual([['Bash', { command: 'git reset --hard' }], ['Bash', { command: 'ls' }]]);
  });

  it('asks the runtime which commands a directory offers, and shuts that query down again', async () => {
    let seen: Parameters<SdkQueryFn>[0] | null = null;
    let closed = 0;
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      seen = params;
      async function* gen() {}
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      g.close = () => {
        closed += 1;
      };
      g.supportedCommands = async () => [{ name: 'review', description: 'Review', argumentHint: '[pr]' }];
      return g;
    }) as unknown as SdkQueryFn;
    const { commands } = await new SdkAgentClient(fakeQuery).describe('/repo');
    expect(commands).toEqual([{ name: 'review', description: 'Review', argumentHint: '[pr]' }]);
    expect(seen!.options).toMatchObject({ cwd: '/repo', settingSources: ['user', 'project', 'local'] });
    expect(closed).toBe(1);
  });

  it('maps an error result and a deny from canUseTool', async () => {
    let bridged: unknown = null;
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      async function* gen() {
        const toolOpts = { signal: new AbortController().signal } as Parameters<NonNullable<Options['canUseTool']>>[2];
        bridged = await params.options!.canUseTool!('Bash', { command: 'git push -f' }, toolOpts);
        yield { type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 's', errors: ['boom'] };
      }
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const run = new SdkAgentClient(fakeQuery).start({
      sessionId: 's', cwd: '/r', input: new AsyncQueue(), canUseTool: async () => ({ behavior: 'deny', message: 'no' }),
    });
    const msgs = await collect(run.messages);
    expect(bridged).toEqual({ behavior: 'deny', message: 'no' });
    expect(msgs).toEqual([
      { type: 'result', isError: true, aborted: false, error: 'error_during_execution: boom', queuedTurns: null, settledSendIds: [] },
    ]);
  });

  it("maps the send an assistant frame answers and flags subagent frames", async () => {
    const fakeQuery = (() => {
      async function* gen() {
        yield { type: "assistant", uuid: "a1", session_id: "s", parent_tool_use_id: null, user_message_uuid: "send-1",
          message: { role: "assistant", content: [{ type: "text", text: "main" }] } };
        yield { type: "assistant", uuid: "a2", session_id: "s", parent_tool_use_id: "tool-9",
          message: { role: "assistant", content: [{ type: "text", text: "sub" }] } };
        yield { type: "user", uuid: "u2", session_id: "s", parent_tool_use_id: "tool-9",
          message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } };
      }
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const run = new SdkAgentClient(fakeQuery).start({ sessionId: "s", cwd: "/r", input: new AsyncQueue(), canUseTool: async () => ({ behavior: "allow" }) });
    const msgs = await collect(run.messages);
    expect(msgs.map((m) => (m.type === "assistant" || m.type === "tool-results" ? [m.uuid, m.sendId, m.sidechain] : null))).toEqual([
      ["a1", "send-1", false],
      ["a2", null, true],
      ["u2", null, true],
    ]);
  });
  it('forks a session for a side question and keeps the fork off disk', () => {
    let seen: Parameters<SdkQueryFn>[0] | null = null;
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      seen = params;
      async function* gen() {}
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    new SdkAgentClient(fakeQuery).start({
      sessionId: 'abc', cwd: '/r', input: new AsyncQueue(), canUseTool: async () => ({ behavior: 'allow' }), fork: true, persist: false,
    });
    expect(seen!.options).toMatchObject({ resume: 'abc', forkSession: true, persistSession: false });
  });
  it('asks one throwaway run for both the commands and the models a directory offers', async () => {
    let closed = false;
    const fakeQuery = (() => {
      async function* gen() {}
      const g = gen() as FakeGen & { supportedCommands: () => Promise<unknown>; supportedModels: () => Promise<unknown>; close: () => void };
      g.interrupt = async () => undefined;
      g.supportedCommands = async () => [{ name: 'review', description: 'Review', argumentHint: '[pr]' }];
      g.supportedModels = async () => [
        { value: 'default', resolvedModel: 'claude-opus-5', displayName: 'Default (recommended)', description: 'Opus 5' },
        { value: 'sonnet', resolvedModel: 'claude-sonnet-5', displayName: 'Sonnet', description: 'Efficient' },
      ];
      g.close = () => { closed = true; };
      return g;
    }) as unknown as SdkQueryFn;
    const described = await new SdkAgentClient(fakeQuery).describe('/r');
    expect(described.commands).toEqual([{ name: 'review', description: 'Review', argumentHint: '[pr]' }]);
    expect(described.models).toEqual([
      { id: 'default', name: 'Default (recommended)', description: 'Opus 5', resolvedModel: 'claude-opus-5', current: false },
      { id: 'sonnet', name: 'Sonnet', description: 'Efficient', resolvedModel: 'claude-sonnet-5', current: false },
    ]);
    expect(closed).toBe(true);
  });

  it.each([
    [true, ['relay']],
    [false, []],
    [undefined, []],
  ])('with replyBox %s the run gets the servers %j', (replyBox, servers) => {
    let seen: Parameters<SdkQueryFn>[0] | null = null;
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      seen = params;
      async function* gen() {}
      const g = gen() as FakeGen;
      g.interrupt = async () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    new SdkAgentClient(fakeQuery).start({
      sessionId: null, cwd: '/r', input: new AsyncQueue(), canUseTool: async () => ({ behavior: 'allow' }), replyBox,
    });
    expect(Object.keys(seen!.options?.mcpServers ?? {})).toEqual(servers);
  });

  it('starts a run on a chosen model and can switch a live one', async () => {
    let seen: Parameters<SdkQueryFn>[0] | null = null;
    const switched: (string | undefined)[] = [];
    const fakeQuery = ((params: Parameters<SdkQueryFn>[0]) => {
      seen = params;
      async function* gen() {}
      const g = gen() as FakeGen & { setModel: (m?: string) => Promise<void> };
      g.interrupt = async () => undefined;
      g.setModel = async (m) => { switched.push(m); };
      return g;
    }) as unknown as SdkQueryFn;
    const run = new SdkAgentClient(fakeQuery).start({
      sessionId: 'abc', cwd: '/r', input: new AsyncQueue(), canUseTool: async () => ({ behavior: 'allow' }), model: 'sonnet',
    });
    expect(seen!.options).toMatchObject({ model: 'sonnet' });
    await run.setModel?.('opus[1m]');
    expect(switched).toEqual(['opus[1m]']);
  });
});

describe('SdkAgentClient and an option that does not say what it resolves to', () => {
  it('lets the option speak for itself rather than leaving the answer blank', async () => {
    const fakeQuery = (() => {
      const g = (async function* () {})() as AsyncGenerator<unknown> & Record<string, unknown>;
      g.supportedCommands = async () => [];
      g.supportedModels = async () => [{ value: 'sonnet', displayName: 'Sonnet' }];
      g.close = () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const { models } = await new SdkAgentClient(fakeQuery).describe('/r');
    expect(models[0]).toMatchObject({ id: 'sonnet', resolvedModel: 'sonnet' });
  });
});

describe('SdkAgentClient and the recommended option', () => {
  it('leaves it with no resolved model rather than letting it name itself', async () => {
    const fakeQuery = (() => {
      const g = (async function* () {})() as AsyncGenerator<unknown> & Record<string, unknown>;
      g.supportedCommands = async () => [];
      // the SDK marks resolvedModel optional, so this row really does arrive without one
      g.supportedModels = async () => [{ value: 'default', displayName: 'Default (recommended)' }];
      g.close = () => undefined;
      return g;
    }) as unknown as SdkQueryFn;
    const { models } = await new SdkAgentClient(fakeQuery).describe('/r');
    // 'runs on Default' would be a model name that does not exist
    expect(models[0]?.resolvedModel).toBeNull();
  });
});

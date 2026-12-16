import {
  query as sdkQuery,
  type Options,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { replyServer } from './reply-tool';
import { blocksFromContent } from '../transcript/parse-transcript';
import { RECOMMENDED_MODEL_ID } from '@relay/shared';
import type { Invocable, ModelChoice, SessionTask } from '@relay/shared';
import type { AgentCapabilities, AgentClient, AgentInput, AgentMessage, AgentRun, AgentStartOptions, TaskEvent } from './agent-client';

/** The shape of `query` we depend on, so tests can inject a fake. */
export type SdkQueryFn = (params: {
  prompt: string | AsyncIterable<SDKUserMessage>;
  options?: Options;
}) => AsyncGenerator<SDKMessage, void> & {
  interrupt(): Promise<unknown>;
  close?(): void;
  supportedCommands?(): Promise<Invocable[]>;
  supportedModels?(): Promise<{ value: string; resolvedModel?: string; displayName?: string; description?: string }[]>;
  setModel?(model?: string): Promise<void>;
};

async function* toSdkInput(input: AsyncIterable<AgentInput>): AsyncIterable<SDKUserMessage> {
  for await (const m of input) {
    yield {
      type: 'user',
      uuid: m.id as SDKUserMessage['uuid'],
      message: { role: 'user', content: m.text },
      parent_tool_use_id: null,
      priority: m.priority,
      origin: { kind: 'human' },
    };
  }
}

type ResultLike = {
  subtype: string;
  is_error?: boolean;
  result?: string;
  errors?: unknown;
  user_message_uuids?: string[];
  queued_turn_count?: number;
  terminal_reason?: string;
};

/**
 * An interrupted turn comes back as `is_error: true` with `terminal_reason: 'aborted_*'`;
 * that is a normal end of turn, not a failed session.
 */
function mapResult(m: ResultLike): AgentMessage {
  const aborted = typeof m.terminal_reason === 'string' && m.terminal_reason.startsWith('aborted');
  const isError = m.is_error === true && !aborted;
  let error: string | null = null;
  if (isError) {
    const details = Array.isArray(m.errors) ? m.errors.join('; ') : typeof m.result === 'string' ? m.result : '';
    error = details ? `${m.subtype}: ${details}` : m.subtype;
  }
  return {
    type: 'result',
    isError,
    aborted,
    error,
    queuedTurns: typeof m.queued_turn_count === 'number' ? m.queued_turn_count : null,
    settledSendIds: Array.isArray(m.user_message_uuids) ? m.user_message_uuids : [],
  };
}

const TASK_KINDS: Record<string, SessionTask['kind']> = { local_agent: 'agent', local_bash: 'command' };

/** The task messages Relay lists; ambient tasks are housekeeping and map to nothing. */
function mapTask(m: SDKMessage): TaskEvent | null {
  if (m.type !== 'system') return null;
  switch (m.subtype) {
    case 'task_started':
      if (m.ambient || m.skip_transcript) return null;
      return {
        kind: 'started',
        id: m.task_id,
        toolUseId: m.tool_use_id ?? null,
        taskKind: TASK_KINDS[m.task_type ?? ''] ?? 'other',
        description: m.description,
        subagentType: m.subagent_type ?? null,
        background: m.is_backgrounded === true,
      };
    case 'task_progress':
      return {
        kind: 'progress',
        id: m.task_id,
        toolUses: m.usage.tool_uses,
        lastTool: m.last_tool_name ?? null,
        summary: m.summary ?? null,
        description: m.description,
      };
    case 'task_updated':
      return {
        kind: 'updated',
        id: m.task_id,
        status: m.patch.status ?? null,
        background: m.patch.is_backgrounded ?? null,
        description: m.patch.description ?? null,
      };
    case 'task_notification':
      return m.ambient || m.skip_transcript ? null : { kind: 'ended', id: m.task_id };
    case 'background_tasks_changed':
      return { kind: 'background-set', ids: m.tasks.filter((t) => !t.ambient).map((t) => t.task_id) };
    default:
      return null;
  }
}

function mapMessage(m: SDKMessage): AgentMessage | null {
  const now = new Date().toISOString();
  switch (m.type) {
    case 'system': {
      if (m.subtype === 'init') return { type: 'init', sessionId: m.session_id, model: (m as { model?: string }).model };
      const event = mapTask(m);
      return event ? { type: 'task', event } : null;
    }
    case 'assistant': {
      // Claude Code marks a synthetic 'the request failed' frame; the record on disk carries the same fields
      const failed = m as { isApiErrorMessage?: boolean; error?: string };
      return {
        type: 'assistant',
        uuid: m.uuid,
        timestamp: now,
        blocks: blocksFromContent(m.message.content),
        sendId: (m as { user_message_uuid?: string }).user_message_uuid ?? null,
        sidechain: m.parent_tool_use_id !== null,
        ...(failed.isApiErrorMessage === true ? { apiError: failed.error ?? 'api_error' } : {}),
      };
    }
    case 'user': {
      const content = m.message.content;
      if (typeof content === 'string') return null; // our own prompt echoed back
      const uuid = 'uuid' in m && typeof m.uuid === 'string' ? m.uuid : `${now}-tool-results`;
      return {
        type: 'tool-results',
        uuid,
        timestamp: now,
        blocks: blocksFromContent(content),
        sendId: null,
        sidechain: m.parent_tool_use_id !== null,
      };
    }
    case 'result':
      return mapResult(m as ResultLike);
    default:
      return null;
  }
}

function runOptions(opts: AgentStartOptions): Options {
  const base: Options = {
    cwd: opts.cwd,
    ...(opts.sessionId ? { resume: opts.sessionId } : {}),
    ...(opts.fork ? { forkSession: true } : {}),
    ...(opts.persist === false ? { persistSession: false } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.replyBox ? { mcpServers: { relay: replyServer() } } : {}),
  };
  // Every settings source loads, like the terminal: CLAUDE.md, skills, commands, plugins, hooks.
  // Their allow-lists must not pre-approve what Relay's rules hold back, so a PreToolUse
  // hook turns those calls into an ask, which reaches canUseTool.
  const needsApproval = opts.needsApproval;
  return {
    ...base,
    permissionMode: 'acceptEdits',
    agentProgressSummaries: true,
    settingSources: ['user', 'project', 'local'],
    ...(needsApproval
      ? {
          hooks: {
            PreToolUse: [
              {
                hooks: [
                  async (input) => {
                    const call = input as { tool_name: string; tool_input: unknown };
                    const toolInput = (call.tool_input ?? {}) as Record<string, unknown>;
                    return needsApproval(call.tool_name, toolInput)
                      ? {
                          hookSpecificOutput: {
                            hookEventName: 'PreToolUse' as const,
                            permissionDecision: 'ask' as const,
                            permissionDecisionReason: 'Relay approval',
                          },
                        }
                      : {};
                  },
                ],
              },
            ],
          },
        }
      : {}),
  };
}

/** Drives one Claude Code session through the Agent SDK in streaming-input mode. */
export class SdkAgentClient implements AgentClient {
  constructor(private readonly queryFn: SdkQueryFn = sdkQuery as unknown as SdkQueryFn) {}

  /**
   * Reads the command list without running a turn: the input stream never yields, so the
   * session connects, answers, and is shut down again without spending tokens.
   */
  /**
   * The account's usage limits, straight from the runtime.
   *
   * The method behind this is named by the SDK itself as experimental and not to be relied on, so
   * a version that renames or drops it must leave Relay saying it does not know — never throwing,
   * and never showing the last number as though it were current.
   */
  async accountUsage(): Promise<unknown> {
    async function* never(): AsyncIterable<SDKUserMessage> {
      await new Promise<never>(() => undefined);
    }
    const q = this.queryFn({ prompt: never(), options: {} });
    try {
      const read = (q as { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: () => Promise<unknown> })
        .usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      return typeof read === 'function' ? await read.call(q) : null;
    } catch {
      return null;
    } finally {
      q.close?.();
    }
  }

  async describe(cwd: string): Promise<AgentCapabilities> {
    async function* never(): AsyncIterable<SDKUserMessage> {
      await new Promise<never>(() => undefined);
    }
    const q = this.queryFn({
      prompt: never(),
      options: { cwd, settingSources: ['user', 'project', 'local'] },
    });
    try {
      const [commands, models] = await Promise.all([q.supportedCommands?.() ?? [], q.supportedModels?.() ?? []]);
      return {
        commands: commands.map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint ?? '' })),
        models: models.map(
          (m): ModelChoice => ({
            id: m.value,
            name: m.displayName ?? m.value,
            description: m.description ?? '',
            // an option that does not say what it resolves to can speak for itself, unless it is
            // the recommended sentinel: that names no model, and 'runs on Default' says nothing
            resolvedModel: m.resolvedModel ?? (m.value === RECOMMENDED_MODEL_ID ? null : m.value),
            current: false,
          }),
        ),
      };
    } finally {
      q.close?.();
    }
  }

  start(opts: AgentStartOptions): AgentRun {
    const q = this.queryFn({
      prompt: toSdkInput(opts.input),
      options: {
        ...runOptions(opts),
        canUseTool: (toolName, input, { signal, blockedPath }) =>
          opts.canUseTool(toolName, input, blockedPath, signal).then((o) =>
            o.behavior === 'allow'
              ? { behavior: 'allow' as const, ...(o.updatedInput && { updatedInput: o.updatedInput }) }
              : { behavior: 'deny' as const, message: o.message },
          ),
      },
    });
    async function* messages(): AsyncIterable<AgentMessage> {
      for await (const m of q) {
        const mapped = mapMessage(m);
        if (mapped) yield mapped;
      }
    }
    return {
      messages: messages(),
      interrupt: () => q.interrupt().then(() => undefined),
      setModel: q.setModel ? (model: string) => q.setModel!(model) : undefined,
    };
  }
}

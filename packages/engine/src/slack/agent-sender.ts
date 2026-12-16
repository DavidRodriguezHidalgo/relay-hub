import { query as sdkQuery, type HookCallback, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AskRecipient, AskResult } from '@relay/shared';
import { askLabel } from './slack-sender';

export const NO_SLACK_CONNECTOR = 'sin conector de Slack en Claude';
const TIMED_OUT = 'el agente tardó demasiado';
const TIMED_OUT_AFTER_SEND = 'el agente tardó demasiado; puede que se enviara a alguno, revisa Slack antes de repetir';
const NOT_SENT = 'el agente no lo envió';
const UNCONFIRMED = 'el agente no confirmó el envío; puede que se enviara, revisa Slack antes de repetir';
export const AGENT_TIMEOUT_MS = 120_000;
const MAX_TURNS = 15;
const SEND_TOOL = 'mcp__claude_ai_Slack__slack_send_message';
const SEARCH_CHANNELS = 'mcp__claude_ai_Slack__slack_search_channels';
const SEARCH_USERS = 'mcp__claude_ai_Slack__slack_search_users';
const AGENTS_DISABLED = 'agentes desactivados';
/** The connector's server name as the SDK's init message lists it. */
const SLACK_SERVER = 'claude.ai Slack';
/** The SDK tool that returns the turn's `outputFormat` answer. */
const STRUCTURED_OUTPUT = 'StructuredOutput';

/** The only tools the sending agent may use: find the recipients, and post. */
export const SLACK_ALLOWED_TOOLS = [SEARCH_CHANNELS, SEARCH_USERS, SEND_TOOL];

const RESULTS_SCHEMA = {
  type: 'object',
  required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        required: ['to', 'sent'],
        properties: { to: { type: 'string' }, sent: { type: 'boolean' }, problem: { type: 'string' } },
      },
    },
  },
};

const NAME_KEYS = ['name', 'display_name', 'real_name'];
const fold = (name: string): string => name.trim().replace(/^[#@]/, '').toLowerCase();

const namesOf = (v: unknown): string[] =>
  v && typeof v === 'object' ? NAME_KEYS.flatMap((k) => Object.entries(v).flatMap(([key, name]) => (key === k && typeof name === 'string' ? [name] : []))) : [];

/** The entries of the connector's markdown: blocks split by `---`, each with a `Name:` line and an id from `User ID:` or the `/archives/<id>` permalink; archived channels are left out. */
function* markdownEntries(text: string): Generator<{ id: string; names: string[] }> {
  for (const block of text.split(/^---$/m)) {
    const name = block.match(/^Name:[ \t]*(.+)$/m)?.[1];
    const id = block.match(/^User ID:[ \t]*(\S+)/m)?.[1] ?? block.match(/\/archives\/([A-Za-z0-9]+)/)?.[1];
    if (name && id && !/^Is Archived:[ \t]*true/im.test(block)) yield { id, names: [name] };
  }
}

/** Every entry inside a tool result, with the names it carries: objects with a string `id`, and the connector's markdown. */
function* slackEntries(value: unknown): Generator<{ id: string; names: string[] }> {
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) {
      yield* markdownEntries(text);
      return;
    }
    try {
      yield* slackEntries(JSON.parse(text));
    } catch {
      return;
    }
  } else if (Array.isArray(value)) {
    for (const v of value) yield* slackEntries(v);
  } else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.id === 'string') yield { id: o.id, names: [...namesOf(o), ...namesOf(o.profile)] };
    for (const v of Object.values(o)) yield* slackEntries(v);
  }
}

/** The recipient names a search of this kind may resolve, by recipient label: a channel's name; a person's name. */
const namesWanted = (rest: AskRecipient[], kind: 'channel' | 'dm'): Map<string, string> =>
  new Map(
    rest.flatMap((r) => {
      const names = 'channel' in r ? (kind === 'channel' ? [r.channel] : []) : kind === 'dm' ? [r.name] : [];
      return names.map((n) => [fold(n), askLabel(r)] as const).filter(([n]) => n);
    }),
  );

/** The result for every recipient when agents are switched off: nothing starts, nothing is sent. */
export const agentsDisabledSender = async (rest: AskRecipient[], _text: string): Promise<AskResult[]> =>
  rest.map((r) => ({ to: askLabel(r), sent: false, problem: AGENTS_DISABLED }));

/**
 * The prompt and options for one agent turn that posts `text` to `rest` and nothing else. `sentTo` holds the labels of the recipients a send was let through for.
 * The hooks enforce what the prompt asks: only the Slack tools; a send carries exactly `text`, no `thread_ts` or `reply_broadcast`,
 * and goes to an id that a search returned for an entry whose name exactly matches a recipient, once per recipient.
 */
export function askViaAgentRequest(
  rest: AskRecipient[],
  text: string,
  cwd: string,
): { prompt: string; options: Options; sentTo: ReadonlySet<string> } {
  const prompt = `Post the message below on Slack once to each recipient, with slack_send_message. Send it EXACTLY as written, character for character: no rewording, no translation, nothing added. Post nothing else, to nobody else.
A #channel: find its id with slack_search_channels by that exact name. An @login is a GitHub login with the person's name in parentheses: find the person with slack_search_users by that exact name and send the message to them as a DM. Send as a new message, never in a thread.
Recipients:
${rest.map((r) => `- ${askLabel(r)}${'dm' in r ? ` (${r.name})` : ''}`).join('\n')}

Message:
-----
${text}
-----
Return one result per recipient: \`to\` exactly as listed, without the parentheses, \`sent\`, and \`problem\` when it was not sent.`;
  const allowed = new Map<string, string>();
  const sentTo = new Set<string>();
  const record: HookCallback = async (input) => {
    const call = input as { tool_name: string; tool_response?: unknown };
    const kind = call.tool_name === SEARCH_CHANNELS ? 'channel' : call.tool_name === SEARCH_USERS ? 'dm' : null;
    if (!kind) return {};
    const wanted = namesWanted(rest, kind);
    for (const entry of slackEntries(call.tool_response)) {
      const label = entry.names.map((n) => wanted.get(fold(n))).find((l) => l !== undefined);
      if (label) allowed.set(entry.id, label);
    }
    return {};
  };
  const guard: HookCallback = async (input) => {
    const call = input as { tool_name: string; tool_input?: { message?: unknown; channel_id?: unknown } };
    const deny = (reason: string) => ({
      hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: reason },
    });
    if (call.tool_name !== 'ToolSearch' && call.tool_name !== STRUCTURED_OUTPUT && !SLACK_ALLOWED_TOOLS.includes(call.tool_name)) return deny('tool not allowed');
    if (call.tool_name === SEND_TOOL) {
      if (!call.tool_input || call.tool_input.message !== text) return deny('the message must be sent exactly as given');
      if (Object.hasOwn(call.tool_input, 'thread_ts') || Object.hasOwn(call.tool_input, 'reply_broadcast')) return deny('send as a new message, not in a thread');
      const id = call.tool_input.channel_id;
      const label = typeof id === 'string' ? allowed.get(id) : undefined;
      if (!label) return deny('send only to a recipient found by a search');
      if (sentTo.has(label)) return deny('one send per recipient');
      sentTo.add(label);
    }
    return {};
  };
  return {
    prompt,
    sentTo,
    options: {
      cwd,
      model: 'sonnet',
      persistSession: false,
      settingSources: ['user', 'project', 'local'],
      tools: ['ToolSearch'],
      allowedTools: [...SLACK_ALLOWED_TOOLS, 'ToolSearch', STRUCTURED_OUTPUT],
      permissionMode: 'dontAsk',
      maxTurns: MAX_TURNS,
      abortController: new AbortController(),
      hooks: { PreToolUse: [{ hooks: [guard] }], PostToolUse: [{ hooks: [record] }] },
      outputFormat: { type: 'json_schema', schema: RESULTS_SCHEMA },
    },
  };
}

type QueryFn = (params: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

/** Sends through the claude.ai Slack connector in one agent turn. */
export function createAgentSender(cwd: string, queryFn: QueryFn = sdkQuery): (rest: AskRecipient[], text: string) => Promise<AskResult[]> {
  return async (rest, text) => {
    const { prompt, options, sentTo } = askViaAgentRequest(rest, text, cwd);
    const fail = (problem: string): AskResult[] => rest.map((r) => ({ to: askLabel(r), sent: false, problem }));
    let listed = false;
    let answer: unknown;
    const turn = (async () => {
      for await (const m of queryFn({ prompt, options })) {
        if (m.type === 'system' && m.subtype === 'init') listed = m.mcp_servers.some((s) => s.name === SLACK_SERVER);
        if (m.type === 'result' && m.subtype === 'success') answer = m.structured_output;
      }
    })();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        options.abortController?.abort();
        resolve('timeout');
      }, AGENT_TIMEOUT_MS);
    });
    try {
      if ((await Promise.race([turn.then(() => 'done' as const), timeout])) === 'timeout') {
        turn.catch(() => undefined);
        return fail(sentTo.size > 0 ? TIMED_OUT_AFTER_SEND : TIMED_OUT);
      }
    } finally {
      clearTimeout(timer);
    }
    const got = (answer as { results?: { to?: unknown; sent?: unknown; problem?: unknown }[] } | undefined)?.results ?? [];
    if (!got.length && sentTo.size === 0 && !listed) return fail(NO_SLACK_CONNECTOR);
    return rest.map((r) => {
      const hit = got.find((x) => String(x.to).trim().toLowerCase() === askLabel(r).toLowerCase());
      if (!hit && sentTo.has(askLabel(r))) return { to: askLabel(r), sent: false, problem: UNCONFIRMED };
      const sent = hit?.sent === true;
      return { to: askLabel(r), sent, problem: sent ? null : typeof hit?.problem === 'string' && hit.problem ? hit.problem : NOT_SENT };
    });
  };
}

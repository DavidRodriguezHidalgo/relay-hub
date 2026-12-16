import { query as sdkQuery, type HookCallback, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AskRecipient, AskResult } from '@relay/shared';
import { askLabel } from './slack-sender';

export const NO_SLACK_CONNECTOR = 'sin conector de Slack en Claude';
const TIMED_OUT = 'el agente tardó demasiado';
const TIMED_OUT_AFTER_SEND = 'el agente tardó demasiado; puede que se enviara a alguno, revisa Slack antes de repetir';
const NOT_SENT = 'el agente no lo envió';
export const AGENT_TIMEOUT_MS = 120_000;
const MAX_TURNS = 15;
const SEND_TOOL = 'mcp__claude_ai_Slack__slack_send_message';
const SLACK_SERVER = 'claude_ai_Slack';

/** The only tools the sending agent may use: find the recipients, and post. */
export const SLACK_ALLOWED_TOOLS = [
  'mcp__claude_ai_Slack__slack_search_channels',
  'mcp__claude_ai_Slack__slack_search_users',
  'mcp__claude_ai_Slack__slack_send_message',
];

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

/** The prompt and options for one agent turn that posts `text` to `rest` and nothing else. `sends` counts the posts let through. */
export function askViaAgentRequest(
  rest: AskRecipient[],
  text: string,
  cwd: string,
): { prompt: string; options: Options; sends: () => number } {
  const prompt = `Post the message below on Slack once to each recipient, with slack_send_message. Send it EXACTLY as written, character for character: no rewording, no translation, nothing added. Post nothing else, to nobody else.
A #channel: find its id with slack_search_channels by that exact name. An @login is a GitHub login: find the person with slack_search_users and send the message to them as a DM.
Recipients:
${rest.map((r) => `- ${askLabel(r)}`).join('\n')}

Message:
-----
${text}
-----
Return one result per recipient: \`to\` exactly as listed, \`sent\`, and \`problem\` when it was not sent.`;
  // Search results are third-party text: the limits hold here, not only in the prompt.
  let sends = 0;
  const guard: HookCallback = async (input) => {
    const call = input as { tool_name: string; tool_input?: { message?: unknown } };
    const deny = (reason: string) => ({
      hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: reason },
    });
    if (call.tool_name !== 'ToolSearch' && !SLACK_ALLOWED_TOOLS.includes(call.tool_name)) return deny('tool not allowed');
    if (call.tool_name === SEND_TOOL) {
      if (call.tool_input?.message !== text) return deny('the message must be sent exactly as given');
      if (sends >= rest.length) return deny('one send per recipient');
      sends++;
    }
    return {};
  };
  return {
    prompt,
    sends: () => sends,
    options: {
      cwd,
      model: 'sonnet',
      persistSession: false,
      settingSources: ['user', 'project', 'local'],
      tools: ['ToolSearch'],
      allowedTools: [...SLACK_ALLOWED_TOOLS, 'ToolSearch'],
      permissionMode: 'dontAsk',
      maxTurns: MAX_TURNS,
      abortController: new AbortController(),
      hooks: { PreToolUse: [{ hooks: [guard] }] },
      outputFormat: { type: 'json_schema', schema: RESULTS_SCHEMA },
    },
  };
}

type QueryFn = (params: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

/** Sends through the claude.ai Slack connector in one agent turn. */
export function createAgentSender(cwd: string, queryFn: QueryFn = sdkQuery): (rest: AskRecipient[], text: string) => Promise<AskResult[]> {
  return async (rest, text) => {
    const { prompt, options, sends } = askViaAgentRequest(rest, text, cwd);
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
        return fail(sends() > 0 ? TIMED_OUT_AFTER_SEND : TIMED_OUT);
      }
    } finally {
      clearTimeout(timer);
    }
    const got = (answer as { results?: { to?: unknown; sent?: unknown; problem?: unknown }[] } | undefined)?.results ?? [];
    if (!got.length && sends() === 0 && !listed) return fail(NO_SLACK_CONNECTOR);
    return rest.map((r) => {
      const hit = got.find((x) => String(x.to).trim().toLowerCase() === askLabel(r).toLowerCase());
      const sent = hit?.sent === true;
      return { to: askLabel(r), sent, problem: sent ? null : typeof hit?.problem === 'string' && hit.problem ? hit.problem : NOT_SENT };
    });
  };
}

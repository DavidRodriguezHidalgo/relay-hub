import { query as sdkQuery, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AskRecipient, AskResult } from '@relay/shared';
import { askLabel } from './slack-sender';

export const NO_SLACK_CONNECTOR = 'sin conector de Slack en Claude';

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

/** The prompt and options for one agent turn that posts `text` to `rest` and nothing else. */
export function askViaAgentRequest(rest: AskRecipient[], text: string, cwd: string): { prompt: string; options: Options } {
  const prompt = `Post the message below on Slack once to each recipient, with slack_send_message. Send it EXACTLY as written, character for character: no rewording, no translation, nothing added. Post nothing else, to nobody else.
A #channel: find its id with slack_search_channels by that exact name. An @login is a GitHub login: find the person with slack_search_users and send the message to them as a DM.
Recipients:
${rest.map((r) => `- ${askLabel(r)}`).join('\n')}

Message:
-----
${text}
-----
Return one result per recipient: \`to\` exactly as listed, \`sent\`, and \`problem\` when it was not sent.`;
  return {
    prompt,
    options: {
      cwd,
      model: 'sonnet',
      persistSession: false,
      settingSources: ['user', 'project', 'local'],
      tools: [],
      allowedTools: SLACK_ALLOWED_TOOLS,
      permissionMode: 'dontAsk',
      outputFormat: { type: 'json_schema', schema: RESULTS_SCHEMA },
    },
  };
}

type QueryFn = (params: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

const isSlack = (s: { name: string; status: string }) => /slack/i.test(s.name) && s.status === 'connected';

/** Sends through the claude.ai Slack connector in one agent turn. */
export function createAgentSender(cwd: string, queryFn: QueryFn = sdkQuery): (rest: AskRecipient[], text: string) => Promise<AskResult[]> {
  return async (rest, text) => {
    const { prompt, options } = askViaAgentRequest(rest, text, cwd);
    let connected = false;
    let answer: unknown;
    for await (const m of queryFn({ prompt, options })) {
      if (m.type === 'system' && m.subtype === 'init') connected = m.mcp_servers.some(isSlack);
      if (m.type === 'result' && m.subtype === 'success') answer = m.structured_output;
    }
    if (!connected) return rest.map((r) => ({ to: askLabel(r), sent: false, problem: NO_SLACK_CONNECTOR }));
    const got = (answer as { results?: { to?: unknown; sent?: unknown; problem?: unknown }[] } | undefined)?.results ?? [];
    return rest.map((r) => {
      const hit = got.find((x) => String(x.to).trim().toLowerCase() === askLabel(r).toLowerCase());
      const sent = hit?.sent === true;
      return { to: askLabel(r), sent, problem: sent ? null : typeof hit?.problem === 'string' && hit.problem ? hit.problem : 'el agente no lo envió' };
    });
  };
}

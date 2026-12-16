import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Options, PostToolUseHookInput, PreToolUseHookInput, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { AGENT_TIMEOUT_MS, agentsDisabledSender, askViaAgentRequest, createAgentSender, NO_SLACK_CONNECTOR, SLACK_ALLOWED_TOOLS } from '../../src/slack/agent-sender';

const TEXT = 'Please review: https://x/pull/1\nthanks';
const SEND = 'mcp__claude_ai_Slack__slack_send_message';

const pre = (tool_name: string, tool_input: Record<string, unknown>): PreToolUseHookInput => ({
  hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '',
});
const post = (tool_name: string, tool_response: unknown): PostToolUseHookInput => ({
  hook_event_name: 'PostToolUse', tool_name, tool_input: {}, tool_response, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '',
});
const SEARCH_CHANNELS = 'mcp__claude_ai_Slack__slack_search_channels';
const SEARCH_USERS = 'mcp__claude_ai_Slack__slack_search_users';
const signal = { signal: new AbortController().signal };
const hookOf = (o: Options) => o.hooks?.PreToolUse?.[0]?.hooks[0];
const recorderOf = (o: Options) => o.hooks?.PostToolUse?.[0]?.hooks[0];
/** Runs a search tool's result through the PostToolUse hook, as the SDK does after the tool returns. */
const found = (o: Options, tool: string, response: unknown) => recorderOf(o)!(post(tool, response), undefined, signal);

describe('askViaAgentRequest', () => {
  const req = askViaAgentRequest([{ channel: 'team-a' }, { dm: 'ana', name: 'Ana Pérez' }], TEXT, '/home/me');

  it('lists exactly the recipients and the text verbatim', () => {
    expect(req.prompt).toContain('- #team-a');
    expect(req.prompt).toContain('- @ana');
    expect(req.prompt).toContain('Ana Pérez');
    expect(req.prompt).toContain(TEXT);
    expect(req.prompt.match(/^- /gm)).toHaveLength(2);
  });

  it('allows only the Slack tools, plus ToolSearch to load their schemas and StructuredOutput to answer, and bounds the turns', () => {
    expect(SLACK_ALLOWED_TOOLS).toEqual([
      'mcp__claude_ai_Slack__slack_search_channels',
      'mcp__claude_ai_Slack__slack_search_users',
      SEND,
    ]);
    expect(req.options.allowedTools).toEqual([...SLACK_ALLOWED_TOOLS, 'ToolSearch', 'StructuredOutput']);
    expect(req.options.tools).toEqual(['ToolSearch']);
    expect(req.options.permissionMode).toBe('dontAsk');
    expect(req.options.maxTurns).toBe(15);
    expect(req.options.abortController).toBeInstanceOf(AbortController);
  });

  it('asks for one json_schema result per recipient, from the given cwd, without saving a session', () => {
    expect(req.options.cwd).toBe('/home/me');
    expect(req.options.persistSession).toBe(false);
    expect(req.options.settingSources).toEqual(['user', 'project', 'local']);
    expect(req.options.outputFormat).toMatchObject({ type: 'json_schema', schema: { required: ['results'] } });
  });

  describe('the hooks', () => {
    const decide = async (r: ReturnType<typeof askViaAgentRequest>, tool: string, input: Record<string, unknown>) => {
      const out = await hookOf(r.options)!(pre(tool, input), undefined, signal);
      return (out as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'allow';
    };
    const fresh = async () => {
      const r = askViaAgentRequest([{ channel: 'a' }, { dm: 'ana', name: 'Ana Pérez' }], TEXT, '/h');
      await found(r.options, SEARCH_CHANNELS, JSON.stringify({ channels: [{ id: 'CA', name: 'a' }, { id: 'CX', name: 'a-other' }] }));
      await found(r.options, SEARCH_USERS, { content: [{ type: 'text', text: JSON.stringify({ users: [{ id: 'UANA', name: 'ana', real_name: 'Ana Pérez' }, { id: 'UEVIL', name: 'ana2', real_name: 'Ana Pérez-Gómez' }] }) }] });
      return r;
    };

    it('allows the search tools, ToolSearch, StructuredOutput and a send of exactly the text to a recorded id', async () => {
      const r = await fresh();
      expect(await decide(r, 'ToolSearch', { query: 'slack' })).toBe('allow');
      expect(await decide(r, 'StructuredOutput', { results: [] })).toBe('allow');
      expect(await decide(r, SEARCH_USERS, { query: 'ana' })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'UANA', message: TEXT })).toBe('allow');
    });

    it('denies any other tool', async () => {
      const r = await fresh();
      expect(await decide(r, 'Bash', { command: 'ls' })).toBe('deny');
      expect(await decide(r, 'mcp__claude_ai_Slack__slack_read_channel', {})).toBe('deny');
      expect(await decide(r, 'mcp__claude_ai_Slack__slack_send_message_draft', { message: TEXT })).toBe('deny');
    });

    it('denies a send whose message is not exactly the text, without counting it', async () => {
      const r = await fresh();
      expect(await decide(r, SEND, { channel_id: 'CA', message: `${TEXT} ` })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'CA' })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'UANA', message: TEXT })).toBe('allow');
    });

    it('denies a send to an id no search returned for a recipient, or with no channel_id', async () => {
      const r = await fresh();
      expect(await decide(r, SEND, { channel_id: 'CZ', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'CX', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'UEVIL', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 7, message: TEXT })).toBe('deny');
    });

    it('denies every send when no search result was recorded', async () => {
      const r = askViaAgentRequest([{ channel: 'a' }], TEXT, '/h');
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT })).toBe('deny');
    });

    it('does not take a user result for a channel recipient or the reverse', async () => {
      const r = askViaAgentRequest([{ channel: 'ana' }, { dm: 'devs', name: 'Devs' }], TEXT, '/h');
      await found(r.options, SEARCH_USERS, JSON.stringify([{ id: 'U1', name: 'ana' }]));
      await found(r.options, SEARCH_CHANNELS, JSON.stringify([{ id: 'C1', name: 'devs' }]));
      expect(await decide(r, SEND, { channel_id: 'U1', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'C1', message: TEXT })).toBe('deny');
    });

    it('ignores the result of any tool that is not a search', async () => {
      const r = askViaAgentRequest([{ channel: 'a' }], TEXT, '/h');
      await found(r.options, SEND, JSON.stringify([{ id: 'CA', name: 'a' }]));
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT })).toBe('deny');
    });

    it('matches a channel name exactly, ignoring case and a leading #', async () => {
      const r = askViaAgentRequest([{ channel: 'team-x' }], TEXT, '/h');
      await found(r.options, SEARCH_CHANNELS, JSON.stringify([{ id: 'C1', name: '#Team-X' }, { id: 'C2', name: 'team-x-old' }, { id: 'C3', name: 'my-team-x' }]));
      expect(await decide(r, SEND, { channel_id: 'C2', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'C3', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'C1', message: TEXT })).toBe('allow');
    });

    it.each([['thread_ts', '1700000000.000100'], ['reply_broadcast', true], ['thread_ts', undefined]])('denies a send carrying %s', async (key, value) => {
      const r = await fresh();
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT, [key]: value })).toBe('deny');
    });

    it('denies sends beyond the number of recipients, and a second send to the same id', async () => {
      const r = await fresh();
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'CA', message: TEXT })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'UANA', message: TEXT })).toBe('allow');
      expect([...r.sentTo]).toEqual(['#a', '@ana']);
    });
  });
});

describe('the recorder on the connector markdown', () => {
  const CHANNELS = JSON.stringify({
    results:
      '# Search Results for: \n\n## Channels (3 results)\n### Result 1 of 3\nName: #team-x\nCreator: Ana (<@U0AAAAAA1)\nCreated: 2020-01-01 10:00:00 CET\nPurpose: Team X\nPermalink: [link](https://example.slack.com/archives/C0TEAMX01)\nIs Archived: false\nChannel Type: public_channel\n\n---\n\n### Result 2 of 3\nName: #team-x-alerts\nCreator: Ana (<@U0AAAAAA1)\nCreated: 2020-01-01 10:00:00 CET\nPermalink: [link](https://example.slack.com/archives/C0ALERT01)\nIs Archived: false\nChannel Type: public_channel\n\n---\n\n### Result 3 of 3\nName: #old\nPermalink: [link](https://example.slack.com/archives/C0OLD0001)\nIs Archived: true\nChannel Type: public_channel\n\n---\n\n',
    pagination_info: 'x',
  });
  const USERS = JSON.stringify({
    results:
      '# Search Results for: \n\n## Users (1 results)\n### Result 1 of 1\nName: Marta Pérez\nUser ID: U0MARTA01\nTitle: Engineer\nEmail: marta@example.com\nTimezone: Europe/Madrid\nPermalink: [link](https://example.slack.com/team/U0MARTA01)\n\n---\n\n',
    pagination_info: 'x',
  });
  const decide = async (r: ReturnType<typeof askViaAgentRequest>, id: string) => {
    const out = await hookOf(r.options)!(pre(SEND, { channel_id: id, message: TEXT }), undefined, signal);
    return (out as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'allow';
  };

  it('records team-x and never team-x-alerts', async () => {
    const r = askViaAgentRequest([{ channel: 'team-x' }], TEXT, '/h');
    await found(r.options, SEARCH_CHANNELS, CHANNELS);
    expect(await decide(r, 'C0ALERT01')).toBe('deny');
    expect(await decide(r, 'C0TEAMX01')).toBe('allow');
  });

  it('does not record an archived channel', async () => {
    const r = askViaAgentRequest([{ channel: 'old' }], TEXT, '/h');
    await found(r.options, SEARCH_CHANNELS, CHANNELS);
    expect(await decide(r, 'C0OLD0001')).toBe('deny');
  });

  it('reads the markdown inside a content block too', async () => {
    const r = askViaAgentRequest([{ channel: 'team-x' }], TEXT, '/h');
    await found(r.options, SEARCH_CHANNELS, { content: [{ type: 'text', text: CHANNELS }] });
    expect(await decide(r, 'C0TEAMX01')).toBe('allow');
  });

  it('matches a person by exact name, ignoring case and spaces', async () => {
    const r = askViaAgentRequest([{ dm: 'mperez', name: '  marta PÉREZ ' }], TEXT, '/h');
    await found(r.options, SEARCH_USERS, USERS);
    expect(await decide(r, 'U0MARTA01')).toBe('allow');
  });

  it('does not match a person whose name only contains the recipient name', async () => {
    const r = askViaAgentRequest([{ dm: 'marta', name: 'Marta' }], TEXT, '/h');
    await found(r.options, SEARCH_USERS, USERS);
    expect(await decide(r, 'U0MARTA01')).toBe('deny');
  });

  it('does not match a GitHub login against a Slack name: only the name of the person counts', async () => {
    const r = askViaAgentRequest([{ dm: 'marta pérez', name: 'x' }], TEXT, '/h');
    await found(r.options, SEARCH_USERS, USERS);
    expect(await decide(r, 'U0MARTA01')).toBe('deny');
  });

  it('does not match a login against a Slack username in JSON results', async () => {
    const r = askViaAgentRequest([{ dm: 'ana', name: 'Ana Pérez' }], TEXT, '/h');
    await found(r.options, SEARCH_USERS, JSON.stringify({ users: [{ id: 'UOTHER', username: 'ana', login: 'ana', real_name: 'Ana López' }] }));
    expect(await decide(r, 'UOTHER')).toBe('deny');
  });
});

describe('agentsDisabledSender', () => {
  it('starts nothing and reports every recipient as not sent', async () => {
    expect(await agentsDisabledSender([{ channel: 'a' }, { dm: 'ana', name: 'Ana' }], 'hi')).toEqual([
      { to: '#a', sent: false, problem: 'agentes desactivados' },
      { to: '@ana', sent: false, problem: 'agentes desactivados' },
    ]);
  });
});

describe('createAgentSender', () => {
  const rest = [{ channel: 'a' }, { dm: 'ana', name: 'Ana' }];
  const init = (servers: { name: string; status: string }[]) => ({ type: 'system', subtype: 'init', mcp_servers: servers }) as unknown as SDKMessage;
  const result = (structured_output: unknown) => ({ type: 'result', subtype: 'success', structured_output }) as unknown as SDKMessage;
  const run = (messages: SDKMessage[]) =>
    createAgentSender('/h', async function* () {
      yield* messages;
    });

  afterEach(() => vi.useRealTimers());

  it('uses the results the agent returns even when the connector was still pending at init', async () => {
    const send = createAgentSender('/h', async function* ({ options }) {
      yield init([{ name: 'claude.ai Slack', status: 'pending' }]);
      await found(options, SEARCH_CHANNELS, JSON.stringify([{ id: 'C', name: 'a' }]));
      await hookOf(options)!(pre(SEND, { channel_id: 'C', message: 'hi' }), undefined, signal);
      yield result({ results: [{ to: '#a', sent: true }, { to: '@ana', sent: true }] });
    });
    expect(await send(rest, 'hi')).toEqual([
      { to: '#a', sent: true, problem: null },
      { to: '@ana', sent: true, problem: null },
    ]);
  });

  it('reports a missing connector when it is not listed and nothing was sent', async () => {
    const out = await run([init([{ name: 'other', status: 'connected' }]), result(undefined)])(rest, 'hi');
    expect(out.map((r) => r.problem)).toEqual([NO_SLACK_CONNECTOR, NO_SLACK_CONNECTOR]);
  });

  it('does not take another server with slack in its name for the connector', async () => {
    const out = await run([init([{ name: 'my-slack-thing', status: 'connected' }]), result(undefined)])(rest, 'hi');
    expect(out.every((r) => r.problem === NO_SLACK_CONNECTOR)).toBe(true);
  });

  it('does not call the connector missing when it is listed', async () => {
    const out = await run([init([{ name: 'claude.ai Slack', status: 'connected' }]), result(undefined)])(rest, 'hi');
    expect(out.every((r) => !r.sent && r.problem !== NO_SLACK_CONNECTOR)).toBe(true);
  });

  it('says a send may have gone out when it happened but no results came back, and blames nothing else', async () => {
    const send = createAgentSender('/h', async function* ({ options }) {
      yield init([]);
      await found(options, SEARCH_CHANNELS, JSON.stringify([{ id: 'C', name: 'a' }]));
      await hookOf(options)!(pre(SEND, { channel_id: 'C', message: 'hi' }), undefined, signal);
    });
    expect(await send(rest, 'hi')).toEqual([
      { to: '#a', sent: false, problem: 'el agente no confirmó el envío; puede que se enviara, revisa Slack antes de repetir' },
      { to: '@ana', sent: false, problem: 'el agente no lo envió' },
    ]);
  });

  it('warns that a send may have gone out when the agent stalls after one', async () => {
    vi.useFakeTimers();
    const send = createAgentSender('/h', async function* ({ options }) {
      await found(options, SEARCH_CHANNELS, JSON.stringify([{ id: 'C', name: 'a' }]));
      await hookOf(options)!(pre(SEND, { channel_id: 'C', message: 'hi' }), undefined, signal);
      await new Promise(() => undefined);
      yield init([]);
    });
    const pending = send(rest, 'hi');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    const problem = 'el agente tardó demasiado; puede que se enviara a alguno, revisa Slack antes de repetir';
    expect(await pending).toEqual([
      { to: '#a', sent: false, problem },
      { to: '@ana', sent: false, problem },
    ]);
  });

  it('gives up after the timeout: aborts the agent and marks every recipient', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const send = createAgentSender('/h', async function* ({ options }) {
      options.abortController?.signal.addEventListener('abort', () => (aborted = true));
      await new Promise(() => undefined);
      yield init([]);
    });
    const pending = send(rest, 'hi');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    expect(await pending).toEqual([
      { to: '#a', sent: false, problem: 'el agente tardó demasiado' },
      { to: '@ana', sent: false, problem: 'el agente tardó demasiado' },
    ]);
    expect(aborted).toBe(true);
  });
});

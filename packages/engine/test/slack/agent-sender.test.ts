import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Options, PreToolUseHookInput, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { AGENT_TIMEOUT_MS, askViaAgentRequest, createAgentSender, NO_SLACK_CONNECTOR, SLACK_ALLOWED_TOOLS } from '../../src/slack/agent-sender';

const TEXT = 'Please review: https://x/pull/1\nthanks';
const SEND = 'mcp__claude_ai_Slack__slack_send_message';

const pre = (tool_name: string, tool_input: Record<string, unknown>): PreToolUseHookInput => ({
  hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't', session_id: 's', transcript_path: '', cwd: '',
});
const signal = { signal: new AbortController().signal };
const hookOf = (o: Options) => o.hooks?.PreToolUse?.[0]?.hooks[0];

describe('askViaAgentRequest', () => {
  const req = askViaAgentRequest([{ channel: 'team-a' }, { dm: 'ana' }], TEXT, '/home/me');

  it('lists exactly the recipients and the text verbatim', () => {
    expect(req.prompt).toContain('- #team-a');
    expect(req.prompt).toContain('- @ana');
    expect(req.prompt).toContain(TEXT);
    expect(req.prompt.match(/^- /gm)).toHaveLength(2);
  });

  it('allows only the Slack tools, plus ToolSearch to load their schemas, and bounds the turns', () => {
    expect(SLACK_ALLOWED_TOOLS).toEqual([
      'mcp__claude_ai_Slack__slack_search_channels',
      'mcp__claude_ai_Slack__slack_search_users',
      SEND,
    ]);
    expect(req.options.allowedTools).toEqual([...SLACK_ALLOWED_TOOLS, 'ToolSearch']);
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

  describe('the PreToolUse hook', () => {
    const decide = async (r: ReturnType<typeof askViaAgentRequest>, tool: string, input: Record<string, unknown>) => {
      const out = await hookOf(r.options)!(pre(tool, input), undefined, signal);
      return (out as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'allow';
    };
    const fresh = () => askViaAgentRequest([{ channel: 'a' }, { channel: 'b' }], TEXT, '/h');

    it('allows the search tools, ToolSearch and a send of exactly the text', async () => {
      const r = fresh();
      expect(await decide(r, 'ToolSearch', { query: 'slack' })).toBe('allow');
      expect(await decide(r, 'mcp__claude_ai_Slack__slack_search_users', { query: 'ana' })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'C1', message: TEXT })).toBe('allow');
    });

    it('denies any other tool', async () => {
      const r = fresh();
      expect(await decide(r, 'Bash', { command: 'ls' })).toBe('deny');
      expect(await decide(r, 'mcp__claude_ai_Slack__slack_read_channel', {})).toBe('deny');
      expect(await decide(r, 'mcp__claude_ai_Slack__slack_send_message_draft', { message: TEXT })).toBe('deny');
    });

    it('denies a send whose message is not exactly the text, without counting it', async () => {
      const r = fresh();
      expect(await decide(r, SEND, { channel_id: 'C1', message: `${TEXT} ` })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'C1' })).toBe('deny');
      expect(await decide(r, SEND, { channel_id: 'C1', message: TEXT })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'C2', message: TEXT })).toBe('allow');
    });

    it('denies sends beyond the number of recipients', async () => {
      const r = fresh();
      expect(await decide(r, SEND, { channel_id: 'C1', message: TEXT })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'C2', message: TEXT })).toBe('allow');
      expect(await decide(r, SEND, { channel_id: 'C3', message: TEXT })).toBe('deny');
    });
  });
});

describe('createAgentSender', () => {
  const rest = [{ channel: 'a' }, { dm: 'ana' }];
  const init = (servers: { name: string; status: string }[]) => ({ type: 'system', subtype: 'init', mcp_servers: servers }) as unknown as SDKMessage;
  const result = (structured_output: unknown) => ({ type: 'result', subtype: 'success', structured_output }) as unknown as SDKMessage;
  const run = (messages: SDKMessage[]) =>
    createAgentSender('/h', async function* () {
      yield* messages;
    });

  afterEach(() => vi.useRealTimers());

  it('uses the results the agent returns even when the connector was still pending at init', async () => {
    const send = createAgentSender('/h', async function* ({ options }) {
      yield init([{ name: 'claude_ai_Slack', status: 'pending' }]);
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
    const out = await run([init([{ name: 'claude_ai_Slack', status: 'connected' }]), result(undefined)])(rest, 'hi');
    expect(out.every((r) => !r.sent && r.problem !== NO_SLACK_CONNECTOR)).toBe(true);
  });

  it('does not blame the connector when a send happened but no results came back', async () => {
    const send = createAgentSender('/h', async function* ({ options }) {
      yield init([]);
      await hookOf(options)!(pre(SEND, { channel_id: 'C', message: 'hi' }), undefined, signal);
    });
    expect((await send(rest, 'hi')).every((r) => r.problem !== NO_SLACK_CONNECTOR)).toBe(true);
  });

  it('warns that a send may have gone out when the agent stalls after one', async () => {
    vi.useFakeTimers();
    const send = createAgentSender('/h', async function* ({ options }) {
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

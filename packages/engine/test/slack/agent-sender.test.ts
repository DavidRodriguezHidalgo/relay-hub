import { describe, expect, it } from 'vitest';
import { askViaAgentRequest, SLACK_ALLOWED_TOOLS, NO_SLACK_CONNECTOR } from '../../src/slack/agent-sender';

describe('askViaAgentRequest', () => {
  const req = askViaAgentRequest([{ channel: 'team-a' }, { dm: 'ana' }], 'Please review: https://x/pull/1\nthanks', '/home/me');

  it('lists exactly the recipients and the text verbatim', () => {
    expect(req.prompt).toContain('- #team-a');
    expect(req.prompt).toContain('- @ana');
    expect(req.prompt).toContain('Please review: https://x/pull/1\nthanks');
    expect(req.prompt.match(/^- /gm)).toHaveLength(2);
  });

  it('allows only the Slack search tools and slack_send_message, and no built-in tool', () => {
    expect(SLACK_ALLOWED_TOOLS).toEqual([
      'mcp__claude_ai_Slack__slack_search_channels',
      'mcp__claude_ai_Slack__slack_search_users',
      'mcp__claude_ai_Slack__slack_send_message',
    ]);
    expect(req.options.allowedTools).toEqual(SLACK_ALLOWED_TOOLS);
    expect(req.options.tools).toEqual([]);
    expect(req.options.permissionMode).toBe('dontAsk');
  });

  it('asks for one json_schema result per recipient, from the given cwd, without saving a session', () => {
    expect(req.options.cwd).toBe('/home/me');
    expect(req.options.persistSession).toBe(false);
    expect(req.options.settingSources).toEqual(['user', 'project', 'local']);
    expect(req.options.outputFormat).toMatchObject({ type: 'json_schema', schema: { required: ['results'] } });
  });

  it('has the message for a missing connector', () => {
    expect(NO_SLACK_CONNECTOR).toBe('sin conector de Slack en Claude');
  });
});

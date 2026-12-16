import { describe, expect, it, vi } from 'vitest';
import type { AskRecipient, AskResult } from '@relay/shared';
import { sendAsk, type SendDeps } from '../../src/slack/slack-sender';

const TOKEN = 'xoxp-secret-token-123';
const ok = (body: object) => new Response(JSON.stringify(body), { status: 200 });

const label = (r: AskRecipient) => ('channel' in r ? `#${r.channel}` : `@${r.dm}`);

function deps(over: { readToken?: SendDeps['readToken']; fetch?: typeof fetch; viaAgent?: SendDeps['viaAgent'] } = {}) {
  return {
    readToken: over.readToken ?? (async () => TOKEN),
    fetch: vi.fn<typeof fetch>(over.fetch ?? (async () => ok({ ok: true }))),
    ids: new Map([['team-a', 'CA'], ['team-b', 'CB']]),
    viaAgent: vi.fn<SendDeps['viaAgent']>(
      over.viaAgent ?? (async (rest) => rest.map((r): AskResult => ({ to: label(r), sent: true, problem: null }))),
    ),
  };
}

describe('sendAsk', () => {
  it('posts a channel with an id directly, as the token holder, and skips the agent', async () => {
    const d = deps();
    const out = await sendAsk([{ channel: 'team-a' }], 'hi', d);
    expect(out).toEqual([{ to: '#team-a', sent: true, problem: null }]);
    const [url, init] = d.fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://slack.com/api/chat.postMessage');
    expect(JSON.parse(String(init?.body))).toEqual({ channel: 'CA', text: 'hi' });
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(d.viaAgent).not.toHaveBeenCalled();
  });

  it('sends only the failed direct to the agent, and lists every recipient once in input order', async () => {
    const d = deps({
      fetch: async (_url, init) => ok(JSON.parse(String(init?.body)).channel === 'CA' ? { ok: false, error: 'not_in_channel' } : { ok: true }),
    });
    const out = await sendAsk([{ channel: 'team-a' }, { channel: 'team-b' }, { dm: 'ana', name: 'Ana' }], 'hi', d);
    expect(d.viaAgent).toHaveBeenCalledTimes(1);
    expect(d.viaAgent.mock.calls[0]?.[0]).toEqual([{ channel: 'team-a' }, { dm: 'ana', name: 'Ana' }]);
    expect(out.map((r) => r.to)).toEqual(['#team-a', '#team-b', '@ana']);
    expect(out.every((r) => r.sent)).toBe(true);
  });

  it.each([
    ['an aborted request', () => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })],
    ['a timeout', () => Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })],
  ])('does not fall back to the agent after %s: Slack may have taken the post', async (_n, err) => {
    const d = deps({ fetch: async () => { throw err(); } });
    const out = await sendAsk([{ channel: 'team-a' }], 'hi', d);
    expect(d.viaAgent).not.toHaveBeenCalled();
    expect(out).toEqual([{ to: '#team-a', sent: false, problem: 'Slack no respondió a tiempo; puede que se enviara, revisa Slack antes de repetir' }]);
  });

  it('falls back to the agent when Slack could not be reached, and after ok: false', async () => {
    const d = deps({ fetch: async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND slack.com'), { code: 'ENOTFOUND' }) }); } });
    await sendAsk([{ channel: 'team-a' }], 'hi', d);
    expect(d.viaAgent).toHaveBeenCalledTimes(1);
    const e = deps({ fetch: async () => ok({ ok: false, error: 'channel_not_found' }) });
    await sendAsk([{ channel: 'team-a' }], 'hi', e);
    expect(e.viaAgent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a reset connection', () => new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) })],
    ['an error with no cause', () => new TypeError('fetch failed')],
  ])('does not fall back to the agent after %s: the post may have reached Slack', async (_n, err) => {
    const d = deps({ fetch: async () => { throw err(); } });
    const out = await sendAsk([{ channel: 'team-a' }], 'hi', d);
    expect(d.viaAgent).not.toHaveBeenCalled();
    expect(out).toEqual([{ to: '#team-a', sent: false, problem: 'Slack no confirmó el envío; puede que se enviara, revisa Slack antes de repetir' }]);
  });

  it('sends everything through the agent when there is no token', async () => {
    const d = deps({ readToken: async () => null });
    const out = await sendAsk([{ channel: 'team-a' }, { channel: 'other' }], 'hi', d);
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.viaAgent.mock.calls[0]?.[0]).toEqual([{ channel: 'team-a' }, { channel: 'other' }]);
    expect(out.map((r) => r.to)).toEqual(['#team-a', '#other']);
  });

  it('does not read the token when no recipient could go direct', async () => {
    const readToken = vi.fn(async () => TOKEN);
    await sendAsk([{ dm: 'ana', name: 'Ana' }], 'hi', deps({ readToken }));
    expect(readToken).not.toHaveBeenCalled();
  });

  it('reports a recipient the agent did not answer for', async () => {
    const d = deps({ readToken: async () => null, viaAgent: async () => [] });
    const out = await sendAsk([{ dm: 'ana', name: 'Ana' }], 'hi', d);
    expect(out).toEqual([{ to: '@ana', sent: false, problem: expect.any(String) }]);
  });

  it('turns an agent that throws into a problem per recipient', async () => {
    const d = deps({ readToken: async () => null, viaAgent: async () => { throw new Error('boom'); } });
    const out = await sendAsk([{ dm: 'ana', name: 'Ana' }, { channel: 'x' }], 'hi', d);
    expect(out).toEqual([
      { to: '@ana', sent: false, problem: 'boom' },
      { to: '#x', sent: false, problem: 'boom' },
    ]);
  });

  it('never lets the token reach a result, even when fetch fails with it in the message', async () => {
    const d = deps({
      fetch: async () => { throw new Error(`request with ${TOKEN} failed`); },
      viaAgent: async () => { throw new Error(`agent saw ${TOKEN}`); },
    });
    const out = await sendAsk([{ channel: 'team-a' }], 'hi', d);
    expect(JSON.stringify(out)).not.toContain(TOKEN);
  });

  it('does not throw with the token in the message when the token reader fails', async () => {
    const d = deps({ readToken: async () => { throw new Error(`read ${TOKEN}`); } });
    const out = await sendAsk([{ channel: 'team-a' }], 'hi', d);
    expect(JSON.stringify(out)).not.toContain(TOKEN);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AskResult, DeskPr } from '@relay/shared';
import { RelayEngine } from '../src/relay-engine';
import type { GhClient } from '../src/pr/gh-client';
import { FakeAgentClient } from './runner/fake-agent-client';

const TOKEN = 'xoxp-secret-token-123';
const URL = 'https://github.com/org/repo/pull/7';

const PR: DeskPr = {
  kind: 'ci-passing', repo: 'org/repo', number: 7, url: URL, title: 'T', author: 'me', headOid: 'h', failingChecks: [],
  headRefName: 'b', crossRepository: false,
  review: {
    decision: 'REVIEW_REQUIRED', reviews: [], threads: [], conflicting: false, baseRefName: 'main', baseOid: '',
    requests: [
      { kind: 'team', slug: 'factorialco/finance', name: 'Finance' },
      { kind: 'team', slug: 'factorialco/payroll', name: 'Payroll' },
      { kind: 'user', login: 'ana', name: 'Ana Pérez' },
    ],
  },
};

const until = async (cond: () => boolean) => {
  const end = Date.now() + 5_000;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('asking for review', () => {
  let root: string;
  let engine: RelayEngine | null = null;

  afterEach(async () => {
    await engine?.close();
    engine = null;
    await rm(root, { recursive: true, force: true });
  });

  async function start(opts: { prs?: DeskPr[]; token?: string | null; curated?: unknown; clone?: boolean; agentResults?: AskResult[]; readToken?: () => Promise<string | null> } = {}) {
    root = await realpath(await mkdtemp(join(tmpdir(), 'relay-ask-')));
    const repo = join(root, 'repo');
    await mkdir(join(repo, 'ownership', 'teams'), { recursive: true });
    await mkdir(join(repo, '.git'));
    await mkdir(join(root, 'projects'));
    await writeFile(join(repo, 'ownership', 'teams', 'payroll.yml'), 'name: Payroll\ngithub-slug: payroll\nslack_channel_communications: payroll-comms\n');
    await writeFile(join(repo, 'ownership', 'teams', 'finance.yml'), 'name: Finance\ngithub-slug: finance\nslack_channel_communications: finance-alerts\n');
    const curatedPath = join(root, 'review-channels.json');
    if (opts.curated !== undefined) await writeFile(curatedPath, typeof opts.curated === 'string' ? opts.curated : JSON.stringify(opts.curated));
    const gh: GhClient = {
      viewer: async () => 'me',
      viewPr: async () => { throw new Error('unused'); },
      findPrForBranch: async () => null,
      deskPrs: async () => opts.prs ?? [PR],
    };
    const fetchCalls: { channel: string; auth: string | null }[] = [];
    const viaAgent = vi.fn(async (rest: { channel?: string; dm?: string }[]): Promise<AskResult[]> =>
      opts.agentResults ?? rest.map((r) => ({ to: r.channel ? `#${r.channel}` : `@${r.dm}`, sent: true, problem: null })));
    engine = await RelayEngine.start({
      projectsDir: join(root, 'projects'),
      dbPath: join(root, 'relay.db'),
      git: { inspect: async () => ({ branch: null, repo: null }) },
      agent: new FakeAgentClient(),
      registry: { foreignHolders: async () => [] },
      gh,
      worktrees: {
        repoRoot: async (cwd) => (opts.clone === false ? null : cwd),
        createWorktree: async () => repo,
        originRepo: async () => 'org/repo',
        branchOnOrigin: async () => true,
        removeWorktree: async () => undefined,
      },
      readToken: opts.readToken ?? (async () => (opts.token === undefined ? TOKEN : opts.token)),
      slackFetch: async (_url, init) => {
        fetchCalls.push({ channel: JSON.parse(String(init?.body)).channel, auth: new Headers(init?.headers).get('Authorization') });
        return new Response(JSON.stringify({ ok: true }));
      },
      viaAgent,
    });
    engine.setAgentRepo(repo);
    engine.setReviewChannelsPath(curatedPath);
    await until(() => engine!.prs().prs.length > 0 || (opts.prs ?? [PR]).length === 0);
    return { engine, fetchCalls, viaAgent, repo };
  }

  it('builds the preview from the desk PR, the YAML teams and the curated file', async () => {
    const { engine } = await start({ curated: { teams: { finance: { channel: 'team-finance', id: 'CF' } } } });
    const preview = await engine.askReviewPreview('org/repo', 7);
    expect(preview).toEqual({
      url: URL,
      teams: [
        { name: 'Finance', slug: 'factorialco/finance', channel: 'team-finance' },
        { name: 'Payroll', slug: 'factorialco/payroll', channel: 'payroll-comms' },
      ],
      people: [{ login: 'ana', name: 'Ana Pérez' }],
      message: `Please if you can review this when you have a moment: ${URL}`,
      lastAsk: null,
    });
  });

  it('rejects a PR that is not on the desk', async () => {
    const { engine } = await start();
    await expect(engine.askReviewPreview('org/repo', 99)).rejects.toThrow('PR no encontrado');
  });

  it('rejects a review-requested PR, which has no review data', async () => {
    const { engine } = await start({ prs: [{ ...PR, kind: 'review-requested', review: null }] });
    await expect(engine.askReviewPreview('org/repo', 7)).rejects.toThrow('PR no encontrado');
  });

  it('has no token field in the preview and not the token anywhere in it', async () => {
    const { engine } = await start();
    const preview = await engine.askReviewPreview('org/repo', 7);
    expect(Object.keys(preview).sort()).toEqual(['lastAsk', 'message', 'people', 'teams', 'url']);
    expect(JSON.stringify(preview)).not.toContain(TOKEN);
    expect(JSON.stringify(await engine.settings())).not.toContain(TOKEN);
  });

  it('reports no token in settings when the reader finds none', async () => {
    const { engine } = await start({ token: null });
    expect((await engine.settings()).slackTokenPresent).toBe(false);
  });

  it('does not read the Keychain to build the preview', async () => {
    const readToken = vi.fn(async () => TOKEN);
    const { engine } = await start({ readToken });
    await engine.askReviewPreview('org/repo', 7);
    expect(readToken).not.toHaveBeenCalled();
  });

  it('reads a corrupt remembered ask as none', async () => {
    const { engine } = await start();
    const store = (engine as unknown as { store: { setMeta(k: string, v: string): void } }).store;
    store.setMeta(`prAsk.${URL}`, '{nope');
    expect((await engine.askReviewPreview('org/repo', 7)).lastAsk).toBeNull();
  });

  it.each([['a missing file', undefined], ['invalid JSON', '{nope']])('falls back to the YAMLs with %s as the curated file', async (_name, curated) => {
    const { engine } = await start({ curated });
    const preview = await engine.askReviewPreview('org/repo', 7);
    expect(preview.teams.map((t) => t.channel)).toEqual(['finance-alerts', 'payroll-comms']);
  });

  it('uses only the curated file when there is no clone of the repo', async () => {
    const { engine } = await start({ clone: false, curated: { teams: { finance: { channel: 'team-finance' } } } });
    const preview = await engine.askReviewPreview('org/repo', 7);
    expect(preview.teams.map((t) => t.channel)).toEqual(['team-finance', null]);
  });

  it('sends a curated channel directly with the token and the others through the agent, and remembers the ask', async () => {
    const { engine, fetchCalls, viaAgent } = await start({ curated: { teams: { finance: { channel: 'team-finance', id: 'CF' } } } });
    const results = await engine.askReviewSend('org/repo', 7, { to: [{ channel: 'team-finance' }, { dm: 'ana', name: 'Ana Pérez' }], text: 'hi' });
    expect(results).toEqual([
      { to: '#team-finance', sent: true, problem: null },
      { to: '@ana', sent: true, problem: null },
    ]);
    expect(fetchCalls).toEqual([{ channel: 'CF', auth: `Bearer ${TOKEN}` }]);
    expect(viaAgent).toHaveBeenCalledWith([{ dm: 'ana', name: 'Ana Pérez' }], 'hi');
    const last = (await engine.askReviewPreview('org/repo', 7)).lastAsk;
    expect(last?.to).toEqual(['#team-finance', '@ana']);
    expect(new Date(last!.at).toString()).not.toBe('Invalid Date');
    expect(JSON.stringify(results)).not.toContain(TOKEN);
  });

  it('keeps only the recipients that were sent in lastAsk', async () => {
    const { engine } = await start({
      token: null,
      agentResults: [{ to: '#a', sent: true, problem: null }, { to: '#b', sent: false, problem: 'x' }],
    });
    await engine.askReviewSend('org/repo', 7, { to: [{ channel: 'a' }, { channel: 'b' }], text: 'hi' });
    expect((await engine.askReviewPreview('org/repo', 7)).lastAsk?.to).toEqual(['#a']);
  });

  it('does not save lastAsk when nothing was sent', async () => {
    const { engine } = await start({ token: null, agentResults: [{ to: '#a', sent: false, problem: 'x' }] });
    await engine.askReviewSend('org/repo', 7, { to: [{ channel: 'a' }], text: 'hi' });
    expect((await engine.askReviewPreview('org/repo', 7)).lastAsk).toBeNull();
  });

  it('refuses a send for a PR that is not on the desk', async () => {
    const { engine } = await start();
    await expect(engine.askReviewSend('org/repo', 99, { to: [{ channel: 'a' }], text: 'hi' })).rejects.toThrow('PR no encontrado');
  });

  it('refuses an empty or malformed ask', async () => {
    const { engine } = await start();
    await expect(engine.askReviewSend('org/repo', 7, { to: [], text: 'hi' })).rejects.toThrow();
    await expect(engine.askReviewSend('org/repo', 7, { to: [{ channel: 'a' }], text: '  ' })).rejects.toThrow();
    await expect(engine.askReviewSend('org/repo', 7, { to: [{ channel: 'Bad Channel!' }], text: 'hi' })).rejects.toThrow();
  });

  it('keeps the review channels path in settings, defaulting to the v-office file', async () => {
    const { engine } = await start();
    engine.setReviewChannelsPath(null);
    expect((await engine.settings()).reviewChannelsPath).toBe(join(homedir(), 'code', 'factorial-personal-v-office', 'review-channels.json'));
    engine.setReviewChannelsPath('~/x/channels.json');
    expect((await engine.settings()).reviewChannelsPath).toBe(join(homedir(), 'x', 'channels.json'));
  });

  it.each([[''], ['   ']])('stores %j as the review channels path as none', async (blank) => {
    const { engine } = await start();
    engine.setReviewChannelsPath('~/x/channels.json');
    engine.setReviewChannelsPath(blank);
    expect((await engine.settings()).reviewChannelsPath).toBe(join(homedir(), 'code', 'factorial-personal-v-office', 'review-channels.json'));
  });

  it.each([[7], [{}], [undefined], [['a']]])('rejects %j as the review channels path', async (bad) => {
    const { engine } = await start();
    expect(() => engine.setReviewChannelsPath(bad as unknown as string)).toThrow('La ruta debe ser texto');
  });

  it('sends a curated channel written in capitals directly', async () => {
    const { engine, fetchCalls, viaAgent } = await start({ curated: { teams: { finance: { channel: 'Team-Finance', id: 'CF' } } } });
    await engine.askReviewSend('org/repo', 7, { to: [{ channel: 'team-finance' }], text: 'hi' });
    expect(fetchCalls).toHaveLength(1);
    expect(viaAgent).not.toHaveBeenCalled();
  });
});

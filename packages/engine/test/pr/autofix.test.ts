import { describe, expect, it, vi } from 'vitest';
import type { Agent, AutofixTrigger, DeskPr, PrReview, PrReviewer } from '@relay/shared';
import { AUTOFIX_PAUSED, Autofix, autofixTriggers } from '../../src/pr/autofix';
import { SessionStore } from '../../src/store/session-store';

const URL = 'https://github.com/o/r/pull/7';

const reviewOf = (over: Partial<PrReview> = {}): PrReview => ({
  decision: null, reviews: [], threads: [], conflicting: false, requests: [], baseRefName: 'main', baseOid: 'b1', ...over,
});
const own = (over: Partial<Omit<DeskPr, 'review'>> & { review?: Partial<PrReview> | null } = {}): DeskPr => {
  const { review, ...rest } = over;
  return {
    kind: 'ci-passing', repo: 'o/r', number: 7, url: URL, title: 'T', author: 'me', headOid: 'h1', failingChecks: [],
    headRefName: 'feat/x', crossRepository: false, ...rest, review: review === null ? null : reviewOf(review),
  };
};
const rv = (id: string, state: PrReviewer['state'], login = 'ana'): PrReviewer => ({ id, login, state, at: '2026-12-16T09:00:00Z', bot: false });
const agentOf = (state: Agent['state']): Agent => ({
  id: 'ag1', key: 'o/r#7', title: 'T', task: { kind: 'pr', repo: 'o/r', number: 7, headRefName: 'feat/x' }, note: null,
  sessionId: 's1', cwd: '/w', branch: 'agent/pr-7-ag1', state, summary: null, pr: { repo: 'o/r', number: 7, url: URL },
  failure: null, createdAt: '', updatedAt: '',
});

const setup = (store = new SessionStore(':memory:')) => {
  const fakes = {
    launch: vi.fn<(repo: string, number: number, triggers: AutofixTrigger[]) => Promise<unknown>>().mockResolvedValue(undefined),
    message: vi.fn<(agentId: string, text: string) => Promise<unknown>>().mockResolvedValue(undefined),
    agentOnPr: vi.fn<(repo: string, number: number) => Agent | null>().mockReturnValue(null),
    viewPr: vi.fn<(repo: string, number: number) => Promise<{ state: string }>>().mockResolvedValue({ state: 'OPEN' }),
  };
  const autofix = new Autofix({ store, ...fakes });
  return { store, autofix, ...fakes };
};

describe('autofixTriggers', () => {
  const keys = (pr: DeskPr) => autofixTriggers(pr, 'me').map((t) => t.key);

  it('keys red CI by head commit, and never running or passing CI', () => {
    expect(autofixTriggers(own({ kind: 'ci-failed', failingChecks: ['lint'] }), 'me')).toEqual([{ key: 'ci:h1', trigger: { kind: 'ci', checks: ['lint'] } }]);
    expect(keys(own({ kind: 'ci-passing' }))).toEqual([]);
    expect(keys(own({ kind: 'ci-running' }))).toEqual([]);
  });

  it('keys changes-requested reviews only', () => {
    const pr = own({ review: { reviews: [rv('R1', 'CHANGES_REQUESTED'), rv('R2', 'APPROVED'), rv('R3', 'COMMENTED')] } });
    expect(autofixTriggers(pr, 'me')).toEqual([{ key: 'review:R1', trigger: { kind: 'review', login: 'ana' } }]);
  });

  it('skips threads the viewer opened, and counts a thread without an author', () => {
    const pr = own({ review: { threads: [{ id: 'T1', author: 'ME' }, { id: 'T2', author: null }, { id: 'T3', author: 'bot[bot]' }] } });
    expect(keys(pr)).toEqual(['thread:T2', 'thread:T3']);
  });

  it('keys a conflict by head and base, and not while GitHub is checking', () => {
    expect(autofixTriggers(own({ review: { conflicting: true } }), 'me')).toEqual([{ key: 'conflict:h1:b1', trigger: { kind: 'conflict', base: 'main' } }]);
    expect(keys(own({ review: { conflicting: null } }))).toEqual([]);
    expect(keys(own({ review: { conflicting: false } }))).toEqual([]);
  });

  it('gives nothing for a PR without review data', () => {
    expect(keys(own({ kind: 'ci-failed', review: null }))).toEqual([]);
  });
});

describe('Autofix', () => {
  const busy = own({
    kind: 'ci-failed', failingChecks: ['lint'],
    review: { reviews: [rv('R1', 'CHANGES_REQUESTED')], threads: [{ id: 'T1', author: 'ana' }], conflicting: true },
  });

  it('switching on acts at once on red CI, threads and conflicts, and records the reviews already there', async () => {
    const { autofix, launch } = setup();
    const changed = vi.fn();
    autofix.on('changed', changed);
    await autofix.set(busy, true, 'me');
    expect(autofix.entries()).toEqual([{ url: URL, repo: 'o/r', number: 7, error: null, streak: 1 }]);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledWith('o/r', 7, [{ kind: 'ci', checks: ['lint'] }, { kind: 'thread', id: 'T1' }, { kind: 'conflict', base: 'main' }]);
    expect(changed).toHaveBeenCalled();
    await autofix.run([busy], 'me');
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('starts one agent with every new trigger of a poll when the PR has none', async () => {
    const { autofix, launch } = setup();
    await autofix.set(own(), true, 'me');
    expect(launch).not.toHaveBeenCalled();
    await autofix.run([busy], 'me');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[2]).toHaveLength(4);
  });

  it('sends new triggers to the agent the PR has, as one message', async () => {
    const { autofix, launch, message, agentOnPr } = setup();
    await autofix.set(own(), true, 'me');
    agentOnPr.mockReturnValue(agentOf('done'));
    await autofix.run([busy], 'me');
    agentOnPr.mockReturnValue(agentOf('stuck'));
    await autofix.run([own({ review: { threads: [{ id: 'T9', author: 'ana' }] } })], 'me');
    expect(launch).not.toHaveBeenCalled();
    expect(message).toHaveBeenCalledTimes(2);
    expect(message.mock.calls[0]?.[0]).toBe('ag1');
    expect(message.mock.calls[0]?.[1]).toContain('Hay novedades en el PR o/r#7');
    expect(message.mock.calls[1]?.[1]).toContain('origin/feat/x');
  });

  for (const busy of ['starting', 'working', 'needs-you'] as const) {
    it(`waits while the agent is ${busy}, then sends only the triggers the PR has once it is done`, async () => {
      const { autofix, launch, message, agentOnPr, store } = setup();
      await autofix.set(own(), true, 'me');
      agentOnPr.mockReturnValue(agentOf(busy));
      await autofix.run([own({ kind: 'ci-failed', headOid: 'A' })], 'me');
      expect(message).not.toHaveBeenCalled();
      expect(store.getMeta(`autofix.handled.${URL}`)).toBe('[]');
      agentOnPr.mockReturnValue(agentOf('done'));
      await autofix.run([own({ kind: 'ci-failed', headOid: 'B', failingChecks: ['lint'] })], 'me');
      expect(launch).not.toHaveBeenCalled();
      expect(message).toHaveBeenCalledTimes(1);
      expect(message.mock.calls[0]?.[1]).toContain('Checks que fallan: lint.');
      expect(JSON.parse(store.getMeta(`autofix.handled.${URL}`) ?? '[]')).toEqual(['ci:B']);
    });
  }

  it('does not act on switching on while the PR\'s agent is working', async () => {
    const { autofix, launch, message, agentOnPr } = setup();
    agentOnPr.mockReturnValue(agentOf('working'));
    await autofix.set(own({ kind: 'ci-failed' }), true, 'me');
    expect(launch).not.toHaveBeenCalled();
    expect(message).not.toHaveBeenCalled();
    expect(autofix.entries()).toHaveLength(1);
  });

  it('starts a new agent when the only one is retired', async () => {
    const { autofix, launch, message, agentOnPr } = setup();
    agentOnPr.mockReturnValue(null);
    await autofix.set(own(), true, 'me');
    await autofix.run([own({ kind: 'ci-failed' })], 'me');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(message).not.toHaveBeenCalled();
  });

  it('never handles a trigger twice, also after a restart', async () => {
    const store = new SessionStore(':memory:');
    const first = setup(store);
    await first.autofix.set(own(), true, 'me');
    await first.autofix.run([own({ kind: 'ci-failed' })], 'me');
    await first.autofix.run([own({ kind: 'ci-failed' })], 'me');
    const second = setup(store);
    await second.autofix.run([own({ kind: 'ci-failed' })], 'me');
    expect(first.launch.mock.calls.length + second.launch.mock.calls.length).toBe(1);
    expect(second.autofix.entries()).toEqual([{ url: URL, repo: 'o/r', number: 7, error: null, streak: 1 }]);
  });

  it('does not start two agents when a second poll comes during the first launch', async () => {
    const { autofix, launch, agentOnPr } = setup();
    await autofix.set(own(), true, 'me');
    let release: () => void = () => undefined;
    launch.mockImplementation(() => new Promise<void>((r) => { release = () => { agentOnPr.mockReturnValue(agentOf('working')); r(); }; }));
    const a = autofix.run([own({ kind: 'ci-failed' })], 'me');
    const b = autofix.run([own({ kind: 'ci-failed' })], 'me');
    await vi.waitFor(() => expect(launch).toHaveBeenCalledTimes(1));
    release();
    await Promise.all([a, b]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('saves the launch error on the entry, and a later trigger clears it', async () => {
    const { autofix, launch } = setup();
    await autofix.set(own(), true, 'me');
    launch.mockRejectedValueOnce(new Error('La rama feat/x ya no está en origin'));
    await autofix.run([own({ kind: 'ci-failed' })], 'me');
    expect(autofix.entries()[0]?.error).toBe('La rama feat/x ya no está en origin');
    await autofix.run([own({ kind: 'ci-failed' })], 'me');
    expect(launch).toHaveBeenCalledTimes(1);
    await autofix.run([own({ kind: 'ci-failed', headOid: 'h2' })], 'me');
    expect(autofix.entries()[0]?.error).toBeNull();
  });

  it('switches off when its PR is merged or closed, and keeps it when gh fails', async () => {
    for (const state of ['MERGED', 'CLOSED']) {
      const { autofix, viewPr, store } = setup();
      await autofix.set(own({ kind: 'ci-failed' }), true, 'me');
      viewPr.mockResolvedValue({ state });
      await autofix.run([], 'me');
      expect(viewPr).toHaveBeenCalledWith('o/r', 7);
      expect(autofix.entries()).toEqual([]);
      expect(store.getMeta(`autofix.handled.${URL}`)).toBeNull();
    }
    const { autofix, viewPr } = setup();
    await autofix.set(own(), true, 'me');
    viewPr.mockRejectedValue(new Error('gh: network'));
    await autofix.run([], 'me');
    viewPr.mockResolvedValue({ state: 'OPEN' });
    await autofix.run([], 'me');
    expect(autofix.entries()).toHaveLength(1);
  });

  it('keeps acting on the other PRs when one fails outside its launch or message', async () => {
    const { autofix, launch, agentOnPr } = setup();
    const other = 'https://github.com/o/r/pull/8';
    await autofix.set(own(), true, 'me');
    await autofix.set(own({ number: 8, url: other }), true, 'me');
    agentOnPr.mockImplementation((_repo, number) => {
      if (number === 7) throw new Error('store gone');
      return null;
    });
    await autofix.run([own({ kind: 'ci-failed' }), own({ kind: 'ci-failed', number: 8, url: other })], 'me');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0]?.[1]).toBe(8);
    expect(autofix.entries().find((e) => e.number === 7)?.error).toBe('store gone');
  });

  it('switching off drops the entry and its handled keys', async () => {
    const { autofix, store, launch } = setup();
    await autofix.set(own({ kind: 'ci-failed' }), true, 'me');
    await autofix.set(own({ kind: 'ci-failed' }), false, 'me');
    expect(autofix.entries()).toEqual([]);
    expect(store.getMeta(`autofix.handled.${URL}`)).toBeNull();
    await autofix.run([own({ kind: 'ci-failed', headOid: 'h2' })], 'me');
    expect(launch).toHaveBeenCalledTimes(1);
  });

  describe('the brake', () => {
    const red = (head: string) => own({ kind: 'ci-failed', headOid: head });
    /** Switches on, then acts 3 times in a row: a launch, then a message to the done agent twice. */
    const threeActs = async () => {
      const ctx = setup();
      await ctx.autofix.set(own(), true, 'me');
      await ctx.autofix.run([red('A')], 'me');
      ctx.agentOnPr.mockReturnValue(agentOf('done'));
      await ctx.autofix.run([red('B')], 'me');
      await ctx.autofix.run([red('C')], 'me');
      return ctx;
    };

    it('pauses after 3 acts in a row: the fourth trigger is neither acted on nor marked handled', async () => {
      const { autofix, launch, message, store } = await threeActs();
      expect(launch).toHaveBeenCalledTimes(1);
      expect(message).toHaveBeenCalledTimes(2);
      expect(autofix.entries()[0]?.streak).toBe(3);
      const changed = vi.fn();
      autofix.on('changed', changed);
      await autofix.run([red('D')], 'me');
      expect(message).toHaveBeenCalledTimes(2);
      expect(store.getMeta(`autofix.handled.${URL}`)).not.toContain('ci:D');
      expect(autofix.entries()[0]?.error).toBe(AUTOFIX_PAUSED);
      expect(changed).toHaveBeenCalledTimes(1);
      await autofix.run([red('D')], 'me');
      expect(changed).toHaveBeenCalledTimes(1);
    });

    it('acts again on the PR as it is then once the user speaks to its agent, and counts from 1', async () => {
      const { autofix, message } = await threeActs();
      await autofix.run([red('D')], 'me');
      await autofix.userSpoke('O/R', 7);
      expect(autofix.entries()[0]).toMatchObject({ streak: 0, error: null });
      await autofix.run([red('E')], 'me');
      expect(message).toHaveBeenCalledTimes(3);
      expect(autofix.entries()[0]).toMatchObject({ streak: 1, error: null });
    });

    it('resets when switched off and on again', async () => {
      const { autofix, message } = await threeActs();
      await autofix.set(red('D'), false, 'me');
      await autofix.set(red('D'), true, 'me');
      expect(message).toHaveBeenCalledTimes(3);
      expect(autofix.entries()[0]).toMatchObject({ streak: 1, error: null });
    });

    it('counts a failed launch', async () => {
      const { autofix, launch } = setup();
      await autofix.set(own(), true, 'me');
      launch.mockRejectedValueOnce(new Error('No encuentro o/r en este Mac'));
      await autofix.run([red('A')], 'me');
      expect(autofix.entries()[0]?.streak).toBe(1);
    });

    it('reads an entry stored without a streak as 0', () => {
      const { autofix, store } = setup();
      store.setMeta('autofix.prs', JSON.stringify([{ url: URL, repo: 'o/r', number: 7, error: null }]));
      expect(autofix.entries()).toEqual([{ url: URL, repo: 'o/r', number: 7, error: null, streak: 0 }]);
    });
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { DeskPr, PrReviewAlert, PrReviewer } from '@relay/shared';
import type { GhClient } from '../../src/pr/gh-client';
import { PrDesk, deskKey } from '../../src/pr/pr-desk';
import { SessionStore } from '../../src/store/session-store';

const red = (over: Partial<DeskPr> = {}): DeskPr => ({
  kind: 'ci-failed', repo: 'o/r', number: 1, url: 'https://github.com/o/r/pull/1', title: 'T', author: 'me',
  headOid: 'a1', failingChecks: ['build'], headRefName: 'feat/a', crossRepository: false, review: null, ...over,
});
const review = (over: Partial<DeskPr> = {}): DeskPr => ({
  kind: 'review-requested', repo: 'o/r', number: 2, url: 'https://github.com/o/r/pull/2', title: 'R', author: 'you',
  headOid: '', failingChecks: [], headRefName: '', crossRepository: false, review: null, ...over,
});

const rv = (id: string, login: string, state: PrReviewer['state'] = 'APPROVED', bot = false): PrReviewer => ({ id, login, state, at: '2026-12-09T09:00:00Z', bot });
const own = (reviews: PrReviewer[]): DeskPr => ({
  ...red({ kind: 'ci-passing', failingChecks: [] }),
  review: { decision: null, reviews, threads: [], conflicting: false, requests: [], baseRefName: 'main', baseOid: '' },
});

class FakeGh implements GhClient {
  prs: DeskPr[] = [];
  fail: string | null = null;
  gate: Promise<void> | null = null;
  viewers = 0;
  desks = 0;
  async viewer() { this.viewers += 1; return 'me'; }
  async deskPrs() {
    this.desks += 1;
    if (this.gate) await this.gate;
    if (this.fail) throw new Error(this.fail);
    return this.prs;
  }
  async viewPr(): Promise<never> { throw new Error('unused'); }
  async findPrForBranch() { return null; }
}

const setup = () => {
  const gh = new FakeGh();
  const store = new SessionStore(':memory:');
  const desk = new PrDesk({ gh, store, now: () => new Date('2026-12-09T10:00:00Z') });
  const alerts: DeskPr[] = [];
  desk.on('alert', (p) => alerts.push(p));
  const reviews: PrReviewAlert[] = [];
  desk.on('review', (a) => reviews.push(a));
  return { gh, store, desk, alerts, reviews };
};

describe('deskKey', () => {
  it('keys CI failures by head commit and reviews by url', () => {
    expect(deskKey(red())).toBe('ci:https://github.com/o/r/pull/1@a1');
    expect(deskKey(review())).toBe('review:https://github.com/o/r/pull/2');
    expect(deskKey(red({ kind: 'ci-running' }))).toBeNull();
    expect(deskKey(red({ kind: 'ci-passing' }))).toBeNull();
  });
});

describe('PrDesk', () => {
  it('does not alert on a PR that is running or passing', async () => {
    const { gh, desk, alerts } = setup();
    gh.prs = [review()];
    await desk.poll();
    const running = red({ kind: 'ci-running', number: 3, url: 'https://github.com/o/r/pull/3', failingChecks: [] });
    const passing = red({ kind: 'ci-passing', number: 4, url: 'https://github.com/o/r/pull/4', failingChecks: [] });
    gh.prs = [review(), running, passing];
    await desk.poll();
    expect(alerts).toEqual([]);
    expect(desk.state().prs).toEqual([review(), running, passing]);
  });

  it('the first poll lists the PRs without alerting and remembers them', async () => {
    const { gh, store, desk, alerts } = setup();
    gh.prs = [red(), review()];
    await desk.poll();
    expect(desk.state()).toEqual({ prs: gh.prs, error: null, checkedAt: '2026-12-09T10:00:00.000Z' });
    expect(alerts).toEqual([]);
    expect(JSON.parse(store.getMeta('prDesk.seen')!)).toEqual([deskKey(red()), deskKey(review())]);
  });

  it('alerts once for a new red PR and not for one already seen', async () => {
    const { gh, desk, alerts } = setup();
    gh.prs = [review()];
    await desk.poll();
    gh.prs = [review(), red()];
    await desk.poll();
    await desk.poll();
    expect(alerts).toEqual([red()]);
  });

  it('alerts again for the same PR at a new head commit', async () => {
    const { gh, desk, alerts } = setup();
    gh.prs = [red()];
    await desk.poll();
    gh.prs = [red({ headOid: 'a2' })];
    await desk.poll();
    expect(alerts).toEqual([red({ headOid: 'a2' })]);
  });

  it('does not alert again when a re-run fails once more on the same head commit', async () => {
    const { gh, desk, alerts } = setup();
    gh.prs = [];
    await desk.poll();
    gh.prs = [red()];
    await desk.poll();
    gh.prs = []; // the re-run is in progress, so CI is not red
    await desk.poll();
    gh.prs = [red()];
    await desk.poll();
    expect(alerts).toEqual([red()]);
  });

  it('alerts for a new head commit that fails after CI went green', async () => {
    const { gh, desk, alerts } = setup();
    gh.prs = [red()];
    await desk.poll();
    gh.prs = [];
    await desk.poll();
    gh.prs = [red({ headOid: 'a2' })];
    await desk.poll();
    expect(alerts).toEqual([red({ headOid: 'a2' })]);
  });

  it('remembers the last 500 failing commits', async () => {
    const { gh, store, desk } = setup();
    gh.prs = [];
    await desk.poll();
    for (let i = 0; i < 501; i += 1) {
      gh.prs = [red({ headOid: `c${i}` })];
      await desk.poll();
    }
    const seen = JSON.parse(store.getMeta('prDesk.seen')!) as string[];
    expect(seen).toHaveLength(500);
    expect(seen).not.toContain(deskKey(red({ headOid: 'c0' })));
    expect(seen).toContain(deskKey(red({ headOid: 'c500' })));
  });

  it('alerts again for a review that went away and came back', async () => {
    const { gh, desk, alerts } = setup();
    gh.prs = [review()];
    await desk.poll();
    gh.prs = [];
    await desk.poll();
    gh.prs = [review()];
    await desk.poll();
    expect(alerts).toEqual([review()]);
  });

  it('a new PrDesk on the same store alerts only for what the stored set lacks', async () => {
    const { gh, store, desk } = setup();
    gh.prs = [red()];
    await desk.poll();
    await desk.poll();
    const next = new PrDesk({ gh, store });
    const alerts: DeskPr[] = [];
    next.on('alert', (p) => alerts.push(p));
    gh.prs = [red(), review()];
    await next.poll();
    expect(alerts).toEqual([review()]);
  });

  it('treats an unparseable stored set as absent and seeds silently', async () => {
    const { gh, store, desk, alerts } = setup();
    store.setMeta('prDesk.seen', 'not json');
    gh.prs = [red()];
    await desk.poll();
    expect(desk.state().error).toBeNull();
    expect(desk.state().prs).toEqual([red()]);
    expect(alerts).toEqual([]);
    expect(JSON.parse(store.getMeta('prDesk.seen')!)).toEqual([deskKey(red())]);
  });

  it('a throwing listener neither fails the poll, nor is recorded as a gh error, nor stops other listeners', async () => {
    const { gh, desk } = setup();
    gh.prs = [];
    await desk.poll();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    desk.on('alert', () => { throw new Error('listener bug'); });
    const alerts: unknown[] = [];
    desk.on('alert', (pr) => alerts.push(pr));
    gh.prs = [red()];
    await expect(desk.poll()).resolves.toBeUndefined();
    expect(alerts).toEqual([red()]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect(desk.state().error).toBeNull();
    expect(desk.state().prs).toEqual([red()]);
  });

  it('keeps the previous PRs on failure, reports the error, and clears it on the next good poll', async () => {
    const { gh, desk } = setup();
    const states: unknown[] = [];
    desk.on('state', (s) => states.push(s));
    gh.prs = [red()];
    await desk.poll();
    gh.fail = 'boom';
    await desk.poll();
    expect(desk.state().prs).toEqual([red()]);
    expect(desk.state().error).toBe('boom');
    expect(states).toHaveLength(2);
    gh.fail = null;
    await desk.poll();
    expect(desk.state().error).toBeNull();
    expect(states).toHaveLength(3);
  });

  it('asks for the viewer once', async () => {
    const { gh, desk } = setup();
    await desk.poll();
    await desk.poll();
    expect(gh.viewers).toBe(1);
  });

  it('shares one call between concurrent polls', async () => {
    const { gh, desk } = setup();
    let open!: () => void;
    gh.gate = new Promise<void>((r) => { open = r; });
    const a = desk.poll();
    const b = desk.poll();
    open();
    await Promise.all([a, b]);
    expect(gh.desks).toBe(1);
  });
});

describe('PrDesk review alerts', () => {
  it('records the reviews already there on the first poll without alerting', async () => {
    const { gh, desk, reviews } = setup();
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    await desk.poll();
    expect(reviews).toEqual([]);
  });

  it('alerts once for each new review by someone else', async () => {
    const { gh, desk, reviews } = setup();
    gh.prs = [own([])];
    await desk.poll();
    gh.prs = [own([rv('R1', 'ana'), rv('R2', 'bo', 'COMMENTED')])];
    await desk.poll();
    await desk.poll();
    expect(reviews).toEqual([
      { pr: gh.prs[0], review: rv('R1', 'ana') },
      { pr: gh.prs[0], review: rv('R2', 'bo', 'COMMENTED') },
    ]);
  });

  it('never alerts for the user, in any case, for a bot, or for a dismissed review', async () => {
    const { gh, desk, reviews } = setup();
    gh.prs = [own([])];
    await desk.poll();
    gh.prs = [own([rv('R1', 'ME'), rv('R2', 'copilot', 'COMMENTED', true), rv('R3', 'ana', 'DISMISSED')])];
    await desk.poll();
    expect(reviews).toEqual([]);
  });

  it('alerts for a new review that replaces an earlier one by the same reviewer', async () => {
    const { gh, desk, reviews } = setup();
    gh.prs = [own([rv('R1', 'ana', 'COMMENTED')])];
    await desk.poll();
    gh.prs = [own([rv('R3', 'ana', 'CHANGES_REQUESTED')])];
    await desk.poll();
    expect(reviews.map((a) => a.review.id)).toEqual(['R3']);
  });

  it('alerts at start for a review that arrived while Relay was closed', async () => {
    const { gh, store, desk } = setup();
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    const next = new PrDesk({ gh, store });
    const reviews: PrReviewAlert[] = [];
    next.on('review', (a) => reviews.push(a));
    gh.prs = [own([rv('R1', 'ana'), rv('R2', 'bo')])];
    await next.poll();
    expect(reviews.map((a) => a.review.id)).toEqual(['R2']);
  });

  it('keeps the seen reviews when a poll fails', async () => {
    const { gh, desk, reviews } = setup();
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    gh.fail = 'boom';
    await desk.poll();
    gh.fail = null;
    gh.prs = [own([rv('R1', 'ana'), rv('R2', 'bo')])];
    await desk.poll();
    expect(reviews.map((a) => a.review.id)).toEqual(['R2']);
  });

  it('emits reviews after the state event and the alerts', async () => {
    const { gh, desk } = setup();
    gh.prs = [];
    await desk.poll();
    const order: string[] = [];
    desk.on('state', () => order.push('state'));
    desk.on('alert', () => order.push('alert'));
    desk.on('review', () => order.push('review'));
    gh.prs = [red(), own([rv('R1', 'ana')])];
    await desk.poll();
    expect(order).toEqual(['state', 'alert', 'review']);
  });

  it('does not alert again for a review whose PR dropped out of a poll and came back', async () => {
    const { gh, desk, reviews } = setup();
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    gh.prs = [];
    await desk.poll();
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    expect(reviews).toEqual([]);
  });

  it('at the cap, drops only ids no longer on a PR, and never alerts again for a review still on one', async () => {
    const { gh, store, desk, reviews } = setup();
    const old = Array.from({ length: 1200 }, (_, i) => `old-${i}`);
    store.setMeta('prDesk.reviewsSeen', JSON.stringify(['keep', ...old]));
    gh.prs = [own([rv('keep', 'ana'), rv('new', 'bo')])];
    await desk.poll();
    expect(reviews.map((a) => a.review.id)).toEqual(['new']);
    const stored = JSON.parse(store.getMeta('prDesk.reviewsSeen')!) as string[];
    expect(stored).toHaveLength(1000);
    expect(stored.slice(-2)).toEqual(['keep', 'new']);
    await desk.poll();
    expect(reviews).toHaveLength(1);
  });

  it('treats an unreadable stored set of reviews as absent and records without alerting', async () => {
    const { gh, store, desk, reviews } = setup();
    store.setMeta('prDesk.reviewsSeen', 'not json');
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    expect(reviews).toEqual([]);
    expect(JSON.parse(store.getMeta('prDesk.reviewsSeen')!)).toEqual(['R1']);
  });

  it('a throwing review listener does not stop the next one', async () => {
    const { gh, desk } = setup();
    gh.prs = [own([])];
    await desk.poll();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    desk.on('review', () => { throw new Error('listener bug'); });
    const got: PrReviewAlert[] = [];
    desk.on('review', (a) => got.push(a));
    gh.prs = [own([rv('R1', 'ana')])];
    await desk.poll();
    error.mockRestore();
    expect(got.map((a) => a.review.id)).toEqual(['R1']);
  });
});

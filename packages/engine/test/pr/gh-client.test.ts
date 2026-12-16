import { describe, expect, it } from 'vitest';
import { ExecGhClient, repoFromPrUrl, type RunGh } from '../../src/pr/gh-client';

function fake(responses: Record<string, unknown>) {
  const calls: { args: string[]; cwd?: string }[] = [];
  const run: RunGh = async (args, opts) => {
    calls.push({ args, cwd: opts?.cwd });
    const key = args.slice(0, 2).join(' ');
    if (!(key in responses)) throw new Error(`gh ${args.join(' ')} failed`);
    return typeof responses[key] === 'string' ? (responses[key] as string) : JSON.stringify(responses[key]);
  };
  return { run, calls };
}

describe('ExecGhClient', () => {
  it('views a PR', async () => {
    const { run, calls } = fake({
      'pr view': {
        number: 7, url: 'https://github.com/o/r/pull/7', title: 'Mileage', state: 'OPEN',
        headRefName: 'feat/m', headRefOid: 'abc', baseRefName: 'main', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED',
      },
    });
    const pr = await new ExecGhClient(run).viewPr('o/r', 7);
    expect(calls.map((c) => c.args.slice(0, 5))).toEqual([['pr', 'view', '7', '--repo', 'o/r']]);
    expect(pr).toMatchObject({ number: 7, state: 'OPEN', headRefOid: 'abc', mergeStateStatus: 'BLOCKED' });
  });

  it('finds the PR for a branch from the session cwd, or null', async () => {
    const { run, calls } = fake({ 'pr list': [{ number: 3, url: 'https://github.com/o/r/pull/3' }] });
    expect(await new ExecGhClient(run).findPrForBranch('/repo', 'feat/x')).toEqual({ repo: 'o/r', number: 3, url: 'https://github.com/o/r/pull/3' });
    expect(calls[0]).toMatchObject({ cwd: '/repo', args: ['pr', 'list', '--head', 'feat/x', '--state', 'open', '--json', 'number,url', '--limit', '1'] });
    const none = fake({ 'pr list': [] });
    expect(await new ExecGhClient(none.run).findPrForBranch('/repo', 'feat/x')).toBeNull();
  });

  it('reads the viewer login', async () => {
    expect(await new ExecGhClient(fake({ 'api user': 'davidr\n' }).run).viewer()).toBe('davidr');
  });

  it('propagates gh failures', async () => {
    await expect(new ExecGhClient(fake({}).run).viewPr('o/r', 1)).rejects.toThrow(/gh pr view/);
  });
});

describe('ExecGhClient.deskPrs', () => {
  const CI = { workflowRun: { workflow: { name: 'CI' } } };
  const test = { __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', isRequired: true, checkSuite: CI };
  const build = { __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', isRequired: true, checkSuite: CI };
  const lint = { __typename: 'StatusContext', context: 'ci/lint', state: 'ERROR', isRequired: true };
  const preview = { __typename: 'CheckRun', name: 'preview', conclusion: 'FAILURE', isRequired: false, checkSuite: null };
  const optional = (c: Record<string, unknown>) => ({ ...c, isRequired: false });

  const mine = (over: Record<string, unknown> = {}, state: string | null = 'FAILURE') => ({
    number: 5, url: 'https://github.com/o/r/pull/5', title: 'Mine', mergeStateStatus: 'BLOCKED', headRefName: 'feat/mine', isCrossRepository: false,
    repository: { nameWithOwner: 'o/r' }, author: { login: 'me' },
    commits: { nodes: [{ commit: { oid: 'abc', statusCheckRollup: state === null ? null : { state } } }] },
    reviewDecision: null, mergeable: 'MERGEABLE', baseRefName: 'main', baseRefOid: '',
    latestReviews: { nodes: [] }, reviewThreads: { nodes: [] }, reviewRequests: { nodes: [] },
    ...over,
  });
  const noReview = { decision: null, reviews: [], threads: [], conflicting: false, requests: [], baseRefName: 'main', baseOid: '' };
  const reviewPr = {
    number: 9, url: 'https://github.com/o/r/pull/9', title: 'Theirs', repository: { nameWithOwner: 'o/r' }, author: { login: 'ana' },
  };
  /** Answers the search with `m` and `r`, and the follow-up with the contexts of each PR it asks about, in order. */
  const gh = (m: unknown[], r: unknown[] = [], checks: unknown[][] = [], followUpFails = false, followUpOid?: string) => {
    const calls: string[][] = [];
    const run: RunGh = async (args) => {
      calls.push(args);
      if (!args.some((a) => a.startsWith('query=') && a.includes('isRequired'))) {
        return JSON.stringify({ data: { mine: { nodes: m }, review: { nodes: r } } });
      }
      if (followUpFails) throw new Error('gh api graphql failed: HTTP 502');
      return JSON.stringify({ data: Object.fromEntries(checks.map((nodes, i) => [
        `pr${i}`, { pullRequest: { commits: { nodes: [{ commit: { ...(followUpOid ? { oid: followUpOid } : {}), statusCheckRollup: { contexts: { nodes } } } }] } } },
      ])) });
    };
    return { run, calls };
  };

  it('asks once, with both searches built from the viewer login, when no PR looks red', async () => {
    const { run, calls } = gh([]);
    await new ExecGhClient(run).deskPrs('me');
    expect(calls).toHaveLength(1);
    const args = calls[0]!;
    expect(args.slice(0, 2)).toEqual(['api', 'graphql']);
    expect(args).toContain('mine=is:pr is:open author:me archived:false sort:updated-desc');
    expect(args).toContain('review=is:pr is:open user-review-requested:me archived:false sort:updated-desc');
    expect(args.find((a) => a.startsWith('query='))).not.toContain('author:me');
    expect(args.find((a) => a.startsWith('query='))).toMatch(/latestReviews\(first: 20\) \{ nodes \{ id /);
  });

  it('asks once more about the PRs that look red, passing owner, name and number as variables', async () => {
    const { run, calls } = gh([mine(), mine({ number: 6, repository: { nameWithOwner: 'x/y' } })], [], [[test], [test]]);
    await new ExecGhClient(run).deskPrs('me');
    expect(calls).toHaveLength(2);
    const args = calls[1]!;
    expect(args.slice(0, 2)).toEqual(['api', 'graphql']);
    expect(args.join(' ')).toContain('-f o0=o -f r0=r -F n0=5 -f o1=x -f r1=y -F n1=6');
    const query = args.find((a) => a.startsWith('query='))!;
    expect(query).not.toContain('x/y');
    expect(query).toContain('isRequired(pullRequestNumber: $n1)');
  });

  it('reports own PRs with a failing required check, naming only the required ones, and the PRs awaiting the viewer review', async () => {
    const { run } = gh([mine()], [reviewPr], [[test, build, lint, preview]]);
    expect(await new ExecGhClient(run).deskPrs('me')).toEqual([
      { kind: 'ci-failed', repo: 'o/r', number: 5, url: 'https://github.com/o/r/pull/5', title: 'Mine', author: 'me', headOid: 'abc', failingChecks: ['CI / test', 'ci/lint'], headRefName: 'feat/mine', crossRepository: false, review: noReview },
      { kind: 'review-requested', repo: 'o/r', number: 9, url: 'https://github.com/o/r/pull/9', title: 'Theirs', author: 'ana', headOid: '', failingChecks: [], headRefName: '', crossRepository: false, review: null },
    ]);
  });

  it('maps the review data of your own PRs, and leaves it null on a PR awaiting your review', async () => {
    const { run, calls } = gh([mine({
      reviewDecision: 'CHANGES_REQUESTED', mergeable: 'CONFLICTING', baseRefName: 'develop', baseRefOid: 'b1',
      latestReviews: { nodes: [
        { id: 'R1', author: { __typename: 'Bot', login: 'copilot' }, state: 'COMMENTED', submittedAt: '2026-12-01T10:00:00Z' },
        { id: 'R2', author: { __typename: 'User', login: 'ana' }, state: 'CHANGES_REQUESTED', submittedAt: '2026-12-02T10:00:00Z' },
      ] },
      reviewThreads: { nodes: [
        { id: 'T0', isResolved: true, comments: { nodes: [{ author: { login: 'ana' } }] } },
        { id: 'T1', isResolved: false, comments: { nodes: [{ author: { login: 'ana' } }] } },
        { id: 'T2', isResolved: false, comments: { nodes: [] } },
        { id: 'T3', isResolved: true, comments: { nodes: [{ author: null }] } },
      ] },
      reviewRequests: { nodes: [
        { requestedReviewer: { __typename: 'Team', slug: 'core', name: 'Core' } },
        { requestedReviewer: { __typename: 'User', login: 'bo', name: 'Bo' } },
        { requestedReviewer: { __typename: 'Bot' } },
      ] },
    }, 'SUCCESS')], [reviewPr]);
    const [own, theirs] = await new ExecGhClient(run).deskPrs('me');
    expect(own?.review).toEqual({
      decision: 'CHANGES_REQUESTED',
      reviews: [
        { id: 'R2', login: 'ana', state: 'CHANGES_REQUESTED', at: '2026-12-02T10:00:00Z', bot: false },
        { id: 'R1', login: 'copilot', state: 'COMMENTED', at: '2026-12-01T10:00:00Z', bot: true },
      ],
      threads: [{ id: 'T1', author: 'ana' }, { id: 'T2', author: null }],
      conflicting: true,
      requests: [{ kind: 'team', slug: 'core', name: 'Core' }, { kind: 'user', login: 'bo', name: 'Bo' }],
      baseRefName: 'develop',
      baseOid: 'b1',
    });
    const query = calls[0]!.find((a) => a.startsWith('query='))!;
    expect(query).toContain('reviewThreads(first: 100) { nodes { id isResolved');
    expect(query).toContain('baseRefOid');
    expect(theirs?.review).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('keeps only submitted reviews by a known author with an id, and maps an APPROVED decision', async () => {
    const { run } = gh([mine({
      reviewDecision: 'APPROVED',
      latestReviews: { nodes: [
        { id: 'R3', author: { __typename: 'User', login: 'ana' }, state: 'APPROVED', submittedAt: '2026-12-02T10:00:00Z' },
        { id: 'R4', author: { __typename: 'User', login: 'bo' }, state: 'PENDING', submittedAt: null },
        { id: 'R5', author: null, state: 'COMMENTED', submittedAt: '2026-12-03T10:00:00Z' },
        { author: { __typename: 'User', login: 'cy' }, state: 'COMMENTED', submittedAt: '2026-12-04T10:00:00Z' },
      ] },
    }, 'SUCCESS')]);
    const [pr] = await new ExecGhClient(run).deskPrs('me');
    expect(pr?.review?.decision).toBe('APPROVED');
    expect(pr?.review?.reviews).toEqual([{ id: 'R3', login: 'ana', state: 'APPROVED', at: '2026-12-02T10:00:00Z', bot: false }]);
  });

  it.each([['MERGEABLE', false], ['UNKNOWN', null]])('maps mergeable %s to conflicting %s', async (mergeable, conflicting) => {
    const { run } = gh([mine({ mergeable })]);
    const [own] = await new ExecGhClient(run).deskPrs('me');
    expect(own?.review?.conflicting).toBe(conflicting);
  });

  it('skips a review request that has no slug or login', async () => {
    const { run } = gh([mine({
      reviewRequests: { nodes: [
        { requestedReviewer: { __typename: 'Team', name: 'Core' } },
        { requestedReviewer: { __typename: 'User', name: 'Bo' } },
        { requestedReviewer: { __typename: 'User', login: 'cy', name: 'Cy' } },
        { requestedReviewer: null },
      ] },
    }, 'SUCCESS')]);
    const [pr] = await new ExecGhClient(run).deskPrs('me');
    expect(pr?.review?.requests).toEqual([{ kind: 'user', login: 'cy', name: 'Cy' }]);
  });

  it('reports a PR whose rollup state is ERROR', async () => {
    const { run } = gh([mine({}, 'ERROR')], [], [[lint]]);
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => [p.kind, p.failingChecks])).toEqual([['ci-failed', ['ci/lint']]]);
  });

  it('counts a draft whose only red checks are optional as passing', async () => {
    const { run } = gh([mine({ mergeStateStatus: 'DRAFT' })], [], [[build, preview]]);
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => [p.kind, p.failingChecks])).toEqual([['ci-passing', []]]);
  });

  it('reports a draft with a failing required check', async () => {
    const { run } = gh([mine({ mergeStateStatus: 'DRAFT' })], [], [[test, preview]]);
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => p.failingChecks)).toEqual([['CI / test']]);
  });

  it('counts every failing check when the repo requires none', async () => {
    const { run } = gh([mine()], [], [[optional(test), optional(build), optional(lint)]]);
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => p.failingChecks)).toEqual([['CI / test', 'ci/lint']]);
  });

  it('lists your PRs that are not red with their CI state', async () => {
    const { run, calls } = gh([
      mine({ number: 6, headRefName: 'a', isCrossRepository: true }, null),
      mine({ number: 7, headRefName: 'b' }, 'PENDING'),
      mine({ number: 8, headRefName: 'c' }, 'SUCCESS'),
      mine({ number: 9, headRefName: 'd' }, 'EXPECTED'),
      mine({ number: 10, headRefName: 'e', mergeStateStatus: 'CLEAN' }),
      mine({ number: 11, headRefName: 'f', mergeStateStatus: 'UNSTABLE' }),
    ]);
    const prs = await new ExecGhClient(run).deskPrs('me');
    expect(prs.map((p) => [p.number, p.kind, p.headRefName, p.crossRepository, p.failingChecks])).toEqual([
      [6, 'ci-passing', 'a', true, []],
      [7, 'ci-running', 'b', false, []],
      [8, 'ci-passing', 'c', false, []],
      [9, 'ci-running', 'd', false, []],
      [10, 'ci-passing', 'e', false, []],
      [11, 'ci-passing', 'f', false, []],
    ]);
    expect(calls).toHaveLength(1);
  });

  it('counts a PR whose failing checks are all optional as passing', async () => {
    const { run } = gh([mine()], [], [[build, preview]]);
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => [p.kind, p.failingChecks])).toEqual([['ci-passing', []]]);
  });

  it('puts red PRs first, then your others, then reviews', async () => {
    const { run } = gh([mine({ number: 1 }, 'SUCCESS'), mine({ number: 2 }), mine({ number: 3 }, 'PENDING')], [reviewPr], [[test]]);
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => [p.number, p.kind])).toEqual([
      [2, 'ci-failed'], [1, 'ci-passing'], [3, 'ci-running'], [9, 'review-requested'],
    ]);
  });

  it('rejects with the gh message when gh fails', async () => {
    await expect(new ExecGhClient(fake({}).run).deskPrs('me')).rejects.toThrow(/gh api graphql/);
  });

  it('keys a red PR to the head commit the follow-up read, so a push between the two queries keeps the key and the checks together', async () => {
    const { run } = gh([mine()], [], [[test]], false, 'def');
    const [pr] = await new ExecGhClient(run).deskPrs('me');
    expect(pr?.headOid).toBe('def');
  });

  it('rejects when the follow-up about required checks fails', async () => {
    const { run } = gh([mine()], [reviewPr], [], true);
    await expect(new ExecGhClient(run).deskPrs('me')).rejects.toThrow(/HTTP 502/);
  });
});

describe('repoFromPrUrl', () => {
  it('extracts owner/name', () => {
    expect(repoFromPrUrl('https://github.com/factorialco/factorial/pull/115760')).toBe('factorialco/factorial');
    expect(repoFromPrUrl('not a url')).toBeNull();
  });
});

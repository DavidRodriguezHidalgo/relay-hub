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
  const mine = (over: Record<string, unknown> = {}, rollup: unknown = undefined) => ({
    number: 5, url: 'https://github.com/o/r/pull/5', title: 'Mine', mergeStateStatus: 'BLOCKED',
    repository: { nameWithOwner: 'o/r' }, author: { login: 'me' },
    commits: { nodes: [{ commit: { oid: 'abc', statusCheckRollup: rollup === undefined ? {
      state: 'FAILURE',
      contexts: { nodes: [
        { __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', checkSuite: { workflowRun: { workflow: { name: 'CI' } } } },
        { __typename: 'CheckRun', name: 'build', conclusion: 'SUCCESS', checkSuite: { workflowRun: { workflow: { name: 'CI' } } } },
        { __typename: 'StatusContext', context: 'ci/lint', state: 'ERROR' },
      ] },
    } : rollup } }] },
    ...over,
  });
  const reviewPr = {
    number: 9, url: 'https://github.com/o/r/pull/9', title: 'Theirs', repository: { nameWithOwner: 'o/r' }, author: { login: 'ana' },
  };
  const reply = (m: unknown[], r: unknown[] = []) => ({ 'api graphql': { data: { mine: { nodes: m }, review: { nodes: r } } } });

  it('asks once, with both searches built from the viewer login', async () => {
    const { run, calls } = fake(reply([]));
    await new ExecGhClient(run).deskPrs('me');
    expect(calls).toHaveLength(1);
    const args = calls[0]!.args;
    expect(args.slice(0, 2)).toEqual(['api', 'graphql']);
    expect(args).toContain('mine=is:pr is:open author:me archived:false sort:updated-desc');
    expect(args).toContain('review=is:pr is:open user-review-requested:me archived:false sort:updated-desc');
    expect(args.find((a) => a.startsWith('query='))).not.toContain('author:me');
  });

  it('reports own blocked PRs with a failing rollup, and the PRs awaiting the viewer review', async () => {
    const { run } = fake(reply([mine()], [reviewPr]));
    expect(await new ExecGhClient(run).deskPrs('me')).toEqual([
      { kind: 'ci-failed', repo: 'o/r', number: 5, url: 'https://github.com/o/r/pull/5', title: 'Mine', author: 'me', headOid: 'abc', failingChecks: ['CI / test', 'ci/lint'] },
      { kind: 'review-requested', repo: 'o/r', number: 9, url: 'https://github.com/o/r/pull/9', title: 'Theirs', author: 'ana', headOid: '', failingChecks: [] },
    ]);
  });

  it('reports a PR whose rollup state is ERROR', async () => {
    const { run } = fake(reply([mine({}, {
      state: 'ERROR',
      contexts: { nodes: [{ __typename: 'StatusContext', context: 'ci/lint', state: 'ERROR' }] },
    })]));
    expect((await new ExecGhClient(run).deskPrs('me')).map((p) => [p.kind, p.failingChecks])).toEqual([['ci-failed', ['ci/lint']]]);
  });

  it('skips own PRs that are CLEAN or UNSTABLE (only optional checks red), or whose rollup is not FAILURE', async () => {
    const { run } = fake(reply([
      mine({ mergeStateStatus: 'CLEAN' }),
      mine({ number: 4, mergeStateStatus: 'UNSTABLE' }),
      mine({ number: 6 }, { state: 'SUCCESS', contexts: { nodes: [] } }),
      mine({ number: 7 }, { state: 'PENDING', contexts: { nodes: [] } }),
      mine({ number: 8 }, null),
    ]));
    expect(await new ExecGhClient(run).deskPrs('me')).toEqual([]);
  });

  it('rejects with the gh message when gh fails', async () => {
    await expect(new ExecGhClient(fake({}).run).deskPrs('me')).rejects.toThrow(/gh api graphql/);
  });
});

describe('repoFromPrUrl', () => {
  it('extracts owner/name', () => {
    expect(repoFromPrUrl('https://github.com/factorialco/factorial/pull/115760')).toBe('factorialco/factorial');
    expect(repoFromPrUrl('not a url')).toBeNull();
  });
});

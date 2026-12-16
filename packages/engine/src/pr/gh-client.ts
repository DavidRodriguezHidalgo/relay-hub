import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DeskPr, PrRequest, PrReview, PrReviewer } from '@relay/shared';
import { isFailingConclusion } from './snapshot';

const exec = promisify(execFile);
const VIEW_FIELDS =
  'number,url,title,state,headRefName,headRefOid,baseRefName,mergeable,mergeStateStatus,isCrossRepository';

/** What Relay needs to know about one PR. */
export interface PrData {
  number: number;
  url: string;
  title: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus: string;
  /** The head branch lives in a fork. */
  isCrossRepository: boolean;
}

export interface PrRef {
  repo: string;
  number: number;
  url: string;
}

export interface GhClient {
  viewer(): Promise<string>;
  viewPr(repo: string, number: number): Promise<PrData>;
  findPrForBranch(cwd: string, branch: string): Promise<PrRef | null>;
  /** The viewer's open PRs with their CI state, red first, then the open PRs whose review the viewer was asked for. */
  deskPrs(viewer: string): Promise<DeskPr[]>;
}

const PR_FIELDS = 'number url title repository { nameWithOwner } author { login }';
const DESK_QUERY = `query($mine: String!, $review: String!) {
  mine: search(query: $mine, type: ISSUE, first: 50) {
    nodes { ... on PullRequest {
      ${PR_FIELDS} mergeStateStatus headRefName isCrossRepository
      commits(last: 1) { nodes { commit { oid statusCheckRollup { state } } } }
      reviewDecision mergeable baseRefName baseRefOid
      latestReviews(first: 20) { nodes { id author { __typename login } state submittedAt } }
      reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { author { login } } } } }
      reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on Team { slug name } ... on User { login name } } } }
    } }
  }
  review: search(query: $review, type: ISSUE, first: 50) {
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;

/** The checks on the head commit of PR `i`, each saying whether that PR requires it. */
const checksOf = (i: number) => `pr${i}: repository(owner: $o${i}, name: $r${i}) { pullRequest(number: $n${i}) {
    commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { nodes {
      __typename
      ... on CheckRun { name conclusion isRequired(pullRequestNumber: $n${i}) checkSuite { workflowRun { workflow { name } } } }
      ... on StatusContext { context state isRequired(pullRequestNumber: $n${i}) }
    } } } } } }
  } }`;

type GqlPr = {
  number: number;
  url: string;
  title: string;
  repository: { nameWithOwner: string };
  author: { login: string } | null;
  mergeStateStatus?: string;
  headRefName?: string;
  isCrossRepository?: boolean;
  commits?: { nodes: { commit: { oid: string; statusCheckRollup: { state: string } | null } }[] };
  reviewDecision?: PrReview['decision'];
  mergeable?: string;
  baseRefName?: string;
  baseRefOid?: string;
  latestReviews?: { nodes: { id?: string; author: { __typename: string; login: string } | null; state: string; submittedAt: string | null }[] };
  reviewThreads?: { nodes: { id: string; isResolved: boolean; comments: { nodes: { author: { login: string } | null }[] } }[] };
  reviewRequests?: { nodes: { requestedReviewer: { __typename: string; slug?: string; login?: string; name?: string } | null }[] };
};
type GqlContext = {
  __typename: string;
  name?: string;
  conclusion?: string | null;
  checkSuite?: { workflowRun?: { workflow?: { name?: string } } | null };
  context?: string;
  state?: string;
  isRequired?: boolean;
};
type GqlChecks = { pullRequest: { commits: { nodes: { commit: { oid: string; statusCheckRollup: { contexts: { nodes: GqlContext[] } } | null } }[] } } | null } | null;

/** A review that is still PENDING has no submittedAt and is not part of the review state. */
const SUBMITTED_STATES: readonly string[] = ['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED'];

const reviewOf = (pr: GqlPr): PrReview => ({
  decision: pr.reviewDecision ?? null,
  reviews: (pr.latestReviews?.nodes ?? [])
    .flatMap((r): PrReviewer[] =>
      typeof r.id === 'string' && r.author && r.submittedAt && SUBMITTED_STATES.includes(r.state as PrReviewer['state'])
        ? [{ id: r.id, login: r.author.login, state: r.state as PrReviewer['state'], at: r.submittedAt, bot: r.author.__typename === 'Bot' }]
        : [])
    .sort((a, b) => b.at.localeCompare(a.at)),
  threads: (pr.reviewThreads?.nodes ?? []).filter((t) => !t.isResolved).map((t) => ({ id: t.id, author: t.comments.nodes[0]?.author?.login ?? null })),
  conflicting: pr.mergeable === 'CONFLICTING' ? true : pr.mergeable === 'MERGEABLE' ? false : null,
  requests: (pr.reviewRequests?.nodes ?? []).flatMap((n): PrRequest[] => {
    const r = n.requestedReviewer;
    if (r?.__typename === 'Team' && r.slug) return [{ kind: 'team', slug: r.slug, name: r.name ?? '' }];
    if (r?.__typename === 'User' && r.login) return [{ kind: 'user', login: r.login, name: r.name ?? '' }];
    return [];
  }),
  baseRefName: pr.baseRefName ?? '',
  baseOid: pr.baseRefOid ?? '',
});

const isFailingContext = (c: GqlContext) =>
  isFailingConclusion((c.__typename === 'StatusContext' ? c.state : c.conclusion) ?? null);
const checkName = (c: GqlContext) => {
  if (c.__typename === 'StatusContext') return c.context ?? '';
  const workflow = c.checkSuite?.workflowRun?.workflow?.name;
  return workflow ? `${workflow} / ${c.name ?? ''}` : (c.name ?? '');
};

/** Runs `gh` with the given arguments and returns its stdout. */
export type RunGh = (args: string[], opts?: { cwd?: string }) => Promise<string>;

const defaultRun: RunGh = async (args, opts) => {
  try {
    const { stdout } = await exec('gh', args, { cwd: opts?.cwd, timeout: 30_000, maxBuffer: 20 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed${stderr ? `: ${stderr}` : ''}`);
  }
};

/** https://github.com/owner/name/pull/1 → owner/name */
export function repoFromPrUrl(url: string): string | null {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts.length >= 3 && parts[2] === 'pull' ? `${parts[0]}/${parts[1]}` : null;
  } catch {
    return null;
  }
}

/** Talks to GitHub through the `gh` CLI, so it acts with the user's own login. */
export class ExecGhClient implements GhClient {
  constructor(private readonly run: RunGh = defaultRun) {}

  async viewer(): Promise<string> {
    return (await this.run(['api', 'user', '--jq', '.login'])).trim();
  }

  async viewPr(repo: string, number: number): Promise<PrData> {
    const raw = JSON.parse(
      await this.run(['pr', 'view', String(number), '--repo', repo, '--json', VIEW_FIELDS]),
    ) as Record<string, unknown>;
    return {
      number: raw.number as number,
      url: raw.url as string,
      title: raw.title as string,
      state: raw.state as PrData['state'],
      headRefName: raw.headRefName as string,
      headRefOid: raw.headRefOid as string,
      baseRefName: raw.baseRefName as string,
      mergeable: raw.mergeable as PrData['mergeable'],
      mergeStateStatus: raw.mergeStateStatus as string,
      isCrossRepository: raw.isCrossRepository as boolean,
    };
  }

  async findPrForBranch(cwd: string, branch: string): Promise<PrRef | null> {
    const rows = JSON.parse(
      await this.run(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url', '--limit', '1'], { cwd }),
    ) as { number: number; url: string }[];
    const row = rows[0];
    const repo = row ? repoFromPrUrl(row.url) : null;
    return row && repo ? { repo, number: row.number, url: row.url } : null;
  }

  async deskPrs(viewer: string): Promise<DeskPr[]> {
    const { data } = JSON.parse(await this.run([
      'api', 'graphql',
      '-f', `query=${DESK_QUERY}`,
      '-f', `mine=is:pr is:open author:${viewer} archived:false sort:updated-desc`,
      '-f', `review=is:pr is:open user-review-requested:${viewer} archived:false sort:updated-desc`,
    ])) as {
      data: { mine: { nodes: GqlPr[] }; review: { nodes: GqlPr[] } };
    };
    const base = (pr: GqlPr) => ({
      repo: pr.repository.nameWithOwner,
      number: pr.number,
      url: pr.url,
      title: pr.title,
      author: pr.author?.login ?? '',
    });
    const mineBase = (pr: GqlPr, headOid: string) => ({
      ...base(pr), headOid, failingChecks: [], headRefName: pr.headRefName ?? '', crossRepository: pr.isCrossRepository ?? false, review: reviewOf(pr),
    });
    const rows = data.mine.nodes.map((pr) => {
      const commit = pr.commits?.nodes[0]?.commit;
      const state = commit?.statusCheckRollup?.state;
      const headOid = commit?.oid ?? '';
      if (state === 'PENDING' || state === 'EXPECTED') return { pr, headOid, kind: 'ci-running' as const };
      // CLEAN and UNSTABLE mean no required check failed, so only the rest need asking about
      const mayBeRed = !!state && isFailingConclusion(state) && pr.mergeStateStatus !== 'CLEAN' && pr.mergeStateStatus !== 'UNSTABLE';
      return { pr, headOid, kind: mayBeRed ? ('ci-failed' as const) : ('ci-passing' as const) };
    });
    const candidates = rows.filter((r) => r.kind === 'ci-failed');
    const heads = await this.requiredChecks(candidates.map(({ pr }) => pr));
    const mine: DeskPr[] = rows.map((row) => {
      const { pr, headOid, kind } = row;
      if (kind !== 'ci-failed') return { kind, ...mineBase(pr, headOid) };
      // the follow-up reads the head as it is now, so a push between the two queries keeps the key and the checks on one commit
      const { oid = headOid, contexts = [] } = heads[candidates.indexOf(row)] ?? {};
      const red = contexts.filter(isFailingContext);
      // a repo that requires no check counts every red one
      const counted = contexts.some((c) => c.isRequired) ? red.filter((c) => c.isRequired) : red;
      if (counted.length === 0) return { kind: 'ci-passing', ...mineBase(pr, oid) };
      return { kind, ...mineBase(pr, oid), failingChecks: counted.map(checkName).sort() };
    });
    const review: DeskPr[] = data.review.nodes.map((pr) => ({
      kind: 'review-requested' as const, ...base(pr), headOid: '', failingChecks: [], headRefName: '', crossRepository: false, review: null,
    }));
    return [...mine.filter((pr) => pr.kind === 'ci-failed'), ...mine.filter((pr) => pr.kind !== 'ci-failed'), ...review];
  }

  /** Each PR's head commit and its checks, in the order given, in one query. */
  private async requiredChecks(prs: GqlPr[]): Promise<({ oid: string; contexts: GqlContext[] } | null)[]> {
    if (prs.length === 0) return [];
    const params = prs.map((_, i) => `$o${i}: String!, $r${i}: String!, $n${i}: Int!`).join(', ');
    const query = `query(${params}) {\n  ${prs.map((_, i) => checksOf(i)).join('\n  ')}\n}`;
    const vars = prs.flatMap((pr, i) => {
      const [owner = '', name = ''] = pr.repository.nameWithOwner.split('/');
      return ['-f', `o${i}=${owner}`, '-f', `r${i}=${name}`, '-F', `n${i}=${pr.number}`];
    });
    const { data } = JSON.parse(await this.run(['api', 'graphql', '-f', `query=${query}`, ...vars])) as {
      data: Record<string, GqlChecks>;
    };
    return prs.map((_, i) => {
      const commit = data[`pr${i}`]?.pullRequest?.commits.nodes[0]?.commit;
      return commit ? { oid: commit.oid, contexts: commit.statusCheckRollup?.contexts.nodes ?? [] } : null;
    });
  }
}

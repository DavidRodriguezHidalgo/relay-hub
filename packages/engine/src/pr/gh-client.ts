import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DeskPr } from '@relay/shared';
import { isFailingConclusion } from './snapshot';

const exec = promisify(execFile);
const VIEW_FIELDS =
  'number,url,title,state,headRefName,headRefOid,baseRefName,mergeable,mergeStateStatus';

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
  /** The viewer's open PRs with failing CI, and the open PRs whose review the viewer was asked for. */
  deskPrs(viewer: string): Promise<DeskPr[]>;
}

const PR_FIELDS = 'number url title repository { nameWithOwner } author { login }';
const DESK_QUERY = `query($mine: String!, $review: String!) {
  mine: search(query: $mine, type: ISSUE, first: 50) {
    nodes { ... on PullRequest {
      ${PR_FIELDS} mergeStateStatus
      commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name conclusion checkSuite { workflowRun { workflow { name } } } }
        ... on StatusContext { context state }
      } } } } } }
    } }
  }
  review: search(query: $review, type: ISSUE, first: 50) {
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;

type GqlPr = {
  number: number;
  url: string;
  title: string;
  repository: { nameWithOwner: string };
  author: { login: string } | null;
  mergeStateStatus?: string;
  commits?: { nodes: { commit: { oid: string; statusCheckRollup: { state: string; contexts: { nodes: GqlContext[] } } | null } }[] };
};
type GqlContext = {
  __typename: string;
  name?: string;
  conclusion?: string | null;
  checkSuite?: { workflowRun?: { workflow?: { name?: string } } | null };
  context?: string;
  state?: string;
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
    const failing: DeskPr[] = data.mine.nodes.flatMap((pr) => {
      const commit = pr.commits?.nodes[0]?.commit;
      const rollup = commit?.statusCheckRollup;
      // CLEAN and UNSTABLE mean no required check failed: whatever is red is optional
      if (!commit || !rollup || !isFailingConclusion(rollup.state) || pr.mergeStateStatus === 'CLEAN' || pr.mergeStateStatus === 'UNSTABLE') return [];
      const failingChecks = rollup.contexts.nodes
        .flatMap((c) => {
          if (c.__typename === 'StatusContext') return isFailingConclusion(c.state ?? null) ? [c.context ?? ''] : [];
          if (!isFailingConclusion(c.conclusion ?? null)) return [];
          const workflow = c.checkSuite?.workflowRun?.workflow?.name;
          return [workflow ? `${workflow} / ${c.name ?? ''}` : (c.name ?? '')];
        })
        .sort();
      return [{ kind: 'ci-failed' as const, ...base(pr), headOid: commit.oid, failingChecks }];
    });
    const review: DeskPr[] = data.review.nodes.map((pr) => ({
      kind: 'review-requested' as const, ...base(pr), headOid: '', failingChecks: [],
    }));
    return [...failing, ...review];
  }
}

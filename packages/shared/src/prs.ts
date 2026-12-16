export interface PrReviewer {
  login: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED';
  at: string;
  bot: boolean;
}

export type PrRequest = { kind: 'team'; slug: string; name: string } | { kind: 'user'; login: string; name: string };

/** Where one of the user's own PRs stands in review. */
export interface PrReview {
  decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  /** Latest review per reviewer, newest first. */
  reviews: PrReviewer[];
  unresolvedThreads: number;
  /** mergeable === 'CONFLICTING' */
  conflicting: boolean;
  /** Open review requests, bots excluded. */
  requests: PrRequest[];
  baseRefName: string;
}

/** A PR on the virtual office desk: one of the user's own with its CI state, or one awaiting the user's review. */
export interface DeskPr {
  kind: 'ci-failed' | 'ci-running' | 'ci-passing' | 'review-requested';
  /** owner/name */
  repo: string;
  number: number;
  url: string;
  title: string;
  /** Author login. */
  author: string;
  /** Head commit of the PR; '' for review-requested. */
  headOid: string;
  /** Sorted names of the failing checks; [] for review-requested. */
  failingChecks: string[];
  /** Head branch name; '' for review-requested. */
  headRefName: string;
  /** The head branch lives in a fork. */
  crossRepository: boolean;
  /** Review state of the user's own PRs; null for review-requested. */
  review: PrReview | null;
}

export interface PrDeskState {
  prs: DeskPr[];
  error: string | null;
  checkedAt: string | null;
}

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
}

export interface PrDeskState {
  prs: DeskPr[];
  error: string | null;
  checkedAt: string | null;
}

/** A PR that needs the user's attention on the virtual office desk. */
export interface DeskPr {
  kind: 'ci-failed' | 'review-requested';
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
}

export interface PrDeskState {
  prs: DeskPr[];
  error: string | null;
  checkedAt: string | null;
}

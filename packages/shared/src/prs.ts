export interface PrReviewer {
  id: string;
  login: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED';
  at: string;
  bot: boolean;
}

export type PrRequest = { kind: 'team'; slug: string; name: string } | { kind: 'user'; login: string; name: string };

/** An unresolved review thread; `author` is the login of its first comment. */
export interface PrThread {
  id: string;
  author: string | null;
}

/** Where one of the user's own PRs stands in review. */
export interface PrReview {
  decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  /** Latest review per reviewer, newest first. */
  reviews: PrReviewer[];
  /** Unresolved review threads. */
  threads: PrThread[];
  /** mergeable: CONFLICTING is true, MERGEABLE false, null while GitHub has not computed it (UNKNOWN). */
  conflicting: boolean | null;
  /** Open review requests, bots excluded. */
  requests: PrRequest[];
  baseRefName: string;
  baseOid: string;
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

/** A new review on one of the user's own PRs that alerts: a dismissed one never does. */
export interface PrReviewAlert { pr: DeskPr; review: PrReviewer & { state: Exclude<PrReviewer['state'], 'DISMISSED'> } }

export interface PrDeskState {
  prs: DeskPr[];
  error: string | null;
  checkedAt: string | null;
}

/** Who a review request goes to: a Slack channel (no '#') or a person, as a DM, by GitHub login and name. */
export type AskRecipient = { channel: string } | { dm: string; name: string };

/** What the ask-for-review dialog shows for one of the user's PRs. */
export interface AskPreview {
  url: string;
  teams: { name: string; slug: string; channel: string | null }[];
  people: { login: string; name: string }[];
  message: string;
  lastAsk: { at: string; to: string[] } | null;
}

/** The outcome for one recipient; `to` is '#channel' or '@login'. */
export interface AskResult {
  to: string;
  sent: boolean;
  problem: string | null;
}

const CHANNEL_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/;

/** A typed Slack channel as Relay takes it: trimmed, without a leading '#', lowercase; null when that is not a channel name. */
export function parseChannel(text: string): string | null {
  const name = text.trim().replace(/^#/, '').toLowerCase();
  return CHANNEL_NAME.test(name) ? name : null;
}

/** A problem autofix hands to a PR's fix agent: red CI, a changes-requested review, an unresolved thread, or a conflict with the base branch `base`. */
export type AutofixTrigger =
  | { kind: 'ci'; checks: string[] }
  | { kind: 'review'; login: string }
  | { kind: 'thread'; id: string }
  | { kind: 'conflict'; base: string };

/** A PR with autofix on; `error` is why its last launch or message failed, or why it is paused. */
export interface AutofixEntry {
  url: string;
  repo: string;
  number: number;
  error: string | null;
  /** Launches and messages in a row since the user last spoke to the PR's agent or switched autofix on. */
  streak: number;
}

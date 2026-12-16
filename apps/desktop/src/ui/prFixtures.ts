import type { AskPreview, DeskPr, PrReview, PrThread } from '@relay/shared';

/** `n` unresolved threads opened by `ana`. */
export const threadsFixture = (n: number): PrThread[] => Array.from({ length: n }, (_, i) => ({ id: `T${i}`, author: 'ana' }));

export const reviewFixture = (over: Partial<PrReview> = {}): PrReview => ({
  decision: 'REVIEW_REQUIRED',
  reviews: [],
  threads: [],
  conflicting: false,
  requests: [],
  baseRefName: 'main',
  baseOid: 'b1',
  ...over,
});

/** One of the user's own PRs, with its review state. */
export const ownPrFixture = (over: Partial<Omit<DeskPr, 'review'>> & { review?: PrReview } = {}): DeskPr & { review: PrReview } => ({
  kind: 'ci-passing', repo: 'demo/relay', number: 7, url: 'https://github.com/demo/relay/pull/7', title: 'DEMO-12 Fix flaky login',
  author: 'me', headOid: 'abc', failingChecks: [], headRefName: 'feat/login', crossRepository: false, review: reviewFixture(), ...over,
});

export const previewFixture = (over: Partial<AskPreview> = {}): AskPreview => ({
  url: 'https://github.com/demo/relay/pull/7',
  teams: [{ name: 'Payroll', slug: 'payroll', channel: 'team-payroll' }, { name: 'Finance', slug: 'finance', channel: null }],
  people: [{ login: 'ana', name: 'Ana Pérez' }],
  message: 'Please if you can review this when you have a moment: https://github.com/demo/relay/pull/7',
  lastAsk: null,
  ...over,
});

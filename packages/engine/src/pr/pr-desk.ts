import { EventEmitter } from 'node:events';
import type { DeskPr, PrDeskState, PrReviewAlert, PrReviewer } from '@relay/shared';
import type { SessionStore } from '../store/session-store';
import type { GhClient } from './gh-client';

export const PR_DESK_POLL_INTERVAL_MS = 300_000;

const SEEN_KEY = 'prDesk.seen';
const REVIEWS_SEEN_KEY = 'prDesk.reviewsSeen';
/**
 * How many seen review ids are remembered; a PR can drop out of a poll (only 50 are fetched) and come back, so ids outlive it.
 * At least 50 PRs × 20 latest reviews, the most one poll returns (gh-client.ts DESK_QUERY), so the current ids always fit.
 */
const SEEN_REVIEW_LIMIT = 1000;
/** How many alerted failing commits are remembered. */
const SEEN_CI_LIMIT = 500;

export interface PrDeskOptions { gh: GhClient; store: SessionStore; intervalMs?: number; now?: () => Date }

/** Identity of one alert: a failing head commit, or an open review request; null for a PR that is running or passing, which never alerts. */
export const deskKey = (pr: DeskPr): string | null => {
  if (pr.kind === 'ci-failed') return `ci:${pr.url}@${pr.headOid}`;
  return pr.kind === 'review-requested' ? `review:${pr.url}` : null;
};

/**
 * The keys to remember after a poll. A failing commit stays remembered while CI is re-run, so the
 * same commit failing again does not alert twice; the last SEEN_CI_LIMIT are kept. A review
 * request is forgotten once it goes, so one that comes back alerts again.
 */
function nextSeen(seen: Set<string> | null, current: string[]): string[] {
  const ci = [...(seen ?? [])].filter((k) => k.startsWith('ci:') && !current.includes(k));
  const all = [...ci, ...current];
  const overflow = all.filter((k) => k.startsWith('ci:')).length - SEEN_CI_LIMIT;
  return overflow > 0 ? all.slice(overflow) : all;
}

/** Polls `gh` for the PRs that need the user, and alerts on each one not already alerted. */
type DeskEvents = { state: [PrDeskState]; alert: [DeskPr]; review: [PrReviewAlert] };

export class PrDesk extends EventEmitter<DeskEvents> {
  private readonly gh: GhClient;
  private readonly store: SessionStore;
  private readonly intervalMs: number;
  private readonly now: () => Date;
  private viewer: string | null = null;
  private current: PrDeskState = { prs: [], error: null, checkedAt: null };
  private timer: NodeJS.Timeout | null = null;
  private pass: Promise<void> | null = null;

  constructor(opts: PrDeskOptions) {
    super();
    this.gh = opts.gh;
    this.store = opts.store;
    this.intervalMs = opts.intervalMs ?? PR_DESK_POLL_INTERVAL_MS;
    this.now = opts.now ?? (() => new Date());
  }

  state(): PrDeskState { return { ...this.current, prs: [...this.current.prs] }; }

  /** The GitHub login the desk polls for; null until the first poll has read it. */
  viewerLogin(): string | null { return this.viewer; }

  /** One pass; a call during a pass shares it. */
  poll(): Promise<void> {
    this.pass ??= this.run().finally(() => {
      this.pass = null;
    });
    return this.pass;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), this.intervalMs);
    this.timer.unref?.();
    void this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async run(): Promise<void> {
    let fresh: DeskPr[];
    let freshReviews: PrReviewAlert[];
    try {
      this.viewer ??= await this.gh.viewer();
      const prs = await this.gh.deskPrs(this.viewer);
      const seen = this.loadSeen(SEEN_KEY);
      this.store.setMeta(SEEN_KEY, JSON.stringify(nextSeen(seen, prs.flatMap((pr) => deskKey(pr) ?? []))));
      this.current = { prs, error: null, checkedAt: this.now().toISOString() };
      const reviewsSeen = this.loadSeen(REVIEWS_SEEN_KEY);
      const reviews = prs.flatMap((pr) => (pr.review?.reviews ?? []).map((review) => ({ pr, review })));
      const currentIds = new Set(reviews.map((a) => a.review.id));
      // current ids go last, so the cap only ever drops ids of reviews no longer on a polled PR
      const keptIds = [...(reviewsSeen ?? [])].filter((id) => !currentIds.has(id));
      this.store.setMeta(REVIEWS_SEEN_KEY, JSON.stringify([...keptIds, ...currentIds].slice(-SEEN_REVIEW_LIMIT)));
      freshReviews = reviewsSeen ? reviews.filter((a): a is PrReviewAlert => !reviewsSeen.has(a.review.id) && this.alertsOnReview(a)) : [];
      fresh = seen ? prs.filter((pr) => { const key = deskKey(pr); return key !== null && !seen.has(key); }) : [];
    } catch (err) {
      this.current = { ...this.current, error: err instanceof Error ? err.message : String(err) };
      this.emitSafely('state', this.state());
      return;
    }
    this.emitSafely('state', this.state());
    for (const pr of fresh) this.emitSafely('alert', pr);
    for (const a of freshReviews) this.emitSafely('review', a);
  }

  /** Calls every listener even when one throws, so one bad listener cannot stop the others or the poll. */
  private emitSafely<K extends keyof DeskEvents>(event: K, ...args: DeskEvents[K]): void {
    for (const listener of this.rawListeners(event) as ((...a: DeskEvents[K]) => void)[]) {
      try {
        listener(...args);
      } catch (err) {
        console.error(`PR desk ${event} listener failed`, err);
      }
    }
  }

  /** A review by someone else, not a bot, that is not dismissed. */
  private alertsOnReview({ review }: { review: PrReviewer }): boolean {
    return review.login.toLowerCase() !== this.viewer?.toLowerCase() && !review.bot && review.state !== 'DISMISSED';
  }

  /** The stored set under `key`, or null when none are stored or the stored value is unreadable. */
  private loadSeen(key: string): Set<string> | null {
    const raw = this.store.getMeta(key);
    if (raw === null) return null;
    try {
      return new Set<string>(JSON.parse(raw) as string[]);
    } catch {
      return null;
    }
  }
}

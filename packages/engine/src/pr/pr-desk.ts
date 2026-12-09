import { EventEmitter } from 'node:events';
import type { DeskPr, PrDeskState } from '@relay/shared';
import type { SessionStore } from '../store/session-store';
import type { GhClient } from './gh-client';

export const PR_DESK_POLL_INTERVAL_MS = 300_000;

const SEEN_KEY = 'prDesk.seen';

export interface PrDeskOptions { gh: GhClient; store: SessionStore; intervalMs?: number; now?: () => Date }

/** Identity of one alert: a failing head commit, or an open review request. */
export const deskKey = (pr: DeskPr): string => (pr.kind === 'ci-failed' ? `ci:${pr.url}@${pr.headOid}` : `review:${pr.url}`);

/** Polls `gh` for the PRs that need the user, and alerts on each one not already alerted. */
export class PrDesk extends EventEmitter<{ state: [PrDeskState]; alert: [DeskPr] }> {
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
    try {
      this.viewer ??= await this.gh.viewer();
      const prs = await this.gh.deskPrs(this.viewer);
      const raw = this.store.getMeta(SEEN_KEY);
      const seen = raw === null ? null : new Set<string>(JSON.parse(raw) as string[]);
      // keys absent from this poll are dropped, so a PR that returns alerts again
      this.store.setMeta(SEEN_KEY, JSON.stringify(prs.map(deskKey)));
      this.current = { prs, error: null, checkedAt: this.now().toISOString() };
      this.emit('state', this.state());
      if (seen) for (const pr of prs) if (!seen.has(deskKey(pr))) this.emit('alert', pr);
    } catch (err) {
      this.current = { ...this.current, error: err instanceof Error ? err.message : String(err) };
      this.emit('state', this.state());
    }
  }
}

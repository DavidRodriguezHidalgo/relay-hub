import { EventEmitter } from 'node:events';
import type { Agent, AutofixEntry, AutofixTrigger, DeskPr } from '@relay/shared';
import { autofixMessage } from '../agents/agent-prompt';
import type { SessionStore } from '../store/session-store';

const ENTRIES_KEY = 'autofix.prs';
const handledKey = (url: string) => `autofix.handled.${url}`;
/** How many handled trigger keys are remembered per PR. */
const HANDLED_LIMIT = 500;
/** Acts in a row after which autofix pauses on a PR until the user speaks to its agent. */
export const AUTOFIX_STREAK_LIMIT = 3;
export const AUTOFIX_PAUSED = 'En pausa tras 3 arreglos seguidos sin que escribas al agente. Escríbele o vuelve a activar Autofix.';
/** Agent states in which new triggers wait, unhandled, for a later poll. */
const BUSY: Agent['state'][] = ['starting', 'working', 'needs-you'];

/** The problems a PR has now, each under the key that makes it count once. */
export function autofixTriggers(pr: DeskPr, viewer: string): { key: string; trigger: AutofixTrigger }[] {
  const review = pr.review;
  if (!review) return [];
  const me = viewer.toLowerCase();
  return [
    ...(pr.kind === 'ci-failed' ? [{ key: `ci:${pr.headOid}`, trigger: { kind: 'ci', checks: pr.failingChecks } as const }] : []),
    ...review.reviews
      .filter((r) => r.state === 'CHANGES_REQUESTED')
      .map((r) => ({ key: `review:${r.id}`, trigger: { kind: 'review', login: r.login } as const })),
    ...review.threads
      .filter((t) => t.author?.toLowerCase() !== me)
      .map((t) => ({ key: `thread:${t.id}`, trigger: { kind: 'thread', id: t.id } as const })),
    ...(review.conflicting === true
      ? [{ key: `conflict:${pr.headOid}:${review.baseOid}`, trigger: { kind: 'conflict', base: review.baseRefName } as const }]
      : []),
  ];
}

export interface AutofixOptions {
  store: SessionStore;
  viewPr(repo: string, number: number): Promise<{ state: string }>;
  agentOnPr(repo: string, number: number): Agent | null;
  launch(repo: string, number: number, triggers: AutofixTrigger[]): Promise<unknown>;
  message(agentId: string, text: string): Promise<unknown>;
}

/** Per PR with autofix on, hands each new problem to the PR's fix agent, starting one when it has none. */
export class Autofix extends EventEmitter<{ changed: [AutofixEntry[]] }> {
  /** The tail of the serialised runs and switches. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly opts: AutofixOptions) {
    super();
  }

  entries(): AutofixEntry[] {
    return this.load<AutofixEntry>(ENTRIES_KEY).map((e) => ({ ...e, streak: typeof e.streak === 'number' ? e.streak : 0 }));
  }

  /** On saves the entry, records the reviews already there as handled and acts on the rest; off drops the entry and its keys. */
  set(pr: DeskPr, on: boolean, viewer: string): Promise<void> {
    return this.serial(async () => {
      const others = this.entries().filter((e) => e.url !== pr.url);
      if (!on) {
        this.save(others);
        this.opts.store.setMeta(handledKey(pr.url), null);
        this.changed();
        return;
      }
      this.save([...others, { url: pr.url, repo: pr.repo, number: pr.number, error: null, streak: 0 }]);
      const reviews = autofixTriggers(pr, viewer).flatMap((t) => (t.trigger.kind === 'review' ? [t.key] : []));
      this.handle(pr.url, reviews);
      this.changed();
      await this.act(pr, viewer);
    });
  }

  /** Acts on each entry's new triggers in `prs`, and switches off entries whose PR is gone and merged or closed. */
  run(prs: DeskPr[], viewer: string): Promise<void> {
    return this.serial(async () => {
      for (const entry of this.entries()) {
        try {
          await this.runOne(entry, prs, viewer);
        } catch (err) {
          this.update(entry.url, { error: err instanceof Error ? err.message : String(err) });
        }
      }
    });
  }

  /** Resets the brake on the PR `repo#number`, if it has autofix on; repo names compare case-insensitively. */
  userSpoke(repo: string, number: number): Promise<void> {
    return this.serial(async () => {
      const entry = this.entries().find((e) => e.number === number && e.repo.toLowerCase() === repo.toLowerCase());
      if (!entry || (entry.streak === 0 && entry.error !== AUTOFIX_PAUSED)) return;
      this.update(entry.url, { streak: 0, error: entry.error === AUTOFIX_PAUSED ? null : entry.error });
    });
  }

  private async runOne(entry: AutofixEntry, prs: DeskPr[], viewer: string): Promise<void> {
    const pr = prs.find((p) => p.url === entry.url);
    if (pr) return this.act(pr, viewer);
    const state = await this.opts.viewPr(entry.repo, entry.number).then((v) => v.state, () => null);
    if (state === 'MERGED' || state === 'CLOSED') {
      this.save(this.entries().filter((e) => e.url !== entry.url));
      this.opts.store.setMeta(handledKey(entry.url), null);
      this.changed();
    }
  }

  /** Saves `patch` on the entry for `url` and emits `changed`. */
  private update(url: string, patch: Partial<AutofixEntry>): void {
    this.save(this.entries().map((e) => (e.url === url ? { ...e, ...patch } : e)));
    this.changed();
  }

  private serial(fn: () => Promise<void>): Promise<void> {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The new triggers are marked handled before the launch or message, so a failure never repeats them. */
  private async act(pr: DeskPr, viewer: string): Promise<void> {
    const agent = this.opts.agentOnPr(pr.repo, pr.number);
    // a busy agent's own pushes would re-trigger it; its PR is read again at the first poll after its turn
    if (agent && BUSY.includes(agent.state)) return;
    const handled = new Set(this.load<string>(handledKey(pr.url)));
    const fresh = autofixTriggers(pr, viewer).filter((t) => !handled.has(t.key));
    if (fresh.length === 0) return;
    const entry = this.entries().find((e) => e.url === pr.url);
    const streak = entry?.streak ?? 0;
    if (streak >= AUTOFIX_STREAK_LIMIT) {
      if (entry?.error !== AUTOFIX_PAUSED) this.update(pr.url, { error: AUTOFIX_PAUSED });
      return;
    }
    this.handle(pr.url, fresh.map((t) => t.key));
    const triggers = fresh.map((t) => t.trigger);
    let error: string | null = null;
    try {
      if (agent) await this.opts.message(agent.id, autofixMessage(pr, triggers));
      else await this.opts.launch(pr.repo, pr.number, triggers);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    this.update(pr.url, { error, streak: streak + 1 });
  }

  /** Calls every listener even when one throws, so one bad listener cannot stop a run. */
  private changed(): void {
    const entries = this.entries();
    for (const listener of this.rawListeners('changed') as ((e: AutofixEntry[]) => void)[]) {
      try {
        listener(entries);
      } catch (err) {
        console.error('Autofix changed listener failed', err);
      }
    }
  }

  private handle(url: string, keys: string[]): void {
    const kept = this.load<string>(handledKey(url)).filter((k) => !keys.includes(k));
    this.opts.store.setMeta(handledKey(url), JSON.stringify([...kept, ...keys].slice(-HANDLED_LIMIT)));
  }

  private save(entries: AutofixEntry[]): void {
    this.opts.store.setMeta(ENTRIES_KEY, JSON.stringify(entries));
  }

  /** The stored array under `key`; [] when none is stored or it is unreadable. */
  private load<T>(key: string): T[] {
    try {
      const v: unknown = JSON.parse(this.opts.store.getMeta(key) ?? '[]');
      return Array.isArray(v) ? (v as T[]) : [];
    } catch {
      return [];
    }
  }
}

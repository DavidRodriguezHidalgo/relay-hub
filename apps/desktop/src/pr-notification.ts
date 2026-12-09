import type { DeskPr } from '@relay/shared';

/** The text of the notification for a PR that needs the user. */
export function prNotification(pr: DeskPr): { title: string; body: string } {
  const ref = `${pr.repo}#${pr.number}`;
  if (pr.kind === 'review-requested') return { title: `Te piden review en ${ref}`, body: `${pr.title} · ${pr.author}` };
  const checks = pr.failingChecks.slice(0, 3).join(', ');
  return { title: `CI rojo en ${ref}`, body: checks ? `${pr.title} · ${checks}` : pr.title };
}

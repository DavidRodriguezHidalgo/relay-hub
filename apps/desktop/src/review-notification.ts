import type { PrReviewAlert } from '@relay/shared';

const TITLES: Record<PrReviewAlert['review']['state'], (ref: string) => string> = {
  APPROVED: (ref) => `Aprobado: ${ref}`,
  CHANGES_REQUESTED: (ref) => `Piden cambios en ${ref}`,
  COMMENTED: (ref) => `Comentarios en ${ref}`,
  DISMISSED: (ref) => `Review descartada en ${ref}`,
};

/** The text of the notification for a new review on one of the user's PRs. */
export function reviewNotification({ pr, review }: PrReviewAlert): { title: string; body: string } {
  return { title: TITLES[review.state](`${pr.repo}#${pr.number}`), body: `${review.login} · ${pr.title}` };
}

import { describe, expect, it } from 'vitest';
import type { PrReviewAlert } from '@relay/shared';
import { ownPrFixture } from './ui/prFixtures';
import { reviewNotification } from './review-notification';

const alert = (state: PrReviewAlert['review']['state']): PrReviewAlert => ({
  pr: ownPrFixture({ repo: 'o/r', number: 7, title: 'Add X' }),
  review: { id: 'r1', login: 'ana', state, at: '2026-12-16T10:00:00Z', bot: false },
});

describe('reviewNotification', () => {
  it('tells an approval', () => {
    expect(reviewNotification(alert('APPROVED'))).toEqual({ title: 'Aprobado: o/r#7', body: 'ana · Add X' });
  });

  it('tells a request for changes', () => {
    expect(reviewNotification(alert('CHANGES_REQUESTED'))).toEqual({ title: 'Piden cambios en o/r#7', body: 'ana · Add X' });
  });

  it('tells a comment-only review', () => {
    expect(reviewNotification(alert('COMMENTED'))).toEqual({ title: 'Comentarios en o/r#7', body: 'ana · Add X' });
  });
});

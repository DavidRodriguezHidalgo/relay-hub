import type { GhClient } from '../src/pr/gh-client';

/** A GitHub that has nothing to say, for engine starts that are not about PRs. */
export const fakeGh: GhClient = {
  viewer: async () => 'me',
  viewPr: async () => { throw new Error('unused'); },
  findPrForBranch: async () => null,
  deskPrs: async () => [],
};

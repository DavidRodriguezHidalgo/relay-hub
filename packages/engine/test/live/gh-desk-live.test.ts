import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { basename, delimiter } from 'node:path';
import { promisify } from 'node:util';
import { ExecGhClient, type RunGh } from '../../src/pr/gh-client';

/**
 * Reads the desk from the real GitHub account through the user's own `gh`, read-only: it asks who
 * the viewer is and lists their red PRs and requested reviews, and changes nothing. Opt in with
 *
 *   RELAY_LIVE_GH=1 pnpm --filter @relay/engine exec vitest run test/live/gh-desk-live.test.ts
 *
 * `test/block-real-gh.ts` puts a failing `gh` first on PATH for every test, so this one runs `gh`
 * with that directory taken off PATH.
 */
const live = process.env.RELAY_LIVE_GH === '1';
const realPath = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((dir) => !basename(dir).startsWith('relay-no-gh-'))
  .join(delimiter);
const exec = promisify(execFile);
const realGh: RunGh = async (args) =>
  (await exec('gh', args, { env: { ...process.env, PATH: realPath }, timeout: 30_000, maxBuffer: 20 * 1024 * 1024 })).stdout;

describe.skipIf(!live)('deskPrs against the real GitHub account', () => {
  it('reads the viewer and their desk', async () => {
    const gh = new ExecGhClient(realGh);
    const viewer = await gh.viewer();
    expect(viewer).toMatch(/^[A-Za-z0-9-]+$/);
    const prs = await gh.deskPrs(viewer);
    for (const pr of prs) {
      expect(pr).toEqual({
        kind: expect.stringMatching(/^(ci-failed|review-requested)$/),
        repo: expect.stringMatching(/^[^/\s]+\/[^/\s]+$/),
        number: expect.any(Number),
        url: expect.stringMatching(/^https:\/\/github\.com\/.+\/pull\/\d+$/),
        title: expect.any(String),
        author: expect.any(String),
        headOid: pr.kind === 'ci-failed' ? expect.stringMatching(/^[0-9a-f]{40}$/) : '',
        failingChecks: expect.any(Array),
      });
      if (pr.kind === 'ci-failed') {
        expect(pr.failingChecks.length).toBeGreaterThan(0);
        expect(pr.author).toBe(viewer);
      }
    }
    console.log(`viewer ${viewer}: ${prs.filter((p) => p.kind === 'ci-failed').length} red, ${prs.filter((p) => p.kind === 'review-requested').length} to review`);
  }, 60_000);
});

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { RelayEngine } from '../src/relay-engine';

it('runs the blocking gh and acli, and an engine started without a fake gh reports it as the desk error', async () => {
  expect(() => execFileSync('gh', ['api', 'user'], { stdio: 'pipe' })).toThrow(/real gh is blocked in tests/);
  expect(() => execFileSync('acli', ['jira', 'auth', 'status'], { stdio: 'pipe' })).toThrow(/real acli is blocked in tests/);
  const root = await mkdtemp(join(tmpdir(), 'relay-guard-'));
  const engine = await RelayEngine.start({
    projectsDir: join(root, 'projects'),
    dbPath: join(root, 'relay.db'),
    git: { inspect: async () => ({ branch: null, repo: null }) },
  });
  try {
    await vi.waitFor(() => expect(engine.prs().error).toMatch(/real gh is blocked in tests/));
  } finally {
    await engine.close();
    await rm(root, { recursive: true, force: true });
  }
});

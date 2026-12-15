import { _electron as electron, type Page } from '@playwright/test';
import { copyFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

export const fixtures = resolve(__dirname, '../../../packages/engine/test/fixtures');
// The app sees stub `acli` and `gh` first, so no test reaches the real Jira or GitHub. A throwaway
// HOME keeps it out of the real ~/.claude, GIT_ALLOW_PROTOCOL stops its update check fetching from
// GitHub, and RELAY_NO_AGENT_RUNTIME stops it starting Claude Code, which signs in to the real
// Claude account.
export const env = (root: string) => ({
  ...process.env,
  HOME: join(root, 'home'),
  PATH: `${resolve(__dirname, 'fixtures/bin')}${delimiter}${process.env.PATH ?? ''}`,
  RELAY_PROJECTS_DIR: join(root, 'projects'),
  RELAY_NO_AGENT_RUNTIME: '1',
  GIT_ALLOW_PROTOCOL: 'file',
});

export async function launchWithFixtures(names: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'relay-e2e-'));
  await mkdir(join(root, 'projects', 'p'), { recursive: true });
  await mkdir(join(root, 'home'), { recursive: true });
  for (const name of names) await copyFile(join(fixtures, name), join(root, 'projects', 'p', name));
  return electron.launch({
    // its own data directory: a test must not read or write the real app's settings
    args: [resolve(__dirname, '../.vite/build/main.js'), `--user-data-dir=${join(root, 'userData')}`],
    env: env(root),
  });
}

/** Leaves the office on its list of cards. Without a desk the list already shows and there is no «Vista lista» to press. */
export async function useListView(page: Page) {
  // the office has settled once the list shows or the desk has placed a button over a drawn object
  await page.locator('.floor, .desk-view__target:not(.desk-view__target--unplaced)').first().waitFor();
  const toList = page.getByRole('button', { name: 'Vista lista' });
  if (await toList.isVisible()) await toList.click();
}

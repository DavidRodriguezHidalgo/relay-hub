import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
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

/** Moves every timestamp in a transcript by one amount, so its newest entry is an hour old and still on the work board. */
const recentTranscript = (text: string) => {
  const stamps = [...text.matchAll(/"timestamp":"([^"]+)"/g)].map((m) => Date.parse(m[1]!));
  const shift = Date.now() - 3_600_000 - Math.max(...stamps);
  return text.replace(/"timestamp":"([^"]+)"/g, (_, iso: string) => `"timestamp":"${new Date(Date.parse(iso) + shift).toISOString()}"`);
};

/**
 * Starts the app on a folder of its own; a `root` an earlier run used starts it again with what that run saved.
 * With `recent`, the fixtures' sessions are dated within the last day.
 */
export async function launchWithFixtures(names: string[], root?: string, recent = false) {
  root ??= await mkdtemp(join(tmpdir(), 'relay-e2e-'));
  await mkdir(join(root, 'projects', 'p'), { recursive: true });
  await mkdir(join(root, 'home'), { recursive: true });
  for (const name of names) {
    const text = await readFile(join(fixtures, name), 'utf8');
    await writeFile(join(root, 'projects', 'p', name), recent ? recentTranscript(text) : text);
  }
  return electron.launch({
    // its own data directory: a test must not read or write the real app's settings
    args: [resolve(__dirname, '../.vite/build/main.js'), `--user-data-dir=${join(root, 'userData')}`],
    env: env(root),
  });
}

/** Makes the app's own process answer each channel with a demo value, then sends the window each event. */
export async function answerWithDemo(app: ElectronApplication, answers: Record<string, unknown>, events: Record<string, unknown>) {
  await app.evaluate(
    ({ BrowserWindow, ipcMain }, demo) => {
      for (const [channel, value] of Object.entries(demo.answers)) {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => value);
      }
      for (const [channel, payload] of Object.entries(demo.events)) BrowserWindow.getAllWindows()[0]!.webContents.send(channel, payload);
    },
    { answers, events },
  );
}

/** Leaves the office on its list of cards. Without a desk the list already shows and there is no «Vista lista» to press. */
export async function useListView(page: Page) {
  // the office has settled once the list shows or the desk has placed a button over a drawn object
  await page.locator('.floor, .desk-view__target:not(.desk-view__target--unplaced)').first().waitFor();
  const toList = page.getByRole('button', { name: 'Vista lista' });
  if (await toList.isVisible()) await toList.click();
}

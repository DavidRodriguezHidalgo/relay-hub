import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const fixtures = resolve(__dirname, '../../../packages/engine/test/fixtures');
// The app sees stub `acli` and `gh` first, so no test reaches the real Jira or GitHub. A throwaway
// HOME keeps it out of the real ~/.claude, GIT_ALLOW_PROTOCOL stops its update check fetching from
// GitHub, and RELAY_NO_AGENT_RUNTIME stops it starting Claude Code, which signs in to the real
// Claude account.
const env = (root: string) => ({
  ...process.env,
  HOME: join(root, 'home'),
  PATH: `${resolve(__dirname, 'fixtures/bin')}${delimiter}${process.env.PATH ?? ''}`,
  RELAY_PROJECTS_DIR: join(root, 'projects'),
  RELAY_NO_AGENT_RUNTIME: '1',
  GIT_ALLOW_PROTOCOL: 'file',
});

async function launchWithFixtures(names: string[]) {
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

test('opens on the office floor, with no way into the old sessions view', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();

  await expect(page.getByRole('heading', { name: /Sala de reuniones/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sesiones' })).toHaveCount(0);
  await app.close();
});

test('Tu mesa shows the PR with red CI', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  const desk = page.getByRole('region', { name: 'Tu mesa' });
  await expect(desk.getByText('CI rojo')).toBeVisible({ timeout: 15_000 });
  await expect(desk.getByRole('link', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ })).toBeVisible();
  await expect(desk.getByText(/CI \/ test/)).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Arreglar con agente' })).toBeVisible();
  await app.close();
});

test('the ＋ seat opens the issue picker', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.getByRole('region', { name: 'Zona de agentes' }).getByRole('button', { name: /Lanzar agente/ }).click();
  await expect(page.getByLabel('Instrucciones (opcional)')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Lanzar agente' }).getByText('DEMO-1', { exact: true })).toBeVisible();
  await app.close();
});

test('renders readably in dark and light', async () => {
  const app = await launchWithFixtures(['basic.jsonl', 'no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.locator('.floor').waitFor();
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/relay-${theme}.png` });
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe(theme === 'dark' ? 'rgb(11, 11, 11)' : 'rgb(255, 255, 255)');
  }
  await app.close();
});

test('the window can be dragged by its top strip, and controls still take clicks', async () => {
  const app = await launchWithFixtures(['basic.jsonl']);
  const page = await app.firstWindow();
  await page.locator('.floor').waitFor(); // the window opens on the office floor once the renderer has mounted
  const regions = await page.evaluate(() => {
    const at = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).getPropertyValue('-webkit-app-region') : null;
    };
    return { strip: at('.titlebar'), stripButton: at('.titlebar__settings'), floorButton: at('.floor button') };
  });
  expect(regions.strip).toBe('drag');
  expect(regions.stripButton).toBe('no-drag');
  expect(regions.floorButton).toBe('no-drag');
  await app.close();
});

test('the allow-all toggle ticks, sticks, and survives a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-e2e-'));
  await mkdir(join(root, 'projects', 'p'), { recursive: true });
  await mkdir(join(root, 'home'), { recursive: true });
  await copyFile(join(fixtures, 'basic.jsonl'), join(root, 'projects', 'p', 'basic.jsonl'));
  const launch = () =>
    electron.launch({
      args: [resolve(__dirname, '../.vite/build/main.js'), `--user-data-dir=${join(root, 'userData')}`],
      env: env(root),
    });

  const app = await launch();
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: /Permitir todas las acciones/ });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await app.close();

  // the choice belongs to the engine, so a new run of the app must still have it on
  const again = await launch();
  const page2 = await again.firstWindow();
  await page2.getByRole('button', { name: 'Ajustes', exact: true }).click();
  await expect(page2.getByRole('checkbox', { name: /Permitir todas las acciones/ })).toBeChecked();
  await again.close();
});

test('Ajustes › Conexiones shows gh and acli signed in', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const connections = page.getByRole('region', { name: 'Conexiones' });
  await expect(connections.getByRole('listitem').filter({ hasText: 'gh' })).toContainText('Sesión iniciada');
  await expect(connections.getByRole('listitem').filter({ hasText: 'acli' })).toContainText('Sesión iniciada');
  await app.close();
});

test('starts no Claude Code process, so nothing reaches the Claude account', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const pid = app.process().pid;
  const page = await app.firstWindow();
  const children = new Set<string>();
  // the window asks for usage and the model list as it mounts, and Ajustes asks again
  await page.locator('.floor').waitFor();
  await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const until = Date.now() + 8_000;
  while (Date.now() < until) {
    for (const line of execFileSync('ps', ['-A', '-o', 'ppid=,command='], { maxBuffer: 64 * 1024 * 1024 }).toString().split('\n')) {
      const [, ppid, command] = line.trim().match(/^(\d+)\s+(.*)$/) ?? [];
      if (Number(ppid) === pid && command && /(^|\/)claude$/.test(command.split(' ')[0] ?? '')) children.add(command);
    }
    await page.waitForTimeout(50);
  }
  await app.close();
  expect([...children]).toEqual([]);
});

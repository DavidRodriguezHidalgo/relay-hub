import { _electron as electron, expect, test } from '@playwright/test';
import { IPC, type Agent, type TranscriptEntry } from '@relay/shared';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { answerWithDemo, env, fixtures, launchWithFixtures, useListView } from './office';

test('opens on the office floor, with no way into the old sessions view', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await useListView(page);

  await expect(page.getByRole('heading', { name: /Sala de reuniones/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sesiones' })).toHaveCount(0);
  await app.close();
});

test('a session from the list opens its conversation, and «← Oficina» goes back', async () => {
  const app = await launchWithFixtures(['basic.jsonl'], undefined, true);
  const page = await app.firstWindow();
  await useListView(page);
  await page.getByRole('region', { name: 'Sesiones' }).getByRole('button', { name: /Add tests for the zero-rate case/ }).click();
  const conversation = page.getByRole('region', { name: 'Conversación de Add tests for the zero-rate case' });
  await expect(conversation.getByText('Looking at the tests.')).toBeVisible();
  await expect(conversation.getByText('Leído /repo/wt-a/a.ts')).toBeVisible();
  // the fixture's folder is not on this machine, so there is nothing to send to
  await expect(conversation.getByText('Su carpeta ya no existe, así que no se le puede escribir.')).toBeVisible();
  await page.getByRole('button', { name: '← Oficina' }).click();
  await expect(page.locator('.floor')).toBeVisible();
  await app.close();
});

test('Tu mesa shows the PR with red CI', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await useListView(page);
  const desk = page.getByRole('region', { name: 'Tu mesa' });
  await expect(desk.getByText('CI rojo')).toBeVisible({ timeout: 15_000 });
  await expect(desk.getByRole('button', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ })).toBeVisible();
  await expect(desk.getByText(/CI \/ test/)).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Arreglar con agente' })).toBeVisible();
  await app.close();
});

test('the ＋ seat opens the issue picker', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await useListView(page);
  await page.getByRole('region', { name: 'Zona de agentes' }).getByRole('button', { name: /Lanzar agente/ }).click();
  await expect(page.getByLabel('Instrucciones (opcional)')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Lanzar agente' }).getByText('DEMO-1', { exact: true })).toBeVisible();
  await app.close();
});

test('a seat opens its agent\'s conversation, and «← Oficina» goes back', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await useListView(page);
  await page.locator('.floor').waitFor();
  const now = new Date().toISOString();
  const agent: Agent = {
    id: 'a2', key: 'DEMO-2', title: 'Paginar la lista de pedidos', state: 'done', task: { kind: 'issue' }, note: null,
    sessionId: 's-a2', cwd: '/demo/shop', branch: 'demo-2', summary: null, pr: null, failure: null, createdAt: now, updatedAt: now,
  };
  const file: TranscriptEntry[] = [
    { uuid: 'f1', role: 'assistant', timestamp: now, isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: 'La lista ya pagina de 50 en 50.' }] },
  ];
  // the engine runs no agent here, so the window is answered with a demo one
  await answerWithDemo(
    app,
    { [IPC.agents]: [agent], [IPC.agentWaits]: [], [IPC.agentMessages]: [], [IPC.agentConversation]: file, [IPC.messageAgent]: { id: 'm1', agentId: 'a2', text: 'hola', at: now, state: 'delivered', sendId: null } },
    { [IPC.agentsChanged]: { agents: [agent], waits: [], messages: [] } },
  );
  await page.getByRole('region', { name: 'Zona de agentes' }).getByRole('button', { name: /DEMO-2/ }).click();
  const conversation = page.getByRole('region', { name: 'Conversación de DEMO-2' });
  await expect(conversation.getByText('La lista ya pagina de 50 en 50.')).toBeVisible();
  // Enter sends, and the box empties once the send has gone through
  const box = conversation.getByRole('textbox', { name: 'Mensaje al agente' });
  await box.fill('hola');
  await box.press('Enter');
  await expect(box).toHaveValue('');
  await page.getByRole('button', { name: '← Oficina' }).click();
  await expect(page.locator('.floor')).toBeVisible();
  await app.close();
});

test('renders readably in dark and light', async () => {
  const app = await launchWithFixtures(['basic.jsonl', 'no-prompt.jsonl']);
  const page = await app.firstWindow();
  await useListView(page);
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
  await useListView(page);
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
  await useListView(page);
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

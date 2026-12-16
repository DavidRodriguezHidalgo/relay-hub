import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { IPC, type Agent, type DeskPr, type TranscriptEntry } from '@relay/shared';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerWithDemo, launchWithFixtures } from './office';

/** The rack's name with the stub gh's one PR, which has red CI. */
const STUB_PRS = 'PRs: 1, 1 con CI rojo';

/** A desk button over an object that is drawn. */
const placed = (page: Page, name: string) => page.locator('.desk-view__target:not(.desk-view__target--unplaced)').and(page.getByRole('button', { name, exact: true }));

/** How many animation frames the page asks for in `ms`. */
const framesIn = (page: Page, ms: number) =>
  page.evaluate(async (wait) => {
    const real = window.requestAnimationFrame;
    let frames = 0;
    window.requestAnimationFrame = (callback) => {
      frames++;
      return real(callback);
    };
    await new Promise((done) => setTimeout(done, wait));
    window.requestAnimationFrame = real;
    return frames;
  }, ms);

/** How many times the scene is drawn in `ms`: animation frames in which WebGL clears the canvas. */
const drawsIn = (page: Page, ms: number) =>
  page.evaluate(async (wait) => {
    const gl = WebGL2RenderingContext.prototype;
    const realClear = gl.clear;
    const realFrame = window.requestAnimationFrame;
    let cleared = false;
    let draws = 0;
    gl.clear = function (mask) {
      cleared = true;
      realClear.call(this, mask);
    };
    window.requestAnimationFrame = (callback) =>
      realFrame((now) => {
        cleared = false;
        callback(now);
        if (cleared) draws++;
      });
    await new Promise((done) => setTimeout(done, wait));
    gl.clear = realClear;
    window.requestAnimationFrame = realFrame;
    return draws;
  }, ms);

const tellWindowShown = (app: ElectronApplication, shown: boolean) =>
  app.evaluate(({ BrowserWindow }, message) => BrowserWindow.getAllWindows()[0]!.webContents.send(message.channel, message.shown), { channel: IPC.windowShown, shown });

const onWindow = (app: ElectronApplication, method: 'minimize' | 'restore') =>
  app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0]![name](), method);

test('the office opens as the desk, and the PR folders open their panel', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });

  const folders = placed(page, STUB_PRS);
  await expect(folders).toBeVisible({ timeout: 15_000 });
  await expect(placed(page, 'Lanzar agente')).toBeVisible();
  await expect(page.getByText('La mesa 3D no está disponible')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/desk.png' });

  await folders.click();
  const panel = page.locator('.desk-panel');
  await expect(panel.getByText('demo/relay#7 DEMO-12 Fix flaky login')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Arreglar con agente' })).toBeVisible();
  await app.close();
});

test('a mech opens its agent\'s conversation, and «← Oficina» comes back to the desk', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });
  // the stub gh's answer has arrived, so it cannot replace the demo PRs below
  await expect(placed(page, STUB_PRS)).toBeVisible({ timeout: 15_000 });

  const now = new Date().toISOString();
  const agent = (n: number, state: Agent['state'], title: string): Agent => ({
    id: `a${n}`, key: `DEMO-${n}`, title, state, task: { kind: 'issue' }, note: null,
    sessionId: `s-a${n}`, cwd: '/demo/shop', branch: `demo-${n}`, summary: null, pr: null, failure: null, createdAt: now, updatedAt: now,
  });
  const agents = [agent(2, 'needs-you', 'Paginar la lista de pedidos'), agent(3, 'working', 'Exportar a CSV')];
  const pr = (number: number, kind: DeskPr['kind'], title: string): DeskPr => ({
    kind, repo: 'demo/relay', number, url: `https://github.com/demo/relay/pull/${number}`, title, author: 'demo',
    headOid: `demo000${number}`, failingChecks: [], headRefName: `demo-${number}`, crossRepository: false, review: null,
  });
  const prs = { prs: [pr(7, 'ci-failed', 'DEMO-12 Fix flaky login'), pr(8, 'ci-running', 'DEMO-13 Cache the totals'), pr(9, 'ci-passing', 'DEMO-14 Tidy the footer')], error: null, checkedAt: now };
  const file: TranscriptEntry[] = [
    { uuid: 'f1', role: 'assistant', timestamp: now, isSidechain: false, isMeta: false, blocks: [{ kind: 'text', text: '¿Pagino de 50 en 50 o de 100 en 100?' }] },
  ];
  // the engine runs no agent here, so the window is answered with demo ones
  await answerWithDemo(
    app,
    { [IPC.agents]: agents, [IPC.agentWaits]: [], [IPC.agentMessages]: [], [IPC.agentConversation]: file, [IPC.prs]: prs },
    { [IPC.agentsChanged]: { agents, waits: [], messages: [] }, [IPC.prsChanged]: prs },
  );

  const mech = placed(page, 'DEMO-2: Te necesita');
  await expect(mech).toBeVisible();
  await expect(placed(page, 'PRs: 3, 1 con CI rojo, 1 con CI en curso')).toBeVisible();
  // reduced motion holds every light at its brightest, so the picture does not depend on when it is taken
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => framesIn(page, 200)).toBe(0);
  await page.screenshot({ path: 'test-results/desk-running-ci.png' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await mech.click();
  const conversation = page.getByRole('region', { name: 'Conversación de DEMO-2' });
  await expect(conversation.getByText('¿Pagino de 50 en 50 o de 100 en 100?')).toBeVisible();
  await expect(page.locator('.office')).toBeHidden();
  await page.getByRole('button', { name: '← Oficina' }).click();
  await expect(conversation).toHaveCount(0);
  await expect(mech).toBeVisible();
  await app.close();
});

test('the bin is on the desk and in «Vista lista», named by the free space', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(placed(page, 'Lanzar agente')).toBeVisible({ timeout: 15_000 });

  // the window is told of a demo reading, so the name does not depend on the disk the test runs on
  const disk = { freeBytes: 12.3 * 1024 ** 3, low: true };
  await answerWithDemo(app, { [IPC.getDiskSpace]: disk }, { [IPC.diskSpace]: disk });
  const name = 'Liberar espacio: 12,3 GB libres, poco espacio';
  await expect(placed(page, name)).toBeVisible();

  // a stub in place of the engine counts the presses and never starts an agent
  await app.evaluate(({ ipcMain }, channel) => {
    const stub = globalThis as { cleanupLaunches?: number };
    stub.cleanupLaunches = 0;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => {
      stub.cleanupLaunches! += 1;
      return new Promise(() => {});
    });
  }, IPC.launchCleanupAgent);
  await placed(page, name).click();
  await expect.poll(() => app.evaluate(() => (globalThis as { cleanupLaunches?: number }).cleanupLaunches)).toBe(1);

  await page.getByRole('button', { name: 'Vista lista' }).click();
  await expect(page.locator('.floor').getByRole('button', { name, exact: true })).toBeVisible();
  await app.close();
});

test('«Vista lista» is still the view after the app starts again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-e2e-'));
  const app = await launchWithFixtures(['no-prompt.jsonl'], root);
  const page = await app.firstWindow();
  await expect(placed(page, 'Lanzar agente')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Vista lista' }).click();
  await expect(page.locator('.floor')).toBeVisible();
  await app.close();

  const again = await launchWithFixtures(['no-prompt.jsonl'], root);
  const page2 = await again.firstWindow();
  await expect(page2.locator('.floor')).toBeVisible();
  await expect(page2.getByRole('button', { name: 'Mesa', exact: true })).toBeVisible();
  await expect(page2.locator('.desk-view')).toHaveCount(0);
  await again.close();
});

test('the desk stops moving when the system asks for reduced motion, and moves again when it no longer does', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await expect(placed(page, 'Lanzar agente')).toBeVisible({ timeout: 15_000 });
  expect(await framesIn(page, 500)).toBeGreaterThan(5);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => framesIn(page, 500)).toBe(0);
  await expect(placed(page, 'Lanzar agente')).toBeVisible();
  await expect(page.getByText('La mesa 3D no está disponible')).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => framesIn(page, 500)).toBeGreaterThan(5);
  await app.close();
});

test('the desk stops drawing when the app says its window is not shown, and draws again when it says it is', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await expect(placed(page, 'Lanzar agente')).toBeVisible({ timeout: 15_000 });
  expect(await drawsIn(page, 500)).toBeGreaterThan(5);

  // the window stays on screen: only the message says otherwise
  await tellWindowShown(app, false);
  await expect.poll(() => drawsIn(page, 500)).toBe(0);
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible');

  await tellWindowShown(app, true);
  await expect.poll(() => drawsIn(page, 500)).toBeGreaterThan(5);
  await app.close();
});

test('a minimised window stops drawing the desk, and draws it again when restored', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await expect(placed(page, 'Lanzar agente')).toBeVisible({ timeout: 15_000 });
  expect(await framesIn(page, 500)).toBeGreaterThan(5);

  await onWindow(app, 'minimize');
  await expect.poll(() => framesIn(page, 500)).toBe(0);

  await onWindow(app, 'restore');
  await expect.poll(() => framesIn(page, 500)).toBeGreaterThan(5);
  await app.close();
});

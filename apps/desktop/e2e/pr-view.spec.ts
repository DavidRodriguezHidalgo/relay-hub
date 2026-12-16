import { expect, test } from '@playwright/test';
import { IPC, type AskPreview, type DeskPr, type PrDeskState } from '@relay/shared';
import { answerWithDemo, launchWithFixtures, useListView } from './office';

const now = new Date().toISOString();
const own: DeskPr = {
  kind: 'ci-failed', repo: 'demo/relay', number: 7, url: 'https://github.com/demo/relay/pull/7', title: 'DEMO-12 Ask for my review',
  author: 'demo', headOid: 'demo0001', failingChecks: ['CI / test'], headRefName: 'demo-12-login', crossRepository: false,
  review: {
    decision: 'REVIEW_REQUIRED', reviews: [{ id: 'R1', login: 'ana', state: 'COMMENTED', at: now, bot: false }], threads: [{ id: 'T0', author: 'ana' }, { id: 'T1', author: 'ana' }], conflicting: false,
    requests: [{ kind: 'team', slug: 'team-x', name: 'Team X' }], baseRefName: 'main', baseOid: 'b1',
  },
};
const theirs: DeskPr = { ...own, kind: 'review-requested', number: 9, url: 'https://github.com/demo/relay/pull/9', title: 'Add export', author: 'ana', headRefName: '', headOid: '', failingChecks: [], review: null };
const prs: PrDeskState = { prs: [own, theirs], error: null, checkedAt: now };
const preview: AskPreview = {
  url: own.url,
  teams: [{ name: 'Team X', slug: 'team-x', channel: 'team-x' }],
  people: [],
  message: `Please if you can review this when you have a moment: ${own.url}`,
  lastAsk: null,
};

test('a PR of yours opens its view from «Tu mesa», and «Pedir review» sends the ask to its team channel', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await useListView(page);
  // the stub gh's own answer has arrived, so it cannot replace the demo PRs below
  await expect(page.locator('.desk-prs__item')).toHaveCount(1, { timeout: 15_000 });

  await answerWithDemo(
    app,
    {
      [IPC.prs]: prs,
      [IPC.refreshPrs]: prs,
      [IPC.askReviewPreview]: preview,
      [IPC.askReviewSend]: [{ to: '#team-x', sent: true, problem: null }],
    },
    { [IPC.prsChanged]: prs },
  );
  // the stub records what the window sends
  await app.evaluate(({ ipcMain }, channel) => {
    const sent: unknown[] = [];
    (globalThis as { asks?: unknown[] }).asks = sent;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (_event, repo: string, number: number, ask: unknown) => {
      sent.push({ repo, number, ask });
      return [{ to: '#team-x', sent: true, problem: null }];
    });
  }, IPC.askReviewSend);

  // a review request of someone else's opens no view
  await expect(page.getByRole('link', { name: /Add export/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Add export/ })).toHaveCount(0);

  await page.getByRole('button', { name: /demo\/relay#7 DEMO-12 Ask for my review/ }).click();
  const view = page.getByRole('region', { name: 'PR demo/relay#7' });
  await expect(view.getByText('demo-12-login → main')).toBeVisible();
  await expect(view.getByText(/^CI rojo/)).toBeVisible();
  await expect(view.getByText('Pendiente de review')).toBeVisible();
  await expect(view.getByText('2 hilos sin resolver')).toBeVisible();
  await expect(view.getByText('Sin conflictos')).toBeVisible();
  await page.screenshot({ path: 'test-results/pr-view.png' });

  await view.getByRole('button', { name: 'Pedir review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pedir review' });
  await expect(dialog.getByRole('checkbox', { name: /Team X/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Enviar' }).click();
  await expect(dialog.getByText('✓ enviado a #team-x')).toBeVisible();
  expect(await app.evaluate(() => (globalThis as { asks?: unknown[] }).asks)).toEqual([
    { repo: 'demo/relay', number: 7, ask: { to: [{ channel: 'team-x' }], text: preview.message } },
  ]);
  await page.screenshot({ path: 'test-results/pr-view-sent.png' });

  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  await expect(dialog).toHaveCount(0);
  await view.getByRole('button', { name: '← Oficina' }).click();
  await expect(view).toHaveCount(0);
  await app.close();
});

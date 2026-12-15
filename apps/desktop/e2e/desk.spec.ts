import { expect, test } from '@playwright/test';
import { launchWithFixtures } from './office';

test('the office opens as the desk, and the PR folders open their panel', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });

  // the stub gh has one PR, with red CI
  const folders = page.getByRole('button', { name: 'PRs: 1' });
  await expect(folders).toBeVisible({ timeout: 15_000 });
  await expect(folders).not.toHaveClass(/unplaced/);
  await expect(page.getByRole('button', { name: 'Lanzar agente' })).not.toHaveClass(/unplaced/);
  await expect(page.getByText('La mesa 3D no está disponible')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/desk.png' });

  await folders.click();
  const panel = page.locator('.desk-panel');
  await expect(panel.getByText('demo/relay#7 DEMO-12 Fix flaky login')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Arreglar con agente' })).toBeVisible();
  await app.close();
});

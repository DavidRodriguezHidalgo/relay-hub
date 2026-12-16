import { expect, test } from '@playwright/test';
import { launchWithFixtures, useListView } from './office';

test('ticking «Autofix» on a PR of yours shows why its agent could not start, and marks the PR on «Tu mesa»', async () => {
  const app = await launchWithFixtures(['no-prompt.jsonl']);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 });
  await useListView(page);

  // the stub gh's red PR; this Mac has no clone of its repo, so the fix agent cannot start
  const row = page.locator('.desk-prs__item');
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  await page.getByRole('button', { name: /demo\/relay#7 DEMO-12 Fix flaky login/ }).click();
  const view = page.getByRole('region', { name: 'PR demo/relay#7' });
  // the box shows the saved state, so it turns checked once the engine has switched autofix on
  await view.getByRole('checkbox', { name: /Autofix/ }).click();
  await expect(view.getByText(/^Autofix: No encuentro demo\/relay en este Mac/)).toBeVisible({ timeout: 15_000 });
  await expect(view.getByRole('checkbox', { name: /Autofix/ })).toBeChecked();
  await page.screenshot({ path: 'test-results/autofix.png' });

  await view.getByRole('button', { name: '← Oficina' }).click();
  await expect(row.getByText('Autofix', { exact: true })).toBeVisible();
  await app.close();
});

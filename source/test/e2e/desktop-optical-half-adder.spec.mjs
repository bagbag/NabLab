import { expect, test } from '@playwright/test';

import { openMore, closeMore, step } from './shell.mjs';

test('Optical half-adder reads all eight transitions from one live desktop scene', async ({ page }, info) => {
  test.setTimeout(155_000);
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('optical half-adder');
  await browser.locator('[data-scene-card="grid-optical-half-adder"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();

  const panel = page.getByRole('region', { name: 'Optical half-adder' });
  const a = panel.getByRole('button', { name: 'Input A', exact: true });
  const b = panel.getByRole('button', { name: 'Input B', exact: true });
  const status = panel.getByRole('status', { name: '', exact: true });
  const sum = panel.getByLabel('SUM bit', { exact: true });
  const carry = panel.getByLabel('CARRY bit', { exact: true });
  await expect(a).toHaveAttribute('aria-pressed', 'true');
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await expect(panel).toBeVisible();
  const speed = (await openMore(page, 'More playback')).getByRole('spinbutton', {
    name: 'Speed',
    exact: true,
  });
  await expect.poll(async () => Number(await speed.inputValue())).toBe(2);
  await closeMore(page, 'More playback');
  const zoom = (await openMore(page, 'More tools')).getByRole('spinbutton', { name: 'Zoom', exact: true });
  await expect.poll(async () => Number(await zoom.inputValue())).toBe(50);
  await closeMore(page, 'More tools');
  await page.screenshot({ path: info.outputPath('optical-half-adder-one.png') });
  await expect(status).toHaveText('Outputs ready', { timeout: 20_000 });
  await expect(panel.getByLabel('Result', { exact: true })).toHaveText('1 + 0 = 1');

  const changes = [
    [b, true, '0', '1'],
    [a, false, '1', '0'],
    [b, false, '0', '0'],
    [b, true, '1', '0'],
    [a, true, '0', '1'],
    [b, false, '1', '0'],
    [a, false, '0', '0'],
    [a, true, '1', '0'],
  ];
  for (const [index, [button, enabled, sumBit, carryBit]] of changes.entries()) {
    const started = Date.now();
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', String(enabled));
    await expect(status).toHaveText('Light is propagating');
    await expect(sum).toHaveText('—');
    await expect(carry).toHaveText('—');
    await expect(status).toHaveText('Outputs ready', { timeout: 20_000 });
    await expect(sum).toHaveText(sumBit);
    await expect(carry).toHaveText(carryBit);
    console.info('HALF_ADDER_MOUNTED', info.project.name, index + 1, Date.now() - started);
    if (index === 0) {
      const strength = (port) => panel.getByLabel(`${port} mean-square strength`).textContent();
      await expect.poll(async () => Number(await strength('CARRY'))).toBeGreaterThan(0.003925);
      await expect.poll(async () => Number(await strength('SUM'))).toBeLessThan(0.001025);
      await page.screenshot({ path: info.outputPath('optical-half-adder-on.png') });
    }
  }

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await b.click();
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toHaveText('Propagation paused');
  await page.getByRole('button', { name: 'All settings ›', exact: true }).click();
  const recipes = page.getByRole('region', { name: 'Recipes', exact: true });
  const save = recipes.getByRole('button', { name: 'Save JSON', exact: true });
  await expect(save).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8_000 }), save.click()]);
  const saved = await download.path();
  await step(page);
  await expect(status).toHaveText('Propagation paused');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(status).toHaveText('Propagation paused');
  await expect(sum).toHaveText('—');
  await recipes.getByLabel('Recipe JSON file', { exact: true }).setInputFiles(saved);
  await recipes.getByRole('button', { name: 'Open recipe', exact: true }).click();
  await expect(a).toHaveAttribute('aria-pressed', 'true');
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toHaveText('Propagation paused');
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Droplets');
  await browser.locator('[data-scene-card="droplets"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(panel).toHaveCount(0);
});

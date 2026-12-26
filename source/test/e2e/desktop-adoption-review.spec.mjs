import { expect, test } from '@playwright/test';

import { openPanel } from './shell.mjs';

test('Quality preserves each view’s fade and Add view copies the selected contour mode', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const clock = page.locator('.explorer-clock');
  await page.keyboard.press('Shift+R');
  await expect(clock).toHaveText('t 0.00 s');
  await page.keyboard.press('Shift+Space');
  await expect(clock).not.toHaveText('t 0.00 s');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.keyboard.press('[');
  await expect(page.locator('main[data-drawer]')).toHaveAttribute('data-drawer', 'collapsed');

  await openPanel(page, 'Measure');
  const xray = page.getByRole('tabpanel', { name: 'Measure', exact: true });
  const contours = xray.getByRole('combobox', { name: 'Contours', exact: true });
  await contours.selectOption('marching-squares');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await expect(contours).toHaveValue('marching-squares');

  await openPanel(page, 'Look');
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const field = look.getByRole('region', { name: 'Field layer', exact: true });
  const outer = field.locator('details').first();
  if ((await outer.getAttribute('open')) === null) {
    await outer.locator('summary').first().click();
  }
  const more = field.locator('details.explorer-more-settings').filter({ hasText: 'Fade unresolved' });
  if ((await more.getAttribute('open')) === null) {
    await more.locator('summary').click();
  }
  const fade = field.getByRole('checkbox', { name: 'Fade unresolved', exact: true });
  await expect(fade).toBeChecked();
  await fade.uncheck();

  await openPanel(page, 'Engine');
  const engine = page.getByRole('tabpanel', { name: 'Engine', exact: true });
  const quality = engine.getByRole('combobox', { name: 'Quality preset', exact: true });
  await expect(engine.getByRole('checkbox', { name: 'Fade unresolved', exact: true })).toHaveCount(0);
  await quality.selectOption({ label: 'Fast' });
  await expect(quality).toHaveValue('fast');
  await openPanel(page, 'Look');
  await expect(fade).not.toBeChecked();
  const editViews = page.getByRole('group', { name: 'Edit views', exact: true });
  await editViews.getByRole('button', { name: 'A', exact: true }).click();
  await expect(fade).toBeChecked();

  await openPanel(page, 'Engine');
  await quality.selectOption({ label: 'Accurate' });
  const supersampling = engine.getByRole('combobox', { name: 'Supersampling', exact: true });
  await expect(supersampling).toHaveValue('2');
  await supersampling.selectOption('1');
  await expect(quality).toHaveValue('edited:accurate');
  await expect(quality.locator('option:checked')).toHaveText('Accurate · edited');
  const reapply = engine.getByRole('button', { name: 'Reapply Accurate quality', exact: true });
  await expect(reapply).toHaveAttribute('title', /Supersampling/);
  await reapply.click();
  await expect(supersampling).toHaveValue('2');
  await expect(reapply).toHaveCount(0);
  await supersampling.selectOption('1');
  await quality.selectOption({ label: 'Accurate' });
  await expect(supersampling).toHaveValue('2');
  await expect(quality).toHaveValue('accurate');
});

test('the scene card arms Drop where a scene starts still, and Delete removes the active probe', async ({
  page,
}) => {
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const tryDrop = page.locator('.explorer-card').getByRole('button', { name: 'Try a drop ›', exact: true });
  const touch = page.getByRole('button', { name: 'Drop', exact: true });
  await page.keyboard.press('o');
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Rotating tank');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene')).toHaveText('Rotating tank');
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await tryDrop.click();
  await expect(touch).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Probe', exact: true }).click();
  await page.mouse.click(420, 450);
  const probe = page.getByRole('button', { name: 'Move point probe', exact: true });
  await expect(probe).toBeVisible();
  const before = await probe.boundingBox();
  await page.keyboard.down('Shift');
  // Clear of the readout beside the probe.
  await page.mouse.move(380, 520);
  await page.mouse.down();
  await page.mouse.move(455, 520, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await probe.boundingBox())?.x).toBeGreaterThan(before.x + 40);
  await page.keyboard.press('Delete');
  await expect(probe).toHaveCount(0);
});

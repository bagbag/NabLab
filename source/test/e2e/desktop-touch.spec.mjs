import { test, expect } from '@playwright/test';

import { openMore, closeMore, pickScene } from './shell.mjs';

test('Drop works on Water and returns to Hand when switching to a scene without it', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await pickScene(page, 'water-island');
  const touch = page.getByRole('button', { name: 'Drop', exact: true });
  const pan = page.getByRole('button', { name: 'Hand', exact: true });
  await openMore(page, 'More tools');
  await expect(touch).toBeEnabled();
  await closeMore(page, 'More tools');
  await expect(pan).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('t');
  await expect(touch).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Drop tools')).toContainText('Drop');
  const pane = page.getByLabel(/^Field canvas.*Press Enter to drop/);
  await pane.focus();
  await expect(pane).toBeFocused();
  const box = await pane.boundingBox();
  if (!box) {
    throw new Error('The Water pane is not laid out.');
  }
  await page.mouse.move(box.x + 0.35 * box.width, box.y + 0.5 * box.height);
  const ring = pane.locator('.explorer-touch-ring');
  await expect(ring).toBeVisible();
  const ringBox = await ring.boundingBox();
  expect(Math.abs(ringBox.x + ringBox.width / 2 - (box.x + 0.35 * box.width))).toBeLessThan(1);
  expect(Math.abs(ringBox.y + ringBox.height / 2 - (box.y + 0.5 * box.height))).toBeLessThan(1);
  await page.screenshot({ path: info.outputPath('water-drop.png') });
  await page.keyboard.press('h');
  await expect(pan).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(box.x + 0.42 * box.width, box.y + 0.51 * box.height);
  await page.keyboard.press('t');
  await expect(touch).toHaveAttribute('aria-pressed', 'true');
  await expect(pane.locator('.explorer-touch-ring')).toHaveCount(0);
  await page.mouse.move(box.x + 0.43 * box.width, box.y + 0.51 * box.height);
  await expect(pane.locator('.explorer-touch-ring')).toBeVisible();
  await pane.press('Enter');

  await pickScene(page, 'grid-lbm-wind-tunnel');
  await expect(pan).toHaveAttribute('aria-pressed', 'true');
  const unavailable = page.getByRole('button', {
    name: /^Drop: Choose a directly shown Wave value, Water Surface\/Depth, or Composition/,
  });
  await openMore(page, 'More tools');
  await expect(unavailable).toBeDisabled();
  await expect(page.getByLabel('Drop tools')).toHaveCount(0);
});

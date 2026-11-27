import { expect, test } from '@playwright/test';

const probe = (pane) => pane.getByRole('region', { name: 'Point probe readout', exact: true });

test('Wipe reads the exposed side and keeps a probe drag on its starting pane', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse scene overview' }).click();
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await page.getByRole('button', { name: 'Wipe', exact: true }).click();

  const left = page.locator('.explorer-stage[data-view="0"]');
  const right = page.locator('.explorer-stage[data-view="1"]');
  const track = await page.locator('.explorer-wipe-track').boundingBox();
  const slider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
  const ax = track.x + track.width / 4;
  const bx = track.x + (3 * track.width) / 4;
  const y = 320;
  const cursor = (letter) => page.locator(`.cursor-readout[data-wipe-view="${letter}"]`);

  await page.mouse.move(ax, y);
  await expect(cursor('A').locator('.cursor-readout-view')).toHaveText('A');
  await page.mouse.move(bx, y);
  await expect(cursor('B').locator('.cursor-readout-view')).toHaveText('B');
  await expect(cursor('A')).toHaveCount(0);

  await page.keyboard.press('p');
  await page.mouse.move(ax, y);
  await expect(cursor('A')).toHaveText('A');
  await page.mouse.click(ax, y);
  await expect(probe(left)).toBeVisible();
  await expect(probe(right)).toHaveCount(0);
  const handle = left.locator('.explorer-probe-handle[aria-label="Move point probe"]');
  const box = await handle.boundingBox();
  await handle.focus();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(bx, y, { steps: 8 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute('inert', '');
  await expect(handle).toHaveAttribute('tabindex', '-1');
  await expect(probe(right)).toHaveCount(0);
  await expect(slider).toBeFocused();
  await handle.evaluate((element) => element.focus());
  await expect(slider).toBeFocused();

  await slider.press('End');
  await expect(handle).toBeVisible();
  const moved = await handle.boundingBox();
  expect(moved.x + moved.width / 2).toBeCloseTo(bx, 0);
  expect(moved.y + moved.height / 2).toBeCloseTo(y, 0);

  await page.mouse.move(ax, y - 60);
  await expect(cursor('A')).toHaveText('A');
  await slider.press('Home');
  await expect(cursor('A')).toHaveCount(0);
  await expect(page.locator('.explorer-view-cell[data-wipe-side="left"]')).toHaveAttribute('inert', '');
  await expect(slider).toBeFocused();
});

test('Enter queues a centred Touch even when the focused Wipe side hides its centre', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByText('More settings · 5', { exact: true })
    .click();
  const scene = page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByRole('combobox', { name: 'Scene', exact: true });
  await scene.selectOption('water-island');
  const touch = page.getByRole('button', { name: 'Touch', exact: true });
  await expect(touch).toBeEnabled();
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await page.getByRole('button', { name: 'Wipe', exact: true }).click();

  const slider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
  await slider.press('Home');
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  await touch.click();
  const pane = page.getByLabel(/^Field canvas A\. Press Enter to drop/);
  await pane.focus();
  await expect(pane).toBeFocused();
  await pane.press('Enter');
  await expect(page.locator('.explorer-toast')).toHaveText('Drop at the centre of View A');
});

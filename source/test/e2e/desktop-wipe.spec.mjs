import { expect, test } from '@playwright/test';

test('Wipe uses two full-size panes with an adjustable divider and retains Grid and Full', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });

  const slider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
  const layout = page.getByRole('group', { name: 'Stage layout', exact: true });
  const grid = page.locator('.explorer-view-grid');
  const add = page.getByRole('button', { name: 'Add view', exact: true });
  const remove = page.getByRole('button', { name: 'Remove view', exact: true });
  await page.keyboard.press('w');
  await expect(slider).toHaveCount(0);
  await add.click();
  await expect(grid).toHaveAttribute('data-layout', 'grid');
  await page
    .getByRole('tabpanel', { name: 'Look', exact: true })
    .getByRole('combobox', { name: 'Look', exact: true })
    .selectOption('art-glow');
  await page.keyboard.press('w');
  await expect(layout.getByRole('button', { name: 'Wipe', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  const left = grid.locator('[data-wipe-side="left"]');
  const right = grid.locator('[data-wipe-side="right"]');
  const track = grid.locator('.explorer-wipe-track');
  const hit = (x) =>
    page.evaluate(
      (x) => document.elementFromPoint(x, 300)?.closest('.explorer-stage')?.getAttribute('data-view'),
      x,
    );
  for (const width of [1180, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(left).not.toHaveAttribute('inert', '');
    const bounds = await left.boundingBox();
    expect(bounds).toEqual(await right.boundingBox());
    expect(bounds.width).toBe(width);

    await slider.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await expect(left).toHaveAttribute('inert', '');
    expect(await hit(70)).toBe('1');
    await slider.press('End');
    await expect(slider).toHaveAttribute('aria-valuenow', '100');
    await expect(right).toHaveAttribute('inert', '');
    expect(await hit(70)).toBe('0');
    await expect(slider).toBeFocused();

    const divider = await slider.boundingBox();
    const usable = await track.boundingBox();
    const x = divider.x + divider.width / 2;
    const y = divider.y + divider.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - usable.width / 2, y, { steps: 8 });
    await page.mouse.up();
    await expect(slider).toHaveAttribute('aria-valuenow', '50');
    expect(await left.boundingBox()).toEqual(bounds);
    expect(await right.boundingBox()).toEqual(bounds);
    expect(await hit(70)).toBe('0');
    expect(await hit(usable.x + usable.width - 70)).toBe('1');
    const overToolbar = await page.evaluate(
      (x) => Boolean(document.elementFromPoint(x, 36)?.closest('.explorer-top-row')),
      usable.x + usable.width / 2,
    );
    expect(overToolbar).toBe(true);
    await page.screenshot({ path: info.outputPath(`wipe-${width}.png`) });
  }
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '51');

  await page.keyboard.press('f');
  await expect(grid).toHaveAttribute('data-layout', 'single');
  await expect(grid.locator('[data-shown] .explorer-stage')).toHaveAttribute('data-view', '1');
  await page.keyboard.press('w');
  await expect(slider).toHaveAttribute('aria-valuenow', '51');
  await layout.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(grid).toHaveAttribute('data-layout', 'grid');
  await layout.getByRole('button', { name: 'Wipe', exact: true }).click();

  await add.click();
  await expect(grid).toHaveAttribute('data-layout', 'grid');
  await expect(layout.getByRole('button', { name: 'Wipe', exact: true })).toBeDisabled();
  await remove.click();
  await page.keyboard.press('w');
  await expect(slider).toHaveAttribute('aria-valuenow', '50');
});

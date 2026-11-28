import { expect, test } from '@playwright/test';

test('an empty Living stage opens the catalogue and places a new object', async ({ page }, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
  const sources = tree.getByRole('treeitem', { name: /^Source \d+$/ });
  await expect(sources).toHaveCount(5);
  const [first, ...rest] = await sources.all();
  await first.click();
  for (const source of rest) {
    await source.click({ modifiers: ['Shift'] });
  }
  await page.keyboard.press('Delete');

  const empty = page.getByRole('region', { name: 'Empty stage', exact: true });
  await expect(empty).toContainText('Nothing here yet');
  const field = page.getByLabel('Rendered field', { exact: true });
  await expect(field).toHaveCSS('opacity', '0');
  await expect(page.locator('.explorer-stage > canvas[aria-hidden="true"]').first()).toHaveCSS(
    'opacity',
    '1',
  );
  await page.screenshot({ path: info.outputPath('empty-living-1180.png') });
  await empty.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await expect(browser.getByRole('searchbox', { name: 'Search scenes' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(empty).toBeVisible();

  await empty.getByRole('button', { name: '+ Add', exact: true }).click();
  const addTypes = page.getByRole('group', { name: 'Add object types', exact: true });
  const charge = addTypes.getByRole('button', { name: 'Charge', exact: true });
  await expect(charge).toBeFocused();
  await charge.click();
  await page.mouse.click(290, 340);
  await expect(tree.getByRole('treeitem', { name: /^Source/ })).toHaveCount(1);
  await expect(empty).toHaveCount(0);
  await expect(field).toHaveCSS('opacity', '1');

  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect(empty).toBeVisible();
  await tree.getByRole('treeitem', { name: 'Field', exact: true }).click();
  const offset = page.getByRole('spinbutton', { name: 'Group offset', exact: true });
  await offset.fill('1');
  await offset.press('Enter');
  await expect(empty).toHaveCount(0);
  await expect(field).toHaveCSS('opacity', '1');
  await undo.click();
  await expect(empty).toBeVisible();

  await page.getByRole('tab', { name: 'X-ray', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Show X-ray over the art', exact: true }).check();
  await expect(empty).toBeVisible();
  await expect(field).toHaveCSS('opacity', '1');
});

test('an empty Painted stage opens the brush and follows the actual samples', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Field', exact: true }).selectOption('painted');
  await scene.getByRole('combobox', { name: 'Starting pattern', exact: true }).selectOption('empty');
  const empty = page.getByRole('region', { name: 'Empty stage', exact: true });
  const edit = empty.getByRole('button', { name: 'Edit', exact: true });
  await expect(edit).toBeVisible();
  const field = page.getByLabel('Rendered field', { exact: true });
  await expect(field).toHaveCSS('opacity', '0');
  await page.screenshot({ path: info.outputPath('empty-painted-1440.png') });
  await edit.click();
  await expect(
    page.locator('.explorer-top-row').getByRole('button', { name: 'Edit', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(320, 345);
  await expect(empty).toHaveCount(0);
  await expect(field).toHaveCSS('opacity', '1');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(empty).toBeVisible();

  await empty.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Droplets');
  await browser.getByRole('button', { name: /^Droplets/ }).click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  const morph = page.locator('canvas.explorer-morph');
  await expect(morph).toBeVisible();
  const pixel = async (element) => {
    let canvas = element;
    if (element instanceof HTMLImageElement) {
      await element.decode();
      canvas = document.createElement('canvas');
      canvas.width = element.naturalWidth;
      canvas.height = element.naturalHeight;
      canvas.getContext('2d').drawImage(element, 0, 0);
    }
    return [...canvas.getContext('2d').getImageData(240, 300, 1, 1).data];
  };
  expect(await morph.evaluate(pixel)).toEqual([8, 9, 13, 255]);
  const back = page.getByRole('button', { name: 'Last scene', exact: true }).locator('img');
  await expect(back).toHaveAttribute('src', /^data:image\/jpeg/);
  const [red, green, blue, alpha] = await back.evaluate(pixel);
  expect(Math.max(red, green, blue)).toBeLessThan(20);
  expect(alpha).toBe(255);
});

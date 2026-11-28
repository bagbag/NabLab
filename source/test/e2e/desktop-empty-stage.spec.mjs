import { expect, test } from '@playwright/test';

const centerPixel = (page, source) =>
  page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data];
  }, source);

test('a scene with no visible fields opens the catalogue and places a new object', async ({ page }, info) => {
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
  await page.screenshot({ path: info.outputPath('empty-scene-1180.png') });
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

test('Paint Empty shows the field, draws visible marks, undoes to blank, and captures the outgoing raster', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const emptyPattern = browser.locator('[data-scene-card="paint-empty"]');
  await expect(emptyPattern).toBeVisible();
  await emptyPattern.click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene').getByText('Empty', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });

  const emptyStage = page.getByRole('region', { name: 'Empty stage', exact: true });
  await expect(emptyStage).toHaveCount(0);
  const field = page.getByLabel('Rendered field', { exact: true });
  await expect(field).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page
    .getByRole('tree', { name: 'Scene objects', exact: true })
    .getByRole('treeitem', { name: 'Paint', exact: true })
    .click();
  await page.getByRole('button', { name: 'Paint', exact: true }).click();
  await expect(page.getByLabel('Paint target: Paint', { exact: true })).toBeVisible();

  const blankRaster = await field.screenshot();
  const statistics = page.getByText(/^Observed /);
  await expect(statistics).toContainText('0.00–0.00');
  await page.screenshot({ path: info.outputPath('paint-empty-blank-1440.png') });
  const stage = page.locator('.explorer-stage');
  const bounds = await stage.boundingBox();
  expect(bounds).not.toBeNull();
  const x = bounds.x + bounds.width / 2;
  await page.mouse.move(x, bounds.y + bounds.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(x, bounds.y + bounds.height * 0.65, { steps: 12 });
  await page.mouse.up();

  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  await expect.poll(async () => (await field.screenshot()).equals(blankRaster)).toBe(false);
  await expect(statistics).not.toContainText('0.00–0.00');
  await undo.click();
  await expect(undo).toBeDisabled();
  await expect(statistics).toContainText('0.00–0.00');

  await page.mouse.move(x, bounds.y + bounds.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(x, bounds.y + bounds.height * 0.65, { steps: 12 });
  await page.mouse.up();
  await expect(undo).toBeEnabled();
  const paintedRaster = await field.screenshot();
  await expect.poll(async () => (await field.screenshot()).equals(blankRaster)).toBe(false);
  await page.screenshot({ path: info.outputPath('paint-empty-marked-1440.png') });

  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const sceneBrowser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await sceneBrowser.getByRole('searchbox', { name: 'Search scenes' }).fill('Droplets');
  await sceneBrowser.getByRole('button', { name: /^Droplets/ }).click();
  await sceneBrowser.getByRole('button', { name: 'Open', exact: true }).click();
  const morph = page.locator('canvas.explorer-morph');
  await expect(morph).toBeVisible();
  const back = page.getByRole('button', { name: 'Last scene', exact: true }).locator('img');
  await expect(back).toHaveAttribute('src', /^data:image\/jpeg/);
  await expect.poll(() => back.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
  const blankCenter = await centerPixel(page, `data:image/png;base64,${blankRaster.toString('base64')}`);
  const paintedCenter = await centerPixel(page, `data:image/png;base64,${paintedRaster.toString('base64')}`);
  const outgoingCenter = await centerPixel(page, await back.getAttribute('src'));
  expect(paintedCenter).not.toEqual(blankCenter);
  expect(outgoingCenter).not.toEqual(blankCenter);
});

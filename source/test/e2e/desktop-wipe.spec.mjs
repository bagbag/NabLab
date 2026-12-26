import { expect, test } from '@playwright/test';

import { openPanel, pickScene, slotStill, freeStage } from './shell.mjs';

async function pickGlobalLook(panel, name) {
  await panel.getByText('Other presets', { exact: true }).click();
  await panel.getByRole('combobox', { name: 'Global Look presets', exact: true }).click();
  await panel
    .getByRole('listbox', { name: 'Global Look presets', exact: true })
    .getByRole('option', { name, exact: true })
    .click();
}

async function setPalette(page, panel, name) {
  const palette = panel.getByRole('combobox', { name: 'Scalar palette', exact: true });
  await palette.click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(palette).toHaveText(name);
}

async function screenSamples(page, fieldCanvas) {
  const box = await fieldCanvas.boundingBox();
  const screenshot = await page.screenshot({
    clip: { x: box.x, y: box.y, width: Math.floor(box.width * 0.46), height: Math.floor(box.height * 0.8) },
  });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = image.width;
    sampleCanvas.height = image.height;
    const context = sampleCanvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [0.18, 0.37].flatMap((xRatio) =>
      [0.3, 0.5, 0.7].map((yRatio) => [
        ...context.getImageData(xRatio * sampleCanvas.width, yRatio * sampleCanvas.height, 1, 1).data,
      ]),
    );
  }, screenshot.toString('base64'));
}

async function countWipeTargets(page) {
  return page.evaluate(() => window.__wipeTargetCounts());
}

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
  await openPanel(page, 'Look');
  await pickGlobalLook(page.getByRole('tabpanel', { name: 'Look', exact: true }), 'Glow lines');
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
    // Two views share the space between the controls; none is covered.
    const free = await freeStage(page);
    expect(bounds.x).toBeLessThanOrEqual(free.x);
    expect(bounds.x).toBeGreaterThanOrEqual(free.x - 16);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(free.x + free.width + 16);
    expect(bounds.y).toBeGreaterThanOrEqual(free.y - 16);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(free.y + free.height + 16);

    await slider.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await expect(left).toHaveAttribute('inert', '');
    expect(await hit(bounds.x + 40)).toBe('1');
    await slider.press('End');
    await expect(slider).toHaveAttribute('aria-valuenow', '100');
    await expect(right).toHaveAttribute('inert', '');
    expect(await hit(bounds.x + 40)).toBe('0');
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
    expect(await hit(usable.x + 40)).toBe('0');
    expect(await hit(usable.x + usable.width - 40)).toBe('1');
    const overToolbar = await page.evaluate(
      (x) => Boolean(document.elementFromPoint(x, 36)?.closest('.explorer-top')),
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
  await expect(layout.getByRole('button', { name: 'Wipe', exact: true })).toBeEnabled();
  await page.keyboard.press('w');
  await expect(slider).toHaveAttribute('aria-valuenow', '50');
});

test('a paused Wipe endpoint reveals the returning pane only after its fresh palette draw', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const counts = new Map();
    const prototype = GPUCanvasContext.prototype;
    const original = prototype.getCurrentTexture;
    prototype.getCurrentTexture = function () {
      const id = this.canvas.closest('.explorer-stage')?.getAttribute('data-view');
      if (id !== null && id !== undefined) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return original.call(this);
    };
    window.__wipeTargetCounts = () => Object.fromEntries(counts);
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await openPanel(page, 'Look');
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await pickGlobalLook(look, 'Color heatmap');
  await setPalette(page, look, 'Viridis');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await setPalette(page, look, 'Magma');

  await page.keyboard.press('w');
  const slider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
  const grid = page.locator('.explorer-view-grid');
  const returning = page.locator('.explorer-stage[data-view="0"] canvas.explorer-field-canvas');
  await expect(grid).toHaveAttribute('data-layout', 'wipe');
  const oldPixels = await screenSamples(page, returning);
  await slider.press('Home');
  await expect(grid).toHaveAttribute('data-wipe-edge', 'start');
  const beforeHiddenEdit = await countWipeTargets(page);

  const views = page.getByRole('group', { name: 'Edit views' });
  await views.getByRole('button', { name: 'A', exact: true }).click();
  await setPalette(page, look, 'Magma');
  await expect(grid).toHaveAttribute('data-wipe-edge', 'start');
  await expect.poll(async () => (await countWipeTargets(page))['0']).toBe(beforeHiddenEdit['0']);
  await expect.poll(async () => (await countWipeTargets(page))['1']).toBeGreaterThan(beforeHiddenEdit['1']);
  const afterHiddenEdit = await countWipeTargets(page);

  await slider.press('End');
  await expect(grid).toHaveAttribute('data-wipe-edge', 'end');
  const afterHandoff = await countWipeTargets(page);
  expect(afterHandoff['0']).toBeGreaterThan(afterHiddenEdit['0']);
  expect(afterHandoff['1']).toBeGreaterThan(afterHiddenEdit['1']);
  const rasters = await page
    .locator('.explorer-field-canvas')
    .evaluateAll((canvases) => canvases.map((canvas) => [canvas.width, canvas.height]));
  expect(rasters[0]).toEqual(rasters[1]);
  const fresh = await screenSamples(page, returning);
  expect(
    Math.max(
      ...fresh.flatMap((pixel, index) =>
        pixel.slice(0, 3).map((channel, i) => Math.abs(channel - oldPixels[index][i])),
      ),
    ),
  ).toBeGreaterThan(25);

  const cadenceStart = await countWipeTargets(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await countWipeTargets(page))['0']).toBeGreaterThan(cadenceStart['0'] + 5);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const cadenceEnd = await countWipeTargets(page);
  expect(cadenceEnd['0']).toBeGreaterThan(cadenceStart['0']);
  expect(cadenceEnd['1']).toBe(cadenceStart['1']);

  await slider.press('Home');
  await views.getByRole('button', { name: 'B', exact: true }).click();
  await page.keyboard.press('f');
  await expect(grid).toHaveAttribute('data-layout', 'single');
  await expect(grid.locator('[data-shown] .explorer-stage')).toHaveAttribute('data-view', '1');
});

test('Grid color scale identifies the selected view of a two-view scene', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Heat between solids');
  await browser.locator('[data-scene-card="grid-heat-contact"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(browser).toBeHidden();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();

  const grid = page.locator('.explorer-view-grid');
  const views = page.getByRole('group', { name: 'Edit views', exact: true });
  const temperature = page.getByRole('region', { name: 'View A color scale', exact: true });
  const flux = page.getByRole('region', { name: 'View B color scale', exact: true });
  await expect(grid).toHaveAttribute('data-layout', 'grid');
  // Of the two views only the flux opens with a scale.
  await views.getByRole('button', { name: 'A', exact: true }).click();
  await openPanel(page, 'Look');
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const scale = frame.getByRole('checkbox', { name: 'Color scale', exact: true });
  if (!(await scale.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await scale.check();
  await expect(temperature.locator('.mc-scale-name')).toHaveText(/^A · .+ · Temperature$/);
  await expect(flux).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('grid-temperature-scale.png') });

  await views.getByRole('button', { name: 'B', exact: true }).click();
  await expect(flux.locator('.mc-scale-name')).toHaveText(/^B · .+ · Flux/);
  await expect(temperature).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('grid-flux-scale.png') });

  await views.getByRole('button', { name: 'All', exact: true }).click();
  await temperature.getByRole('button', { name: /^Palette for A/ }).click();
  await page
    .getByRole('dialog', { name: /^Palette for A/ })
    .getByRole('button', { name: 'Open in Look', exact: true })
    .click();
  await expect(page.getByLabel('Settings scope')).toHaveText('A + B');

  await page
    .getByRole('group', { name: 'Stage layout', exact: true })
    .getByRole('button', { name: 'Full', exact: true })
    .click();
  await expect(grid).toHaveAttribute('data-layout', 'single');
  const unlabelled = page.getByRole('region', { name: 'Color scale', exact: true });
  await expect(unlabelled.locator('.mc-scale-name')).toHaveCount(0);
  await expect(unlabelled).toBeVisible();
  await views.getByRole('button', { name: 'B', exact: true }).click();
  await page.getByRole('button', { name: 'Remove view', exact: true }).click();
  await expect(grid).not.toHaveAttribute('data-layout', /.+/);
  await expect(unlabelled).toBeVisible();
});

test('Wipe tags select views and each legend edits its own range', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await openPanel(page, 'Look');
  await page
    .getByRole('tabpanel', { name: 'Look', exact: true })
    .getByRole('checkbox', { name: 'Color scale', exact: true })
    .check();
  await page.keyboard.press('w');

  const a = page.getByRole('button', { name: 'Select view A', exact: true });
  const b = page.getByRole('button', { name: 'Select view B', exact: true });
  const scope = page.getByLabel('Settings scope');
  await a.click();
  await expect(scope).toHaveText('A');
  await b.click({ modifiers: ['Shift'] });
  await expect(scope).toHaveText('A + B');
  await expect(a).toHaveAttribute('aria-pressed', 'true');
  await expect(b).toHaveAttribute('aria-pressed', 'true');

  const left = page.getByRole('region', { name: 'View A color scale', exact: true });
  const right = page.getByRole('region', { name: 'View B color scale', exact: true });
  await left.getByRole('button', { name: /^Palette for A/ }).click();
  const leftPopup = page.getByRole('dialog', { name: /^Palette for A/ });
  await leftPopup.getByRole('combobox', { name: 'Color range', exact: true }).selectOption('fixed');
  await expect(leftPopup.getByRole('combobox', { name: 'Color range', exact: true })).toHaveValue('fixed');
  await page.keyboard.press('Escape');

  await right.getByRole('button', { name: /^Palette for B/ }).click();
  const rightPopup = page.getByRole('dialog', { name: /^Palette for B/ });
  await expect(rightPopup.getByRole('combobox', { name: 'Color range', exact: true })).toHaveValue('field');
  await rightPopup.getByRole('button', { name: 'Open in Look', exact: true }).click();
  await expect(scope).toHaveText('B');
  await left.getByRole('button', { name: /^Palette for A/ }).click();
  await expect(leftPopup.getByRole('combobox', { name: 'Color range', exact: true })).toHaveValue('fixed');
});

async function stillSamples(element) {
  let canvas = element;
  if (element instanceof HTMLImageElement) {
    await element.decode();
    canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    canvas.getContext('2d').drawImage(element, 0, 0);
  }
  const context = canvas.getContext('2d');
  const sample = (x, y) => [
    ...context.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data,
  ];
  return {
    width: canvas.width,
    left: sample(0.1, 0.42),
    afterSeam: sample(0.38, 0.42),
    right: sample(0.9, 0.42),
  };
}

const pixelDistance = (a, b) => Math.max(...a.map((channel, index) => Math.abs(channel - b[index])));

for (const position of ['off-centre seam', 'right pane at the endpoint']) {
  test(`outgoing Wipe Morph shows the ${position} and Slot 0 keeps a full pane`, async ({ page }) => {
    const endpoint = position === 'right pane at the endpoint';
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await openPanel(page, 'Look');
    const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
    const palette = look.getByRole('combobox', { name: 'Scalar palette', exact: true });
    // Use two clean colour fields so the few sampled pixels identify panes across both renderers.
    await pickGlobalLook(look, 'Color heatmap');
    await palette.click();
    await page.getByRole('option', { name: 'Viridis', exact: true }).click();
    await expect(palette).toHaveText('Viridis');
    await page.getByRole('button', { name: 'Add view', exact: true }).click();
    await palette.click();
    await page.getByRole('option', { name: 'Magma', exact: true }).click();
    await expect(look.getByRole('combobox', { name: 'Scalar palette', exact: true })).toHaveText('Magma');
    await page.keyboard.press('w');
    const slider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
    const grid = page.locator('.explorer-view-grid');
    const morph = page.locator('canvas.explorer-morph');
    const pin = async (slot) => {
      await page.keyboard.press(`Shift+Digit${slot}`);
      return slotStill(page, `Slot ${slot}`, (image) => image.evaluate(stillSamples));
    };
    const expectStill = async (image, left, right) => {
      const samples = await image.evaluate(stillSamples);
      // A pane need not be a whole number of pixels wide, and each picture rounds its width itself.
      expect(Math.abs(samples.width - left.width)).toBeLessThanOrEqual(1);
      expect(pixelDistance(samples.left, left.left)).toBeLessThan(18);
      expect(pixelDistance(samples.afterSeam, right.afterSeam)).toBeLessThan(18);
      expect(pixelDistance(samples.right, right.right)).toBeLessThan(18);
    };

    await slider.press('End');
    const a = await pin(1);
    await slider.press('Home');
    await expect(grid).toHaveAttribute('data-wipe-edge', 'start');
    const b = await pin(2);
    expect(pixelDistance(a.left, b.left)).toBeGreaterThan(50);
    expect(pixelDistance(a.afterSeam, b.afterSeam)).toBeGreaterThan(38);
    expect(pixelDistance(a.right, b.right)).toBeGreaterThan(50);

    if (!endpoint) {
      const track = await grid.locator('.explorer-wipe-track').boundingBox();
      const handle = await slider.boundingBox();
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + track.width * 0.32, y, { steps: 8 });
      await page.mouse.up();
    }
    await expect(slider).toHaveAttribute('aria-valuenow', endpoint ? '0' : '32');

    await pickScene(page, 'wifi-router');
    await expect(morph).toBeVisible();
    const firstPane = endpoint ? b : a;
    await expectStill(morph, firstPane, b);
    await expect(grid).toHaveAttribute('data-layout', 'grid');
    await slotStill(page, 'Last scene', (back) => expectStill(back, firstPane, firstPane));
    await expect(morph).toBeHidden();

    await page.keyboard.press('Digit0');
    await expect(morph).toBeVisible();
    await expect(page.locator('.explorer-title-scene')).toContainText('Droplets');
    await expect(grid).toHaveAttribute('data-layout', 'grid');
    await expect(morph).toBeHidden();
    if (!endpoint) {
      await openPanel(page, 'Look');
      const views = page.getByRole('group', { name: 'Edit views' });
      await expect(views.getByRole('button', { name: 'A', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(palette).toHaveText('Viridis');
      await views.getByRole('button', { name: 'B', exact: true }).click();
      await expect(palette).toHaveText('Magma');
    }
  });
}

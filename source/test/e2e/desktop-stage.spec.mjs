import { test, expect } from '@playwright/test';

test('selecting Scene clears object selection and opens its settings', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();

  const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
  const scene = tree.getByRole('treeitem', { name: 'Scene', exact: true });
  const source = tree.getByRole('treeitem', { name: 'Source 1', exact: true });
  const mirrorLines = page.getByRole('combobox', { name: 'Mirror lines', exact: true });
  await source.click();
  await expect(source).toHaveAttribute('aria-selected', 'true');
  await scene.click();
  await expect(source).toHaveAttribute('aria-selected', 'false');
  await expect(scene).toHaveAttribute('aria-selected', 'true');
  await expect(mirrorLines).toBeVisible();

  await source.click();
  await scene.focus();
  await page.keyboard.press('Enter');
  await expect(scene).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.explorer-object-inspector :focus')).toHaveCount(1);
});

test('stage Strength gestures share object edits and preserve threshold sampling and zoom', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const objects = page.getByRole('tabpanel', { name: 'Objects', exact: true });
  await objects.getByRole('treeitem', { name: 'Source 1', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Source 1', exact: true });
  const name = editor.getByRole('textbox', { name: 'Source name', exact: true });
  await name.press('Escape');
  await expect(editor).toBeHidden();
  const strength = objects.getByRole('spinbutton', { name: 'Strength', exact: true });
  await expect(strength).toBeVisible();
  const gain = () => strength.evaluate((input) => input.valueAsNumber);
  const before = await gain();
  const stage = page.getByLabel('Field canvas', { exact: true });
  const grip = stage.locator('[data-handle-grip="move"]');
  await expect(grip).toBeVisible();
  const { x, y, width, height } = await grip.boundingBox();
  const marker = { x: x + width / 2, y: y + height / 2 };
  const thresholdDock = page.getByRole('region', { name: 'Threshold', exact: true });
  const threshold = thresholdDock.getByRole('spinbutton', { name: 'Threshold', exact: true });
  await thresholdDock.getByRole('checkbox', { name: 'Auto level', exact: true }).uncheck();
  await threshold.fill('0.3');
  await threshold.press('Enter');
  const thresholdBefore = await threshold.inputValue();
  await page.keyboard.down('Alt');
  await page.mouse.move(marker.x, marker.y);
  await page.mouse.down();
  await page.mouse.move(marker.x + 36, marker.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(gain).toBeGreaterThan(before);
  await expect(threshold).toHaveValue(thresholdBefore);

  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect.poll(gain).toBe(before);
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  const zoomBefore = await zoom.inputValue();
  await page.mouse.move(marker.x, marker.y);
  await page.mouse.wheel(0, -120);
  await expect.poll(gain).toBeGreaterThan(before);
  await expect(zoom).toHaveValue(zoomBefore);
  await page.mouse.move(marker.x, marker.y + 80);
  await page.mouse.wheel(0, -120);
  await expect(zoom).not.toHaveValue(zoomBefore);

  const edited = await gain();
  await page.keyboard.down('Alt');
  await page.mouse.click(520, 650);
  await page.keyboard.up('Alt');
  await expect(threshold).not.toHaveValue(thresholdBefore);
  await expect.poll(gain).toBe(edited);
});

async function isingInstrumentPixels(image) {
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const ratio = window.devicePixelRatio;
  const colorsAt = (top, height) => {
    const pixels = context.getImageData(
      Math.round(8 * ratio),
      Math.round(top * ratio),
      Math.round(34 * ratio),
      Math.round(height * ratio),
    ).data;
    let warm = 0;
    let cool = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [red, green, blue] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      if (red > 180 && green > 75 && green < 175 && blue > 60 && blue < 155) {
        warm++;
      }
      if (blue > 145 && blue > red + 55 && green > red + 30) {
        cool++;
      }
    }
    return { warm, cool };
  };
  const compact = canvas.height / ratio < 200;
  const thermometer = colorsAt(10, compact ? 21 : 33);
  const magnet = colorsAt(compact ? 34 : 47, compact ? 17 : 28);
  return { width: canvas.width, height: canvas.height, thermometer, magnet };
}

function expectIsingInstruments({ width, height, thermometer, magnet }) {
  expect(thermometer.warm, `thermometer in ${width} × ${height} still`).toBeGreaterThan(4);
  expect(magnet.warm, `magnet warm pole in ${width} × ${height} still`).toBeGreaterThan(3);
  expect(magnet.cool, `magnet cool pole in ${width} × ${height} still`).toBeGreaterThan(3);
}
async function hasTrail(image) {
  let canvas = image;
  if (image instanceof HTMLImageElement) {
    await image.decode();
    canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
  }
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let green = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 1] > 105 && pixels[i + 1] > pixels[i] + 45 && pixels[i + 1] > pixels[i + 2] + 45) {
      green++;
    }
  }
  return green > 12;
}

test('Capacitor artwork stays in pinned, back, and Morph stills', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const pause = () => page.getByRole('button', { name: 'Pause', exact: true }).click();
  await pause();
  await page.keyboard.press('Shift+Digit2');
  const dropletSlot = page.getByRole('button', { name: 'Slot 2', exact: true });
  await expect(dropletSlot.locator('img')).toHaveAttribute('src', /^data:image\/jpeg/);

  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const scenes = page.getByRole('dialog', { name: 'Scene browser' });
  await scenes.getByRole('searchbox', { name: 'Search scenes' }).fill('capacitor fringe');
  await scenes.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Scene callouts' }).getByText('+1 V')).toBeAttached();
  const morph = page.locator('canvas.explorer-morph');
  await expect(morph).toBeHidden();
  await pause();
  const slot = page.getByRole('button', { name: 'Slot 1', exact: true }).locator('img');
  await page.keyboard.press('Shift+Digit1');
  await expect(slot).toHaveAttribute('src', /^data:image\/jpeg/);
  const still = await slot.getAttribute('src');

  // Inspect plate pixels away from the circuit terminals. Both dark and coloured backgrounds
  // would fail the bright, nearly neutral metal test.
  const hasPlates = async (image) => {
    let canvas = image;
    if (image instanceof HTMLImageElement) {
      await image.decode();
      canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
    }
    const context = canvas.getContext('2d');
    const x = Math.round(canvas.width * 0.4);
    return [0.415, 0.585].every((y) => {
      const [red, green, blue, alpha] = context.getImageData(x, Math.round(y * canvas.height), 1, 1).data;
      return (
        alpha === 255 &&
        Math.min(red, green, blue) > 80 &&
        Math.max(red, green, blue) - Math.min(red, green, blue) < 32
      );
    });
  };
  expect(await slot.evaluate(hasPlates)).toBe(true);
  await dropletSlot.click();
  await expect(morph).toBeVisible();
  expect(await morph.evaluate(hasPlates)).toBe(true);
  const back = page.getByRole('button', { name: 'Last scene', exact: true }).locator('img');
  await expect(back).toHaveAttribute('src', still);
  await expect(morph).toBeHidden();
  await page.screenshot({ path: info.outputPath('capacitor-slot-1440.png') });
  await page.keyboard.press('Digit0');
  await expect(page.locator('.explorer-title-scene')).toContainText('Capacitor fringe field');
  await expect(page.getByRole('list', { name: 'Scene callouts' }).getByText('+1 V')).toBeAttached();
  await expect(morph).toBeHidden();

  await page.getByRole('tab', { name: 'Engine', exact: true }).click();
  const display = page.getByRole('region', { name: 'Display settings', exact: true });
  await display.getByText('More settings · 1', { exact: true }).click();
  const duration = display.getByRole('spinbutton', { name: 'Morph time (s)', exact: true });
  await duration.fill('0');
  await duration.press('Enter');
  await expect.poll(async () => Number(await duration.inputValue())).toBe(0);
  await dropletSlot.click();
  await expect(page.locator('.explorer-title-scene')).toContainText('Droplets');
  await expect(morph).toBeHidden();
  await expect(back).toHaveAttribute('src', /^data:image\/jpeg/);
  await expect.poll(() => back.evaluate(hasPlates)).toBe(true);
});

for (const width of [1440, 1180]) {
  test('desktop stage regions at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./');
    await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 10_000 });
    await page.getByRole('button', { name: 'Collapse scene overview' }).click();
    await page.getByRole('tab', { name: 'Look', exact: true }).click();
    const box = async (selector) => {
      const bounds = await page.locator(selector).boundingBox();
      if (!bounds) {
        throw new Error('No bounds for ' + selector);
      }
      return bounds;
    };
    const stage = await box('.explorer-render-panel');
    const tools = await box('.mc-strip');
    const drawer = await box('.explorer-floating-panel');
    expect(stage.width).toBe(width);
    expect(tools.x + tools.width).toBeLessThan(drawer.x);
    const visibleTopButtons = await page.locator('.explorer-top-row button:visible').all();
    const topBounds = await Promise.all(visibleTopButtons.map((button) => button.boundingBox()));
    for (let i = 0; i < topBounds.length; i++) {
      const control = topBounds[i];
      expect(control.x + control.width).toBeLessThan(drawer.x);
      if (i + 1 < topBounds.length) {
        expect(control.x + control.width).toBeLessThanOrEqual(topBounds[i + 1].x);
      }
    }
    const transport = await box('.explorer-playback-slot');
    const legend = await box('.explorer-legend-slot');
    const transportActions = await box('.explorer-transport-actions');
    const loopActions = await box('.explorer-loop');
    expect(transportActions.y).toBeCloseTo(loopActions.y, 0);
    const zoom = await box('.explorer-zoom');
    const legendCard = await box('.explorer-legend-card');
    expect(zoom.x + zoom.width).toBeCloseTo(legend.x + legend.width, 0);
    expect(zoom.y + zoom.height).toBeLessThan(legendCard.y);
    expect(legend.x + legend.width).toBeLessThan(drawer.x);
    if (width === 1180) {
      expect(legend.y + legend.height).toBeLessThanOrEqual(transport.y);
      await expect(page.getByRole('button', { name: 'Slots ▾' })).toBeVisible();
    } else {
      expect(transport.x + transport.width).toBeLessThanOrEqual(legend.x);
      await expect(page.getByRole('button', { name: 'Slot 1', exact: true })).toBeVisible();
    }
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('13px "IBM Plex Sans"'))).toBe(true);
    await page.screenshot({ path: info.outputPath('stage.png') });

    const playback = page.getByRole('region', { name: 'Playback' });
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(playback.getByRole('button', { name: 'Step', exact: true })).toBeEnabled();
    await playback.getByRole('button', { name: '5 s', exact: true }).click();
    await expect(playback.getByRole('meter')).toHaveAttribute('max', '5');
    await expect(playback.locator('.explorer-time-progress')).toBeVisible();
    const zoomField = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
    await zoomField.fill('100');
    await zoomField.press('Enter');
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(async () => Number(await zoomField.inputValue())).toBe(125);
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect.poll(async () => Number(await zoomField.inputValue())).toBe(100);
    const boost = playback.getByRole('button', { name: 'Fast-forward' });
    await boost.click();
    await expect(boost).toHaveAttribute('aria-pressed', 'true');
    await boost.click();
    await expect(boost).toHaveAttribute('aria-pressed', 'false');

    const loop = playback.getByRole('spinbutton', { name: 'Loop', exact: true });
    await loop.fill('3600');
    await loop.press('Enter');
    await expect(playback.getByRole('meter')).toHaveAttribute('max', '3600');
    await boost.click();
    await expect(boost).toHaveAttribute('aria-pressed', 'true');
    const speed = playback.getByRole('spinbutton', { name: 'Speed', exact: true });
    await expect.poll(async () => Number(await speed.inputValue())).toBe(100);
    await expect(playback.getByText('× boost', { exact: true })).toBeVisible();
    for (const field of [loop, speed]) {
      const { text, width, available } = await field.evaluate((input) => {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        const style = getComputedStyle(input);
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return {
          text: input.value,
          width: context.measureText(input.value).width,
          available: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        };
      });
      expect(width, `Space for the full number ${text}`).toBeLessThanOrEqual(available);
    }
    await page.screenshot({ path: info.outputPath('boost-and-custom-loop.png') });
    await boost.click();
    await expect(boost).toHaveAttribute('aria-pressed', 'false');

    await page.keyboard.press('Shift+Digit1');
    if (width === 1180) {
      await page.getByRole('button', { name: 'Slots ▾' }).click();
    }
    const firstSlot = page.getByRole('button', { name: 'Slot 1', exact: true });
    await expect(firstSlot).toBeEnabled();
    await firstSlot.hover();
    await expect(page.getByAltText('Slot 1 peek')).toBeVisible();
    await page.mouse.move(10, 300);
    await expect(page.getByAltText('Slot 1 peek')).toHaveCount(0);
    if (width === 1180) {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Slots ▾' })).toBeFocused();
    }
    await page.keyboard.press('Shift+Digit5');
    const slotMenu = page.getByRole('button', { name: 'Slots ▾' });
    await slotMenu.click();
    const fifthSlot = page.getByRole('button', { name: 'Slot 5', exact: true });
    await expect(fifthSlot.locator('img')).toHaveAttribute('src', /^data:image\/jpeg/);
    await fifthSlot.focus();
    await page.keyboard.press('Escape');
    await expect(slotMenu).toBeFocused();
    await expect(fifthSlot).toBeHidden();
    await page.getByRole('tab', { name: 'Scene', exact: true }).click();
    await page.screenshot({ path: info.outputPath('populated-slots.png') });

    await page.getByLabel('Diagnostics', { exact: true }).getByRole('button').click();
    await expect(page.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Hide panel' }).click();
    const rail = await box('.explorer-floating-panel');
    expect(rail.width).toBe(56);
    expect(rail.y).toBe(16);
    expect(rail.y + rail.height).toBe(884);
    await expect(
      page.getByRole('tab', { name: 'Look', exact: true }).getByText('Look', { exact: true }),
    ).toBeVisible();
    const layers = page.getByRole('group', { name: 'Look layers' });
    const layerBounds = await layers.boundingBox();
    const playbackBounds = await playback.boundingBox();
    expect(layerBounds.x).toBeCloseTo(playbackBounds.x);
    expect(layerBounds.y + layerBounds.height).toBeLessThan(playbackBounds.y);
    expect(layerBounds.x + layerBounds.width).toBeLessThan(rail.x);
    const stageInGap = await page.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.explorer-render-panel'),
      { x: layerBounds.x + 30, y: (layerBounds.y + layerBounds.height + playbackBounds.y) / 2 },
    );
    expect(stageInGap).toBe(true);
    await page.screenshot({ path: info.outputPath('railed-look.png') });
    const field = layers.getByRole('button', { name: 'Field', exact: true });
    await expect(field).toHaveAttribute('aria-pressed', 'true');
    await field.click();
    await expect(field).toHaveAttribute('aria-pressed', 'false');
    await field.click();
    await expect(field).toHaveAttribute('aria-pressed', 'true');
    const fieldSettings = layers.getByRole('button', { name: 'Field settings', exact: true });
    await fieldSettings.click();
    const fieldCard = page.getByRole('dialog', { name: 'Field settings', exact: true });
    await expect(fieldCard.getByRole('combobox', { name: 'Scalar palette', exact: true })).toBeVisible();
    await expect(fieldCard.getByRole('checkbox', { name: 'Reverse palette', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    const contours = layers.getByRole('button', { name: 'Contours settings', exact: true });
    const layerCard = page.getByRole('dialog', { name: 'Contours settings', exact: true });
    await contours.press('Enter');
    await expect(layerCard).toBeVisible();
    expect((await layerCard.boundingBox()).y).toBeLessThan(layerBounds.y);
    await layerCard.getByRole('checkbox', { name: 'Level contours', exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await expect(layerCard).toBeHidden();
    await expect(contours).toBeFocused();
    await contours.click();
    await expect(layerCard.getByRole('checkbox', { name: 'Level contours', exact: true })).not.toBeChecked();
    await layerCard.getByRole('button', { name: 'Open in Look', exact: true }).click();
    const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
    const contourBlock = look.getByRole('region', { name: 'Contours layer', exact: true });
    await expect(contourBlock.locator('.explorer-block > summary')).toBeFocused();
    await expect(layers).toHaveCount(0);
    await contourBlock.getByRole('checkbox', { name: 'Level contours', exact: true }).check();
    await page.getByRole('tab', { name: 'Objects' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Objects' })).toBeVisible();
    await page.keyboard.press('z');
    await expect(page.getByRole('button', { name: 'Exit Zen mode' })).toBeFocused();
    await page.keyboard.press('z');
    await expect(page.getByRole('button', { name: 'Zen', exact: true })).toBeFocused();

    if (width === 1180) {
      const addView = page.getByRole('button', { name: 'Add view', exact: true });
      const views = page.getByRole('group', { name: 'Edit views', exact: true });
      for (const letter of ['B', 'C', 'D']) {
        await addView.click();
        await expect(views.getByRole('button', { name: letter, exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      }
      await addView.click();
      const more = views.locator('summary');
      await expect(more).toHaveText('+2 ▾');
      await more.click();
      await expect(views.getByRole('button', { name: 'D', exact: true })).toBeFocused();
      await expect(views.getByRole('button', { name: 'E', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await views.getByRole('button', { name: 'D', exact: true }).click();
      await expect(more).toBeFocused();
      await more.click();
      await expect(views.getByRole('button', { name: 'D', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.keyboard.press('Escape');
      await page.screenshot({ path: info.outputPath('crowded-views.png') });
    }
  });
}

for (const width of [1180, 1440]) {
  test(`beach material in the desktop stage at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./');
    await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });

    await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('waves on a beach');
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.locator('.explorer-title-scene')).toContainText('Waves on a beach');
    await expect(page.locator('canvas.explorer-morph')).toBeHidden();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();

    await page.getByRole('tab', { name: 'Look', exact: true }).click();
    const frame = page.getByRole('region', { name: 'Frame', exact: true });
    const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
    if (!(await objects.isVisible())) {
      await frame.locator('summary').first().click();
    }
    await expect(objects).toHaveValue('skins');
    const labels = page.getByRole('list', { name: 'Scene callouts' });
    const deep = labels.getByText(/^Deep water · depth /);
    const shallows = labels.getByText(/^Shallows · depth /);
    await expect(deep).toHaveCount(1);
    await expect(shallows).toHaveCount(1);
    if (width === 1440) {
      const previous = await deep.textContent();
      await page.getByRole('button', { name: 'Touch', exact: true }).click();
      await page.mouse.click(338, 378);
      await expect(deep).not.toHaveText(previous);
      await page.getByRole('button', { name: 'Pan', exact: true }).click();
    }
    await page.screenshot({ path: info.outputPath('beach-skins.png') });
    await objects.selectOption('markers');
    await expect(objects).toHaveValue('markers');
    await expect(deep).toHaveCount(0);
    await expect(shallows).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('beach-markers.png') });
    await objects.selectOption('off');
    await expect(objects).toHaveValue('off');
    await expect(deep).toHaveCount(0);
  });
}

test('Glass material applies a physical Index and skin together and Undo restores both', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  const ready = page.getByLabel('Diagnostics', { exact: true });
  await expect(ready).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('glass lens');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene')).toContainText('Glass lens');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const tree = page.getByRole('tree', { name: 'Scene objects' });
  await tree.getByRole('treeitem', { name: 'Lens', exact: true }).click();
  const looksLike = page.getByRole('combobox', { name: 'Looks like', exact: true });
  const skin = page.locator('canvas[data-glass-lens]');
  await expect(looksLike).toHaveValue('glass-lens');
  await looksLike.selectOption('auto');
  await expect(skin).toHaveCount(0);
  await looksLike.selectOption('wave-glass');
  await expect
    .poll(async () => ({
      value: await looksLike.inputValue(),
      errors: await page.locator('.explorer-error').allTextContents(),
    }))
    .toEqual({ value: 'wave-glass', errors: [] });
  await expect(skin).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(looksLike).toHaveValue('auto');
  await expect(skin).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(looksLike).toHaveValue('wave-glass');
  await expect(skin).toHaveCount(1);
  await looksLike.selectOption('field-index');
  await expect(looksLike).toHaveValue('glass-lens');
  await expect(skin).toHaveCount(1);

  await tree.getByRole('treeitem', { name: 'Wave grid', exact: true }).click();
  await page.getByRole('combobox', { name: 'Index input', exact: true }).selectOption({ label: 'Left face' });
  await expect(skin).toHaveCount(0);
  const face = tree.getByRole('treeitem', { name: 'Left face', exact: true });
  if (!(await face.isVisible())) {
    await tree.getByRole('button', { name: 'Expand Lens', exact: true }).click();
  }
  await face.click();
  await looksLike.selectOption('wave-glass');
  await expect(looksLike).toHaveValue('wave-glass');
  await expect(skin).toHaveCount(1);
  await expect(ready).toContainText('Ready');
});

test('Glass lens focus appears on the live field and fades out when panned away', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('glass lens');
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene')).toContainText('Glass lens');

  const glass = page.locator('canvas[data-glass-lens]');
  const bar = page.locator('canvas[data-emitter-bar]');
  await expect(glass).toHaveCount(1);
  await expect(bar).toHaveCount(1);
  const focus = page.getByRole('list', { name: 'Scene callouts' }).getByText('Focus', { exact: true });
  await expect(focus).toBeAttached({ timeout: 18_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(focus).toBeAttached();
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(focus).toBeAttached();
    await page.screenshot({ path: info.outputPath(`glass-lens-focus-${width}.png`) });
  }

  // Pan the recorded world point out of the accepted stage. The accepted field is still paused.
  for (let drag = 0; drag < 2; drag++) {
    await page.mouse.move(700, 450);
    await page.mouse.down();
    await page.mouse.move(70, 450, { steps: 8 });
    await page.mouse.up();
  }
  await expect(focus).toHaveCount(0);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await expect(focus).toBeAttached();
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await expect(focus).toHaveCount(2);
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(focus).toHaveCount(2);
  await expect(glass).toHaveCount(2);
  await expect(bar).toHaveCount(2);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(glass).toHaveCount(1);
  await expect(bar).toHaveCount(1);
  await expect(focus).toHaveCount(1);
});

test('Field lines shows wire and magnet skins at both desktop widths', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('field lines');
  await browser.locator('[data-scene-card="field-lines"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Field lines');
  const skins = page.locator('canvas[data-magnetic-skins="3"]');
  await expect(skins).toHaveCount(1);
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(skins).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`field-lines-skins-${width}.png`) });
    if (width === 1180) {
      await page.keyboard.press('z');
      await expect(page.getByRole('button', { name: 'Exit Zen mode' })).toBeVisible();
      await page.screenshot({ path: info.outputPath('field-lines-zen-1180.png') });
      await page.keyboard.press('z');
    }
  }
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(skins).toHaveCount(0);
  await objects.selectOption('skins');
  await expect(skins).toHaveCount(1);
});

test('Solar system shows contact-core bodies and starting orbit guides in Skins', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('solar system');
  const card = browser.locator('[data-scene-card="gravity-solar-system"]');
  const still = card.locator('img');
  await expect(still).toHaveAttribute('src', /^data:image\/png/);
  expect(
    await still.evaluate(async (image) => {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const [r, g, b] = context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
      return r > 210 && g > 160 && b < 140;
    }),
  ).toBe(true);
  await card.click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Solar system');
  const art = page.locator('canvas[data-solar-bodies="9"][data-solar-guides="8"]');
  await expect(art).toHaveCount(1);
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await expect(page.locator('[data-trail-id="earth"] polyline').first()).toBeAttached();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const trailLayer = page.getByRole('region', { name: 'Trails layer', exact: true });
  const trailWidth = trailLayer.getByRole('spinbutton', { name: 'Trail width CSS pixels' });
  if (!(await trailWidth.isVisible())) {
    await trailLayer.locator('summary').first().click();
  }
  await trailWidth.fill('4');
  await trailWidth.press('Enter');
  const objectColor = trailLayer.getByRole('checkbox', { name: 'Use object color' });
  if (!(await objectColor.isVisible())) {
    await trailLayer.locator('summary').filter({ hasText: 'More settings' }).click();
  }
  await objectColor.uncheck();
  await trailLayer.getByLabel('Trail color').fill('#05fa05');
  await expect(page.locator('[data-trail-id="earth"] polyline').first()).toHaveAttribute('stroke', '#05fa05');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.keyboard.press('Shift+Digit1');
  const pinned = page.getByRole('button', { name: 'Slot 1', exact: true }).locator('img');
  await expect(pinned).toHaveAttribute('src', /^data:image\/jpeg/);
  expect(await pinned.evaluate(hasTrail)).toBe(true);
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(art).toHaveCount(1);
    await expect(page.getByRole('list', { name: 'Scene callouts' }).getByText('Not to scale')).toBeAttached();
    await page.screenshot({ path: info.outputPath(`solar-skins-${width}.png`) });
  }
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
  await expect(page.locator('[data-trail-id="earth"] polyline').first()).toBeAttached();
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('droplets');
  await browser.locator('[data-scene-card="droplets"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  const morph = page.locator('canvas.explorer-morph');
  await expect(morph).toBeVisible();
  expect(await morph.evaluate(hasTrail)).toBe(true);
});

test('Gray-Scott coral shows the Petri dish in both desktop widths', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('coral');
  await browser.locator('[data-scene-card="grid-gray-scott-coral"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('72');
  await zoom.press('Enter');
  const dish = page.locator('canvas[data-petri-dish]');
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(dish).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`gray-scott-skins-${width}.png`) });
  }
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(dish).toHaveCount(0);
  await objects.selectOption('skins');
  await expect(dish).toHaveCount(1);
});

test('the room shows its devices off and its person speaks and follows a drag', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('air conditioner');
  await browser.locator('[data-scene-card="grid-fluid-room"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();

  const art = page.locator('canvas[data-room]');
  await expect(art).toHaveAttribute('data-room', 'window on, radiator on, air conditioner on');
  const person = page.locator('[data-room-person]');
  await expect(person).toHaveAttribute('data-room-person', /chilly|comfortable|hot/);
  const grip = page.getByRole('button', { name: 'Move the person', exact: true });
  const before = await grip.boundingBox();
  expect(before.width).toBeGreaterThan(40);
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 - 300, 200, { steps: 5 });
  await page.mouse.up();
  const after = await grip.boundingBox();
  expect(after.x).toBeCloseTo(before.x - 300, 0);
  await expect(person).toHaveCount(1);
  // Off the sofa the person stands, so the chest is higher, not where the pointer let go.
  expect(before.y - after.y).toBeLessThan(80);

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('switch', { name: 'Enable Air conditioner', exact: true }).click();
  await expect(art).toHaveAttribute('data-room', 'window on, radiator on, air conditioner off');
});

test('Heater in a box shows the live radiator and raw Dye probe', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('heater in a box');
  await browser.locator('[data-scene-card="grid-fluid-heater"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();

  const art = page.locator('canvas[data-heater-room][data-radiator]');
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('58');
  await zoom.press('Enter');
  await expect(art).toHaveCount(1);

  await page.getByRole('button', { name: 'Point probe', exact: true }).click();
  await page.mouse.click(540, 625);
  const dyeIcon = page.locator('[data-dye-probe]');
  const reading = page.getByRole('region', { name: 'Point probe readout' }).locator('[data-reading]');
  await expect(dyeIcon).toHaveCount(1);
  await expect(reading).toContainText('Dye');
  await expect(reading).toHaveAttribute('data-value', /.+/);
  await expect.poll(async () => Number(await reading.getAttribute('data-value'))).toBeGreaterThan(0.01);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(art).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`heater-skins-${width}.png`) });
  }

  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
  await expect(dyeIcon).toHaveCount(0);
  await expect(reading).toHaveAttribute('data-value', /.+/);
});

test('one-particle double slit shows the gun, slit and detector on both views', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('one particle');
  await browser.locator('[data-scene-card="quantum-hits"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  const quantum = page.locator('canvas[data-quantum-apparatus][data-quantum-walls="3"]');
  await expect(quantum).toHaveCount(2);
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('78');
  await zoom.press('Enter');
  const speed = page.getByRole('spinbutton', { name: 'Speed', exact: true });
  await speed.fill('3');
  await speed.press('Enter');
  const pane = await quantum.last().boundingBox();
  const span = Math.min(pane.width, pane.height) * 0.78;
  const x = Math.round(pane.x + pane.width / 2 + (231 / 256 - 0.5) * span);
  const y = Math.round(pane.y + (pane.height - span) / 2 + 4);
  // The detector's middle is empty until the native solver publishes a hit. Its green rails lie outside this crop.
  await expect
    .poll(
      async () => {
        const crop = await page.screenshot({ clip: { x: x - 2, y, width: 4, height: Math.floor(span - 8) } });
        return page.evaluate(async (png) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + png;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] > 165 && data[i + 1] > 165 && data[i + 2] > 165) {
              return true;
            }
          }
          return false;
        }, crop.toString('base64'));
      },
      { timeout: 25_000 },
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(quantum).toHaveCount(2);
    await page.screenshot({ path: info.outputPath(`quantum-apparatus-${width}.png`) });
  }
  const first = await quantum.first().boundingBox();
  const firstSpan = Math.min(first.width, first.height) * 0.78;
  await page.keyboard.press('e');
  await page.mouse.click(
    first.x + first.width / 2 + (231 / 256 - 0.5) * firstSpan,
    first.y + first.height / 2 - 32,
  );
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const screen = page.getByRole('spinbutton', { name: 'Screen x', exact: true });
  await screen.fill('0.17');
  await screen.press('Enter');
  await expect
    .poll(() =>
      quantum.last().evaluate((canvas) => {
        const { width, height } = canvas.getBoundingClientRect();
        const x = width / 2 + (44 / 256 - 0.5) * Math.min(width, height) * 0.78;
        const scale = canvas.width / width;
        const row = Math.round(canvas.height / 2);
        const alpha = (offset) =>
          canvas.getContext('2d').getImageData(Math.floor((x + offset) * scale), row, 1, 1).data[3];
        // The left rail is in the gun's nozzle, whose interior must leave this detector column transparent.
        return alpha(-5) > 90 && alpha(-2) === 0;
      }),
    )
    .toBe(true);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(quantum).toHaveCount(1);
});

test('Wi-Fi dead spots compares a moving wave and steady coverage from two shared routers', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('two routers');
  await browser.locator('[data-scene-card="wifi-dead-spots"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  const left = page.locator('.explorer-stage[data-view="0"]');
  const right = page.locator('.explorer-stage[data-view="1"]');
  const art = page.locator('canvas[data-router-skins="2"]');
  await expect(left.locator('canvas[data-router-skins="2"]')).toBeVisible();
  await expect(right.locator('canvas[data-router-skins="2"]')).toBeVisible();
  const pointTool = page.getByRole('button', { name: 'Point probe', exact: true });
  const readout = (pane) => pane.getByRole('region', { name: 'Point probe readout', exact: true });
  const wave = readout(left).locator('[data-reading*="signed-amplitude"]');
  const reading = readout(right).locator('[data-reading*="wifi-dead-spots-view"]');
  const signal = reading.locator('[data-relative-signal]');
  const time = async () =>
    Number(
      (await page.locator('.explorer-time-ruler > span').first().textContent())
        .match(/t ([\d.,]+)/)?.[1]
        ?.replace(',', '.'),
    );
  await expect.poll(time, { timeout: 15_000 }).toBeGreaterThan(4.5);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await pointTool.click();
  const at = async (pane, x, y) => {
    const box = await pane.boundingBox();
    return { x: box.x + box.width * x, y: box.y + box.height * y };
  };
  const sample = async (pane, output, x, y) => {
    const point = await at(pane, x, y);
    await page.mouse.click(point.x, point.y);
    await expect(output).toHaveAttribute('data-value', /.+/);
    return Number(await output.getAttribute('data-value'));
  };
  const signed = async (y = 0.42) => {
    const value = await sample(left, wave, 0.51, y);
    await expect(wave.locator('[data-relative-signal]')).toHaveCount(0);
    return value;
  };
  const coverage = () => sample(right, reading, 0.2, 0.42);
  const signedValues = [await signed()];
  const coverageBefore = await coverage();
  await expect(signal).toContainText('% of sampled peak');
  const percent = Number(await signal.getAttribute('data-relative-signal'));
  expect(percent).toBeGreaterThan(0);
  expect(percent).toBeLessThanOrEqual(100);
  expect(coverageBefore).toBeGreaterThan(0);
  const step = page.getByRole('button', { name: 'Step', exact: true });
  for (let quarter = 0; quarter < 2; quarter++) {
    const before = await time();
    for (let tick = 0; tick < 5; tick++) {
      await step.click();
    }
    await expect.poll(time).toBeGreaterThan(before + 0.06);
    signedValues.push(await signed());
    expect(await coverage()).toBeCloseTo(coverageBefore, 4);
  }
  expect(Math.max(...signedValues) - Math.min(...signedValues)).toBeGreaterThan(0.06);

  // Change one shared source at the same paused phase so the wave difference is spatial.
  const secondSignedBefore = await signed(0.51);
  await readout(left).getByRole('button', { name: 'Remove point probe', exact: true }).click();
  await expect(readout(left)).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const box = await left.boundingBox();
  const scale = Math.min(box.width, box.height);
  const router = { x: box.x + box.width / 2 + 0.12 * scale, y: box.y + box.height / 2 + 0.08 * scale };
  await page.mouse.move(router.x, router.y);
  await page.mouse.down();
  await page.mouse.move(router.x - 0.12 * scale, router.y + 0.19 * scale, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await pointTool.click();
  await expect(pointTool).toHaveAttribute('aria-pressed', 'true');
  const signedAfter = await signed();
  const secondSignedAfter = await signed(0.51);
  const coverageAfter = await coverage();
  const dragWaveChange = Math.max(
    Math.abs(signedAfter - signedValues.at(-1)),
    Math.abs(secondSignedAfter - secondSignedBefore),
  );
  console.log('WIFI_DEAD_SPOTS', { signedValues, coverageBefore, dragWaveChange, coverageAfter });
  expect(dragWaveChange).toBeGreaterThan(0.01);
  expect(Math.abs(coverageAfter - coverageBefore)).toBeGreaterThan(0.01);

  await page.getByRole('button', { name: 'Select view B', exact: true }).click();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Scalar palette', exact: true })).toHaveText(/Cividis/);
  const canvases = page.getByLabel('Rendered field', { exact: true });
  const sizes = () =>
    canvases.evaluateAll((fields) =>
      fields.map((field) => ({ backing: field.width, css: field.clientWidth })),
    );
  await expect(canvases).toHaveCount(2);
  const wide = await sizes();
  await page.screenshot({ path: info.outputPath('wifi-split-1440.png') });
  await page.setViewportSize({ width: 1180, height: 900 });
  let narrow;
  try {
    await expect
      .poll(async () => {
        narrow = await sizes();
        return narrow.map(
          ({ backing, css }, index) => backing < wide[index].backing && css < wide[index].css,
        );
      })
      .toEqual([true, true]);
  } finally {
    console.log('WIFI_PANE_WIDTHS', { wide, narrow });
  }
  await expect(art).toHaveCount(2);
  await expect(signal).toHaveAttribute('data-relative-signal', /\d+/);
  await page.screenshot({ path: info.outputPath('wifi-split-1180.png') });
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(1);
  await expect(signal).toHaveCount(0);
  await expect(reading).toHaveAttribute('data-value', /.+/);
});

test('Gas through a gap draws resident particles and lets Edit widen the partition', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('gas through a gap');
  await browser.locator('[data-scene-card="grid-gas-box"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('62');
  await zoom.press('Enter');
  const art = page.locator('canvas[data-gas-box][data-gas-partitions="2"]');
  await expect(art).toHaveCount(1);
  const neutralPixels = async () => {
    const bytes = await page.screenshot({ clip: { x: 326, y: 280, width: 160, height: 164 } });
    return page.evaluate(async (png) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.min(data[i], data[i + 1], data[i + 2]) > 170 && Math.abs(data[i] - data[i + 2]) < 34) {
          bright++;
        }
      }
      return bright;
    }, bytes.toString('base64'));
  };
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
  const fieldOnly = await neutralPixels();
  await objects.selectOption('skins');
  await expect(art).toHaveCount(1);
  await expect.poll(neutralPixels).toBeGreaterThan(fieldOnly + 80);

  const wallPixel = () =>
    art.evaluate((canvas) => {
      const { width, height } = canvas.getBoundingClientRect();
      return canvas
        .getContext('2d')
        .getImageData(
          Math.round((536 * canvas.width) / width),
          Math.round((392 * canvas.height) / height),
          1,
          1,
        ).data[3];
    });
  await expect.poll(wallPixel).toBeGreaterThan(200);
  await page.keyboard.press('e');
  await page.mouse.move(536, 392);
  await page.mouse.down();
  await page.mouse.move(536, 335, { steps: 8 });
  await page.mouse.up();
  const grip = page.locator('[data-targets="wall-top"] [data-handle-grip="move"]');
  const gripY = async () => Number(await grip.getAttribute('cy'));
  const originalGripY = 450 + (0.16 - 0.5) * 900 * 0.62;
  await expect.poll(gripY).toBeCloseTo(originalGripY - 57, 0);
  await expect.poll(wallPixel).toBe(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(gripY).toBeCloseTo(originalGripY, 0);
  await expect.poll(wallPixel).toBeGreaterThan(200);
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(art).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`gas-gap-${width}.png`) });
  }
});

test('Sunny pool shades the tiles at the accepted caustic depth in stage and stills', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('sunny pool');
  const card = browser.locator('[data-scene-card="caustics-pool"]');
  const still = card.locator('img');
  await expect(still).toHaveAttribute('src', /^data:image\/png/);
  const hasPoolColor = await still.evaluate(async (image) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const [r, g, b] = context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return g > r + 25 && b > r + 35;
  });
  expect(hasPoolColor).toBe(true);
  await card.click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('67');
  await zoom.press('Enter');
  const art = page.locator('canvas[data-pool-rim][data-pool-drips="4"]');
  await expect(art).toHaveAttribute('data-pool-depth', '0.15');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const caustics = page.getByRole('region', { name: 'Caustics layer', exact: true });
  const depth = caustics.getByRole('spinbutton', { name: 'Caustic depth', exact: true });
  if (!(await depth.isVisible())) {
    await caustics.locator('summary').first().click();
  }
  const floor = () => page.screenshot({ clip: { x: 540, y: 260, width: 160, height: 120 } });
  const shallow = await floor();
  await depth.fill('0.43');
  await depth.press('Enter');
  await expect(art).toHaveAttribute('data-pool-depth', '0.43');
  await expect.poll(async () => (await floor()).equals(shallow)).toBe(false);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(async () => {
      const time = await page.locator('.explorer-time-ruler > span').first().textContent();
      return Number(time.match(/[\d.]+/)?.[0]);
    })
    .toBeGreaterThan(2.4);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const litFloor = await floor();
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(art).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`sunny-pool-${width}.png`) });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const light = caustics.getByRole('checkbox', { name: 'Caustics', exact: true });
  await light.uncheck();
  await expect(art).toHaveAttribute('data-pool-depth', '0.43');
  await expect.poll(async () => (await floor()).equals(litFloor)).toBe(false);
  const tiledFloor = await floor();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
  await expect.poll(async () => (await floor()).equals(tiledFloor)).toBe(false);
  await objects.selectOption('skins');
  await expect(art).toHaveAttribute('data-pool-depth', '0.43');
  await expect.poll(async () => (await floor()).equals(tiledFloor)).toBe(true);
});

test('Ising sites gain needles on zoom and the instruments edit solver settings', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('curie point');
  const isingCard = browser.locator('[data-scene-card="spin-curie"]');
  const cached = isingCard.locator('img');
  await expect(cached).toHaveAttribute('src', /^data:image\/png/);
  expectIsingInstruments(await cached.evaluate(isingInstrumentPixels));
  await isingCard.click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  const instruments = page.getByRole('region', { name: 'Ising instruments' });
  await expect(page.locator('.explorer-stage-overview')).toBeVisible();
  await page.getByRole('button', { name: 'Add view', exact: true }).click({ trial: true });
  const temperature = instruments.getByRole('spinbutton', { name: 'Base temperature T', exact: true });
  const field = instruments.getByRole('spinbutton', { name: 'Base field h', exact: true });
  await expect(temperature).toHaveValue('3.40');
  await expect(field).toHaveValue('0.00');
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  const setZoom = async (value) => {
    await zoom.fill(value);
    await zoom.press('Enter');
  };
  const needlePixels = async () => {
    const image = await page.screenshot({ clip: { x: 290, y: 250, width: 220, height: 220 } });
    return page.evaluate(async (png) => {
      const plot = new Image();
      plot.src = 'data:image/png;base64,' + png;
      await plot.decode();
      const canvas = document.createElement('canvas');
      canvas.width = plot.naturalWidth;
      canvas.height = plot.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(plot, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let warm = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 224 && data[i + 1] > 197 && data[i + 2] > 112 && data[i + 2] < 188) {
          warm++;
        }
      }
      return warm;
    }, image.toString('base64'));
  };
  await setZoom('270');
  const pixelsBeforeNeedles = await needlePixels();
  await setZoom('400');
  await expect.poll(needlePixels).toBeGreaterThan(pixelsBeforeNeedles + 100);
  await page.screenshot({ path: info.outputPath('ising-needles-1440.png') });

  await temperature.fill('2.5');
  await temperature.press('Enter');
  const slider = instruments.getByRole('slider', { name: 'Base field h slider', exact: true });
  const track = await slider.boundingBox();
  await page.mouse.move(track.x + track.width * 0.5, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.7, track.y + track.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await field.inputValue())).toBeGreaterThan(1);

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Ising grid', exact: true }).click();
  const grid = page.getByRole('region', { name: 'Grid settings', exact: true });
  await expect(grid.getByRole('spinbutton', { name: 'Temperature T', exact: true })).toHaveValue('2.50');
  await expect
    .poll(async () =>
      Number(await grid.getByRole('spinbutton', { name: 'Field h', exact: true }).inputValue()),
    )
    .toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(field).toHaveValue('0.00');
  await expect(temperature).toHaveValue('2.50');
  await page.keyboard.press('Shift+Digit1');
  const pinned = page.getByRole('button', { name: 'Slot 1', exact: true }).locator('img');
  await expect(pinned).toHaveAttribute('src', /^data:image\/jpeg/);
  const dataUrl = await pinned.getAttribute('src');
  await info.attach('ising-pinned', {
    body: Buffer.from(dataUrl.split(',')[1], 'base64'),
    contentType: 'image/jpeg',
  });
  expectIsingInstruments(await pinned.evaluate(isingInstrumentPixels));
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(instruments).toHaveCount(0);
  await objects.selectOption('skins');
  await expect(instruments).toBeVisible();
  await setZoom('100');
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(instruments).toBeVisible();
    await page.screenshot({ path: info.outputPath(`ising-domains-${width}.png`) });
  }
});

test('the Sod tube shows native pressure gauges alongside the live density probe', async ({ page }, info) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('shock tube');
  await browser.locator('[data-scene-card="grid-gas-dynamics-sod"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();

  const playback = page.getByRole('region', { name: 'Playback' });
  await playback.getByRole('button', { name: 'Pause', exact: true }).click();
  await playback.getByRole('button', { name: /Restart time/ }).click();
  const callouts = page.getByRole('list', { name: 'Scene callouts' });
  await expect(callouts.getByText('Burst diaphragm')).toHaveCount(1);
  await expect(callouts.getByText('Left pressure 0.0100')).toHaveCount(1);
  await expect(callouts.getByText('Right pressure 0.00100')).toHaveCount(1);
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('78');
  await zoom.press('Enter');
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(callouts.getByText('Right pressure 0.00100')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath(`sod-gauges-${width}.png`) });
  }

  await page.getByRole('button', { name: 'Point probe', exact: true }).click();
  await page.mouse.click(460, 450);
  const probe = page.getByRole('region', { name: 'Point probe readout' });
  await expect(probe.locator('[data-reading]')).toHaveCount(1);
  const speed = playback.getByRole('spinbutton', { name: 'Speed', exact: true });
  await speed.fill('3');
  await speed.press('Enter');
  await playback.getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(
      async () => {
        const left = await callouts.getByText(/^Left pressure /).textContent();
        return Number(left.split(' ').at(-1));
      },
      { timeout: 15_000 },
    )
    .toBeLessThan(0.0099);
  await playback.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(probe.locator('[data-reading]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('sod-gauges-evolved-1180.png') });
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Gas grid', exact: true }).click();
  const grid = page.getByRole('region', { name: 'Grid settings', exact: true });
  await grid.getByRole('button', { name: 'Restart', exact: true }).click();
  await expect(callouts.getByText('Left pressure 0.0100')).toHaveCount(1);
  await expect(callouts.getByText('Right pressure 0.00100')).toHaveCount(1);
});

test('Hatchbacks show two measured drag arrows and selectable cars in Skins', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('hatchbacks');
  await browser.locator('[data-scene-card="grid-lbm-car"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();

  const canvas = page.getByLabel('Field canvas A', { exact: true });
  await canvas.focus();
  await page.keyboard.press('f');
  const art = canvas.locator('canvas[data-hatchbacks="2"][data-wind-tunnel="true"]');
  const readings = canvas.getByRole('list', { name: 'Scene callouts' }).locator('[data-drag-force]');
  await expect(art).toHaveCount(1);
  await expect(readings).toHaveCount(2);
  await expect
    .poll(
      async () =>
        readings.evaluateAll((elements) => {
          const [leader, follower] = elements.map((element) => Number(element.dataset.dragForce));
          return Number.isFinite(leader) && Number.isFinite(follower) && leader > 0.05 && leader > follower;
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('78');
  await zoom.press('Enter');
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(readings).toHaveCount(2);
    await page.screenshot({ path: info.outputPath(`hatchbacks-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('main.main-explorer')).toHaveAttribute('data-drawer', 'collapsed');
  await expect.poll(() => art.evaluate((surface) => surface.width / surface.height)).toBeCloseTo(1440 / 900);
  // At 78% in the full, folded-drawer view, this is inside the Leader's painted body.
  await page.mouse.click(520, 590);
  await expect(canvas.getByRole('button', { name: 'Edit Leader', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
  await expect(tree.getByRole('treeitem', { name: 'Leader', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
  await expect(readings).toHaveCount(0);
});

test('elastic skins show the bound layer, real seismograph and liquid core', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const openScene = async (query, scene) => {
    await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
    const browser = page.getByRole('dialog', { name: 'Scene browser' });
    await browser.getByRole('searchbox', { name: 'Search scenes' }).fill(query);
    await browser.locator(`[data-scene-card="${scene}"]`).click();
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  };
  await openScene('earthquake', 'grid-elastic-earthquake');
  const art = page.locator('canvas[data-elastic-skin="true"]');
  const callouts = page.getByRole('list', { name: 'Scene callouts' });
  // The scene opens two views, divergence and curl, and each names its own marks.
  await expect(callouts).toHaveCount(2);
  await expect(callouts.getByText('Fault slip', { exact: true })).toHaveCount(2);
  await expect(callouts.getByText('Soft layer · P 0.36', { exact: true })).toHaveCount(2);
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('78');
  await zoom.press('Enter');
  await page.getByRole('button', { name: 'Point probe', exact: true }).click();
  await page.mouse.click(710, 244);
  const readout = page.getByRole('region', { name: 'Point probe readout' });
  await expect(page.locator('[data-seismograph]')).toHaveCount(1);
  await expect(page.locator('.explorer-stage-overview')).toBeVisible();
  await readout.getByRole('checkbox', { name: 'Record trace' }).check();
  await expect
    .poll(async () => Number(await readout.locator('svg[data-count]').getAttribute('data-count')))
    .toBeGreaterThan(4);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.screenshot({ path: info.outputPath('earthquake-1440.png') });
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect
    .poll(async () => {
      const probe = await readout.boundingBox();
      const drawer = await page.locator('.explorer-floating-panel').boundingBox();
      return drawer.x - (probe.x + probe.width);
    })
    .toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('earthquake-1180.png') });

  await openScene('earth cross-section', 'grid-elastic-earth');
  await expect(callouts.getByText('Outer core · liquid · no S', { exact: true })).toHaveCount(1);
  await expect(page.locator('[data-seismograph]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.screenshot({ path: info.outputPath('earth-core-1180.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(art).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('earth-core-1440.png') });
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
});

test('the finite quantum barrier is skinned at both desktop widths', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('tunnelling through a barrier');
  await browser.locator('[data-scene-card="quantum-tunnel"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('canvas.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const art = page.locator('canvas[data-quantum-walls="1"]');
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await zoom.fill('78');
  await zoom.press('Enter');
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(art).toHaveCount(1);
    await expect.poll(() => art.evaluate((canvas) => canvas.clientWidth)).toBe(width);
    await page.screenshot({ path: info.outputPath(`quantum-barrier-${width}.png`) });
  }
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const frame = page.getByRole('region', { name: 'Frame', exact: true });
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  if (!(await objects.isVisible())) {
    await frame.locator('summary').first().click();
  }
  await objects.selectOption('markers');
  await expect(art).toHaveCount(0);
});

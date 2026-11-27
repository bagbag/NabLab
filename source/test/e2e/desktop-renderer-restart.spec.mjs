import { expect, test } from '@playwright/test';

test('a lost desktop renderer retries without closing the explorer and draws both panes on fresh canvases', async ({
  browserName,
  page,
}, info) => {
  await page.addInitScript(() => {
    const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
    const requestDevice = GPUAdapter.prototype.requestDevice;
    const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;
    const probe = (window.rendererProbe = { devices: [], denyAdapter: false });
    navigator.gpu.requestAdapter = (...args) =>
      probe.denyAdapter ? Promise.resolve(null) : requestAdapter(...args);
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await requestDevice.apply(this, args);
      probe.devices.push(device);
      return device;
    };
    GPUCanvasContext.prototype.getCurrentTexture = function () {
      const texture = getCurrentTexture.call(this);
      this.canvas.dataset.presented = '';
      return texture;
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  const status = page.getByLabel('Diagnostics', { exact: true });
  await expect(status).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByRole('combobox', { name: 'Scene', exact: true })
    .selectOption('noise');
  const title = page.locator('.explorer-title-scene');
  await expect(title).toHaveAttribute('title', 'Noise');
  const add = page.getByRole('button', { name: 'Add view', exact: true });
  await add.click();
  const selected = page.getByRole('button', { name: 'Select view B', exact: true });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  const layout = page.getByRole('group', { name: 'Stage layout', exact: true });
  await layout.getByRole('button', { name: 'Wipe', exact: true }).click();
  const divider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
  await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '51');
  const canvases = page.locator('.explorer-field-canvas');
  await expect(page.locator('.explorer-field-canvas[data-presented]')).toHaveCount(2);
  await canvases.evaluateAll((elements) => elements.forEach((element) => (element.dataset.beforeLoss = '')));
  await page.keyboard.press('Shift+Digit1');
  const still = page.getByRole('button', { name: 'Slot 1', exact: true }).locator('img');
  await expect(still).toHaveAttribute('src', /^data:image/);
  const pinned = await still.getAttribute('src');

  await page.evaluate(() => {
    window.rendererProbe.denyAdapter = true;
    window.rendererProbe.devices[0].destroy();
  });
  const notice = page.getByRole('region', { name: 'Graphics device lost', exact: true });
  const restart = notice.getByRole('button', { name: 'Restart the renderer', exact: true });
  await expect(notice).toBeVisible();
  await expect(status).toContainText('GPU unavailable');
  await expect(add).toBeDisabled();
  await expect(canvases).toHaveCount(0);
  await restart.press('Enter');
  await expect(notice).toContainText('could not restart');
  await expect(canvases).toHaveCount(0);
  await expect(title).toHaveAttribute('title', 'Noise');
  await page.evaluate(() => (window.rendererProbe.denyAdapter = false));
  const hit = await restart.evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    const center = { x: x + width / 2, y: y + height / 2 };
    return document.elementFromPoint(center.x, center.y) === button ? center : null;
  });
  expect(hit).not.toBeNull();
  if (browserName === 'firefox') {
    // Firefox Playwright mouse input times out after forced loss in this fixture. Keyboard input still dispatches.
    await restart.press('Enter');
  } else {
    await page.mouse.click(hit.x, hit.y);
  }
  await expect(notice).toHaveCount(0, { timeout: 15_000 });
  await expect(status).toContainText('Ready');
  await expect(page.locator('.explorer-field-canvas[data-presented]:not([data-before-loss])')).toHaveCount(2);
  const screenshot = await page.screenshot({
    clip: { x: 90, y: 460, width: 720, height: 20 },
    scale: 'css',
  });
  const pixels = await page.evaluate(
    async (uri) => {
      const image = new Image();
      image.src = uri;
      await image.decode();
      const probe = document.createElement('canvas');
      probe.width = image.width;
      probe.height = image.height;
      const ctx = probe.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return [10, 650].map((x) =>
        ctx.getImageData(x, 0, 20, 20).data.some((channel, index) => index % 4 !== 3 && channel > 40),
      );
    },
    `data:image/png;base64,${screenshot.toString('base64')}`,
  );
  expect(pixels).toEqual([true, true]);
  await expect(title).toHaveAttribute('title', 'Noise');
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(divider).toHaveAttribute('aria-valuenow', '51');
  await expect(still).toHaveAttribute('src', pinned);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.rendererProbe.devices.length)).toBe(2);
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect(divider).toHaveAttribute('aria-valuenow', '51');
  await page.screenshot({ path: info.outputPath('renderer-restored-1180.png') });
});

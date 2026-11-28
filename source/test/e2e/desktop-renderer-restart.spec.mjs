import { expect, test } from '@playwright/test';

async function installGpuProbe(page, denyFirstStartup = false) {
  await page.addInitScript((denyFirstStartup) => {
    const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
    const requestDevice = GPUAdapter.prototype.requestDevice;
    const configure = GPUCanvasContext.prototype.configure;
    const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;
    const probe = (window.rendererProbe = {
      devices: [],
      denyAdapter: denyFirstStartup && sessionStorage.getItem('allow-renderer-reload') === null,
      animationFrames: 0,
      suspendFrames: false,
    });
    const requestFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      requestFrame((time) => {
        if (!probe.suspendFrames) {
          probe.animationFrames++;
          callback(time);
        }
      });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => (probe.copiedLink = text) },
    });
    navigator.gpu.requestAdapter = (...args) =>
      probe.denyAdapter ? Promise.resolve(null) : requestAdapter(...args);
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await requestDevice.apply(this, args);
      probe.devices.push(device);
      return device;
    };
    GPUCanvasContext.prototype.configure = function (configuration) {
      configure.call(this, configuration);
      if (this.canvas instanceof HTMLCanvasElement) {
        this.canvas.dataset.rendererDevice = String(probe.devices.indexOf(configuration.device));
      }
    };
    GPUCanvasContext.prototype.getCurrentTexture = function () {
      const texture = getCurrentTexture.call(this);
      this.canvas.dataset.presented = '';
      return texture;
    };
  }, denyFirstStartup);
}

async function pauseBeforeFirefoxDeviceDestruction(page, browserName) {
  if (browserName === 'firefox') {
    // Firefox can stop native frame callbacks after presenting with a destroyed device before its lost promise settles.
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    if (await pause.isVisible()) {
      await pause.press('Enter');
    }
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
    await page.evaluate(() => window.rendererProbe.devices[0].queue.onSubmittedWorkDone());
  }
}

test('a lost desktop renderer retries without closing the explorer and draws both panes on fresh canvases', async ({
  browserName,
  page,
}, info) => {
  await installGpuProbe(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  const status = page.getByLabel('Diagnostics', { exact: true });
  await expect(status).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  const copyRecipeHash = async () => {
    await scene.getByRole('button', { name: 'Copy link', exact: true }).press('Enter');
    return new URL(await page.evaluate(() => window.rendererProbe.copiedLink)).hash;
  };
  const dropletsHash = await copyRecipeHash();
  const scenePicker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  if (!(await scenePicker.isVisible())) {
    await scene.getByText('More settings · 5', { exact: true }).click();
  }
  await scenePicker.selectOption('noise');
  const title = page.locator('.explorer-title-scene');
  await expect(title).toHaveAttribute('title', 'Noise');
  const acceptedHash = await copyRecipeHash();
  const openRecipe = scene.getByRole('button', { name: 'Open recipe', exact: true });
  await page.evaluate((hash) => (location.hash = hash), acceptedHash);
  await expect(openRecipe).toBeEnabled();
  await openRecipe.press('Enter');
  await expect(openRecipe).toHaveCount(0);
  const add = page.getByRole('button', { name: 'Add view', exact: true });
  await add.click();
  const selected = page.getByRole('button', { name: 'Select view B', exact: true });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  const layout = page.getByRole('group', { name: 'Stage layout', exact: true });
  await layout.getByRole('button', { name: 'Wipe', exact: true }).click();
  const divider = page.getByRole('slider', { name: 'Wipe divider', exact: true });
  await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '51');
  const zoom = page.getByRole('spinbutton', { name: 'Zoom', exact: true });
  await page.getByRole('button', { name: 'Zoom in', exact: true }).press('Enter');
  await expect(zoom).toHaveValue(/^125(?:[.,]0+)?$/u);
  const playback = page.getByRole('region', { name: 'Playback', exact: true });
  const speed = playback.getByRole('spinbutton', { name: 'Speed', exact: true });
  await speed.fill('1.5');
  await speed.press('Enter');
  const loop = playback.getByRole('button', { name: '10 s', exact: true });
  await loop.press('Enter');
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  const browse = page.locator('.explorer-title').getByRole('button', { name: 'Browse scenes', exact: true });
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const preview = browser.locator('[data-scene-card="droplets"] img');
  await browse.press('Enter');
  await expect(preview).toHaveAttribute('src', /^data:image/);
  const oldPreview = await preview.getAttribute('src');
  await page.keyboard.press('Escape');
  await expect(browser).toBeHidden();
  const canvases = page.locator('.explorer-field-canvas');
  await expect(page.locator('.explorer-field-canvas[data-presented]')).toHaveCount(2);
  const stageDevices = () =>
    canvases.evaluateAll((elements) => elements.map((element) => element.dataset.rendererDevice));
  const [oldDevice, otherOldDevice] = await stageDevices();
  expect(oldDevice).toMatch(/^\d+$/u);
  expect(otherOldDevice).toBe(oldDevice);
  await canvases.evaluateAll((elements) => elements.forEach((element) => (element.dataset.beforeLoss = '')));
  await page.keyboard.press('Shift+Digit1');
  const still = page.getByRole('button', { name: 'Slot 1', exact: true }).locator('img');
  await expect(still).toHaveAttribute('src', /^data:image/);
  const pinned = await still.getAttribute('src');

  await pauseBeforeFirefoxDeviceDestruction(page, browserName);
  await page.bringToFront();
  await page.evaluate((oldDevice) => {
    window.rendererProbe.denyAdapter = true;
    window.rendererProbe.devices[Number(oldDevice)].destroy();
  }, oldDevice);
  const notice = page.getByRole('region', { name: 'Graphics device lost', exact: true });
  const restart = notice.getByRole('button', { name: 'Restart the renderer', exact: true });
  await expect(notice).toBeVisible();
  await expect(status).toContainText('GPU unavailable');
  await expect(add).toBeDisabled();
  await expect(canvases).toHaveCount(0);
  await notice.screenshot({ path: info.outputPath('renderer-loss-notice.png') });
  await restart.press('Enter');
  await expect(notice).toContainText('could not restart');
  await expect(canvases).toHaveCount(0);
  await expect(title).toHaveAttribute('title', 'Noise');
  await page.evaluate(() => (window.rendererProbe.denyAdapter = false));
  const framesBeforeRestart = await page.evaluate(() => window.rendererProbe.animationFrames);
  const hit = await restart.evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    const center = { x: x + width / 2, y: y + height / 2 };
    return document.elementFromPoint(center.x, center.y) === button ? center : null;
  });
  expect(hit).not.toBeNull();
  await page.mouse.click(hit.x, hit.y);
  await expect(notice).toHaveCount(0, { timeout: 15_000 });
  await expect(status).toContainText('Ready');
  await expect
    .poll(() =>
      page.evaluate(
        (previous) => ({
          visibility: document.visibilityState,
          advancing: window.rendererProbe.animationFrames > previous,
        }),
        framesBeforeRestart,
      ),
    )
    .toEqual({ visibility: 'visible', advancing: true });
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
  await expect(zoom).toHaveValue(/^125(?:[.,]0+)?$/u);
  await expect(speed).toHaveValue(/^1[.,]50?$/u);
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await expect(playback.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(playback.locator('.explorer-time-ruler')).toContainText(/^t 0(?:[.,]0+)? s/u);
  const [freshDevice, otherFreshDevice] = await stageDevices();
  expect(freshDevice).toMatch(/^\d+$/u);
  expect(freshDevice).not.toBe(oldDevice);
  expect(otherFreshDevice).toBe(freshDevice);
  expect(await page.evaluate(() => location.hash)).toBe(acceptedHash);
  await expect(openRecipe).toHaveCount(0);
  await page.evaluate(() => (window.rendererProbe.denyAdapter = true));
  await browse.press('Enter');
  await expect(preview).toHaveAttribute('src', oldPreview);
  await page.keyboard.press('Escape');
  await expect(browser).toBeHidden();
  await page.evaluate(() => (window.rendererProbe.denyAdapter = false));
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect(divider).toHaveAttribute('aria-valuenow', '51');
  await page.screenshot({ path: info.outputPath('renderer-restored-1180.png') });
  await page.evaluate((hash) => (location.hash = hash), dropletsHash);
  await expect(openRecipe).toBeEnabled();
  await openRecipe.press('Enter');
  await expect(title).toHaveAttribute('title', 'Droplets');
});

test('a restarted renderer keeps accepted edits and the approval for exactly the activated source', async ({
  browserName,
  page,
}) => {
  await installGpuProbe(page);
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  const status = page.getByLabel('Diagnostics', { exact: true });
  await expect(status).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).press('Enter');
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByRole('button', { name: 'Copy link', exact: true }).press('Enter');
  const hash = new URL(await page.evaluate(() => window.rendererProbe.copiedLink)).hash;
  const recipe = JSON.parse(Buffer.from(hash.slice('#field='.length), 'base64url').toString());
  const nodes = (node) => [node, ...(node.children?.flatMap(nodes) ?? [])];
  const [approved, unapproved] = nodes(recipe.scene.root).filter(
    ({ kind, producer }) => kind === 'field' && producer.kind === 'influence',
  );
  approved.name = 'Approved sample';
  unapproved.name = 'Unapproved sample';
  const code = '() => 0.375';
  approved.producer = { ...approved.producer, formula: 'custom', code };
  unapproved.producer = { ...unapproved.producer, formula: 'custom', code: '() => 0.875' };
  recipe.workspace.modes.living.views[0].subject = { object: approved.id, output: 'value' };
  await scene.getByLabel('Recipe JSON file').setInputFiles({
    name: 'renderer-approvals.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(recipe)),
  });
  await scene.getByRole('button', { name: 'Open without code', exact: true }).press('Enter');
  await page.getByRole('tab', { name: 'Objects', exact: true }).press('Enter');
  const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
  const allowed = tree.getByRole('treeitem', { name: 'Approved sample', exact: true });
  const denied = tree.getByRole('treeitem', { name: 'Unapproved sample', exact: true });
  await allowed.click();
  const activate = page.getByRole('button', { name: 'Activate source', exact: true });
  await activate.press('Enter');
  await expect(activate).toHaveCount(0);
  const allowedSwitch = allowed.getByRole('switch', { name: 'Enable Approved sample' });
  await allowedSwitch.press('Enter');
  await expect(allowedSwitch).toHaveAttribute('aria-checked', 'true');
  const strength = page.getByRole('spinbutton', { name: 'Strength', exact: true });
  const original = await strength.inputValue();
  await strength.fill('2');
  await strength.press('Enter');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  await expect(strength).toHaveValue(/^2(?:[.,]0+)?$/u);

  await pauseBeforeFirefoxDeviceDestruction(page, browserName);
  await page.evaluate(() => window.rendererProbe.devices[0].destroy());
  const restart = page.getByRole('button', { name: 'Restart the renderer', exact: true });
  await restart.press('Enter');
  await expect(restart).toHaveCount(0, { timeout: 15_000 });
  await expect(status).toContainText('Ready');
  await expect(page.locator('.explorer-field-canvas[data-presented]')).toHaveCount(1);
  await expect(strength).toHaveValue(/^2(?:[.,]0+)?$/u);
  await expect(page.getByRole('textbox', { name: 'JavaScript source', exact: true })).toHaveValue(code);
  await expect(activate).toHaveCount(0);
  await expect(allowedSwitch).toHaveAttribute('aria-checked', 'true');
  await undo.press('Enter');
  await expect(strength).toHaveValue(original);
  await page.getByRole('button', { name: 'Redo', exact: true }).press('Enter');
  await expect(strength).toHaveValue(/^2(?:[.,]0+)?$/u);
  await denied.press('Enter');
  await expect(page.getByRole('textbox', { name: 'JavaScript source', exact: true })).toHaveValue(
    '() => 0.875',
  );
  await expect(activate).toBeVisible();
  await expect(denied.getByRole('switch', { name: 'Enable Unapproved sample' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});

test('a restart keeps the accepted setup when the browser stops delivering frames', async ({
  browserName,
  page,
}) => {
  await installGpuProbe(page);
  await page.goto('./');
  const status = page.getByLabel('Diagnostics', { exact: true });
  await expect(status).toContainText('Ready', { timeout: 15_000 });
  await pauseBeforeFirefoxDeviceDestruction(page, browserName);
  await page.evaluate(() => window.rendererProbe.devices[0].destroy());
  const notice = page.getByRole('region', { name: 'Graphics device lost', exact: true });
  const restart = notice.getByRole('button', { name: 'Restart the renderer', exact: true });
  await expect(restart).toBeEnabled();
  await page.evaluate(() => (window.rendererProbe.suspendFrames = true));
  await restart.press('Enter');
  await expect(notice).toContainText('could not restart', { timeout: 12_000 });
  await expect(restart).toBeEnabled();
  await expect(status).toContainText('GPU unavailable');
  await expect(page.locator('.explorer-field-canvas')).toHaveCount(0);
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Droplets');
  await expect.poll(() => page.evaluate(() => window.rendererProbe.devices.length)).toBe(2);
});

test('startup refusal and a generic GPU error keep their separate recovery paths', async ({ page }) => {
  await installGpuProbe(page, true);
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'NabLab needs WebGPU', exact: true })).toBeVisible();
  const restart = page.getByRole('button', { name: 'Restart the renderer', exact: true });
  await expect(restart).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('allow-renderer-reload', '1'));
  await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.evaluate(() => {
    const device = window.rendererProbe.devices[0];
    device.dispatchEvent(
      new GPUUncapturedErrorEvent('uncapturederror', {
        error: new GPUValidationError('Generic terminal failure'),
      }),
    );
    device.destroy();
  });
  await expect(page.getByRole('alert')).toContainText('Generic terminal failure');
  await expect(restart).toHaveCount(0);
  expect(await page.evaluate(() => window.rendererProbe.devices.length)).toBe(1);
});

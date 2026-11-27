import { expect, test } from '@playwright/test';

test('only slow scene compiles show preparation over the outgoing stage', async ({ page }, info) => {
  await page.addInitScript(() => {
    let gate;
    let lastStatus = '';
    const notices = [];
    new MutationObserver(() => {
      const status = document.querySelector('.explorer-preparing-scene')?.textContent ?? '';
      if (status !== lastStatus) {
        lastStatus = status;
        if (status) {
          notices.push({ status, elapsed: performance.now() - gate?.started });
        }
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
    for (const method of ['createComputePipelineAsync', 'createRenderPipelineAsync']) {
      const device = GPUDevice.prototype;
      const create = device[method];
      device[method] = function (...args) {
        if (!gate) {
          return create.apply(this, args);
        }
        gate.started ??= performance.now();
        return gate.ready.then((refuse) => {
          if (refuse) {
            throw new Error('Scene pipeline refused by test');
          }
          return create.apply(this, args);
        });
      };
    }
    window.preparationProbe = {
      hold() {
        let resolve;
        const ready = new Promise((complete) => (resolve = complete));
        gate = { ready, resolve };
      },
      release(refuse = false) {
        const { resolve } = gate;
        gate = undefined;
        resolve(refuse);
      },
      notices,
    };
  });
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await expect(page.locator('.explorer-view-cell')).toHaveCount(2);
  const title = page.locator('.explorer-title-scene');
  const sceneTab = page.getByRole('tab', { name: 'Scene', exact: true });
  const scene = page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByRole('combobox', { name: 'Scene', exact: true });
  const status = page.locator('.explorer-preparing-scene');
  const subbar = page.locator('.explorer-subbar');
  const expectBelowViewControls = async () => {
    await expect(subbar.getByRole('button', { name: 'Wipe', exact: true })).toBeVisible();
    const statusBox = await status.boundingBox();
    const controls = await subbar.boundingBox();
    expect(statusBox.y).toBeGreaterThan(controls.y + controls.height);
  };
  await sceneTab.click();
  await page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByText('More settings · 5', { exact: true })
    .click();
  await page.evaluate(() => window.preparationProbe.hold());
  await scene.selectOption('waves');
  await expect(status).toHaveText('Preparing Waves… dissolving over 0.75 s');
  await expect(title).toHaveAttribute('title', 'Droplets');
  await expect(page.getByText('Scene loaded', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.preparationProbe.notices[0].elapsed)).toBeGreaterThanOrEqual(300);
  await expectBelowViewControls();
  await page.screenshot({ path: info.outputPath('preparing-1180.png') });
  await page.getByRole('button', { name: 'Zen', exact: true }).click();
  await expect(status).toBeVisible();
  await expect(subbar).toBeHidden();
  const zenPill = await status.boundingBox();
  expect(zenPill.x + zenPill.width / 2).toBeCloseTo(590, 0);
  await page.getByRole('button', { name: 'Exit Zen mode' }).click();
  await expectBelowViewControls();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Objects', exact: true })).toBeVisible();
  await page.evaluate(() => window.preparationProbe.release());
  await expect(title).toHaveAttribute('title', 'Waves');
  await expect(status).toHaveCount(0);

  await sceneTab.click();
  await scene.selectOption('droplets');
  await expect(title).toHaveAttribute('title', 'Droplets');
  expect(await page.evaluate(() => window.preparationProbe.notices.length)).toBe(1);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.preparationProbe.hold());
  await scene.selectOption('noise');
  await expect(status).toHaveText(/Preparing .*noise/i);
  await expect(title).toHaveAttribute('title', 'Droplets');
  await expectBelowViewControls();
  await page.screenshot({ path: info.outputPath('preparing-1440.png') });
  await scene.selectOption('waves');
  await expect(status).toHaveCount(0);
  await expect(title).toHaveAttribute('title', 'Waves');
  await page.evaluate(() => window.preparationProbe.release());

  await page.evaluate(() => window.preparationProbe.hold());
  await scene.selectOption('nucleus');
  await expect(status).toHaveText(/Preparing Nucleus/);
  await expect(title).toHaveAttribute('title', 'Waves');
  await page.evaluate(() => window.preparationProbe.release(true));
  await expect(status).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Scene pipeline refused by test');
  await expect(title).toHaveAttribute('title', 'Waves');
});

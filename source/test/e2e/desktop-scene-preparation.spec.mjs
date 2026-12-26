import { expect, test } from '@playwright/test';

import { openPanel } from './shell.mjs';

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
  const status = page.locator('.explorer-preparing-scene');
  const viewBar = page.locator('.explorer-view-bar');
  const expectBelowViewControls = async () => {
    await expect(viewBar.getByRole('button', { name: 'Wipe', exact: true })).toBeVisible();
    const statusBox = await status.boundingBox();
    const controls = await viewBar.boundingBox();
    expect(statusBox.y).toBeGreaterThan(controls.y + controls.height);
  };
  await openPanel(page, 'Physics');
  const scene = page
    .getByRole('tabpanel', { name: 'Physics', exact: true })
    .getByRole('combobox', { name: 'Scene', exact: true });
  await page.evaluate(() => window.preparationProbe.hold());
  await scene.selectOption('waves');
  await expect(status).toHaveText('Preparing Waves… dissolving over 0.75 s');
  await expect(title).toHaveText('Droplets');
  await expect(page.getByText('Scene loaded', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.preparationProbe.notices[0].elapsed)).toBeGreaterThanOrEqual(300);
  await expectBelowViewControls();
  await page.screenshot({ path: info.outputPath('preparing-1180.png') });
  await page.getByRole('button', { name: 'Hide controls', exact: true }).click();
  await expect(status).toBeVisible();
  await expect(viewBar).toBeHidden();
  const zenPill = await status.boundingBox();
  expect(zenPill.x + zenPill.width / 2).toBeCloseTo(590, 0);
  await page.getByRole('button', { name: 'Show controls' }).click();
  await expectBelowViewControls();
  await openPanel(page, 'Objects');
  await expect(page.getByRole('tabpanel', { name: 'Objects', exact: true })).toBeVisible();
  await page.evaluate(() => window.preparationProbe.release());
  await expect(title).toHaveText('Waves');
  await expect(status).toHaveCount(0);

  await openPanel(page, 'Physics');
  await scene.selectOption('droplets');
  await expect(title).toHaveText('Droplets');
  expect(await page.evaluate(() => window.preparationProbe.notices.length)).toBe(1);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.preparationProbe.hold());
  await scene.selectOption('noise');
  await expect(status).toHaveText(/Preparing .*noise/i);
  await expect(title).toHaveText('Droplets');
  await expectBelowViewControls();
  await page.screenshot({ path: info.outputPath('preparing-1440.png') });
  await scene.selectOption('waves');
  await expect(status).toHaveCount(0);
  await expect(title).toHaveText('Waves');
  await page.evaluate(() => window.preparationProbe.release());

  await page.evaluate(() => window.preparationProbe.hold());
  await scene.selectOption('nucleus');
  await expect(status).toHaveText(/Preparing Nucleus/);
  await expect(title).toHaveText('Waves');
  await page.evaluate(() => window.preparationProbe.release(true));
  await expect(status).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Scene pipeline refused by test');
  await expect(title).toHaveText('Waves');
});

import { expect, test } from '@playwright/test';

test('the WebGPU fallback shows its still, copies the current URL, and retries it', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(link) {
          if (window.denyCopy) {
            throw Error('Clipboard denied');
          }
          window.copiedLink = link;
        },
      },
    });
  });
  await page.goto('./?startup=check#existing-link');
  const title = page.getByRole('heading', { name: 'NabLab needs WebGPU', exact: true });
  await expect(title).toBeVisible();
  const still = page.locator('.webgpu-required-backdrop');
  await expect.poll(() => still.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);

  for (const width of [1180, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await still.boundingBox()).width).toBeGreaterThanOrEqual(width);
    expect((await still.boundingBox()).height).toBeGreaterThanOrEqual(900);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`webgpu-required-${width}.png`) });
  }

  const link = page.url();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('status')).toHaveText('Link copied.');
  expect(await page.evaluate(() => window.copiedLink)).toBe(link);

  await page.evaluate(() => {
    window.denyCopy = true;
  });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('textbox', { name: 'Link to copy' })).toHaveValue(link);

  const loaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Try again' }).click();
  await loaded;
  await expect(title).toBeVisible();
  expect(page.url()).toBe(link);
  await expect(page.getByRole('textbox', { name: 'Link to copy' })).toHaveCount(0);
});

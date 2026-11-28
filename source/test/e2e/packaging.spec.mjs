import { readdirSync } from 'node:fs';

import { test, expect } from '@playwright/test';

const siteRoot = 'http://127.0.0.1:4173/NabLab/';

function observeAssets(page) {
  const errors = [],
    unexpectedRequests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return {
    errors,
    unexpectedRequests,
    async route() {
      await page.route(/^https?:/, (route) => {
        if (route.request().url().startsWith(siteRoot)) {
          return route.continue();
        }
        unexpectedRequests.push(route.request().url());
        return route.abort();
      });
    },
  };
}

test('static project-subpath serves NabLab across the supported desktop widths', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const observed = observeAssets(page);
  await observed.route();
  await page.goto('./');
  await expect(page).toHaveTitle('NabLab');
  await expect(page.getByRole('heading', { name: 'NabLab', exact: true })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Diagnostics', exact: true })).toContainText('Ready');
  // The preview's isolation headers give the timing panel sub-millisecond clocks.
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
  const field = page.getByLabel('Rendered field', { exact: true });
  // Ready precedes the first drawn frame, which comes on the next display frame: wait for the picture.
  const colors = () =>
    field.evaluate(async (canvas) => {
      const image = new Image();
      image.src = canvas.toDataURL();
      await image.decode();
      const probe = document.createElement('canvas');
      probe.width = probe.height = 64;
      const context = probe.getContext('2d');
      context.drawImage(image, 0, 0, 64, 64);
      const { data } = context.getImageData(0, 0, 64, 64);
      const seen = new Set();
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset + 3] === 255) {
          seen.add(`${data[offset]},${data[offset + 1]},${data[offset + 2]}`);
        }
      }
      return seen.size;
    });
  await expect.poll(colors).toBeGreaterThan(4);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Objects', exact: true }).getByRole('tree')).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect(field).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1180);
  expect(observed.errors).toEqual([]);
  expect(observed.unexpectedRequests).toEqual([]);
});

test('runtime licenses ship and retired pages are not published', async ({ page }) => {
  const license = await page.request.get('RUNTIME-LICENSES.txt');
  expect(license.ok()).toBe(true);
  expect(await license.text()).toContain('Jason Miller');
  // The preview server may answer unknown paths with index.html, so check the published files.
  const published = readdirSync(new URL('../../../dist/', import.meta.url));
  expect(published).toContain('index.html');
  expect(published.filter((file) => file.endsWith('.html'))).toEqual(['index.html']);
});

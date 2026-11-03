import { readdirSync } from 'node:fs';

import { test, expect } from '@playwright/test';

const siteRoot = 'http://127.0.0.1:4173/field-explorer/';

function observeAssets(page) {
  const errors = [],
    unexpectedRequests = [],
    scripts = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().endsWith('.js')) {
      scripts.push(request.url());
    }
  });
  return {
    errors,
    unexpectedRequests,
    scripts,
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

test('static project-subpath serves Field Explorer with a real GPU worker at desktop and narrow widths', async ({
  page,
}) => {
  const observed = observeAssets(page);
  await observed.route();
  await page.goto('./');
  await expect(page).toHaveTitle('Field Explorer');
  await expect(page.getByRole('heading', { name: 'Field Explorer', exact: true })).toBeVisible();
  await expect(page.getByLabel('Diagnostics')).toContainText('Ready');
  const field = page.getByLabel('Rendered field', { exact: true });
  const colors = await field.evaluate(async (canvas) => {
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
  expect(colors).toBeGreaterThan(4);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sources', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(field).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  expect(observed.scripts.some((url) => url.includes('field-execution-worker'))).toBe(true);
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

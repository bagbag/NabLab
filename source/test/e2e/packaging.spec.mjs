import { test, expect } from '@playwright/test';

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
        if (route.request().url().startsWith('http://127.0.0.1:4173/field-explorer/')) {
          return route.continue();
        }
        unexpectedRequests.push(route.request().url());
        return route.abort();
      });
    },
  };
}

test('static project-subpath runs field workers, Pan/Edit and cell inspection', async ({ page }) => {
  const observed = observeAssets(page);
  await observed.route();
  await page.goto('./');
  await expect(page.locator('#performance')).toContainText('compute');
  await expect(page.locator('#pan')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#draw')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#play').click();
  await expect(page.locator('#play')).toHaveText('Play');
  await expect(page.locator('#sceneError')).toBeHidden();
  await page.locator('#experiment').selectOption('painted');
  await page.locator('#preset').selectOption('saddle');
  await page.locator('#inspect').click();
  await expect(page.locator('#inspection')).toContainText('case 5');
  await expect(page.locator('#cellCanvas')).toBeVisible();
  expect(observed.scripts.length).toBeGreaterThan(0);
  expect(observed.errors).toEqual([]);
  expect(observed.unexpectedRequests).toEqual([]);
});

test('static GPU preview runs native/custom workers, inspection and license assets', async ({ page }) => {
  const observed = observeAssets(page);
  await observed.route();
  await page.goto('gpu-preview.html');
  await expect(page.locator('#diagnostics')).toContainText('GPU ready');
  await page.locator('#play').click();
  await expect(page.locator('#play')).toHaveText('Play');
  await page.locator('#custom-code').fill('(x, y, t) => 0.25 + t * 0');
  await expect(page.locator('#formula')).toHaveValue('custom');
  await expect(page.locator('#diagnostics')).toContainText('field 0.25…0.25');
  await page.locator('#scene').selectOption('saddle');
  await page.locator('#inspect-first').click();
  await expect(page.locator('#inspection')).toContainText('case 5');
  await expect(page.locator('#error')).toHaveCount(0);
  await page.locator('#canvas-tool').selectOption('point');
  await expect(page.locator('#point-measurement')).toHaveAttribute('data-value', '0.5');
  await page.locator('#share').click();
  await expect(page.locator('#share-link')).toHaveValue(/#field=/);
  const shared = await page.locator('#share-link').inputValue();
  expect(new URL(shared).pathname).toBe('/field-explorer/gpu-preview.html');
  await page.goto(shared);
  await page.reload();
  await expect(page.locator('#diagnostics')).toContainText('GPU ready');
  await expect(page.locator('#scene')).toHaveValue('saddle');
  await expect(page.locator('#play')).toHaveText('Play');
  await expect(page.locator('#time')).toHaveAttribute('data-tick', '0');
  await expect(page.locator('#point-measurement')).toHaveAttribute('data-value', '0.5');
  await page.locator('#inspect-first').click();
  await expect(page.locator('#inspection')).toContainText('case 5');
  const license = await page.request.get('RUNTIME-LICENSES.txt');
  expect(license.ok()).toBe(true);
  expect(await license.text()).toContain('Jason Miller');
  expect(observed.scripts.length).toBeGreaterThan(0);
  expect(observed.errors).toEqual([]);
  expect(observed.unexpectedRequests).toEqual([]);
});

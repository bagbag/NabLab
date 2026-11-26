import { test, expect } from '@playwright/test';

test('scene browsing leaves the current setup until Open and keeps a paused thumbnail', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const browse = page.getByRole('button', { name: 'Browse scenes', exact: true });
  await page.keyboard.press('o');
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const search = browser.getByRole('searchbox', { name: 'Search scenes' });
  await expect(search).toBeFocused();
  const cardGrid = browser.locator('.scene-browser-cards');
  await expect(cardGrid.locator('button').nth(2)).toBeVisible();
  expect(
    await cardGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length),
  ).toBe(3);
  const detail = browser.getByRole('complementary', { name: 'Selected scene' });
  await expect(detail.locator('img')).toHaveAttribute('src', /^data:image\/png/, { timeout: 12_000 });
  await expect(browser.locator('.scene-browser-cards button').nth(5).locator('img')).toHaveAttribute(
    'src',
    /^data:image\/png/,
    { timeout: 15_000 },
  );
  await page.screenshot({ path: info.outputPath('scene-browser-1180.png') });
  await search.fill('no matching scene');
  await expect(browser.getByRole('button', { name: 'Open', exact: true })).toBeDisabled();
  await browser.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await search.fill('wind tunnel');
  const wind = browser.getByRole('button', { name: /Wind tunnel/i });
  await expect(wind).toBeVisible();
  const image = wind.locator('img');
  await expect(image).toHaveAttribute('src', /^data:image\/png/, { timeout: 12_000 });
  const thumbnail = await image.getAttribute('src');
  await expect(detail.locator('img')).toHaveAttribute('src', thumbnail);
  await page.keyboard.press('Escape');
  await expect(browser).toBeHidden();
  await expect(browse).toBeFocused();
  await expect(page.locator('.explorer-title-scene')).toContainText('Droplets');
  await browse.click();
  await expect(search).toBeFocused();
  await search.fill('wind tunnel');
  await expect(image).toHaveAttribute('src', thumbnail);
  await search.press('ArrowDown');
  await expect(wind).toBeFocused();
  await wind.press('Enter');
  await expect(browser).toBeHidden();
  await expect(page.locator('.explorer-title-scene')).toContainText('Wind tunnel');
  await page.keyboard.press('0');
  await expect(page.locator('.explorer-title-scene')).toContainText('Droplets');
});

test('the wide Scene Browser explains Look choices and keeps random selection visible', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const search = browser.getByRole('searchbox', { name: 'Search scenes' });
  const shelves = browser.getByRole('navigation', { name: 'Scene shelves' });
  await shelves.getByRole('button', { name: /^Waves and light/ }).click();
  await expect(browser.getByRole('heading', { name: /^Waves and light/ })).toBeVisible();
  const detail = browser.getByRole('complementary', { name: 'Selected scene' });
  await expect(detail.locator('img')).toHaveAttribute('src', /^data:image\/png/, { timeout: 12_000 });
  await expect(browser.locator('.scene-browser-cards button').nth(5).locator('img')).toHaveAttribute(
    'src',
    /^data:image\/png/,
    { timeout: 15_000 },
  );
  await page.screenshot({ path: info.outputPath('scene-browser-1440.png') });
  await shelves.getByRole('button', { name: /^Wi-Fi/ }).click();
  const sim = browser.getByRole('button', { name: /^Router in open space/ });
  await expect(sim.getByText('SIM', { exact: true })).toBeVisible();
  const noSim = browser.getByRole('button', { name: /^Two routers and dead spots/ });
  await expect(noSim).toBeVisible();
  await expect(noSim.getByText('SIM', { exact: true })).toHaveCount(0);
  await sim.click();
  await expect(detail.getByText('Waves and light › Wi-Fi')).toBeVisible();
  await search.fill('wind tunnel');
  await expect(detail.getByText('Try this.')).toBeVisible();
  await expect(detail.getByText(/recommended Look|views with their Looks/)).toBeVisible();
  await expect(detail.getByText(/^Shows /)).toBeVisible();
  await browser.getByRole('checkbox', { name: 'Keep current look' }).check();
  await expect(detail.getByText('Keeps your current Looks and view count.')).toBeVisible();
  await shelves.getByRole('button', { name: 'Your setups' }).click();
  const pasted = browser.getByRole('textbox', { name: 'Paste recipe link' });
  await pasted.fill('https://nablab.invalid/#field=***');
  await browser.getByRole('button', { name: 'Read link' }).click();
  await expect(browser.getByRole('alert')).toContainText('Invalid recipe link encoding');
  await search.fill('a query that matches nothing');
  await browser.getByRole('button', { name: 'Random', exact: true }).click();
  await expect(search).toHaveValue('');
  const picked = browser.locator('[data-scene-card][aria-pressed="true"]');
  await expect(picked).toHaveCount(1);
  await expect(picked).toBeInViewport();
  await expect(browser.getByRole('button', { name: 'Open', exact: true })).toBeEnabled();
});

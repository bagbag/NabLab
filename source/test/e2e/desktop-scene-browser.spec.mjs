import { test, expect } from '@playwright/test';

test('the Capacitor cached still contains field pixels and both authored plates', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('capacitor fringe');
  const detail = browser.getByRole('complementary', { name: 'Selected scene' }).locator('img');
  await expect(detail).toHaveAttribute('src', /^data:image\/png/, { timeout: 12_000 });
  await page.screenshot({ path: info.outputPath('capacitor-scene-still-1440.png') });
  const pixels = await detail.evaluate(async (image) => {
    await image.decode();
    const canvas = document.createElement('canvas');
    const { naturalWidth: width, naturalHeight: height } = image;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const left = Math.floor(width / 2 - 0.24 * height);
    const span = Math.floor(0.17 * height);
    const samplePlate = (worldY) => {
      const y = Math.floor(worldY * height);
      const reach = Math.ceil(height / 64);
      const rows = 2 * reach + 1;
      const band = context.getImageData(left, y - reach, span, rows).data;
      let covered = 0;
      for (let column = 0; column < span; column++) {
        for (let row = 0; row < rows; row++) {
          const index = (row * span + column) * 4;
          const low = Math.min(band[index], band[index + 1], band[index + 2]);
          const high = Math.max(band[index], band[index + 1], band[index + 2]);
          if (band[index + 3] === 255 && low > 70 && high - low < 25) {
            covered++;
            break;
          }
        }
      }
      return covered / span;
    };
    return [
      context.getImageData(left, Math.floor(0.2 * height), 1, 1).data[3],
      samplePlate(0.415),
      samplePlate(0.585),
    ];
  });
  const [field, ...plates] = pixels;
  expect(field).toBe(255);
  for (const coverage of plates) {
    expect(coverage).toBeGreaterThan(0.8);
  }
  const still = await detail.getAttribute('src');
  await expect(browser.locator('.scene-browser-cards img')).toHaveAttribute('src', still);
});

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
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Lattice Boltzmann grid', exact: true }).click();
  const physics = page.getByRole('region', { name: 'Physics', exact: true });
  await physics.getByText('More settings · 1', { exact: true }).click();
  const length = physics.getByRole('spinbutton', { name: 'Reynolds length' });
  await expect(length).toHaveValue(/^0[.,]20?$/u);
  await expect(physics).toContainText('Re 1000');
  const time = page.locator('.explorer-time-ruler span').first();
  await expect(time).not.toHaveText(/^t 0(?:[.,]0+)? s$/u);
  const pausedTime = await time.textContent();
  await length.fill('0.4');
  await length.press('Enter');
  await expect(physics).toContainText('Re 2000');
  await expect(time).toHaveText(pausedTime);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(physics).toContainText('Re 1000');
  await expect(time).toHaveText(pausedTime);
  await page.keyboard.press('0');
  await expect(page.locator('.explorer-title-scene')).toContainText('Droplets');
});

test('Browse Open focuses the field and Space pauses the opened scene', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const browse = page.getByRole('button', { name: 'Browse scenes', exact: true });
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const search = browser.getByRole('searchbox', { name: 'Search scenes', exact: true });
  const stage = page.getByRole('region', { name: 'Field stage', exact: true });
  const title = page.locator('.explorer-title-scene');
  const choose = async (id, name) => {
    await search.fill(name);
    await browser.locator(`[data-scene-card="${id}"]`).click();
    await browser.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(browser).toBeHidden();
    await expect(stage).toBeFocused();
  };

  await browse.click();
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(browse).toBeFocused();
  await page.keyboard.press('Space');
  await expect(search).toBeFocused();

  await choose('moving-dipole', 'Moving dipole');
  await expect(stage).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('Space');
  await expect(browser).toBeHidden();
  await expect(title).toHaveAttribute('title', 'Moving dipole');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

  await browse.click();
  await choose('wifi-dead-spots', 'Two routers and dead spots');
  await expect(stage.getByLabel('Rendered field', { exact: true })).toHaveCount(2);
  await expect(stage).toBeFocused();

  await browse.click();
  await browser.getByRole('button', { name: 'Your setups', exact: true }).click();
  await browser.getByRole('button', { name: 'Last scene', exact: true }).click();
  await expect(browser).toBeHidden();
  await expect(title).toHaveAttribute('title', 'Moving dipole');
  await expect(stage).toBeFocused();
});

test('Browse card arrows stay in their column at a partial final row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true }),
    search = browser.getByRole('searchbox', { name: 'Search scenes' }),
    cards = browser.locator('.scene-browser-cards > button');
  await search.fill('Shape fields');
  await expect(cards).toHaveCount(8);

  const above = cards.nth(3),
    bottom = cards.nth(6),
    right = cards.nth(7);
  await above.click();
  await expect(above).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(bottom).toBeFocused();
  await expect(bottom).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(bottom).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(above).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(right).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(bottom).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(browser).toBeHidden();
  await expect(page.locator('.explorer-title-scene')).toContainText('Jelly');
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
  const noSim = browser.getByRole('button', { name: /^Two routers and dead spots/ });
  await expect(noSim).toBeVisible();
  await expect(noSim.getByText('SIM', { exact: true })).toHaveCount(0);
  await noSim.click();
  await expect(detail.getByText('Waves and light › Wi-Fi')).toBeVisible();
  await search.fill('router in open space');
  const sim = browser.getByRole('button', { name: /^Router in open space/ });
  await expect(sim.getByText('SIM', { exact: true })).toBeVisible();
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

test('Bad scenes and variants leave the shelves but stay one search or button away', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const browse = page.getByRole('button', { name: 'Browse scenes', exact: true }).first();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const search = browser.getByRole('searchbox', { name: 'Search scenes' });
  const shelves = browser.getByRole('navigation', { name: 'Scene shelves' });
  const detail = browser.getByRole('complementary', { name: 'Selected scene' });
  const title = page.locator('.explorer-title-scene');
  const card = (id) => browser.locator(`[data-scene-card="${id}"]`);

  await browse.click();
  await shelves.getByRole('button', { name: /^Simulations/ }).click();
  await expect(card('grid-fluid-cylinder')).toContainText('3 VERSIONS');
  await expect(card('grid-lbm-karman')).toHaveCount(0);
  await expect(card('quantum-trap')).toHaveCount(0);
  await shelves.getByRole('button', { name: /^Bad/ }).click();
  await expect(card('quantum-trap')).toBeVisible();
  await shelves.getByRole('button', { name: /^Quantum grid/ }).click();
  await expect(browser.locator('[data-scene-card]')).toHaveCount(1);

  await search.fill('packet in a trap');
  await expect(card('quantum-trap').getByText('BAD', { exact: true })).toBeVisible();
  await search.fill('potential flow around');
  await card('flow-cylinder').click();
  await expect(detail.getByText('Version of Flow past a cylinder')).toBeVisible();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(title).toHaveAttribute('title', 'Potential flow around a cylinder');

  // The variant's card is its main scene's, on another shelf than its own family.
  await browse.click();
  await expect(shelves.getByRole('button', { name: /^Simulations/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(card('grid-fluid-cylinder')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const versions = page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByRole('group', { name: 'Versions', exact: true });
  await expect(versions.getByRole('button')).toHaveCount(3);
  await expect(versions.getByRole('button', { pressed: true })).toHaveText('Potential flow');
  const street = versions.getByRole('button', { name: 'Kármán street' });
  await street.press('Enter');
  await expect(title).toHaveAttribute('title', 'Kármán street');
  await expect(street).toHaveAttribute('aria-pressed', 'true');
  await expect(street).toBeEnabled();
  await expect(street).toBeFocused();
});

import { expect, test } from '@playwright/test';

import { openPanel, openMore, closeMore } from './shell.mjs';

test('changing the coupling length changes the live exit shares and survives Undo and recipe reopen', async ({
  page,
}, info) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  const diagnostics = page.getByLabel('Diagnostics', { exact: true });
  await expect(diagnostics).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Directional coupler');
  await browser.locator('[data-scene-card="grid-directional-coupler"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Directional coupler' });
  const short = panel.getByRole('button', { name: 'Short 0.628', exact: true });
  const long = panel.getByRole('button', { name: 'Long 0.730', exact: true });
  await expect(short).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: 'Optical half-adder' })).toHaveCount(0);
  const tools = await openMore(page, 'More tools');
  await expect
    .poll(async () => Number(await tools.getByRole('spinbutton', { name: 'Zoom', exact: true }).inputValue()))
    .toBe(40);
  await closeMore(page, 'More tools');
  await openPanel(page, 'Measure');
  const threshold = page.getByRole('region', { name: 'Threshold', exact: true });
  await expect(threshold.getByRole('spinbutton', { name: 'Threshold', exact: true })).toHaveAttribute(
    'aria-invalid',
    'false',
  );
  await expect(threshold.getByRole('slider', { name: 'Threshold slider', exact: true })).toHaveValue(
    '0.0125',
  );
  const sample = () =>
    panel.evaluate((element) => {
      const share = (name) =>
        Number.parseFloat(
          element.querySelector(`[aria-label="${name} live signal share"]`)?.textContent ?? '',
        );
      return {
        basis: element.getAttribute('data-basis'),
        time: Number(element.getAttribute('data-sample-time') ?? -1),
        through: share('Through'),
        cross: share('Cross'),
      };
    });
  const measured = async (time) => {
    await expect.poll(async () => (await sample()).time, { timeout: 40_000 }).toBeGreaterThan(time);
    const reading = await sample();
    expect(reading.basis).toBeTruthy();
    expect(reading.time).toBeGreaterThan(time);
    expect(reading.through).toBeGreaterThan(0);
    expect(reading.cross).toBeGreaterThan(0);
    expect(reading.through + reading.cross).toBeCloseTo(100, 0);
    return reading;
  };
  const shortReading = await measured(20.16);
  const ports = panel.locator('.explorer-optical-port');
  const through = await ports.nth(0).boundingBox();
  const cross = await ports.nth(1).boundingBox();
  expect(
    through && cross && (through.x + through.width <= cross.x || through.y + through.height <= cross.y),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('directional-coupler-short.png') });

  const beforeEdit = await sample();
  const editStarted = performance.now();
  await long.click();
  try {
    await expect(long).toHaveAttribute('aria-pressed', 'true');
  } catch (error) {
    console.info(
      'DIRECTIONAL_COUPLER_EDIT_ALERTS',
      JSON.stringify(await page.getByRole('alert').allTextContents()),
    );
    throw error;
  }
  await expect.poll(async () => (await sample()).basis).not.toBe(beforeEdit.basis);
  const longReading = await measured(beforeEdit.time + 20.16);
  const wallSeconds = (performance.now() - editStarted) / 1000;
  expect(longReading.basis).not.toBe(beforeEdit.basis);
  expect(longReading.cross - shortReading.cross).toBeGreaterThan(4);
  await page.screenshot({ path: info.outputPath('directional-coupler-long.png') });
  console.info(
    'DIRECTIONAL_COUPLER',
    JSON.stringify({
      shortReading,
      longReading,
      wallSeconds,
      diagnostics: await diagnostics.textContent(),
    }),
  );

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'All settings ›', exact: true }).click();
  const recipes = page.getByRole('region', { name: 'Recipes', exact: true });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 8_000 }),
    recipes.getByRole('button', { name: 'Save JSON', exact: true }).click(),
  ]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(short).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(async () => {
      const { basis } = await sample();
      return !!basis && basis !== longReading.basis;
    })
    .toBe(true);
  const undoBasis = (await sample()).basis;
  await recipes.getByLabel('Recipe JSON file', { exact: true }).setInputFiles(await download.path());
  await recipes.getByRole('button', { name: 'Open recipe', exact: true }).click();
  await expect(long).toHaveAttribute('aria-pressed', 'true');
  console.info('DIRECTIONAL_COUPLER_RECIPE', JSON.stringify({ undoBasis, reopenedLength: 'Long 0.730' }));
});

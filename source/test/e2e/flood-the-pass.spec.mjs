import { test, expect } from '@playwright/test';

test('Flood the pass shoreline joins over the saddle and separates again', async ({ page }, testInfo) => {
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics')).toContainText('Ready');
  await page.getByRole('tab', { name: 'Scene' }).click();
  const scenePicker = page
    .getByRole('tabpanel', { name: 'Scene' })
    .getByRole('combobox', { name: 'Scene', exact: true });
  await expect(scenePicker).toHaveCount(1);
  await scenePicker.selectOption('signed-terrain');
  await expect(scenePicker).toHaveValue('signed-terrain');
  await expect(page.locator('.explorer-title-scene')).toHaveText('Flood the pass');
  const canvas = page.getByLabel('Rendered field', { exact: true });
  const thresholdRegion = page.getByRole('region', { name: 'Threshold' });
  const threshold = thresholdRegion.getByRole('slider', { name: 'Threshold slider' });
  await expect(page.getByLabel('Auto level')).not.toBeChecked();
  await expect(thresholdRegion.getByRole('spinbutton')).toHaveValue('-0.39');
  await expect(canvas).toBeVisible();
  const statistics = page.getByLabel('Captured scalar statistics');
  await expect
    .poll(
      async () => {
        const observedMinimum = (await statistics.textContent())?.match(/Observed\s+(-?[\d.]+)/)?.[1];
        return observedMinimum === undefined ? Number.POSITIVE_INFINITY : Number(observedMinimum);
      },
      { timeout: 10000 },
    )
    .toBeLessThan(-0.39);
  await page.screenshot({ path: testInfo.outputPath('basins-separate.png') });

  const setSlider = async (value) => {
    const box = await threshold.boundingBox();
    if (!box) {
      throw new Error('Threshold slider is not laid out');
    }
    const min = Number(await threshold.getAttribute('min'));
    const max = Number(await threshold.getAttribute('max'));
    const x = box.x + box.width * ((value - min) / (max - min));
    await page.mouse.click(x, box.y + box.height / 2);
  };
  await setSlider(-0.218);
  expect(Number(await threshold.inputValue())).toBeGreaterThan(-0.303);
  await page.screenshot({ path: testInfo.outputPath('pass-flooded.png') });

  await setSlider(-0.39);
  expect(Number(await threshold.inputValue())).toBeLessThan(-0.303);
  await page.screenshot({ path: testInfo.outputPath('basins-reopened.png') });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(canvas).toBeVisible();
  await expect(threshold).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('narrow-framing.png'), fullPage: true });
});

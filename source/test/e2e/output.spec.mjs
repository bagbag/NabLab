import { test, expect } from '@playwright/test';

test('the built app draws SDR by default, and its HDR switch configures float16 or says it is unavailable', async ({
  page,
  browserName,
}) => {
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics')).toContainText('Ready');
  const line = page.getByLabel('Output configuration');
  await expect(line).toHaveText(/^Output SDR · /);
  const configured = () =>
    page
      .getByLabel('Rendered field', { exact: true })
      .evaluate((canvas) => canvas.getContext('webgpu').getConfiguration()?.format);
  const eightBit = await page.evaluate(() => navigator.gpu.getPreferredCanvasFormat());
  expect(await configured()).toBe(eightBit);
  await page.getByRole('combobox', { name: 'Output', exact: true }).selectOption('hdr');
  if (browserName === 'firefox') {
    await expect(line).toHaveText(/^Output HDR unavailable, this browser rejects a float16 canvas · /);
    expect(await configured()).toBe(eightBit);
  } else {
    await expect(line).toHaveText(/^Output HDR configured · rgba16float · /);
    await expect.poll(configured).toBe('rgba16float');
  }
  await page.getByRole('combobox', { name: 'Output', exact: true }).selectOption('sdr');
  await expect(line).toHaveText(/^Output SDR · /);
  await expect.poll(configured).toBe(eightBit);
});

import { expect, test } from '@playwright/test';

test('a refused recipe leaves the stage available and offers recovery in both import routes', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    const clipboard = { value: '', deny: false };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(value) {
          if (clipboard.deny) {
            throw new Error('Clipboard unavailable');
          }
          clipboard.value = value;
        },
      },
    });
    window.recipeClipboard = clipboard;
    const readFile = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== 'delayed.json') {
        return readFile.call(this);
      }
      return new Promise((resolve, reject) => {
        window.rejectOlderFile = () => reject(new Error('Older file read failed'));
      });
    };
  });
  await page.setViewportSize({ width: 1180, height: 900 });
  const oldVersion = Buffer.from(JSON.stringify({ format: 'nablab', version: 1 })).toString('base64url');
  await page.goto(`./#field=${oldVersion}`);
  const title = page.locator('.explorer-title-scene');
  const desktop = page.locator('.explorer-floating-panel');
  const refused = desktop.getByRole('alert');
  const report = desktop.getByRole('button', { name: 'Copy the error', exact: true });
  await expect(refused).toContainText('saved in an older format');
  await expect(title).toHaveAttribute('title', 'Droplets');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.screenshot({ path: info.outputPath('old-link-1180.png') });
  await report.click();
  await expect(desktop.getByText('Error copied.', { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => window.recipeClipboard.value);
  expect(copied).toContain('Unsupported field recipe format/version');
  await page.evaluate(() => (window.recipeClipboard.deny = true));
  await report.click();
  const fallback = desktop.getByRole('textbox', { name: 'Error to copy', exact: true });
  await expect(fallback).toHaveValue(copied);
  await fallback.focus();
  expect(await fallback.evaluate((input) => input.selectionEnd - input.selectionStart)).toBe(copied.length);

  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  const search = browser.getByRole('searchbox', { name: 'Search scenes' });
  await desktop.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(refused).toHaveCount(0);
  await expect(title).toHaveAttribute('title', 'Droplets');

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await page.evaluate(() => (window.recipeClipboard.deny = false));
  await desktop.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.recipeClipboard.value)).toContain('#field=');
  const validLink = await page.evaluate(() => window.recipeClipboard.value);
  await desktop
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByText('More settings · 5', { exact: true })
    .click();
  await desktop.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('noise');
  await expect(title).toHaveAttribute('title', 'Noise');
  await page.evaluate(() => (location.hash = 'field=***'));
  await expect(refused).toContainText('Invalid recipe link encoding');
  await desktop.getByLabel('Recipe JSON file').setInputFiles({
    name: 'delayed.json',
    mimeType: 'application/json',
    buffer: Buffer.from('delayed'),
  });
  await page.waitForFunction(() => typeof window.rejectOlderFile === 'function');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.explorer-title').getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const setups = browser.getByRole('button', { name: 'Your setups', exact: true });
  await setups.click();
  const pasted = browser.getByRole('textbox', { name: 'Paste recipe link' });
  const read = browser.getByRole('button', { name: 'Read link', exact: true });
  await pasted.fill('https://nablab.invalid/#field=***');
  await read.click();
  await expect(browser.getByRole('alert')).toContainText('Invalid recipe link encoding');
  await expect(browser.getByRole('alert')).not.toContainText('older format');
  await expect(title).toHaveAttribute('title', 'Noise');
  await page.screenshot({ path: info.outputPath('malformed-link-1440.png') });
  await browser.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(browser.locator('[data-scene-card]').first()).toBeVisible();

  await setups.click();
  await pasted.fill(validLink);
  await read.click();
  await browser.getByRole('button', { name: 'Open recipe', exact: true }).click();
  await expect(browser).toBeHidden();
  await expect(title).toHaveAttribute('title', 'Droplets');
  await expect(refused).toHaveCount(0);
  await page.evaluate(async () => {
    window.rejectOlderFile();
    await Promise.resolve();
  });
  await expect(refused).toHaveCount(0);
});

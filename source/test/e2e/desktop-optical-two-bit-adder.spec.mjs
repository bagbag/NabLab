import { expect, test } from '@playwright/test';

import { openMore, closeMore, step } from './shell.mjs';

test('two-bit adder restores both measured links from the desktop picker at default speed', async ({
  page,
}, info) => {
  test.setTimeout(100_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'All scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser' });
  await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('two-bit optoelectronic adder');
  await browser.locator('[data-scene-card="grid-optical-two-bit-adder"]').click();
  await browser.getByRole('button', { name: 'Open', exact: true }).click();

  const panel = page.getByRole('region', { name: 'Two-bit optoelectronic adder', exact: true });
  const status = panel.getByRole('status', { name: '', exact: true });
  const result = panel.getByLabel('Result bits', { exact: true });
  const input = (name) => panel.getByRole('button', { name, exact: true });
  const p = panel.getByLabel('Electronic link P', { exact: true });
  const c0 = panel.getByLabel('Electronic link C0', { exact: true });
  const playback = page.getByRole('region', { name: 'Playback', exact: true });
  const speed = (await openMore(page, 'More playback')).getByRole('spinbutton', {
    name: 'Speed',
    exact: true,
  });
  await expect.poll(async () => Number(await speed.inputValue())).toBe(3);
  await closeMore(page, 'More playback');
  for (const [name, on] of [
    ['Input A0', false],
    ['Input A1', true],
    ['Input B0', true],
    ['Input B1', false],
  ]) {
    await expect(input(name)).toHaveAttribute('aria-pressed', String(on));
  }
  await expect(result).toHaveText('011', { timeout: 30_000 });
  await expect(panel.getByLabel('Result', { exact: true })).toHaveText('2 + 1 = 3');

  const timing = await panel.evaluate((node) => {
    const latest = { fps: [] };
    const linkP = node.querySelector('[aria-label="Electronic link P"]');
    const linkC = node.querySelector('[aria-label="Electronic link C0"]');
    const result = node.querySelector('[aria-label="Result bits"]');
    const accepted = node.querySelector('[aria-label="Input A0"]');
    window.nablabOpticsTiming = latest;
    const observer = new MutationObserver(() => {
      const now = performance.now();
      if (accepted.getAttribute('aria-pressed') === 'true') {
        latest.accepted ??= now;
      }
      if (
        latest.accepted !== undefined &&
        (latest.lastSample === undefined || now - latest.lastSample > 240)
      ) {
        const header = document.querySelector('[aria-label="Diagnostics"]')?.textContent ?? '';
        const raw = /([\d.,]+) FPS/.exec(header)?.[1];
        const fps = Number(raw?.replace(',', '.'));
        if (Number.isFinite(fps)) {
          latest.fps.push(fps);
        }
        latest.lastSample = now;
      }
      if (linkP.textContent.trim() === 'Sum 1' && linkC.textContent.trim() === 'Carry 1') {
        latest.handoff ??= now;
      }
      if (result.textContent.trim() === '100') {
        latest.ready ??= now;
        observer.disconnect();
      }
    });
    observer.observe(node, { subtree: true, characterData: true, childList: true, attributes: true });
    return latest.fps.length;
  });
  expect(timing).toBe(0);
  await input('Input A0').click();
  await expect(input('Input A0')).toHaveAttribute('aria-pressed', 'true');
  await expect(result).toHaveText('———');
  await expect(status).toHaveText('Light runs through the top and middle');
  await expect(p).toHaveText('Sum 1', { timeout: 15_000 });
  await expect(c0).toHaveText('Carry 1');
  await expect(result).toHaveText('100', { timeout: 20_000 });
  const measured = await page.evaluate(() => window.nablabOpticsTiming);
  const wallMs = measured.ready - measured.accepted;
  const handoffMs = measured.handoff - measured.accepted;
  const fps = measured.fps.sort((a, b) => a - b);
  expect(handoffMs).toBeGreaterThan(0);
  expect(wallMs).toBeGreaterThan(handoffMs);
  console.info('TWO_BIT_DESKTOP', info.project.name, {
    wallMs,
    handoffMs,
    medianFps: fps[Math.floor(fps.length / 2)],
    targetMs: 10_000,
    targetMet: wallMs < 10_000,
  });
  await page.screenshot({ path: info.outputPath('two-bit-optoelectronic-adder.png') });

  await playback.getByRole('button', { name: 'Pause', exact: true }).click();
  await input('Input A1').click();
  await expect(status).toHaveText('Propagation paused');
  await expect(result).toHaveText('———');
  const timeRuler = page.locator('.explorer-clock');
  const time = async () => {
    const reading = /^t\s*(\d+(?:[,.]\d+)?)\s*s$/.exec((await timeRuler.textContent()).trim())?.[1];
    return Number(reading?.replace(',', '.'));
  };
  const beforeStep = await time();
  expect(Number.isFinite(beforeStep)).toBe(true);
  await step(page);
  await expect.poll(time).toBeGreaterThan(beforeStep);
  await expect(status).toHaveText('Propagation paused');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(input('Input A1')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(input('Input A1')).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: 'All settings ›', exact: true }).click();
  const recipes = page.getByRole('region', { name: 'Recipes', exact: true });
  const save = recipes.getByRole('button', { name: 'Save JSON', exact: true });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8_000 }), save.click()]);
  await playback.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(p).toHaveText('Sum 0');
  await expect(c0).toHaveText('Carry 0');
  await input('Input B0').click();
  await expect(input('Input B0')).toHaveAttribute('aria-pressed', 'false');
  await recipes.getByLabel('Recipe JSON file', { exact: true }).setInputFiles(await download.path());
  await recipes.getByRole('button', { name: 'Open recipe', exact: true }).click();
  await expect(input('Input A1')).toHaveAttribute('aria-pressed', 'false');
  await expect(input('Input B0')).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toHaveText('Propagation paused');
  await expect(p).toHaveText('Sum 0');
  await expect(c0).toHaveText('Carry 0');

  await playback.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(result).toHaveText('010', { timeout: 20_000 });
  await expect(p).toHaveText('Sum 0');
  await expect(c0).toHaveText('Carry 1');
});

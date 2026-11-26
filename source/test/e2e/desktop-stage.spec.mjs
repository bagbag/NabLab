import { test, expect } from '@playwright/test';

for (const width of [1440, 1180]) {
  test('desktop stage regions at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./');
    await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 10_000 });
    const box = async (selector) => {
      const bounds = await page.locator(selector).boundingBox();
      if (!bounds) {
        throw new Error('No bounds for ' + selector);
      }
      return bounds;
    };
    const stage = await box('.explorer-render-panel');
    const tools = await box('.mc-strip');
    const drawer = await box('.explorer-floating-panel');
    expect(stage.width).toBe(width);
    expect(tools.x + tools.width).toBeLessThan(drawer.x);
    const visibleTopButtons = await page.locator('.explorer-top-row button:visible').all();
    const topBounds = await Promise.all(visibleTopButtons.map((button) => button.boundingBox()));
    for (let i = 0; i < topBounds.length; i++) {
      const control = topBounds[i];
      expect(control.x + control.width).toBeLessThan(drawer.x);
      if (i + 1 < topBounds.length) {
        expect(control.x + control.width).toBeLessThanOrEqual(topBounds[i + 1].x);
      }
    }
    const transport = await box('.explorer-playback-slot');
    const legend = await box('.explorer-legend-slot');
    expect(legend.x + legend.width).toBeLessThan(drawer.x);
    if (width === 1180) {
      expect(legend.y + legend.height).toBeLessThanOrEqual(transport.y);
      await expect(page.getByRole('button', { name: 'Slots ▾' })).toBeVisible();
    } else {
      expect(transport.x + transport.width).toBeLessThanOrEqual(legend.x);
      await expect(page.getByRole('button', { name: 'Slot 1', exact: true })).toBeVisible();
    }
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('13px "IBM Plex Sans"'))).toBe(true);
    await page.screenshot({ path: info.outputPath('stage.png') });

    const playback = page.getByRole('region', { name: 'Playback' });
    await playback.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(playback.getByRole('button', { name: 'Step', exact: true })).toBeEnabled();
    await playback.getByRole('button', { name: '5 s', exact: true }).click();
    await expect(playback.getByRole('meter')).toHaveAttribute('max', '5');
    const boost = playback.getByRole('button', { name: 'Fast-forward' });
    await boost.click();
    await expect(boost).toHaveAttribute('aria-pressed', 'true');
    await boost.click();
    await expect(boost).toHaveAttribute('aria-pressed', 'false');

    await page.keyboard.press('Shift+Digit1');
    if (width === 1180) {
      await page.getByRole('button', { name: 'Slots ▾' }).click();
    }
    const firstSlot = page.getByRole('button', { name: 'Slot 1', exact: true });
    await expect(firstSlot).toBeEnabled();
    await firstSlot.hover();
    await expect(page.getByAltText('Slot 1 peek')).toBeVisible();
    await page.mouse.move(10, 300);
    await expect(page.getByAltText('Slot 1 peek')).toHaveCount(0);
    if (width === 1180) {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Slots ▾' })).toBeFocused();
    }

    await page.getByLabel('Diagnostics', { exact: true }).getByRole('button').click();
    await expect(page.getByRole('tab', { name: 'Engine' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Hide panel' }).click();
    expect((await box('.explorer-floating-panel')).width).toBe(56);
    const layers = page.getByRole('group', { name: 'Look layers' });
    const field = layers.getByRole('button', { name: 'Field', exact: true });
    await expect(field).toHaveAttribute('aria-pressed', 'true');
    await field.click();
    await expect(field).toHaveAttribute('aria-pressed', 'false');
    await field.click();
    await expect(field).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('tab', { name: 'Objects' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Objects' })).toBeVisible();
    await page.keyboard.press('z');
    await expect(page.getByRole('button', { name: 'Exit Zen mode' })).toBeFocused();
    await page.keyboard.press('z');
    await expect(page.getByRole('button', { name: 'Zen', exact: true })).toBeFocused();

    if (width === 1180) {
      const addView = page.getByRole('button', { name: 'Add view', exact: true });
      const views = page.getByRole('group', { name: 'Edit views', exact: true });
      for (const letter of ['B', 'C', 'D']) {
        await addView.click();
        await expect(views.getByRole('button', { name: letter, exact: true })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
      }
      await addView.click();
      const more = views.locator('summary');
      await expect(more).toHaveText('+2 ▾');
      await more.click();
      await expect(views.getByRole('button', { name: 'D', exact: true })).toBeFocused();
      await expect(views.getByRole('button', { name: 'E', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await views.getByRole('button', { name: 'D', exact: true }).click();
      await expect(more).toBeFocused();
      await more.click();
      await expect(views.getByRole('button', { name: 'D', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
  });
}

import { expect } from '@playwright/test';

/** Opens a rail panel, or leaves it open: a second click on the same tab would close it. */
export async function openPanel(page, name) {
  const tab = page.getByRole('tab', { name, exact: true });
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** Picks a tool by its hotkey, so a spec does not depend on whether its button is in the bar or under More. */
export async function pickTool(page, key) {
  const button = page.locator(`.mc-strip [aria-keyshortcuts="${key.toUpperCase()}"]`).first();
  await expect(async () => {
    // A focused field keeps the key, and a busy app drops it.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press(key);
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 });
  }).toPass();
}

/** The popover behind 'More tools' or 'More playback', opened; its controls do not exist while it is closed. */
export async function openMore(page, name) {
  const button = page.getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') {
    await button.click();
  }
  return page.getByRole('dialog', { name, exact: true });
}

export async function closeMore(page, name) {
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('dialog', { name, exact: true })).toBeHidden();
}

async function commitMore(page, popover, name, value) {
  const field = (await openMore(page, popover)).getByRole('spinbutton', { name, exact: true });
  await field.fill(value);
  await field.press('Enter');
  await closeMore(page, popover);
}

export const setZoom = (page, value) => commitMore(page, 'More tools', 'Zoom', value);
export const setSpeed = (page, value) => commitMore(page, 'More playback', 'Speed', value);

export async function step(page) {
  await (await openMore(page, 'More playback')).getByRole('button', { name: 'Step', exact: true }).click();
  await closeMore(page, 'More playback');
}

export async function pickScene(page, id) {
  await openPanel(page, 'Physics');
  const picker = page
    .getByRole('tabpanel', { name: 'Physics', exact: true })
    .getByRole('combobox', { name: 'Scene', exact: true });
  await picker.selectOption(id);
  await picker.evaluate((element) => element.blur());
}

/** Setup and every dial of the scene, in the Physics panel. */
export const sceneSetup = (page) => page.getByRole('region', { name: 'Scene setup', exact: true });

export const browseScenes = (page) =>
  page.locator('.explorer-title').getByRole('button', { name: 'All scenes', exact: true });

/** The scene browser on 'Your setups', where the snapshot slots are. */
export async function openSetups(page) {
  await browseScenes(page).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('button', { name: 'Your setups', exact: true }).click();
  return browser;
}

/** Reads a slot's still, closing the browser again. */
export async function slotStill(page, name, read) {
  const browser = await openSetups(page);
  const image = browser.getByRole('button', { name, exact: true }).locator('img');
  await expect(image).toHaveAttribute('src', /^data:image\/jpeg/);
  const result = await read(image);
  await page.keyboard.press('Escape');
  await expect(browser).toBeHidden();
  return result;
}

/** The stage between the card, the toolbar, the strip and the right column, as a screenshot clip. */
export async function freeStage(page) {
  const [card, toolbar, strip, side] = await Promise.all(
    ['.explorer-card', '.explorer-toolbar', '.explorer-strip', '.explorer-side'].map((selector) =>
      page.locator(selector).boundingBox(),
    ),
  );
  const x = (card ? card.x + card.width : 0) + 16;
  const y = toolbar.y + toolbar.height + 16;
  return { x, y, width: side.x - 16 - x, height: strip.y - 16 - y };
}

/** Hidden controls cover nothing, so the scene takes the whole window and fixed coordinates hold. */
export async function hideControls(page) {
  await page.getByRole('button', { name: 'Hide controls', exact: true }).click();
  await expect(page.locator('.explorer-toolbar')).toBeHidden();
}

export async function showControls(page) {
  await page.getByRole('button', { name: 'Show controls', exact: true }).click();
  await expect(page.locator('.explorer-toolbar')).toBeVisible();
}

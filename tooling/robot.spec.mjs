import { mkdirSync, writeFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { mainSceneCatalog } from '../source/app/main-controls.ts';
import { judge, pick } from './robot.mjs';
import { overlays, starts } from './scene-starts.mjs';

const folder = `${process.env.FX_BROWSER_ARTIFACTS_DIR}/robot`;
const names = new Map(mainSceneCatalog.map(({ id, name }) => [id, name]));

/** Does what the scene is set off by and says what that was; nothing where it offers nothing. */
async function act(page, id, hint) {
  if (starts[id]) {
    await starts[id](page);
    return 'as for its preview';
  }
  const press = async (selector) => {
    const button = page.locator(`.explorer-card :is(${selector}) button:enabled`).first();
    if (await button.count()) {
      const label = await button.textContent();
      await button.dispatchEvent('click');
      return `button ${label}`;
    }
  };
  const event = await press('.scene-card-start, .scene-card-choice > .scene-card-events');
  if (event) {
    return event;
  }
  const { width, height } = page.viewportSize();
  // Whichever the card asks for first.
  const verb = hint.match(/\b(drag|pull|paint|draw|click|tap)/iu)?.[1].toLowerCase();
  if (verb === 'click' || verb === 'tap') {
    await page.mouse.click(0.5 * width, 0.5 * height);
    return 'click in the middle';
  }
  if (verb) {
    await page.mouse.move(0.4 * width, 0.5 * height);
    await page.mouse.down();
    await page.mouse.move(0.6 * width, 0.5 * height, { steps: 10 });
    await page.mouse.up();
    return 'drag in the middle';
  }
  // Last, what only starts over: Replay, fresh drops.
  return press('.scene-card-events');
}

/** The scene's clock; null where it shows none. */
const clock = async (page) => {
  const shown = page.locator('.explorer-clock');
  return (await shown.count()) ? Number((await shown.textContent()).match(/[\d.]+/u)?.[0]) : null;
};

const paused = async (page) =>
  (await page.locator('.explorer-transport button[aria-label="Play"]').count()) > 0;

/** Waits for so many scene seconds (a busy GPU slows the scene); at most 8 s, and not for a paused scene. */
async function run(page, seconds) {
  const from = await clock(page);
  // An action may take a moment to start the clock.
  await page.waitForTimeout(300);
  await page
    .waitForFunction(
      ([start, span]) => {
        const t = Number(document.querySelector('.explorer-clock')?.textContent.match(/[\d.]+/u)?.[0]);
        const stopped = document.querySelector('.explorer-transport button[aria-label="Play"]');
        return t >= start + span || t < start || !!stopped;
      },
      [from, seconds],
      { timeout: 8000 },
    )
    .catch(() => {});
}

/** Saves what is on screen for the sheet and returns the picture alone, small, as RGBA numbers. */
async function shoot(page, record, moment) {
  record.shots.push(`${record.id}-${moment}.jpg`);
  await page.screenshot({ path: `${folder}/${record.id}-${moment}.jpg`, type: 'jpeg', quality: 85 });
  const png = await page.screenshot({ style: `${overlays} { display: none !important }` });
  return page.evaluate(async (data) => {
    const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' });
    const context = new OffscreenCanvas(160, 100).getContext('2d');
    context.drawImage(await createImageBitmap(blob), 0, 0, 160, 100);
    return Array.from(context.getImageData(0, 0, 160, 100).data);
  }, png.toString('base64'));
}

mkdirSync(folder, { recursive: true });
for (const id of pick(process.env.ROBOT_SCENES ?? '', [...names.keys()])) {
  test(id, async ({ page }) => {
    const record = { id, flags: ['did not finish'], notes: [], shots: [] };
    const save = () => writeFileSync(`${folder}/${id}.json`, JSON.stringify(record));
    const errors = [];
    const note = (error) => errors.push(String(error).slice(0, 300));
    page.on('console', (message) => message.type() === 'error' && note(message.text()));
    page.on('pageerror', note);
    save();
    try {
      page.setDefaultTimeout(30_000);
      await page.goto(`./#${id}`);
      await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', {
        timeout: 30_000,
      });
      await expect(page.locator('.explorer-title-scene')).toHaveText(names.get(id), { timeout: 30_000 });
      await expect(page.locator('.explorer-morph')).toBeHidden({ timeout: 30_000 });
      page.setDefaultTimeout(5000);
      await page.keyboard.press('z');
      await run(page, 1.5);
      const first = await shoot(page, record, 'opened');
      await run(page, 0.5);
      const before = await shoot(page, record, 'before');
      const hints = await page.locator('.scene-card-hint').allTextContents();
      record.hint = hints.join(' ');
      record.action = await act(page, id, record.hint);
      page.setDefaultTimeout(30_000);
      await page.mouse.move(0, 0);
      await run(page, 0.5);
      const soon = await shoot(page, record, 'soon');
      const start = await clock(page);
      await run(page, 4);
      const later = await shoot(page, record, 'later');
      // What is shown, and the card, which zen hides.
      const text = await page.evaluate(() => {
        const card = document.querySelector('.explorer-card');
        const values = [...(card?.querySelectorAll('input') ?? [])].map((input) => input.value);
        return [document.body.innerText, card?.textContent, ...values].join(' ');
      });
      const clocks = [start, await clock(page)];
      const state = { paused: await paused(page), text, errors, action: record.action };
      Object.assign(record, judge({ pictures: [first, before, soon, later], clocks, ...state }));
    } catch (error) {
      record.flags = [`failed: ${String(error).slice(0, 300)}`, ...errors.map((e) => `console: ${e}`)];
    }
    save();
  });
}

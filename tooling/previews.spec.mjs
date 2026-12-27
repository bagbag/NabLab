import { expect, test } from '@playwright/test';

import { mainSceneCatalog } from '../source/app/main-controls.ts';

// Twice the size the scene browser shows the selected scene at, so it stays sharp on a 2x screen.
const size = { width: 580, height: 356 };

/** Scene seconds at which a scene shows what it is about; ownSeconds where the usual moment does not. */
const usualSeconds = 4;
const ownSeconds = {
  'grid-radar': 13,
  'grid-radar-stealth': 13,
  'grid-radar-answer': 13,
  'grid-radar-speed': 5,
  'weather-radar': 13,
  'weather-snow': 13,
  'kaleido-droplets': 8.8,
  'flow-garden': 1.2,
  'charge-merging': 2.4,
  'wave-grating': 8,
  'shape-union': 1.8,
  'grid-paint-wall': 10,
  'grid-double-slit': 10.6,
  'grid-glass-lens': 10.6,
  'grid-whispering-gallery': 19.2,
  'grid-fibre': 12.6,
  'grid-directional-coupler': 16,
  'grid-sound-open-air': 17.6,
  'grid-sound-two-speakers': 15,
  'grid-optical-ring-drop': 96,
  'grid-optical-ring-through': 48,
  'grid-photonic-crystal-pass': 32,
  'grid-photonic-crystal-stop': 16,
  'grid-photonic-crystal-bend': 32,
  'grid-optical-half-adder': 20,
  'grid-optical-two-bit-adder': 30,
  'grid-lensing': 10,
  'grid-lensing-point': 10,
  'grid-lensing-binary': 10,
  'grid-slit-row': 11,
  'grid-thin-film-bare': 8,
  'grid-thin-film-coated': 8,
  'grid-mach-zehnder': 14,
  'grid-mach-zehnder-phase-switch': 14,
  'splash-dam-break': 1.6,
  'liquids-lava-lamp': 8.6,
  'grid-fluid-room': 8,
  'grid-fluid-campfire': 14,
  'house-airing': 7,
  'grid-heat-insulator': 8.8,
  'grid-heat-contact': 9,
  'grid-heat-double-glazing': 14,
  'grid-heat-sink-fins': 14,
  'grid-gray-scott-coral': 14.8,
  'grid-oil-and-water': 14,
  'grid-lenia-colony': 14,
  'grid-fluid-heater': 8.8,
  'water-rotating-tank': 14,
  'quantum-tunnel': 1.2,
  'quantum-double-slit': 1.9,
  'quantum-hits': 8.1,
  'quantum-flux-slit': 1.8,
  'quantum-scars': 8.8,
  'spin-curie': 8.8,
  'grid-gas-dynamics-sod': 1.3,
  'grid-gas-blast-wave': 0.6,
  'grid-gas-district': 0.9,
  'grid-gas-shock-bubble': 4,
  'grid-growth-lightning': 1.8,
  'grid-lbm-wind-tunnel': 8,
  'grid-lbm-karman': 8.5,
  'grid-lbm-car': 8,
  'grid-lbm-spinning-ball': 11,
  'city-collapse': 3,
  'city-big': 8,
  'city-ground': 3,
  'city-quake': 3,
  'bridge-trucks': 9,
  'save-the-tower': 14,
  'tree-storm': 11.3,
  'glass-tension': 3,
  'building-fall': 3.2,
  'magnet-brake': 1.9,
  'grid-elastic-earthquake': 1,
  'grid-elastic-conversion': 1.2,
  'gravity-tidal-breakup': 2.5,
  'gravity-figure-eight': 8,
  'gravity-lagrange': 1,
  'grid-crystal-freeze': 14.8,
  'grid-crystal-hot-plate': 8,
};

/** Buttons and switches on the scene's card, by their names. */
const press =
  (...names) =>
  async (page) => {
    for (const name of names) {
      await page
        .locator('.explorer-card :is(button, input):enabled')
        .and(page.locator(`[aria-label="${name}"], :text-is("${name}")`))
        .dispatchEvent('click');
    }
  };
/** A click on the picture, from its left and top edge as a share of its size. */
const click = (x, y) => (page) => page.mouse.click(size.width * x, size.height * y);

/** Pulls the plate down on the sand and leaves it there. */
const pressSand = async (page) => {
  const { x, y, width, height } = await page.locator('[data-sand-reach]').boundingBox();
  // The plate hangs in the middle, under the top.
  await page.mouse.move(x + 0.5 * width, y + 0.23 * height);
  await page.mouse.down();
  await page.mouse.move(x + 0.5 * width, y + 0.6 * height, { steps: 20 });
  await page.waitForTimeout(1500);
  await page.mouse.up();
};

/** A blow hard enough for the toughened pane. */
const strikeHard = async (page) => {
  await page.locator('input[aria-label="Blow"]').evaluate((slider) => {
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // The pane takes no blow until the new setting is in.
  await page.waitForTimeout(500);
  await click(0.42, 0.42)(page);
};

/** Sets off a scene that waits for a hand. */
const starts = {
  'house-airing': press('Up the stairs'),
  'city-collapse': click(0.42, 0.62),
  'city-big': click(0.755, 0.925),
  'building-fall': press('Set it off'),
  'city-ground': click(0.5, 0.8),
  'city-quake': click(0.3, 0.92),
  'thunder-valley': click(0.42, 0.5),
  'grid-radar': press('Sweep'),
  'grid-radar-stealth': press('Sweep'),
  'grid-radar-answer': press('Sweep'),
  'grid-radar-speed': press('Send a pulse'),
  'weather-radar': press('Turn the beam'),
  'weather-snow': press('Turn the beam'),
  'grid-gas-box': press('Gate shut'),
  'grid-elastic-earthquake': press('Earthquake'),
  'grid-elastic-earth': press('Earthquake'),
  'grid-elastic-conversion': press('Jolt'),
  'grid-gas-blast-wave': press('Set it off'),
  'grid-gas-district': press('Set it off'),
  'grid-gas-shock-bubble': press('Send a shock'),
  'grid-gas-dynamics-sod': press('Burst the diaphragm'),
  'grid-growth-lightning': press('Strike'),
  'chain-reaction': press('Neutron'),
  'bridge-trucks': press('Drive'),
  'save-the-tower': press('Shake'),
  'tree-storm': press('Start storm'),
  'sand-chains': pressSand,
  'glass-tension': strikeHard,
  'liquids-oil-and-water': press('Shake'),
  'splash-dam-break': press('Let the water go'),
  'magnet-brake': press('Let go'),
  'grid-lbm-stirring-rod': press('Stir and undo'),
  'quantum-tunnel': press('Send a wave'),
  'quantum-double-slit': press('Send a wave'),
  'quantum-flux-slit': press('Send a wave'),
  'grid-prism-gap-narrow': press('Send a pulse'),
  'grid-prism-gap-wide': press('Send a pulse'),
  'grid-photonic-crystal-pass': press('Send a pulse'),
  'grid-photonic-crystal-stop': press('Send a pulse'),
  'grid-photonic-crystal-bend': press('Send a pulse'),
  'grid-whispering-gallery': press('Send a pulse'),
  'grid-optical-half-adder': press('Input A'),
  'grid-optical-two-bit-adder': press('Input A0', 'Input B0'),
};

/** What stands over the picture and is not part of the scene: gauges, notices, handles and the way back. */
const overlays = [
  '.explorer-zen',
  '.explorer-toast',
  '.explorer-side-tag',
  '.explorer-probe-readout',
  '.cursor-readout',
  '.spatial-edit-overlay',
  '.main-controls',
  '.bridge-crossing',
  '.boom-gauge',
  '.chain-counter',
  '.city-standing',
  '.flyby-instrument',
  '.pump',
  '.push-gauge',
  '.sand-load',
  '.sand-grip',
  '.scene-reading',
  '.tower-name',
  '.tower-side',
  '.tower-tip',
  '.tree-state',
  '.vessel-grip',
  '.vessel-turns',
  '.wind-tilt-arc',
  '.wind-tilt-handle',
].join(',');

/** One page per worker: opening a scene is quicker than loading the app. */
let app;
async function openApp(browser) {
  if (!app) {
    app = await browser.newPage({ viewport: size, deviceScaleFactor: 2, locale: 'en-US' });
    await app.goto('./');
    await expect(app.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 30_000 });
    await app.keyboard.press('z');
  }
  return app;
}

for (const { id, name } of mainSceneCatalog) {
  test(id, async ({ browser }) => {
    const page = await openApp(browser);
    await page.keyboard.press('o');
    const scenes = page.getByRole('dialog', { name: 'Scene browser', exact: true });
    await scenes.getByRole('searchbox', { name: 'Search scenes' }).fill(name);
    await scenes.locator(`[data-scene-card="${id}"]`).dispatchEvent('click');
    await scenes.getByRole('button', { name: 'Open', exact: true }).dispatchEvent('click');
    await expect(page.locator('.explorer-title-scene')).toHaveText(name);
    await expect(page.locator('.explorer-morph')).toBeHidden();
    // Of several views the first, alone.
    const views = page.locator('.explorer-view-cell');
    while ((await views.count()) > 1 && !(await views.first().getAttribute('data-shown'))) {
      await page.keyboard.press('f');
    }
    await starts[id]?.(page);
    await page.mouse.move(0, 0);
    const paused = page.locator('.explorer-transport button[aria-label="Play"]');
    const seconds = async () =>
      Number((await page.locator('.explorer-clock').textContent()).match(/[\d.]+/u)?.[0]);
    await expect
      .poll(async () => (await paused.count()) > 0 || (await seconds()) >= (ownSeconds[id] ?? usualSeconds), {
        timeout: 60_000,
        intervals: [50],
      })
      .toBe(true);
    await page.screenshot({
      path: `${import.meta.dirname}/../source/public/previews/${id}.webp`,
      type: 'webp',
      quality: 75,
      scale: 'css',
      animations: 'allow',
      style: `${overlays} { display: none !important }`,
    });
  });
}

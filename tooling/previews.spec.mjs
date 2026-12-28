import { expect, test } from '@playwright/test';

import { mainSceneCatalog } from '../source/app/main-controls.ts';
import { overlays, starts } from './scene-starts.mjs';

// Twice the size the scene browser shows the selected scene at, so it stays sharp on a 2x screen.
const size = { width: 580, height: 356 };

/** Scene seconds at which a scene shows what it is about; ownSeconds where the usual moment does not. */
const usualSeconds = 4;
const ownSeconds = {
  'grid-radar': 13,
  'grid-radar-stealth': 13,
  'grid-radar-answer': 13,
  'grid-radar-speed': 5,
  'radar-harbour': 13,
  'weather-radar': 13,
  'weather-snow': 13,
  // The storm stands beside the radar and its hail is still hidden.
  'weather-storm': 18,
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
  'quantum-hits': 1.9,
  'quantum-flux-slit': 1.8,
  'quantum-scars': 8.8,
  'spin-curie': 8.8,
  'grid-gas-dynamics-sod': 1.3,
  'grid-gas-blast-wave': 0.6,
  'grid-gas-district': 0.9,
  'grid-gas-shock-bubble': 4,
  'grid-growth-lightning': 1.8,
  'thunder-valley': 1.3,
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
  tornado: 7,
  'tree-storm': 11.3,
  'two-strings': 1.2,
  avalanche: 8,
  'glass-tension': 3,
  'wine-glass': 13.5,
  'motor-lamps': 1.6,
  'stirling-engine': 8,
  'fusion-reactor': 9,
  'glass-drop': 12.9,
  'building-fall': 3.2,
  'quake-fault': 11.6,
  'steam-train': 5,
  'house-two-machines': 25,
  'solar-wind': 9,
  'magnet-brake': 1.9,
  'reactor-rods': 22,
  'grid-elastic-earthquake': 1,
  'grid-elastic-conversion': 1.2,
  'gravity-tidal-breakup': 2.5,
  'gravity-figure-eight': 8,
  'gravity-lagrange': 1,
  'grid-crystal-freeze': 14.8,
  'grid-crystal-hot-plate': 8,
};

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

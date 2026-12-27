/** How each scene is set off, for the scene browser's pictures and for the robot (tooling/robot.spec.mjs). */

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
/** A button in the picture, by its name. */
const pressIn = (name) => (page) => page.locator(`.room-press[aria-label="${name}"]`).dispatchEvent('click');
/** A click on the picture, from its left and top edge as a share of its size. */
const click = (x, y) => (page) =>
  page.mouse.click(page.viewportSize().width * x, page.viewportSize().height * y);

/** Saws into the weak layer in the middle of the slab. */
const sawSnow = async (page) => {
  const { x, y, width, height } = await page.locator('[data-avalanche-reach]').boundingBox();
  await page.mouse.click(x + 0.5 * width, y + 0.5 * height, { delay: 120 });
};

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

/** A wall with a gap, from top to bottom across the waves. */
const paintWall = async (page) => {
  await page.keyboard.press('k');
  for (const [from, to] of [
    [0.02, 0.4],
    [0.6, 0.98],
  ]) {
    await page.mouse.move(page.viewportSize().width * 0.5, page.viewportSize().height * from);
    await page.mouse.down();
    await page.mouse.move(page.viewportSize().width * 0.5, page.viewportSize().height * to, { steps: 20 });
    await page.mouse.up();
  }
  await page.keyboard.press('h');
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

/** Breaks the wine glass, its loudspeaker loud and at its tone. */
const singLoud = async (page) => {
  await page.locator('input[aria-label="Loudness"]').evaluate((slider) => {
    slider.value = 135;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await press('Speaker follows the glass', 'Speaker on')(page);
};

/** Sets off a scene that waits for a hand. */
export const starts = {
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
  'radar-harbour': press('Sweep'),
  'weather-radar': press('Turn the beam'),
  'weather-snow': press('Turn the beam'),
  'weather-storm': press('Turn the beam'),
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
  tornado: press('Let warm air rise'),
  'tree-storm': press('Start storm'),
  avalanche: sawSnow,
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
  'grid-optical-two-bit-adder': press('Input A0', 'Input B0'),
  'quake-fault': press('Push'),
  'wine-glass': singLoud,
  'two-strings': async (page) => {
    const { width, height } = page.viewportSize();
    await page.mouse.move(0.45 * width, 0.55 * height);
    await page.mouse.down();
    await page.mouse.move(0.45 * width, 0.63 * height, { steps: 6 });
    await page.waitForTimeout(250);
    await page.mouse.up();
  },
  'quantum-hits': press('Send a particle'),
  'grid-whispering-gallery': press('Send a wave'),
  'grid-optical-half-adder': press('Input B'),
  'grid-paint-wall': paintWall,
  'house-two-machines': pressIn('Air conditioner'),
};

/** What stands over the picture and is not part of the scene: gauges, notices, handles and the way back. */
export const overlays = [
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
  '.fault-side',
  '.flyby-instrument',
  '.electron-screen',
  '.magnet-chart',
  '.pump',
  '.room-machines',
  '.push-gauge',
  '.piston-grip',
  '.piston-board',
  '.avalanche-hint',
  '.avalanche-place',
  '.avalanche-state',
  '.sand-load',
  '.sand-grip',
  '.scene-reading',
  '.strings-state',
  '.tower-name',
  '.tower-side',
  '.tower-tip',
  '.tree-state',
  '.vessel-grip',
  '.vessel-turns',
  '.wind-tilt-arc',
  '.wind-tilt-handle',
  '.storm-key',
].join(',');

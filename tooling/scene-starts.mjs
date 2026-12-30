/** How each scene is set off, for the scene browser's pictures and for the robot (tooling/robot.spec.mjs). */

/** Buttons and switches on the scene's card, by their names. */
const press =
  (...names) =>
  async (page) => {
    for (const name of names) {
      await page
        .locator(':is(.explorer-card, .steam-train, .petrol-controls) :is(button, input):enabled')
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

/** Begins the reactor's evening and draws the rods for most of its power. */
const drawRods = async (page) => {
  await page.getByRole('button', { name: 'Evening begins' }).click();
  await page.locator('input[aria-label="All rods"]').evaluate((slider) => {
    slider.value = 85;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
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

/** Lets the crane carry the top crate over the ship and leaves it hanging. Places are lengths of model/ship.ts. */
const loadShip = async (page) => {
  const { x, y, width } = await page.locator('[data-ship-reach]').boundingBox(),
    move = async (across, down, steps) => {
      await page.mouse.move(x + (across * width) / 9.1, y + (down * width) / 9.1, { steps });
      await page.waitForTimeout(900);
    };
  await move(2.2, 0.62, 1);
  await page.mouse.down();
  await move(2.2, 0.1, 10);
  await move(4.9, 0.1, 20);
  await move(4.9, 1.6, 10);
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

/** Puts the source into the cloud chamber. */
const placeSource = async (page) => {
  const { x, y, width, height } = await page.locator('[data-chamber-reach]').boundingBox();
  await page.mouse.click(x + 0.5 * width, y + 0.55 * height, { delay: 200 });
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

/** Turns the magnet once round and lets it run on. */
const turnMagnet = async (page) => {
  const { x, y, width } = await page.locator('[data-motor-reach]').boundingBox(),
    at = (turns) => [
      x + width * (0.5 + 0.13 * Math.cos(2 * Math.PI * turns)),
      y + width * (0.5 + 0.13 * Math.sin(2 * Math.PI * turns)),
    ];
  await page.mouse.move(...at(0));
  await page.mouse.down();
  for (let step = 1; step <= 60; step++) {
    await page.mouse.move(...at(step / 50));
    await page.waitForTimeout(25);
  }
  await page.mouse.up();
};

/** Lights the flame, lets the end get hot and spins the wheel. */
const runEngine = async (page) => {
  await press('Flame')(page);
  await page.waitForTimeout(5000);
  const { x, y, width } = await page.locator('[data-stirling-wheel]').boundingBox(),
    at = (turns) => [
      x + width * (0.5 + 0.4 * Math.cos(2 * Math.PI * turns)),
      y + width * (0.5 + 0.4 * Math.sin(2 * Math.PI * turns)),
    ];
  await page.mouse.move(...at(0));
  await page.mouse.down();
  for (let step = 1; step <= 60; step++) {
    await page.mouse.move(...at(step / 30));
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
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
  'reactor-rods': drawRods,
  'bridge-trucks': press('Drive'),
  'save-the-tower': press('Shake'),
  tornado: press('Let warm air rise'),
  'tree-storm': press('Start storm'),
  avalanche: sawSnow,
  'sand-chains': pressSand,
  'cloud-chamber': placeSource,
  'load-the-ship': loadShip,
  'glass-tension': strikeHard,
  'motor-lamps': turnMagnet,
  'stirling-engine': runEngine,
  'petrol-engine': press('Start'),
  'fusion-reactor': press('Machine steers', 'Start'),
  'glass-drop': press('Drop it', 'Snip the tail'),
  'liquids-oil-and-water': press('Shake'),
  'splash-dam-break': press('Open the gate'),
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
  'solar-wind': press('Let the wind blow'),
  'steam-train': press('Set off'),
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
  '.steam-instrument',
  '.main-controls',
  '.bridge-crossing',
  '.boom-gauge',
  '.chain-counter',
  '.chamber-label',
  '.city-standing',
  '.fault-side',
  '.flyby-instrument',
  '.electron-screen',
  '.magnet-chart',
  '.motor-power',
  '.stirling-mark',
  '.stirling-power',
  '.petrol-controls',
  '.petrol-instruments',
  '.tokamak-mark',
  '.tokamak-panel',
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
  '.wind-ground',
  '.wind-state',
  '.wind-tilt-arc',
  '.wind-tilt-handle',
  '.storm-key',
].join(',');

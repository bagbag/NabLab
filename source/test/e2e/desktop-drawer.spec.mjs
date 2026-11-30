import { test, expect } from '@playwright/test';

const showPreset = (panel, name) =>
  panel.getByRole('group', { name: 'Show presets', exact: true }).getByRole('button', { name, exact: true });

async function pickGlobalLook(panel, name) {
  await panel.getByText('Other presets', { exact: true }).click();
  await panel.getByRole('combobox', { name: 'Global Look presets', exact: true }).click();
  await panel
    .getByRole('listbox', { name: 'Global Look presets', exact: true })
    .getByRole('option', { name, exact: true })
    .click();
}

async function setupChoices(trigger) {
  await expect(trigger).toBeEnabled();
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
    await trigger.click();
  }
  const choices = trigger
    .locator('..')
    .getByRole('dialog', { name: 'Setup', exact: true })
    .getByRole('group', { name: 'Setup presets', exact: true });
  await expect(choices).toBeVisible();
  return choices;
}

async function pickSetup(trigger, id) {
  const choices = await setupChoices(trigger);
  await choices.locator(`button[value="${id}"]`).click();
  await expect(choices).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
}

async function expectUnavailableSetup(trigger, id) {
  const choices = await setupChoices(trigger);
  await expect(choices.locator(`button[value="${id}"]`)).toHaveCount(0);
  await trigger.click();
  await expect(choices).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
}

async function openLookBlock(page, name) {
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const block = panel.getByRole('region', { name, exact: true });
  const disclosure = block.locator('details').first();
  if ((await disclosure.getAttribute('open')) === null) {
    await disclosure.locator('summary').first().click();
  }
  return block;
}

test('Gas Streamlines use the positive open inlet and retain density under velocity ribbons', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  const ready = page.getByLabel('Diagnostics', { exact: true });
  await expect(ready).toContainText('Ready', { timeout: 15_000 });
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  await tab('Scene');
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('grid-gas-dynamics-sod');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Sod shock tube');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await tab('Look');
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const stream = showPreset(look, 'Streamlines');
  await look.getByRole('combobox', { name: 'Show', exact: true }).click();
  await page
    .getByRole('listbox', { name: 'Show', exact: true })
    .getByRole('option', { name: 'Gas grid · Velocity', exact: true })
    .click();
  await expect(stream).toHaveCount(0);

  await tab('Objects');
  const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
  const grid = tree.getByRole('treeitem', { name: 'Gas grid', exact: true });
  await grid.press('Enter');
  await expect(grid).toHaveAttribute('aria-selected', 'true');
  const edges = page.getByRole('combobox', { name: 'Edges', exact: true });
  await edges.selectOption('open');
  await expect(edges).toHaveValue('open');
  await tab('Look');
  await expect(stream).toHaveCount(0);

  await tab('Scene');
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  await pickSetup(setup, 'gas-dynamics/subsonic');
  await expect(setup).toHaveAttribute('value', 'gas-dynamics/subsonic');
  await tab('Look');
  await stream.click();
  await expect(stream).toHaveAttribute('aria-pressed', 'true');
  await expect(look.getByRole('checkbox', { name: 'Ribbons', exact: true })).toBeChecked();
  await expect(look.getByRole('combobox', { name: 'Ribbon start', exact: true })).toHaveValue('line');
  await expect(look.getByText('Line follows the gas inlet.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Palette for .+ · Density$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(ready).toContainText('Ready');
  await page.screenshot({ path: info.outputPath('gas-inlet-streamlines.png') });
});

test('Scalar and Signed presets follow the view subject in scenes beyond Droplets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  const overview = scene.getByRole('region', { name: 'Scene overview' });
  const setup = overview.getByRole('button', { name: 'Setup', exact: true });
  const activity = overview.getByRole('spinbutton', { name: 'Liveliness', exact: false });

  await picker.selectOption('contour-lab');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Contour lab');
  await pickSetup(setup, 'lively');
  await expect(setup).toHaveAttribute('value', 'lively');
  await expect(activity).toHaveValue('0.80');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', '');
  await expect(activity).toHaveCount(0);

  await picker.selectOption('dipole');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Dipole');
  await expect(overview.getByRole('button', { name: 'Potential', exact: true })).toBeVisible();
  await expect(overview.getByRole('button', { name: 'Field lines', exact: true })).toBeVisible();
  await expect(setup).toHaveCount(0);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await look.getByRole('combobox', { name: 'Show', exact: true }).click();
  await page
    .getByRole('listbox', { name: 'Show', exact: true })
    .getByRole('option', { name: 'Positive pole', exact: true })
    .click();
  await expect(showPreset(look, 'Potential')).toBeVisible();
});

test('Compare presets use live views, reuse two selected views and open in Grid', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  const ready = page.getByLabel('Diagnostics', { exact: true });
  await expect(ready).toContainText('Ready', { timeout: 15_000 });
  const compare = page.getByRole('button', { name: 'Compare views', exact: true });
  const menu = page.getByRole('dialog', { name: 'Compare views', exact: true });
  const grid = page.getByRole('button', { name: 'Grid', exact: true });
  const wipe = page.getByRole('button', { name: 'Wipe', exact: true });
  const a = page.getByRole('button', { name: 'Select view A', exact: true });
  const b = page.getByRole('button', { name: 'Select view B', exact: true });
  const editViews = page.getByRole('group', { name: 'Edit views', exact: true });
  const selectView = (letter) => editViews.getByRole('button', { name: letter, exact: true }).click();

  const addView = page.getByRole('button', { name: 'Add view', exact: true });
  await expect(addView).toBeVisible();
  await expect(compare).toBeVisible();
  const addBox = await addView.boundingBox();
  const compareBox = await compare.boundingBox();
  expect(compareBox.y).toBeCloseTo(addBox.y);
  expect(compareBox.x - (addBox.x + addBox.width)).toBeCloseTo(4, 0);

  await compare.click();
  const scalar = menu.getByRole('button', { name: /^Glow lines vs Sample study/ });
  await expect(scalar).toBeFocused();
  await scalar.press('Enter');
  await expect(menu).toBeHidden();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect(b).toBeVisible();
  await expect(page.getByRole('button', { name: 'Collapse scene overview', exact: true })).toBeVisible();
  await a.click();
  await expect(b).toHaveAttribute('aria-pressed', 'false');
  await b.click({ modifiers: ['Shift'] });
  await wipe.click();
  await expect(page.getByRole('slider', { name: 'Wipe divider' })).toBeVisible();
  await compare.click();
  await scalar.click();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Select view C', exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  await picker.selectOption('grid-fluid-cylinder');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Flow past a cylinder');
  await compare.click();
  await expect(menu.getByRole('button', { name: /^Speed vs Pressure/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await picker.selectOption('grid-double-slit');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Double slit in a wall');
  await compare.click();
  await menu.getByRole('button', { name: /^Exact vs grid/ }).click();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect(wipe).toBeEnabled();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const subject = look.getByRole('combobox', { name: 'Show', exact: true });
  await selectView('A');
  await expect(showPreset(look, 'Waves')).toHaveAttribute('aria-pressed', 'true');
  await expect(subject).toContainText('Emitters · signed amplitude');
  await selectView('B');
  await expect(showPreset(look, 'Waves')).toHaveAttribute('aria-pressed', 'true');
  await expect(subject.getByText('Wave grid · Wave', { exact: true })).toBeVisible();
  await subject.click();
  await page
    .getByRole('listbox', { name: 'Show', exact: true })
    .getByRole('option', { name: 'Wave grid · Mean-square strength', exact: true })
    .click();
  await expect(subject).toContainText('Wave grid · Mean-square strength');
  await compare.click();
  await menu.getByRole('button', { name: /^Waves vs Signal strength/ }).click();
  await expect(wipe).toBeDisabled();
  await selectView('A');
  await expect(subject).toContainText('Emitters · signed amplitude');
  await selectView('B');
  await expect(subject).toContainText('Wave grid · Mean-square strength');
  await selectView('C');
  await expect(showPreset(look, 'Signal strength')).toHaveAttribute('aria-pressed', 'true');
  await expect(ready).toContainText('Ready');
});

test('Flow Show presets use the active solver outputs', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  await picker.selectOption('grid-lbm-wind-tunnel');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Wind tunnel');
  const shows = scene.getByRole('group', { name: 'Show presets', exact: true });
  const pressure = shows.getByRole('button', { name: 'Pressure', exact: true });
  const speed = shows.getByRole('button', { name: 'Speed', exact: true });
  await pressure.click();
  await expect(pressure).toHaveAttribute('aria-pressed', 'true');
  const pressureScale = page.getByRole('button', { name: /^Palette for .+ · Pressure$/ });
  await expect(pressureScale).toBeVisible();
  await speed.click();
  await expect(speed).toHaveAttribute('aria-pressed', 'true');
  await expect(pressureScale).toHaveCount(0);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await expect(showPreset(look, 'Speed')).toHaveAttribute('aria-pressed', 'true');
  await showPreset(look, 'Arrows').click();
  await look.getByRole('checkbox', { name: 'Arrows', exact: true }).uncheck();
  const edited = look.getByText('Arrows · edited', { exact: true });
  await expect(edited).toHaveAttribute('title', /Arrows/);
  await look.getByRole('button', { name: 'Reset Arrows preset' }).click();
  await expect(showPreset(look, 'Arrows')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await showPreset(look, 'Speed').click();
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await expect(shows.getByRole('button', { name: 'Arrows', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await picker.selectOption('grid-fluid-cylinder');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Flow past a cylinder');
  await expect(pressure).toHaveCount(0);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await expect(showPreset(look, 'Speed')).toHaveAttribute('aria-pressed', 'true');
  await expect(showPreset(look, 'Pressure')).toHaveCount(0);
  await expect(look.getByRole('checkbox', { name: 'Contours', exact: true })).not.toBeChecked();
});

test('Flow Setup applies grid parameters and replays the preset and dials through history', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: browserName === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  await picker.selectOption('grid-lbm-wind-tunnel');
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  const inflow = scene.getByRole('spinbutton', { name: 'Flow speed', exact: true });
  const thickness = scene.getByRole('spinbutton', { name: 'Thickness', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await expectUnavailableSetup(setup, 'flows/creeping');
  await expect(scene.getByText(/Lower Inflow speed to reach this Reynolds number/)).toBeVisible();
  await expect(scene.getByText(/Grid · Inflow speed · Re/)).toBeVisible();
  await pickSetup(setup, 'flows/vortex-street');
  await expect(setup).toHaveAttribute('value', 'flows/vortex-street');
  await expect.poll(async () => Number(await thickness.inputValue())).toBeCloseTo((0.625 * 0.2) / 140, 6);
  await undo.click();
  await expect(setup).toHaveAttribute('value', '');
  await expect.poll(async () => Number(await thickness.inputValue())).toBeCloseTo((0.625 * 0.2) / 1000, 6);
  await redo.click();
  await expect(setup).toHaveAttribute('value', 'flows/vortex-street');
  await inflow.fill('0.5');
  await inflow.press('Enter');
  await expect(setup).toContainText('Vortex street · edited');
  await scene.getByRole('button', { name: 'Reset Vortex street setup' }).click();
  await expect(setup).toHaveAttribute('value', 'flows/vortex-street');
  await expect.poll(async () => Number(await thickness.inputValue())).toBeCloseTo((0.5 * 0.2) / 140, 6);

  await picker.selectOption('grid-fluid-cylinder');
  await pickSetup(setup, 'flows/plume');
  await expect(setup).toHaveAttribute('value', 'flows/plume');
  await expect.poll(() => inflow.evaluate((input) => input.valueAsNumber)).toBe(0);
  await expect(thickness).toHaveCount(0);
});

test('Look lists applicable layers and preserves explicit bindings across views', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  await tab('Look');
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const contours = look.getByRole('region', { name: 'Contours layer', exact: true });
  const presetBlock = look.getByRole('region', { name: 'Preset', exact: true });
  const subjectBlock = look.getByRole('region', { name: 'Subject', exact: true });
  const keep = presetBlock.getByRole('checkbox', { name: 'Keep current look', exact: true });
  await expect(subjectBlock.getByRole('combobox', { name: 'Show', exact: true })).toBeVisible();
  await presetBlock.locator('summary').first().click();
  await expect(keep).toBeHidden();
  await expect(subjectBlock.getByRole('combobox', { name: 'Show', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Find settings', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search settings', exact: true }).fill('Keep current look');
  await page.getByRole('button', { name: /^Keep current look/ }).click();
  await expect(keep).toBeFocused();
  await expect(contours.locator('.explorer-layer-quantity .mc-chip')).toHaveText('Quantity ▾');
  await expect(contours).toBeVisible();
  await expect(look.getByRole('region', { name: 'Trails layer', exact: true })).toBeVisible();

  await tab('Scene');
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('orbital-superposition');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute(
    'title',
    'Moving orbital superposition',
  );
  await tab('Look');
  const show = look.getByRole('combobox', { name: 'Show', exact: true });
  const choose = async (name) => {
    await show.click();
    await page
      .getByRole('listbox', { name: 'Show', exact: true })
      .getByRole('option', { name, exact: true })
      .click();
  };
  await choose('Moving 1s + 2p orbital superposition · phase');
  await expect(contours).toHaveCount(0);
  await expect(look.getByRole('region', { name: 'Field layer', exact: true })).toBeVisible();
  await expect(look.getByRole('region', { name: 'Ribbons layer', exact: true })).toHaveCount(0);
  const unavailable = look.getByRole('region', { name: 'Unavailable Look layers', exact: true });
  const disclosure = unavailable.getByText(/^Not for this simulation/);
  await expect(unavailable.getByText(/^Contours ·/)).toBeHidden();
  await page.getByRole('button', { name: 'Hide panel' }).click();
  const strip = page.getByRole('group', { name: 'Look layers', exact: true });
  await expect(strip.getByRole('button', { name: 'Field', exact: true })).toBeVisible();
  await expect(strip.getByRole('button', { name: 'Contours', exact: true })).toHaveCount(0);

  await tab('Look');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  const chips = page.getByRole('group', { name: 'Edit views', exact: true });
  const a = chips.getByRole('button', { name: 'A', exact: true });
  const b = chips.getByRole('button', { name: 'B', exact: true });
  await b.click();
  await choose('Orbital probability density');
  await a.click({ modifiers: ['Shift'] });
  await expect(contours.getByText(/^View A ·/)).toBeVisible();
  const contoursSwitch = contours.getByRole('checkbox', { name: 'Contours', exact: true });
  await contoursSwitch.check();
  await expect(contoursSwitch).toBeChecked();
  await a.click();
  await expect(contours).toHaveCount(0);
  await disclosure.click();
  await expect(unavailable.getByText(/^Contours ·/)).toBeVisible();
  await unavailable
    .getByRole('combobox', { name: 'Contours quantity', exact: true })
    .selectOption({ label: 'Orbital probability density' });
  const quantity = contours.getByRole('combobox', { name: 'Contours quantity', exact: true });
  await expect(quantity.locator('option:checked')).toHaveText('Orbital probability density');
  await expect(contours.locator('.explorer-layer-quantity .mc-chip')).toHaveText(
    'Orbital probability density ▾',
  );
  await contours.getByRole('checkbox', { name: 'Contour', exact: true }).check();
  await expect(show).toContainText('· phase');
  await page.getByRole('button', { name: 'Hide panel' }).click();
  await expect(strip.getByRole('button', { name: 'Contours', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('look-applicable-and-bound.png') });

  await tab('Scene');
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('grid-lbm-wind-tunnel');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Wind tunnel');
  await tab('Look');
  await a.click();
  await showPreset(look, 'Speed').click();
  await expect(contours).toBeVisible();
  await choose('Body');
  await expect(contours).toHaveCount(0);
  if (!(await unavailable.getByText(/The subject has no Pressure output/i).isVisible())) {
    await disclosure.click();
  }
  await expect(unavailable.getByText(/The subject has no Pressure output/i)).toBeVisible();
  await unavailable.getByRole('button', { name: 'Use the view’s reading for Contours' }).click();
  await expect(contours).toBeVisible();
  await expect(contours.getByRole('checkbox', { name: 'Level contours', exact: true })).toBeChecked();
});

test('the Wind Tunnel shows accepted wing coefficients normalized by its reference length', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('grid-lbm-wind-tunnel');
  const readout = page.locator('[data-wing-coefficients]');
  const parse = (text) =>
    text
      .match(
        /^Wing Cd (-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?) · Cl (-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?) · L (-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/iu,
      )
      ?.slice(1)
      .map(Number);
  await expect.poll(() => readout.textContent(), { timeout: 30_000 }).toMatch(/ · L 0\.200$/u);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const coefficients = async () => {
    return parse(await readout.textContent());
  };
  let previous,
    stableReads = 0;
  await expect
    .poll(
      async () => {
        const current = await coefficients();
        stableReads =
          current && current.every((value, index) => value === previous?.[index]) ? stableReads + 1 : 0;
        previous = current;
        return stableReads >= 2;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  const initial = await coefficients();
  expect(initial).not.toBeNull();

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Lattice Boltzmann grid', exact: true }).click();
  const physics = page.getByRole('region', { name: 'Physics', exact: true });
  await physics.getByText('More settings · 1', { exact: true }).click();
  const length = physics.getByRole('spinbutton', { name: 'Reynolds length', exact: true });
  await length.fill('0.4');
  await length.press('Enter');
  await expect
    .poll(
      async () => {
        const text = await readout.textContent();
        const changed = parse(text);
        return changed && changed[2] === 0.4
          ? Math.max(
              ...changed
                .slice(0, 2)
                .map(
                  (value, index) =>
                    Math.abs(value - initial[index] / 2) / Math.max(1, Math.abs(initial[index])),
                ),
            )
          : Infinity;
      },
      { timeout: 15_000 },
    )
    .toBeLessThan(0.003);

  const frame = await openLookBlock(page, 'Frame');
  await frame.getByRole('combobox', { name: 'Objects', exact: true }).selectOption('off');
  await expect(readout).toBeVisible();
  await expect(readout).toHaveAccessibleName('Wind Tunnel wing coefficients');
  const readoutBounds = await readout.boundingBox();
  expect(readoutBounds?.width).toBeGreaterThan(140);
  expect(readoutBounds?.height).toBeGreaterThan(18);
  await page.screenshot({ path: info.outputPath('wind-tunnel-wing-coefficients.png') });

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Wing', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const moveGrip = page
    .getByLabel('Field canvas A', { exact: true })
    .locator('.spatial-edit-overlay [data-targets~="wing"] [data-handle-grip="move"]');
  const grip = await moveGrip.boundingBox();
  expect(grip).not.toBeNull();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 24, grip.y + grip.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => readout.textContent()).toContain('unavailable');
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect.poll(async () => (await coefficients())?.slice(0, 2).every(Number.isFinite)).toBe(true);

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: 'Scene', exact: true }).click();
  const mirrorLines = page.getByRole('combobox', { name: 'Mirror lines', exact: true });
  await mirrorLines.selectOption('1');
  await expect.poll(() => readout.textContent()).toContain('unavailable');
  await mirrorLines.selectOption('0');
  await expect.poll(() => readout.textContent()).toContain('unavailable');
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect.poll(async () => (await coefficients())?.slice(0, 2).every(Number.isFinite)).toBe(true);

  await page.getByRole('button', { name: 'Restart time', exact: true }).click();
  await expect.poll(() => readout.textContent()).toContain('unavailable');
  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect.poll(async () => (await coefficients())?.slice(0, 2).every(Number.isFinite)).toBe(true);

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const sceneAfterSwitch = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  const scenePicker = sceneAfterSwitch.getByRole('combobox', { name: 'Scene', exact: true });
  if (!(await scenePicker.isVisible())) {
    await sceneAfterSwitch.getByText('More settings · 5', { exact: true }).click();
  }
  await scenePicker.selectOption('grid-lbm-karman');
  await expect(readout).toHaveCount(0);
  await scenePicker.selectOption('grid-lbm-wind-tunnel');
  await expect.poll(async () => (await coefficients())?.slice(0, 2).every(Number.isFinite)).toBe(true);
});

test('Objects Setup changes an inspected grid while view A displays another object', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const tab = (name) => page.getByRole('tab', { name, exact: true }).click();
  await tab('Scene');
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('grid-lbm-wind-tunnel');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Wind tunnel');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  await tab('Look');
  const show = page.getByRole('tabpanel', { name: 'Look', exact: true }).getByRole('combobox', {
    name: 'Show',
    exact: true,
  });
  const body = 'Body';
  await show.click();
  await page
    .getByRole('listbox', { name: 'Show', exact: true })
    .getByRole('option', { name: body, exact: true })
    .click();
  await expect(show).toContainText(body);

  await tab('Objects');
  const tree = page.getByRole('tree', { name: 'Scene objects', exact: true });
  const grid = tree.getByRole('treeitem', { name: 'Lattice Boltzmann grid', exact: true });
  await grid.press('Enter');
  await expect(grid).toHaveAttribute('aria-selected', 'true');
  const inspector = page.getByRole('group', { name: 'Object inspector', exact: true });
  const setup = inspector.getByRole('button', { name: 'Setup', exact: true });
  const viscosity = inspector.getByRole('spinbutton', { name: 'Viscosity', exact: true });
  await expectUnavailableSetup(setup, 'flows/creeping');
  await expect(inspector.getByText(/Lower Inflow speed to reach this Reynolds number/)).toBeVisible();
  const originalViscosity = await viscosity.inputValue();
  await pickSetup(setup, 'flows/vortex-street');
  await expect(setup).toHaveAttribute('value', 'flows/vortex-street');
  await expect.poll(async () => Number(await viscosity.inputValue())).toBeCloseTo((0.625 * 0.2) / 140, 6);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', '');
  await expect(viscosity).toHaveValue(originalViscosity);
  await page.screenshot({ path: info.outputPath('objects-setup-independent-view.png') });

  await tab('Look');
  await expect(show).toContainText(body);
});

test('Objects Setup selects the emitter role on a Wave grid with multiple emitters', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('grid-double-slit');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Double slit in a wall');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const grid = page.getByRole('treeitem', { name: 'Wave grid', exact: true });
  await grid.press('Enter');
  await expect(grid).toHaveAttribute('aria-selected', 'true');
  const inspector = page.getByRole('group', { name: 'Object inspector', exact: true });
  const setup = inspector.getByRole('button', { name: 'Setup', exact: true });
  await expectUnavailableSetup(setup, 'waves/wifi-24');
  await expect(inspector.getByText(/Select one of this grid’s enabled emitters/).first()).toBeVisible();
  await inspector
    .getByRole('combobox', { name: 'Setup emitter', exact: true })
    .selectOption({ label: 'Element 1' });
  await pickSetup(setup, 'waves/wifi-24');
  await expect(setup).toHaveAttribute('value', 'waves/wifi-24');
  await expect(inspector.getByText(/ · Element 1$/)).toBeVisible();
  await expect(grid).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', '');
});

test('Water and Heat Show presets wire the renderer to their authored quantities', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  await picker.selectOption('water-island');
  const shows = scene.getByRole('group', { name: 'Show presets', exact: true });
  const sea = shows.getByRole('button', { name: 'Sea', exact: true });
  await sea.click();
  await expect(sea).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const contour = look.getByRole('region', { name: 'Contours layer', exact: true });
  await expect(contour.getByText('The wet shoreline follows the Depth mask.')).toBeVisible();
  await expect(contour.getByRole('checkbox', { name: 'Level contours', exact: true })).not.toBeChecked();
  await showPreset(look, 'Depth chart').click();
  await expect(page.getByRole('button', { name: /^Palette for .+ · Depth$/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await picker.selectOption('grid-heat-insulator');
  const isotherms = shows.getByRole('button', { name: 'Isotherms', exact: true });
  await isotherms.click();
  await expect(isotherms).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await expect(contour.getByRole('checkbox', { name: 'Level contours', exact: true })).toBeChecked();
});

test('grid Setup applies live parameters and local restarts through the shared Overview', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const open = async (id) => {
    await picker.selectOption(id);
    await expect(setup).toBeEnabled();
  };
  await open('water-beach');
  const tide = (await setupChoices(setup)).locator('button[value="water/high-tide"]');
  await expect(tide).toContainText('Restarts grid');
  const initialSea = await scene.getByRole('spinbutton', { name: 'Sea level', exact: true }).inputValue();
  await tide.hover();
  await expect(scene.getByRole('spinbutton', { name: 'Sea level', exact: true })).toHaveValue(initialSea);
  await tide.press('Escape');
  await expect(setup).toBeFocused();
  await expect(setup).toHaveAttribute('aria-expanded', 'false');
  await pickSetup(setup, 'water/high-tide');
  await expect(setup).toHaveAttribute('value', 'water/high-tide');
  await undo.click();
  await expect(setup).not.toHaveAttribute('value', 'water/high-tide');
  await redo.click();
  await expect(setup).toHaveAttribute('value', 'water/high-tide');
  await expect(scene.getByRole('slider', { name: 'Seabed steepness slider' })).toBeEnabled();
  const sea = scene.getByRole('spinbutton', { name: 'Sea level', exact: true });
  const seaSlider = scene.getByRole('slider', { name: 'Sea level slider', exact: true });
  const prior = await sea.inputValue();
  await seaSlider.focus();
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await expect(sea).toHaveValue(prior);
  await page.keyboard.up('ArrowRight');
  await expect(sea).not.toHaveValue(prior);
  await setup.focus();
  await undo.click();
  await expect(sea).toHaveValue(prior);

  await open('grid-heat-insulator');
  await pickSetup(setup, 'heat/wood');
  await expect(setup).toHaveAttribute('value', 'heat/wood');
  const spread = scene.getByRole('spinbutton', { name: 'Spread speed', exact: true });
  await spread.focus();
  expect(Number(await spread.inputValue())).toBe(0.0003);
  await expectUnavailableSetup(setup, 'heat/insulated');

  await open('grid-gray-scott-coral');
  await pickSetup(setup, 'patterns/gs-maze');
  await expect(setup).toHaveAttribute('value', 'patterns/gs-maze');
  await expect(scene.getByRole('img', { name: /Gray–Scott setup map/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('gray-scott-setup.png') });

  await open('grid-gas-box');
  await pickSetup(setup, 'gas/dilute');
  await expect(setup).toHaveAttribute('value', 'gas/dilute');
  await expect(scene.getByRole('spinbutton', { name: 'Particles', exact: true })).toHaveValue('5000');

  await open('grid-gas-dynamics-sod');
  await expectUnavailableSetup(setup, 'gas-dynamics/subsonic');
  await pickSetup(setup, 'gas-dynamics/shock-tube');
  await expect(setup).toHaveAttribute('value', 'gas-dynamics/shock-tube');

  await open('grid-elastic-earthquake');
  await pickSetup(setup, 'elastic/soil');
  await expect(setup).toHaveAttribute('value', 'elastic/soil');
  await pickSetup(setup, 'elastic/fault');
  await expect(setup).toHaveAttribute('value', 'elastic/fault');

  await open('spin-kt');
  await pickSetup(setup, 'spins/cold');
  await expect(setup).toHaveAttribute('value', 'spins/cold');
  await pickSetup(setup, 'spins/quench');
  await expect(setup).toHaveAttribute('value', 'spins/quench');
  await undo.click();
  await expect(setup).toHaveAttribute('value', 'spins/cold');
  await redo.click();
  await expect(setup).toHaveAttribute('value', 'spins/quench');
});

test('Orbital Setup applies single terms and coherent pair signs through the same Overview', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  await picker.selectOption('orbital-signed');
  await pickSetup(setup, 'complex/2p');
  await expect(setup).toHaveAttribute('value', 'complex/2p');
  const tilt = scene.getByRole('spinbutton', { name: 'Tilt', exact: true });
  await expect.poll(async () => Number((await tilt.inputValue()).replace(',', '.'))).toBeCloseTo(90);
  await tilt.fill('60');
  await tilt.press('Enter');
  await setup.focus();
  await expect.poll(async () => Number((await tilt.inputValue()).replace(',', '.'))).toBeCloseTo(60);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => Number((await tilt.inputValue()).replace(',', '.'))).toBeCloseTo(90);

  await picker.selectOption('orbital-bonding');
  await pickSetup(setup, 'complex/antibonding');
  await expect(setup).toHaveAttribute('value', 'complex/antibonding');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(setup).not.toHaveAttribute('value', 'complex/antibonding');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', 'complex/antibonding');
  await expect(scene.getByRole('slider', { name: 'Brightness slider', exact: true })).toBeEnabled();
});

test('Quantum Setup resolves barrier momentum, restarts locally and restores Free flight through history', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  await picker.selectOption('quantum-tunnel');
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  await pickSetup(setup, 'quantum/reflection');
  await expect(setup).toHaveAttribute('value', 'quantum/reflection');
  const momentum = scene.getByRole('spinbutton', { name: 'Momentum', exact: true });
  await momentum.focus();
  expect(Number(await momentum.inputValue())).toBeCloseTo(Math.sqrt((2 * 0.3 * 16.25) / 0.0025));
  await setup.focus();
  await pickSetup(setup, 'quantum/free');
  await expect(setup).toHaveAttribute('value', 'quantum/free');
  const strength = scene.getByRole('spinbutton', { name: 'Barrier strength', exact: true });
  await strength.focus();
  expect(Number(await strength.inputValue())).toBe(0);
  await setup.focus();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', 'quantum/reflection');
  await strength.focus();
  expect(Number(await strength.inputValue())).toBe(1);
  await setup.focus();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', 'quantum/free');
  await picker.selectOption('quantum-double-slit');
  await expect(scene.getByText(/(?:Tunnelling|Reflection|Free flight) · Needs/)).toHaveCount(0, {
    timeout: 2_000,
  });
  await expect(scene.getByText(/Barrier strength needs/)).toHaveCount(0);
  await expect(momentum).toBeEnabled();
  await expect(scene.getByRole('spinbutton', { name: 'Packet width', exact: true })).toBeEnabled();
  await expectUnavailableSetup(setup, 'quantum/tunnelling');
  await pickSetup(setup, 'quantum/one-at-a-time');
  await expect(setup).toHaveAttribute('value', 'quantum/one-at-a-time');
});

test('Wave Setup switches units and the bound emitter together, and offers a resolution fix', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('wifi-router');
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const radio = scene.getByRole('spinbutton', { name: 'Frequency (GHz)', exact: true });
  await pickSetup(setup, 'waves/wifi-24');
  await expect(setup).toHaveAttribute('value', 'waves/wifi-24');
  await radio.focus();
  expect(Number(await radio.inputValue())).toBeCloseTo(2.4);
  await pickSetup(setup, 'waves/sound-1k');
  await expect(setup).toHaveAttribute('value', 'waves/sound-1k');
  const sound = scene.getByRole('spinbutton', { name: 'Frequency (Hz)', exact: true });
  await sound.focus();
  expect(Number(await sound.inputValue())).toBeCloseTo(1000);
  await undo.click();
  await expect(setup).toHaveAttribute('value', 'waves/wifi-24');
  await expect(radio).toBeVisible();
  await redo.click();
  await expect(setup).toHaveAttribute('value', 'waves/sound-1k');
  await pickSetup(setup, 'waves/scaled');
  await expect(setup).toHaveAttribute('value', 'waves/scaled');
  const scaled = scene.getByRole('spinbutton', { name: 'Frequency (scene Hz)', exact: true });
  await scaled.focus();
  expect(Number(await scaled.inputValue())).toBeCloseTo(1000 / 1372);
  await scaled.fill('22');
  await scaled.press('Enter');
  const raise = scene.getByRole('button', { name: 'Raise Size to 528', exact: true });
  await expect(raise).toBeVisible();
  await raise.click();
  await expect(raise).toHaveCount(0);
  await expect(setup).toHaveAttribute('value', 'waves/scaled');
});

test('Poisson Setup changes the existing conductor and restores its accepted voltage', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('grid-poisson-capacitor');
  const setup = scene.getByRole('button', { name: 'Setup', exact: true });
  await pickSetup(setup, 'poisson/minus');
  await expect(setup).toHaveAttribute('value', 'poisson/minus');
  const voltage = scene.getByRole('spinbutton', { name: 'Conductor voltage', exact: true });
  await voltage.focus();
  expect(Number(await voltage.inputValue())).toBe(-1);
  await expectUnavailableSetup(setup, 'poisson/contrast');
  await setup.focus();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', '');
  await expect.poll(async () => Number(await voltage.inputValue())).toBe(1);
  await setup.focus();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(setup).toHaveAttribute('value', 'poisson/minus');
});

test('Wave and Gravity Show presets select real outputs and frame layers', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  const shows = scene.getByRole('group', { name: 'Show presets', exact: true });
  const crests = shows.getByRole('button', { name: 'Crests', exact: true });
  await picker.selectOption('ripple-interference');
  await crests.click();
  await expect(crests).toHaveAttribute('aria-pressed', 'true');
  await picker.selectOption('grid-double-slit');
  await expect(page.locator('.explorer-title-scene')).toHaveAttribute('title', 'Double slit in a wall');
  await crests.click();
  await expect(crests).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const contours = look.getByRole('region', { name: 'Contours layer', exact: true });
  await expect(contours.getByText('The line where the field equals 0.')).toBeVisible();
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await picker.selectOption('gravity-solar-system');
  const well = shows.getByRole('button', { name: 'Potential well', exact: true });
  await well.click();
  await expect(well).toHaveAttribute('aria-pressed', 'true');
  const orbits = shows.getByRole('button', { name: 'Orbits only', exact: true });
  await orbits.click();
  await expect(orbits).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await expect(look.getByRole('checkbox', { name: 'Field', exact: true })).not.toBeChecked();
  await expect(look.getByRole('checkbox', { name: 'Trails', exact: true })).toBeChecked();
});

test('Show presets respect solver variants and native secondary outputs', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  const shows = scene.getByRole('group', { name: 'Show presets', exact: true });
  const show = (name) => shows.getByRole('button', { name, exact: true });

  await picker.selectOption('spin-curie');
  await show('Domain walls').click();
  await expect(show('Domain walls')).toHaveAttribute('aria-pressed', 'true');
  await expect(show('Vortices')).toHaveCount(0);
  await picker.selectOption('spin-kt');
  await show('Vortices').click();
  await expect(show('Vortices')).toHaveAttribute('aria-pressed', 'true');
  await expect(show('Domain walls')).toHaveCount(0);

  await picker.selectOption('quantum-scars');
  await show('Average density').click();
  await expect(show('Average density')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^Palette for .+ · Average density$/ })).toBeVisible();

  await picker.selectOption('grid-gas-dynamics-sod');
  await show('Mach').click();
  await expect(show('Mach')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const contours = page.getByRole('region', { name: 'Contours layer', exact: true });
  await expect(contours.getByText('The line where the field equals 1.')).toBeVisible();

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  await picker.selectOption('grid-elastic-earth');
  await show('P waves').click();
  await expect(show('P waves')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^Palette for .+ · Divergence \(P\)$/ })).toBeVisible();
  await picker.selectOption('field-lines');
  await show('Field lines').click();
  await expect(show('Field lines')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await expect(look.getByRole('checkbox', { name: 'Ribbons', exact: true })).toBeChecked();
});

test('selected global Looks can be applied and rendered in the desktop picker', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('falling-wells');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await look.getByText('Other presets', { exact: true }).click();
  const picker = look.getByRole('combobox', { name: 'Global Look presets', exact: true });
  const listbox = page.getByRole('listbox', { name: 'Global Look presets', exact: true });
  const canvas = page.locator('.explorer-field-canvas');
  let previous = await canvas.screenshot({ path: info.outputPath('look-before.png') });
  for (const name of [
    'Shape halos',
    'Blueprint',
    'Coverage heat',
    'Cool glass',
    'Field lines',
    'Contour flow',
    'Falling orbits',
  ]) {
    await picker.click();
    await listbox.getByRole('option', { name, exact: true }).click();
    await expect(look.locator('.explorer-preset-summary')).toHaveText(name);
    if (['Field lines', 'Contour flow', 'Falling orbits'].includes(name)) {
      await page.getByRole('button', { name: 'Restart time', exact: true }).click();
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await expect(page.getByText(/^t (?:[3-9]|\d{2,})\.\d+ s$/u)).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
    }
    const slug = name.toLowerCase().replaceAll(' ', '-');
    await expect
      .poll(async () => !(await canvas.screenshot()).equals(previous), { timeout: 10_000 })
      .toBe(true);
    previous = await canvas.screenshot({ path: info.outputPath(`look-${slug}.png`) });
  }
});

test('first visit opens the Droplets scene card and remembers its fold', async ({ page }, info) => {
  const width = info.project.name === 'chromium' ? 1180 : 1440;
  await page.setViewportSize({ width, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const shell = page.locator('main.main-explorer');
  const card = page.locator('.explorer-stage-overview');
  await expect(shell).toHaveAttribute('data-drawer', 'collapsed');
  const title = await page.locator('.explorer-title').boundingBox();
  const body = await card.boundingBox();
  const tools = await page.locator('.explorer-top-row .mc-strip-bar').boundingBox();
  expect(body.x).toBeCloseTo(title.x);
  expect(body.width).toBeCloseTo(312);
  expect(body.y).toBeCloseTo(title.y + title.height - 1);
  expect(tools.x).toBeGreaterThan(body.x + body.width);
  await expect(card.getByText('Scalar fields presets · View A', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Glow lines', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(card.getByRole('button', { name: 'Setup', exact: true })).toHaveAttribute('value', 'calm');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect
    .poll(async () => {
      const shot = await page.screenshot({ clip: { x: width - 110, y: 430, width: 1, height: 1 } });
      return page.evaluate(async (data) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(1, 1);
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0, 1, 1);
        bitmap.close();
        const rgb = context.getImageData(0, 0, 1, 1).data.slice(0, 3);
        return (
          rgb.every((channel) => channel >= 170 && channel <= 200) &&
          Math.max(...rgb) - Math.min(...rgb) <= 14
        );
      }, shot.toString('base64'));
    })
    .toBe(true);
  await page.screenshot({ path: info.outputPath(`droplets-first-visit-${width}.png`) });
  await card.getByRole('button', { name: 'All settings' }).click();
  await expect(shell).toHaveAttribute('data-drawer', 'open');
  await expect(card).toHaveCount(0);
  await expect
    .poll(() =>
      page.getByRole('tablist', { name: 'Panel sections' }).evaluate((tabs) => {
        const header = tabs.parentElement;
        const tabButtons = [...tabs.children];
        const actions = header.querySelectorAll(
          '.explorer-find > button, .explorer-zen-entry, .explorer-collapse',
        );
        const boxes = [...tabButtons, ...actions].map((button) => button.getBoundingClientRect());
        return (
          boxes.at(-1).right <= header.getBoundingClientRect().right + 1 &&
          boxes.every((box, index) => index === 0 || boxes[index - 1].right <= box.left + 1) &&
          tabButtons.every((tab) => {
            const button = tab.getBoundingClientRect();
            const label = tab.querySelector('.explorer-tab-name').getBoundingClientRect();
            return button.left <= label.left && label.right <= button.right;
          })
        );
      }),
    )
    .toBe(true);
  const scenePanel = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  const browse = scenePanel.getByRole('button', { name: 'Browse scenes…', exact: true });
  await expect(browse).toBeFocused();
  await expect(scenePanel.getByRole('button', { name: 'Setup', exact: true })).toHaveAttribute(
    'value',
    'calm',
  );
  const sceneDetails = scenePanel.getByText('More settings · 5', { exact: true });
  await expect(scenePanel.getByRole('spinbutton', { name: 'Scene seed' })).toBeHidden();
  await sceneDetails.click();
  await expect(scenePanel.getByRole('spinbutton', { name: 'Scene seed' })).toBeVisible();
  await sceneDetails.click();
  const drawerStill = scenePanel.locator('.explorer-overview-heading img');
  await expect(drawerStill).toHaveAttribute('src', /^data:image\/png/, { timeout: 12_000 });
  const sharedStill = await drawerStill.getAttribute('src');
  await browse.click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await expect(browser.getByRole('complementary', { name: 'Selected scene' }).locator('img')).toHaveAttribute(
    'src',
    sharedStill,
  );
  await page.keyboard.press('Escape');
  await expect(browser).toBeHidden();
  await page.getByRole('button', { name: 'Expand scene overview' }).click();
  await expect(card).toBeVisible();
  await expect(shell).toHaveAttribute('data-drawer', 'collapsed');
  await page.getByRole('button', { name: 'Collapse scene overview' }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Expand scene overview' })).toBeVisible();
});

test('Droplets Show presets preview the live field and commit on activation', async ({ page }, info) => {
  const width = info.project.name === 'chromium' ? 1180 : 1440;
  await page.setViewportSize({ width, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse scene overview' }).click();
  const sceneTab = page.getByRole('tab', { name: 'Scene', exact: true });
  await sceneTab.click();
  const shows = page.getByRole('group', { name: 'Show presets' });
  const glow = shows.getByRole('button', { name: 'Glow lines', exact: true });
  const heatmap = shows.getByRole('button', { name: 'Heatmap', exact: true });
  await heatmap.click();
  await expect(heatmap).toHaveAttribute('aria-pressed', 'true');
  const picture = () => page.screenshot({ clip: { x: 145, y: 160, width: 420, height: 510 } });
  const accepted = await picture();
  await glow.hover();
  await expect.poll(async () => (await picture()).equals(accepted), { timeout: 12_000 }).toBe(false);
  await expect(glow).toHaveAttribute('aria-pressed', 'false');
  await sceneTab.press('ArrowRight');
  await expect(shows).toBeHidden();
  await expect.poll(async () => (await picture()).equals(accepted)).toBe(true);
  await sceneTab.click();
  await glow.click();
  await expect(glow).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await picture()).equals(accepted)).toBe(false);
  await page.screenshot({ path: info.outputPath(`droplets-glow-${width}.png`) });
  await heatmap.hover();
  await expect.poll(async () => (await picture()).equals(accepted)).toBe(true);
  await glow.hover();
  await expect.poll(async () => (await picture()).equals(accepted)).toBe(false);
  await expect(glow).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const lookBaseline = await picture();
  const lookHeatmap = showPreset(look, 'Heatmap');
  await lookHeatmap.hover();
  await expect.poll(async () => (await picture()).equals(lookBaseline)).toBe(false);
  await expect(lookHeatmap).toHaveAttribute('aria-pressed', 'false');
  const preset = look.getByRole('region', { name: 'Preset', exact: true }).locator('summary').first();
  await preset.press('Enter');
  await expect(lookHeatmap).toBeHidden();
  await expect(preset).toContainText('Glow lines');
  await expect.poll(async () => (await picture()).equals(lookBaseline)).toBe(true);
  await preset.press('Enter');
  await pickGlobalLook(look, 'Color heatmap');
  await sceneTab.click();
  await expect(sceneTab).toHaveAttribute('aria-selected', 'true');
  await expect(shows).toBeVisible();
  await expect(
    page.getByRole('tabpanel', { name: 'Scene', exact: true }).locator('.explorer-preset-summary'),
  ).toHaveText('Color heatmap');
  await expect(glow).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Glow lines · edited', { exact: true })).toHaveCount(0);
});

test('Your look restores each pane’s edited preset from either picker', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse scene overview' }).click();
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  const shows = scene.getByRole('group', { name: 'Show presets' });
  const show = (name) => shows.getByRole('button', { name, exact: true });
  const sceneRestore = shows.getByRole('button', { name: 'Your look', exact: true });
  const lookRestore = look.getByRole('button', { name: 'Your look', exact: true });
  const views = page.getByRole('group', { name: 'Edit views', exact: true });
  const selectView = (name) => views.getByRole('button', { name, exact: true }).click();

  await tab('Scene').click();
  await show('Glow lines').click();
  await expect(show('Glow lines')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await tab('Look').click();
  const brightness = look.getByRole('spinbutton', { name: 'Brightness', exact: true });
  if (!(await brightness.isVisible())) {
    await look.getByText('Effects', { exact: true }).click();
  }
  await brightness.fill('1.25');
  await brightness.press('Enter');
  await expect(look.getByText('Glow lines · edited', { exact: true })).toHaveAttribute(
    'title',
    'Brightness · value 1 → 1.25',
  );
  await brightness.fill('1');
  await brightness.press('Enter');
  await views.getByRole('button', { name: 'A', exact: true }).click({ modifiers: ['Shift'] });
  await expect(showPreset(look, 'Glow lines')).toHaveAttribute('aria-pressed', 'true');
  await expect(look.getByText('Mixed', { exact: true })).toHaveCount(0);
  await tab('Scene').click();
  await selectView('A');
  const levelsA = scene.getByRole('spinbutton', { name: 'Levels', exact: true });
  await levelsA.fill('5');
  await levelsA.press('Enter');
  await expect(levelsA).toHaveValue('5');
  await show('Heatmap').click();
  await expect(show('Heatmap')).toHaveAttribute('aria-pressed', 'true');
  await expect(sceneRestore).toBeVisible();

  await selectView('B');
  await tab('Look').click();
  await expect(lookRestore).toHaveCount(0);
  const contourB = look.getByRole('region', { name: 'Contours layer', exact: true });
  const more = contourB.locator('details.explorer-more-settings');
  await more.locator('summary').click();
  const levelsB = contourB.getByRole('spinbutton', { name: 'Contour levels', exact: true });
  const heatmapB = showPreset(look, 'Heatmap');
  await levelsB.fill('7');
  await levelsB.press('Enter');
  await expect(levelsB).toHaveValue('7');
  await heatmapB.click();
  await expect(lookRestore).toBeVisible();

  await tab('Scene').click();
  await sceneRestore.click();
  await expect(levelsA).toHaveValue('5');
  await expect(scene.getByText('Glow lines · edited', { exact: true })).toBeVisible();
  await expect(sceneRestore).toHaveCount(0);

  await tab('Look').click();
  await expect(heatmapB).toHaveAttribute('aria-pressed', 'true');
  await views.getByRole('button', { name: 'A', exact: true }).click({ modifiers: ['Shift'] });
  await expect(look.getByText('Mixed', { exact: true })).toHaveAttribute(
    'title',
    'View A · Glow lines · edited\nView B · Heatmap',
  );
  await selectView('B');
  await lookRestore.click();
  if ((await more.getAttribute('open')) === null) {
    await more.locator('summary').click();
  }
  await expect(levelsB).toHaveValue('7');
  await expect(look.getByText('Glow lines · edited', { exact: true })).toHaveAttribute(
    'title',
    /count 8 → 7/,
  );
  await expect(lookRestore).toHaveCount(0);

  await heatmapB.click();
  await expect(lookRestore).toBeVisible();
  await look.getByRole('checkbox', { name: 'Keep current look', exact: true }).check();
  await tab('Scene').click();
  await scene.getByText('More settings · 5', { exact: true }).click();
  await scene.getByRole('combobox', { name: 'Scene', exact: true }).selectOption('water-island');
  await expect(show('Sea')).toBeEnabled({ timeout: 15_000 });
  await selectView('B');
  await tab('Look').click();
  await expect(lookRestore).toHaveCount(0);
});

test('returning an implicit Look number to its default clears Edited and Mixed', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await pickGlobalLook(look, 'Field slope direction');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  const selection = page.getByRole('group', { name: 'Edit views', exact: true });
  const a = selection.getByRole('button', { name: 'A', exact: true });
  const b = selection.getByRole('button', { name: 'B', exact: true });
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  const arrows = look.getByRole('region', { name: 'Arrows layer', exact: true });
  const density = arrows.getByRole('spinbutton', { name: 'Arrow density', exact: true });
  if (!(await density.isVisible())) {
    await arrows.locator('summary').click();
  }
  const editDensity = async (value) => {
    await density.fill(value);
    await density.press('Enter');
    await expect(density).toHaveValue(value);
  };
  await expect(density).toHaveValue('3');
  await editDensity('4');
  await expect(look.getByText('Field slope direction · edited', { exact: true })).toBeVisible();
  await editDensity('3');
  await expect(look.getByText('Field slope direction · edited', { exact: true })).toHaveCount(0);
  await expect(density).not.toHaveAttribute('data-from-baseline', 'true');
  await a.click({ modifiers: ['Shift'] });
  await expect(selection.getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(look.getByText('Mixed', { exact: true })).toHaveCount(0);

  await b.click();
  await showPreset(look, 'Heatmap').click();
  await expect(showPreset(look, 'Heatmap')).toHaveAttribute('aria-pressed', 'true');
  await expect(look.getByRole('button', { name: 'Your look', exact: true })).toHaveCount(0);
});

test('one edited Look number restores each selected view’s own preset value', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await showPreset(look, 'Glow lines').click();
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await pickGlobalLook(look, 'Warm relief');
  const selection = page.getByRole('group', { name: 'Edit views', exact: true });
  const a = selection.getByRole('button', { name: 'A', exact: true });
  const b = selection.getByRole('button', { name: 'B', exact: true });

  const effects = look.getByRole('region', { name: 'Effects', exact: true });
  const brightness = look.getByRole('spinbutton', { name: 'Brightness', exact: true });
  if (!(await brightness.isVisible())) {
    await look.getByText('Effects', { exact: true }).click();
  }
  const bloomLine = look.getByRole('spinbutton', { name: 'Bloom line strength', exact: true });
  if (!(await bloomLine.isVisible())) {
    await effects.locator('details.explorer-more-settings > summary').click();
  }
  const hasNumber = (control, value) =>
    expect.poll(() => control.evaluate((input) => input.valueAsNumber)).toBe(value);
  const edit = async (control, value) => {
    await control.fill(value);
    await control.press('Enter');
    await hasNumber(control, Number(value));
  };
  await hasNumber(bloomLine, 1);
  await edit(bloomLine, '0.8');
  await expect(bloomLine).toHaveAttribute('data-from-baseline', 'true');
  await a.click();
  await hasNumber(bloomLine, 0.45);
  await edit(bloomLine, '1.5');
  await edit(brightness, '1.3');

  await b.click({ modifiers: ['Shift'] });
  await expect(bloomLine).toHaveAttribute('placeholder', 'Mixed');
  await bloomLine.dblclick();
  await expect(bloomLine).toHaveAttribute('placeholder', 'Mixed');
  await expect(bloomLine).not.toHaveAttribute('data-from-baseline', 'true');
  await a.click();
  await hasNumber(bloomLine, 0.45);
  await hasNumber(brightness, 1.3);
  await expect(look.getByText('Glow lines · edited', { exact: true })).toHaveAttribute(
    'title',
    'Brightness · value 1 → 1.3',
  );
  await look.getByRole('button', { name: 'Reset Brightness', exact: true }).click();
  await hasNumber(brightness, 1);
  await expect(showPreset(look, 'Glow lines')).toHaveAttribute('aria-pressed', 'true');
  await b.click();
  await hasNumber(bloomLine, 1);
  await expect(look.getByText('Warm relief', { exact: true }).first()).toBeVisible();
  await expect(look.getByText('Warm relief · edited', { exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const scene = page.getByRole('tabpanel', { name: 'Scene', exact: true });
  const picker = scene.getByRole('combobox', { name: 'Scene', exact: true });
  if (!(await picker.isVisible())) {
    await scene.getByText('More settings · 5', { exact: true }).click();
  }
  await picker.selectOption('grid-heat-insulator');
  await expect(showPreset(scene, 'Isotherms')).toBeEnabled({ timeout: 15_000 });
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await a.click();
  await expect(look.getByText('Scene recommended', { exact: true }).first()).toBeVisible();
  const sceneBrightness = await brightness.evaluate((input) => input.valueAsNumber);
  await edit(brightness, '1.7');
  await expect(brightness).toHaveAttribute('data-from-baseline', 'true');
  await brightness.dblclick();
  await hasNumber(brightness, sceneBrightness);
  await expect(look.getByText('Scene recommended · edited', { exact: true })).toHaveCount(0);
});

test('Droplets Setup and its dials edit the accepted scene and view', async ({ page }, info) => {
  await page.setViewportSize({ width: info.project.name === 'chromium' ? 1180 : 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse scene overview' }).click();
  await page.getByRole('tab', { name: 'Scene', exact: true }).click();
  const overview = page
    .getByRole('tabpanel', { name: 'Scene', exact: true })
    .getByRole('region', { name: 'Scene overview' });
  const setup = overview.getByRole('button', { name: 'Setup', exact: true });
  const activity = overview.getByRole('spinbutton', { name: 'Liveliness', exact: true });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await pickSetup(setup, 'calm');
  await expect(activity).toHaveValue('0.15');
  await pickSetup(setup, 'lively');
  await expect(activity).toHaveValue('0.80');
  await undo.click();
  await expect(setup).toHaveAttribute('value', 'calm');
  await expect(activity).toHaveValue('0.15');
  await redo.click();
  await expect(setup).toHaveAttribute('value', 'lively');
  await expect(activity).toHaveValue('0.80');
  await activity.fill('0.45');
  await activity.press('Enter');
  await expect(setup).toContainText('Lively · edited');
  await undo.click();
  await expect(setup).toHaveAttribute('value', 'lively');
  await expect(activity).toHaveValue('0.80');

  await page.getByRole('button', { name: 'Expand scene overview' }).click();
  const stageOverview = page.locator('.explorer-stage-overview');
  await expect(stageOverview.getByRole('button', { name: 'Setup', exact: true })).toHaveAttribute(
    'value',
    'lively',
  );
  const stageActivity = stageOverview.getByRole('spinbutton', { name: 'Liveliness', exact: true });
  await stageActivity.fill('0.65');
  await stageActivity.press('Enter');
  const reset = stageOverview.getByRole('button', { name: 'Reset Lively setup', exact: true });
  await expect(reset).toHaveAttribute('title', 'Liveliness 0.8 → 0.65');
  await stageOverview.getByRole('button', { name: 'All settings' }).click();
  await expect(stageOverview).toHaveCount(0);
  await expect(activity).toHaveValue('0.65');
  await page.screenshot({ path: info.outputPath('shared-setup.png') });
  await overview.getByRole('button', { name: 'Reset Lively setup', exact: true }).click();
  await expect(activity).toHaveValue('0.80');

  const dock = page.getByRole('region', { name: 'Threshold', exact: true });
  const level = overview.getByRole('spinbutton', { name: 'Threshold', exact: true });
  await level.fill('0.25');
  await level.press('Enter');
  await expect(dock.getByRole('spinbutton', { name: 'Threshold', exact: true })).toHaveValue('0.25');
  const levels = overview.getByRole('spinbutton', { name: 'Levels', exact: true });
  await levels.fill('6');
  await levels.press('Enter');
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const contours = page.getByRole('region', { name: 'Contours layer', exact: true });
  const more = contours.locator('details.explorer-more-settings');
  await more.locator('summary').click();
  await expect(contours.getByRole('spinbutton', { name: 'Contour levels', exact: true })).toHaveValue('6');
});

test('tool routes restore the previous drawer without overriding a manual choice', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const body = page.locator('.explorer-floating-panel-body');
  const returnToLook = page.getByRole('button', { name: 'Return to Look', exact: true });
  await page.evaluate(() => document.fonts.ready);
  await tab('Look').click();
  await body.evaluate((element) => (element.scrollTop = 140));
  expect(await body.evaluate((element) => element.scrollTop)).toBe(140);
  await page.keyboard.press('e');
  await expect(tab('Objects')).toHaveAttribute('aria-selected', 'true');
  await expect(returnToLook).toBeVisible();
  await page.keyboard.press('h');
  await expect(tab('Look')).toHaveAttribute('aria-selected', 'true');
  expect(await body.evaluate((element) => element.scrollTop)).toBe(140);

  await page.keyboard.press('p');
  await expect(tab('X-ray')).toHaveAttribute('aria-selected', 'true');
  await returnToLook.click();
  await expect(tab('Look')).toBeFocused();
  expect(await body.evaluate((element) => element.scrollTop)).toBe(140);
  await page.keyboard.press('i');
  await expect(tab('X-ray')).toHaveAttribute('aria-selected', 'true');
  await tab('Engine').click();
  await page.keyboard.press('h');
  await expect(tab('Engine')).toHaveAttribute('aria-selected', 'true');
  await expect(returnToLook).toHaveCount(0);
});

test('the drawer remembers open blocks and More, including Alt-click isolation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const engine = () => page.getByRole('tab', { name: 'Engine', exact: true }).click();
  const display = page
    .getByRole('region', { name: 'Display', exact: true })
    .locator('details.explorer-block');
  const more = display.locator('details.explorer-more-settings');
  const fastForward = page
    .getByRole('region', { name: 'Fast-forward settings', exact: true })
    .locator('details');
  await engine();
  await expect(display).toHaveAttribute('open', '');
  await expect(fastForward).toHaveAttribute('open', '');
  await display.locator(':scope > summary').click({ modifiers: ['Alt'] });
  await expect(display).toHaveAttribute('open', '');
  await expect(fastForward).not.toHaveAttribute('open', '');
  await more.locator('summary').click();
  await expect(more).toHaveAttribute('open', '');
  await page.reload();
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await engine();
  await expect(display).toHaveAttribute('open', '');
  await expect(fastForward).not.toHaveAttribute('open', '');
  await expect(more).toHaveAttribute('open', '');
});

test('Find jumps to a control by its old home and Escape returns to the original position', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const body = page.locator('.explorer-floating-panel-body');
  await tab('Look').click();
  await body.evaluate((element) => (element.scrollTop = 140));
  await page.keyboard.press('/');
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await expect(search).toBeFocused();
  await search.fill('field tab mirror');
  const results = page.getByRole('list', { name: 'Matching settings' });
  await expect(results.getByRole('button', { name: /Mirror lines/ })).toBeVisible();
  await search.press('Enter');
  await expect(tab('Objects')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Mirror lines' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tab('Look')).toBeFocused();
  expect(await body.evaluate((element) => element.scrollTop)).toBe(140);
});

test('Escape discards typed numbers, and Enter commits the same edit', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Engine', exact: true }).click();
  const display = page.getByRole('region', { name: 'Display settings', exact: true });
  await display.getByText('More settings · 1', { exact: true }).click();
  const morph = display.getByRole('spinbutton', { name: 'Morph time (s)', exact: true });
  const original = Number(await morph.inputValue());
  await morph.fill('2.3');
  await morph.press('Escape');
  expect(Number(await morph.inputValue())).toBe(original);
  await morph.fill('2.3');
  await morph.press('Enter');
  expect(Number(await morph.inputValue())).toBe(2.3);
  await page.reload();
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Engine', exact: true }).click();
  expect(Number(await morph.inputValue())).toBe(2.3);
});

test('Threshold policy popover edits the X-ray policy, clears its anchor and restores focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page
    .getByRole('region', { name: 'Threshold', exact: true })
    .getByRole('checkbox', { name: 'Auto level', exact: true })
    .check();
  const anchor = page.getByRole('button', { name: 'Threshold policy', exact: true });
  const popup = page.getByRole('dialog', { name: 'Threshold policy', exact: true });
  await anchor.click();
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('combobox', { name: 'Threshold range' })).toBeFocused();
  const buttonBox = await anchor.boundingBox();
  const popupBox = await popup.boundingBox();
  expect(popupBox.y + popupBox.height).toBeLessThan(buttonBox.y);
  await popup.locator('summary[aria-label="Help with Otsu"]').click();
  await expect(popup.getByRole('img', { name: /^Value histogram/ })).toBeVisible();
  await popup.locator('summary[aria-label="Help with Otsu"]').click();
  await expect(popup.getByRole('img', { name: /^Value histogram/ })).toHaveCount(0);
  await popup.getByRole('combobox', { name: 'Auto rule' }).selectOption('relative');
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(anchor).toBeFocused();
  await anchor.click();
  await popup.getByRole('button', { name: 'Open in X-ray' }).click();
  await expect(popup).toBeHidden();
  await expect(page.getByRole('tab', { name: 'X-ray', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const settings = page
    .getByRole('tabpanel', { name: 'X-ray', exact: true })
    .getByRole('region', { name: 'Threshold policy', exact: true });
  await expect(settings.getByRole('combobox', { name: 'Auto rule' })).toHaveValue('relative');
  const attack = settings.getByRole('spinbutton', { name: 'Attack seconds' });
  await expect(attack).toBeHidden();
  await settings.getByText(/^More settings/).click();
  await expect(attack).toBeVisible();
});

test('scrubbing a number updates the same value as typing it', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('tab', { name: 'Engine', exact: true }).click();
  const display = page.getByRole('region', { name: 'Display settings', exact: true });
  await display.getByText('More settings · 1', { exact: true }).click();
  const morph = display.getByRole('spinbutton', { name: 'Morph time (s)', exact: true });
  const original = Number(await morph.inputValue());
  const box = await morph.boundingBox();
  await page.mouse.move(box.x + 9, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 27, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  expect(Number(await morph.inputValue())).toBeGreaterThan(original);
  await morph.fill('1.2');
  await morph.press('Enter');
  expect(Number(await morph.inputValue())).toBe(1.2);

  const reset = display.getByRole('button', { name: 'Reset Morph time (s)' });
  await reset.focus();
  await reset.press('Enter');
  await expect(morph).toBeFocused();
  expect(Number(await morph.inputValue())).toBe(original);
  await expect(reset).toHaveCount(0);
  await morph.fill('1.3');
  await morph.press('Enter');
  await morph.dblclick();
  expect(Number(await morph.inputValue())).toBe(original);
  await expect(reset).toHaveCount(0);
});

test('the legend palette previews and edits the same color scale as Look', async ({ page }, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  const look = page.getByRole('tabpanel', { name: 'Look', exact: true });
  await look.getByRole('checkbox', { name: 'Color scale', exact: true }).check();
  const field = look.getByRole('region', { name: 'Field layer', exact: true });
  const palette = field.getByRole('combobox', { name: 'Scalar palette', exact: true });
  await field.locator('summary').first().click();
  await expect(palette).toBeHidden();
  const anchor = page.getByRole('button', { name: /^Palette for / });
  await anchor.click();
  const popup = page.getByRole('dialog', { name: /^Palette for / });
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('combobox', { name: 'Color mapping' })).toBeVisible();
  const choice = popup.getByRole('combobox', { name: 'Scalar palette', exact: true });
  const options = page.getByRole('listbox', { name: 'Scalar palette', exact: true });
  const legendBar = anchor.locator('.mc-scale-bar');
  const acceptedGradient = await legendBar.getAttribute('style');
  const picture = () => page.screenshot({ clip: { x: 55, y: 225, width: 240, height: 200 } });
  const original = await choice.textContent();
  const before = await picture();
  await choice.click();
  const sequential = options.getByRole('group', { name: 'sequential', exact: true });
  const magma = sequential.getByRole('option', { name: 'Magma', exact: true });
  const plasma = sequential.getByRole('option', { name: 'Plasma', exact: true });
  await magma.hover();
  await expect.poll(async () => (await picture()).equals(before)).toBe(false);
  const preview = await picture();
  await expect(choice).toHaveText(original);
  await expect(legendBar).toHaveAttribute('style', acceptedGradient);
  await page.screenshot({ path: info.outputPath('palette-preview-1180.png') });
  await page.mouse.move(310, 195);
  await expect(options).toBeVisible();
  await expect.poll(async () => (await picture()).equals(before)).toBe(true);
  await plasma.hover();
  await expect.poll(async () => (await picture()).equals(before)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(options).toBeHidden();
  await expect(popup).toBeVisible();
  await expect(choice).toBeFocused();
  await expect.poll(async () => (await picture()).equals(before)).toBe(true);
  await choice.press('ArrowDown');
  await expect(options).toBeVisible();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await expect(magma).toBeFocused();
  await magma.press('Enter');
  await expect(choice).toHaveText('Magma');
  await expect.poll(async () => (await picture()).equals(preview)).toBe(true);
  const maximum = popup.getByRole('spinbutton', { name: 'Color bounds maximum' });
  await maximum.focus();
  const nextMax = 2.5;
  await maximum.press('ControlOrMeta+a');
  await maximum.pressSequentially(String(nextMax));
  await expect(maximum).toHaveValue(String(nextMax));
  await expect(maximum).toHaveAttribute('aria-invalid', 'false');
  await maximum.press('Enter');
  await expect(popup.getByRole('combobox', { name: 'Color range' })).toHaveValue('fixed');
  await maximum.focus();
  await expect(maximum).toHaveValue(String(nextMax));
  await popup.getByRole('button', { name: 'Open in Look', exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(palette).toBeFocused();
  await expect(palette).toHaveText('Magma');
  await expect(look.getByRole('combobox', { name: 'Color range' })).toHaveValue('fixed');
  const lookMax = look.getByRole('spinbutton', { name: 'Color bounds maximum' });
  await lookMax.focus();
  expect(Number(await lookMax.inputValue())).toBe(nextMax);
  const scales = look.getByRole('group', { name: 'Color scale settings', exact: true });
  const mapping = scales.getByRole('combobox', { name: 'Color mapping' });
  await expect(mapping).toBeHidden();
  await scales.getByText(/^More settings/).click();
  await expect(mapping).toBeVisible();

  const thresholdDock = page.getByRole('region', { name: 'Threshold', exact: true });
  await thresholdDock.getByRole('checkbox', { name: 'Auto level' }).uncheck();
  const slider = thresholdDock.getByRole('slider', { name: 'Threshold slider' });
  const threshold = await slider.inputValue();
  const handle = page.getByRole('button', { name: /color range minimum$/ });
  const initialMinimum = Number(
    await look.getByRole('spinbutton', { name: 'Color bounds minimum' }).inputValue(),
  );
  const bounds = await handle.boundingBox();
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await page.mouse.up();
  await anchor.click();
  const minimum = popup.getByRole('spinbutton', { name: 'Color bounds minimum' });
  await minimum.focus();
  expect(Number(await minimum.inputValue())).toBeGreaterThan(initialMinimum);
  await maximum.focus();
  expect(Number(await maximum.inputValue())).toBe(nextMax);
  await popup.getByRole('button', { name: 'Open in Look', exact: true }).click();
  await expect(popup).toBeHidden();
  await handle.dblclick();
  await anchor.click();
  await expect(popup.getByRole('combobox', { name: 'Color range' })).toHaveValue('field');
  await expect(slider).toHaveValue(threshold);
});

test('Show previews another output while the point probe keeps reading the accepted field', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Point probe', exact: true }).click();
  await page.mouse.click(420, 355);
  const reading = page.getByRole('region', { name: 'Point probe readout' }).locator('[data-reading]');
  await expect(reading).toHaveAttribute('data-value', /\d/);
  const acceptedReading = await reading.getAttribute('data-reading');
  const acceptedValue = await reading.getAttribute('data-value');
  const point = page.locator('.explorer-probe-point');
  const pointBeforeDrawer = Number(await point.getAttribute('cx'));
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  // The same world anchor moves left when the rendered view accounts for the open drawer.
  await expect.poll(async () => Number(await point.getAttribute('cx'))).toBeLessThan(pointBeforeDrawer - 100);

  const show = page.getByRole('combobox', { name: 'Show', exact: true });
  const options = page.getByRole('listbox', { name: 'Show', exact: true });
  const alternatives = options.locator('button[role="option"]:enabled[aria-selected="false"]');
  // The point readout changes on activation. Compare the field clear of its callout.
  const picture = () => page.screenshot({ clip: { x: 370, y: 200, width: 280, height: 240 } });
  const original = await show.textContent();
  const before = await picture();
  await show.click();
  const first = alternatives.first();
  const label = await first.textContent();
  const key = await first.getAttribute('value');
  await first.hover();
  await expect.poll(async () => (await picture()).equals(before)).toBe(false);
  const firstPicture = await picture();
  await expect(show).toHaveText(original);
  await expect(reading).toHaveAttribute('data-reading', acceptedReading);
  await expect(reading).toHaveAttribute('data-value', acceptedValue);
  await page.screenshot({ path: info.outputPath('show-preview-1440.png') });
  await alternatives.nth(1).hover();
  await expect
    .poll(async () => {
      const current = await picture();
      return !current.equals(before) && !current.equals(firstPicture);
    })
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(show).toBeFocused();
  await expect.poll(async () => (await picture()).equals(before)).toBe(true);

  await show.click();
  await first.click();
  await expect(show).toHaveText(label);
  await expect(reading).toHaveAttribute('data-reading', key);
  await expect(reading).toHaveAttribute('data-value', /\d/);
  await expect.poll(async () => (await picture()).equals(firstPicture)).toBe(true);
  await page.screenshot({ path: info.outputPath('show-accepted-1440.png') });
});

test('Edit opens the selected object in place and the Objects inspector sees its rename', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const frame = await openLookBlock(page, 'Frame');
  const displayObjects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  await expect(displayObjects).toHaveValue('off');
  await displayObjects.selectOption('skins');
  await expect(displayObjects).toHaveValue('skins');
  await displayObjects.selectOption('off');
  await expect(displayObjects).toHaveValue('off');
  await displayObjects.selectOption('markers');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const objects = page.getByRole('tabpanel', { name: 'Objects', exact: true });
  await objects.getByRole('treeitem', { name: 'Source 1', exact: true }).click();
  const editor = page.getByRole('dialog', { name: /^Edit / });
  const name = editor.getByRole('textbox', { name: 'Source name' });
  await expect(name).toBeFocused();
  await name.fill('Renamed from the stage');
  await name.press('Enter');
  await expect(editor).toHaveAccessibleName('Edit Renamed from the stage');
  await name.press('Escape');
  await expect(editor).toBeHidden();
  const anchor = page.getByRole('button', { name: 'Edit Renamed from the stage' });
  await expect(anchor).toBeFocused();
  await anchor.click();
  await editor.getByRole('button', { name: 'Open in Objects' }).click();
  const drawerName = objects.getByRole('textbox', { name: 'Source name' });
  await expect(drawerName).toBeFocused();
  await expect(drawerName).toHaveValue('Renamed from the stage');
  const appearance = objects.getByRole('combobox', { name: 'Looks like', exact: true });
  await appearance.selectOption('metal-plate');
  await expect(appearance).toHaveValue('metal-plate');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(appearance).toHaveValue('auto');
  await expect(drawerName).toHaveValue('Renamed from the stage');
  const marker = await page.locator('.explorer-object-edit-anchor').boundingBox();
  await page.getByRole('button', { name: 'Pan', exact: true }).click();
  await expect(page.locator('.explorer-object-edit-anchor')).toHaveCount(0);
  const hitsStage = await page.evaluate(
    ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.explorer-stage')),
    marker,
  );
  expect(hitsStage, 'The marker is on the stage rather than behind an overlay').toBe(true);
  await page.mouse.dblclick(marker.x, marker.y);
  await expect(editor).toHaveAccessibleName('Edit Renamed from the stage');
  await expect(name).toBeFocused();
  await editor.getByRole('button', { name: 'Open in Objects' }).click();
  await objects.getByRole('treeitem', { name: 'Source 2', exact: true }).click();
  await expect(anchor).toHaveCount(0);
});
test('Objects tree folds, edits and places objects independently', async ({ page }, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const tree = page.getByRole('tree', { name: 'Scene objects' });
  const source = tree.getByRole('treeitem', { name: 'Source 1', exact: true });
  const second = tree.getByRole('treeitem', { name: 'Source 2', exact: true });
  const group = tree.locator('[role="treeitem"][aria-level="2"][aria-expanded]').first();
  await group.focus();
  await group.press('ArrowLeft');
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(source).toHaveCount(0);
  await group.press('ArrowRight');
  await group.press('ArrowDown');
  await expect(source).toBeFocused();
  await expect(source).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('dialog', { name: 'Edit Source 1' })).toBeHidden();
  const enable = source.getByRole('switch', { name: 'Enable Source 1' });
  await source.press('Space');
  await expect(enable).toHaveAttribute('aria-checked', 'false');
  await source.press('Space');
  await expect(enable).toHaveAttribute('aria-checked', 'true');
  await source.press('Enter');
  const name = page.getByRole('textbox', { name: 'Source name' });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Source 1');

  await second.click({ modifiers: ['Shift'] });
  await expect(source).toHaveAttribute('aria-selected', 'true');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await enable.click();
  await expect(enable).toHaveAttribute('aria-checked', 'false');
  await enable.click();
  await expect(enable).toHaveAttribute('aria-checked', 'true');
  const solo = source.getByRole('button', { name: 'Solo Source 1' });
  await solo.click();
  await expect(solo).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: 'Solo: Source 1' })).toBeVisible();
  await solo.click();
  await expect(solo).toHaveAttribute('aria-pressed', 'false');
  await expect(second).toHaveAttribute('aria-selected', 'true');

  await second.focus();
  await second.press('ArrowUp');
  for (const width of [1180, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(source).toBeVisible();
    await page.screenshot({ path: info.outputPath(`objects-tree-${width}.png`) });
  }
  const add = page.getByRole('button', { name: 'Add objects' });
  const types = page.getByRole('group', { name: 'Add object types' });
  await add.click();
  const circle = types.getByRole('button', { name: 'Circle', exact: true });
  await expect(circle).toBeDisabled();
  await expect(circle).toHaveAttribute('title', /need|go in a shape group/);
  await page.keyboard.press('Escape');
  await expect(types).toBeHidden();
  await expect(add).toBeFocused();

  await add.click();
  await types.getByRole('button', { name: 'Charge', exact: true }).click();
  await expect(types).toBeHidden();
  await page.mouse.move(410, 390);
  await expect(page.locator('.explorer-placement-ghost')).toHaveText('Charge');
  await page.mouse.click(410, 390);
  await expect(tree.getByRole('treeitem', { name: 'Source', exact: true })).toBeVisible();
  await expect(page.locator('.explorer-placement-ghost')).toHaveCount(0);
  await second.focus();
  await second.press('ArrowUp');
  await page.keyboard.press('/');
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('mirror lines');
  await search.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Mirror lines' })).toBeFocused();
  await expect(tree.getByRole('treeitem', { name: 'Scene', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: 'Find settings', exact: true }).click();
  await search.fill('charge');
  await page
    .getByRole('list', { name: 'Matching settings' })
    .getByRole('button', { name: /^Charge\s+Objects/ })
    .click();
  await expect(types.getByRole('button', { name: 'Charge', exact: true })).toBeFocused();
});

test('decorative props can be placed, moved and removed with Undo', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const frame = await openLookBlock(page, 'Frame');
  await frame.getByRole('combobox', { name: 'Objects', exact: true }).selectOption('skins');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const objects = page.getByRole('tabpanel', { name: 'Objects' });
  await objects.getByRole('button', { name: 'Add objects', exact: true }).click();
  await objects.getByRole('button', { name: 'Battery', exact: true }).click();
  const start = { x: 420, y: 430 };
  const end = { x: 675, y: 460 };
  await page.mouse.click(start.x, start.y);
  const inspector = objects.getByRole('group', { name: 'Decorative prop' });
  await expect(inspector.getByRole('textbox')).toHaveValue('Battery');
  const art = page.locator('.explorer-scene-presentation-overlay[data-props]');
  const visibleAt = ({ x, y }) =>
    art.evaluate(
      (canvas, point) => {
        const box = canvas.getBoundingClientRect();
        const pixelX = Math.floor(((point.x - box.left) * canvas.width) / box.width);
        const pixelY = Math.floor(((point.y - box.top) * canvas.height) / box.height);
        return canvas.getContext('2d').getImageData(pixelX, pixelY, 1, 1).data[3] > 0;
      },
      { x, y },
    );
  await expect.poll(() => visibleAt(start)).toBe(true);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => visibleAt(end)).toBe(true);
  await expect.poll(() => visibleAt(start)).toBe(false);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => visibleAt(start)).toBe(true);
  await expect.poll(() => visibleAt(end)).toBe(false);
  await page.screenshot({ path: info.outputPath('decorative-prop-1440.png') });
  await inspector.getByRole('button', { name: 'Remove prop', exact: true }).click();
  await expect(art).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => visibleAt(start)).toBe(true);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(art).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => visibleAt(start)).toBe(true);
  await page.getByRole('button', { name: /Reset scene/ }).click();
  await expect(art).toHaveCount(0);
});

test('Capacitor shows accepted plate potentials and respects per-view object modes', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const scenes = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await scenes.getByRole('searchbox', { name: 'Search scenes' }).fill('capacitor fringe');
  await scenes.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('.explorer-title-scene')).toContainText('Capacitor fringe field');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const frame = await openLookBlock(page, 'Frame');
  const objects = frame.getByRole('combobox', { name: 'Objects', exact: true });
  await expect(objects).toHaveValue('skins');
  const callouts = page.getByRole('list', { name: 'Scene callouts' });
  await expect(callouts.getByText('+1 V', { exact: true })).toBeAttached();
  await expect(callouts.getByText('0 V · ground', { exact: true })).toBeAttached();
  await expect(callouts.getByText('Fringe field', { exact: true })).toBeAttached();
  const overlay = page.locator('.explorer-scene-presentation-overlay');
  const coatedPixels = () =>
    overlay.evaluate((canvas) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let size = 0;
      for (let index = 3; index < pixels.length; index += 4) {
        size += pixels[index] > 0 ? 1 : 0;
      }
      return size;
    });
  await expect.poll(coatedPixels).toBeGreaterThan(1000);
  const skins = await coatedPixels();
  await expect(page.locator('.explorer-morph')).toBeHidden();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.screenshot({ path: info.outputPath('capacitor-plate-skins-1180.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(callouts.getByText('+1 V', { exact: true })).toBeAttached();
  await page.screenshot({ path: info.outputPath('capacitor-plate-skins-1440.png') });
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: 'Objects', exact: true });
  await panel.getByRole('treeitem', { name: 'Poisson grid', exact: true }).click();
  const outputs = panel.getByRole('region', { name: 'Outputs', exact: true });
  const field = outputs.getByRole('button', { name: 'Field', exact: true });
  const potentialOutput = outputs.getByRole('button', { name: 'Potential', exact: true });
  await expect(potentialOutput).toHaveAttribute('aria-pressed', 'true');
  await field.click();
  await expect(field).toHaveAttribute('aria-pressed', 'true');
  await potentialOutput.click();
  await expect(potentialOutput).toHaveAttribute('aria-pressed', 'true');
  const potential = panel.getByRole('spinbutton', { name: 'Conductor potential', exact: true });
  await potential.fill('2');
  await potential.press('Enter');
  await expect(callouts.getByText('+2 V', { exact: true })).toBeAttached();
  const conductor = panel.getByRole('combobox', { name: 'Conductor input', exact: true });
  await conductor.selectOption('');
  await expect(callouts.getByText('+2 V', { exact: true })).toHaveCount(0);
  await conductor.selectOption('live-strip');
  await expect(callouts.getByText('+1 V', { exact: true })).toBeAttached();
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await objects.selectOption('markers');
  await expect.poll(coatedPixels).toBeLessThan(skins);
  await expect(callouts).toHaveCount(0);
  await objects.selectOption('off');
  await expect(overlay).toHaveCount(0);
  await objects.selectOption('skins');
  await page.getByRole('button', { name: 'Add view', exact: true }).click();
  await expect(callouts).toHaveCount(2);
  await objects.selectOption('off');
  await expect(callouts).toHaveCount(1);
  await expect(callouts.getByText('+1 V', { exact: true })).toBeAttached();
});

test('a closed Look layer can be switched off and retains its settings', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  await expect(page.getByLabel('Diagnostics', { exact: true })).toContainText('Ready', { timeout: 15_000 });
  const field = await openLookBlock(page, 'Field layer');
  const header = field.locator('summary').first();
  const enabled = field.getByRole('checkbox', { name: 'Field', exact: true });
  const shading = field.getByRole('combobox', { name: 'Shading', exact: true });
  const initialShading = await shading.inputValue();
  await header.click();
  await expect(shading).toBeHidden();
  await enabled.uncheck();
  await expect(header).toContainText('Off');
  await expect(shading).toBeHidden();
  await header.click();
  await expect(shading).toBeDisabled();
  await expect(shading).toHaveValue(initialShading);
  await enabled.check();
  await expect(shading).toBeEnabled();
  await expect(shading).toHaveValue(initialShading);
});

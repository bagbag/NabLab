import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldObjectDefinition } from '../../model/field-document';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

async function open(id: string) {
  await page.viewport(1440, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(id));
  await mounted.controller.ready;
  const card = page.getByRole('region', { name: 'Scene overview', exact: true });
  await expect.element(card).toBeVisible();
  return { controller: mounted.controller, card };
}
const nodes = (root: FieldObjectDefinition): readonly FieldObjectDefinition[] => [
  root,
  ...(root.kind === 'group' ? root.children.flatMap(nodes) : []),
];

test('one slider moves a whole wave front, and one Undo restores it', async () => {
  const { controller, card } = await open('grid-double-slit');
  const frequencies = () =>
    nodes(controller.document.value.root).flatMap((node) =>
      node.kind === 'complex-field' && node.producer.kind === 'emitter' ? [node.producer.frequency] : [],
    );
  const before = frequencies();
  expect(before.length).toBeGreaterThan(20);
  const slider = card.getByRole('slider', { name: 'Waves', exact: true });
  await slider.click({ position: { x: 20, y: 10 } });
  await expect.poll(() => new Set(frequencies()).size === 1 && frequencies()[0] < before[0]).toBe(true);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect.poll(frequencies).toEqual(before);
  await expect.element(undo).toBeDisabled();
});

test('the selected object brings its own switch and settings to the card', async () => {
  const { controller, card } = await open('grid-fluid-room');
  await expect.element(card.getByRole('group', { name: /^Selected/ })).not.toBeInTheDocument();
  controller.selectObject('room-radiator');
  const selected = card.getByRole('group', { name: 'Selected: Radiator', exact: true });
  await selected.getByRole('switch', { name: 'Radiator on', exact: true }).click();
  await expect
    .poll(() => nodes(controller.document.value.root).find(({ id }) => id === 'room-radiator')?.enabled)
    .toBe(false);
  await selected.getByRole('button', { name: 'Open in Objects ›', exact: true }).click();
  await expect
    .element(page.getByRole('tab', { name: 'Objects', exact: true }))
    .toHaveAttribute('aria-selected', 'true');
});

test('Earthquake starts the town again and keeps where things stand', async () => {
  const { controller, card } = await open('grid-elastic-earthquake');
  const document = controller.document.value;
  const time = () => controller.committed.value?.time ?? 0;
  await expect.poll(time, { timeout: 5_000 }).toBeGreaterThan(1);
  await card.getByRole('button', { name: 'Earthquake', exact: true }).click();
  await expect.poll(time, { interval: 20 }).toBeLessThan(0.8);
  expect(controller.document.value).toBe(document);
});

test('a slider left mid-change takes the range of the scene opened next', async () => {
  const { controller, card } = await open('grid-heat-copper-pan');
  // As in Safari, where the mouse moves a slider without focusing it, so no blur ends the change.
  const burners = card.getByRole('slider', { name: 'Burners', exact: true }).element() as HTMLInputElement;
  burners.value = '180';
  burners.dispatchEvent(new InputEvent('input', { bubbles: true }));
  controller.handle({ kind: 'scene', id: 'grid-heat-double-glazing' });
  const outside = card.getByRole('slider', { name: 'Outside', exact: true });
  await expect.element(outside).toHaveAttribute('aria-valuetext', '-10 °C');
  const range = outside.element() as HTMLInputElement;
  expect([Number(range.min), Number(range.max), Number(range.value)]).toEqual([-20, 15, -10]);
});

test("hotter water makes the heat pump's turbo wheel stall", async () => {
  const { controller, card } = await open('fridge-cycle');
  await card.getByRole('combobox', { name: 'Kind of compressor' }).click();
  await page.getByRole('option', { name: 'Turbo', exact: true }).click();
  const warm = card.getByRole('slider', { name: 'Water in', exact: true });
  await warm.click({ position: { x: warm.element().getBoundingClientRect().width - 12, y: 8 } });
  const asked = () =>
    nodes(controller.document.value.root).flatMap((node) =>
      node.kind === 'grid' ? [node.grid.params.waterIn] : [],
    )[0];
  await expect.poll(asked).toBeGreaterThan(50);
  await expect
    .poll(() => document.querySelector<HTMLElement>('.pump')?.dataset.pumpMistake, { timeout: 15_000 })
    .toBe('stalled');
});

test('the view a scene opens in is chosen with its line, and leads back to the opening look', async () => {
  const { controller, card } = await open('droplets');
  controller.handle({ kind: 'scene', id: 'grid-heat-sink-fins' });
  const view = () => controller.workspace.value.viewState.views[0];
  const shows = card.getByRole('group', { name: 'Show presets', exact: true });
  const thermal = shows.getByRole('button', { name: 'Thermal camera', exact: true });
  await expect.element(thermal).toHaveAttribute('aria-pressed', 'true');
  await expect.element(card.getByText('A thermal camera: the brighter, the hotter.')).toBeVisible();
  const opening = view();
  await shows.getByRole('button', { name: 'Isotherms', exact: true }).click();
  await expect.element(thermal).toHaveAttribute('aria-pressed', 'false');
  expect(view().look).not.toEqual(opening.look);
  await thermal.click();
  await expect.element(thermal).toHaveAttribute('aria-pressed', 'true');
  expect(view()).toEqual(opening);
});

test('once the locomotive goes, the card says what to do now in the room of the hint and "Set off"', async () => {
  const { controller, card } = await open('steam-train');
  const start = card.getByRole('button', { name: 'Set off', exact: true });
  const below = () => card.getByText('Who does it').element().getBoundingClientRect().top;
  await expect.element(start).toBeVisible();
  const waiting = below();
  await start.click();
  await expect.element(card.getByText(/^Drag regulator/)).toBeVisible();
  await expect.element(start).not.toBeInTheDocument();
  expect(below()).toBeCloseTo(waiting, 0);
  controller.restartTime();
  await expect.element(start).toBeVisible();
});

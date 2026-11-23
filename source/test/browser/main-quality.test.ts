// The Field tab's Quality section (docs/architecture.md#quality): a preset sets every quality setting at its own scope,
// the label is derived (Custom after an edit), and scene parts save with the scene while browser parts stay here.
import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { DisplayStorage } from '../../display';
import { layerOf } from '../../looks';
import { sliceRateOf, type FieldObjectDefinition, type GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = host = undefined;
});

/** The browser's storage is shared by every test file in this origin, so these tests keep their own. */
function memory(): DisplayStorage & { value: string | null } {
  return {
    value: null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
}
async function mount(storage: DisplayStorage) {
  await page.viewport(1366, 768);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(), storage);
  const c = mounted.controller;
  await c.ready;
  await expect.poll(() => c.presentedScene(0) !== undefined).toBe(true);
  return c;
}
const quality = () => host!.querySelector<HTMLElement>('[aria-label="Quality settings"]')!;
const labelled = (text: string) =>
  Array.from(quality().querySelectorAll('label')).find((label) => label.textContent?.startsWith(text))!;
const preset = () => labelled('Quality preset').querySelector('select')!;
function choose(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
function objects(c: MainController): FieldObjectDefinition[] {
  const visit = (node: FieldObjectDefinition): FieldObjectDefinition[] => [
    node,
    ...(node.kind === 'group' ? node.children.flatMap(visit) : []),
  ];
  return visit(c.acceptedView.document.root);
}
const details = (c: MainController) =>
  objects(c).flatMap((node) =>
    node.kind === 'complex-field' && node.producer.kind === 'emitter' ? [node.producer.detail] : [],
  );
const pond = (c: MainController) =>
  objects(c).find((node): node is GridFieldObject => node.kind === 'grid')?.grid;
const fades = (c: MainController) =>
  c.workspace.value.modes.living.views.map((view) => layerOf(view.look, 'field')?.fadeUnresolved !== false);

/** Two routers (emitters) and a small wave grid beside them. */
async function wifiWithGrid(c: MainController) {
  c.handle({ kind: 'scene', id: 'wifi-dead-spots' });
  await expect.poll(() => details(c).length).toBe(2);
  await c.edit(
    [
      {
        kind: 'insert-object',
        parent: 'wifi-dead-spots-view',
        object: {
          ...scalarObjectDefaults('pond'),
          motion: { mode: 'still' },
          kind: 'grid',
          grid: { ...defaultGridDefinition('wave'), size: 64, extent: { width: 0.5, height: 0.5 } },
        },
      },
    ],
    false,
    undefined,
    'living',
    'structural',
  );
  await expect.poll(() => pond(c)).toBeDefined();
}

test('a preset sets every quality setting at its scope, follows the view selector, and an edit reads Custom', async () => {
  const c = await mount(memory());
  await wifiWithGrid(c);
  const cap = c.maxAnalysisCells.value;
  expect(preset().value).toBe('default');
  expect(Array.from(preset().options, (option) => option.value)).toEqual(['fast', 'default', 'accurate']);

  choose(preset(), 'fast');
  await expect.poll(() => details(c)).toEqual([8, 8]);
  await expect
    .poll(() => pond(c))
    .toMatchObject({ timeStep: 0.99, params: { bandWidth: 1, averaging: 0.5 } });
  expect(c.display.value).toMatchObject({ supersampling: 1, analysisCells: Math.min(500_000, cap) });
  expect(fades(c)).toEqual([false]);
  await expect.poll(() => preset().value).toBe('fast');
  expect(sliceRateOf(c.acceptedView.document)).toBe(60);

  choose(preset(), 'accurate');
  await expect.poll(() => sliceRateOf(c.acceptedView.document)).toBe(960);
  await expect.poll(() => details(c)).toEqual([32, 32]);
  await expect.poll(() => pond(c)).toMatchObject({ timeStep: 0.99, params: { bandWidth: 3, averaging: 5 } });
  expect(c.display.value).toMatchObject({ supersampling: 2, analysisCells: Math.min(8_000_000, cap) });
  expect(fades(c)).toEqual([true]);
  await expect.poll(() => preset().value).toBe('accurate');
  // Only the selected view takes the preset's fade; the label reads the selected views.
  c.handle({ kind: 'add-view' });
  await expect.poll(() => c.viewSelection).toEqual([1]);
  await expect.poll(() => c.presentedScene(1) !== undefined).toBe(true);
  choose(preset(), 'fast');
  await expect.poll(() => fades(c)).toEqual([true, false]);
  await expect.poll(() => preset().value).toBe('fast');
  c.selectViews([0, 1]);
  await expect.poll(() => preset().value).toBe('custom');
  c.selectViews([1]);
  await expect.poll(() => preset().value).toBe('fast');

  // The rate row shows the scene's rate, and an edit there turns the label Custom and saves with the scene.
  const rate = labelled('Motion slices per second').querySelector<HTMLInputElement>('input[type="number"]')!;
  rate.value = '500';
  rate.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => sliceRateOf(c.acceptedView.document)).toBe(500);
  await expect.poll(() => preset().value).toBe('custom');
  expect(JSON.stringify(c.snapshotForRecipe())).toMatch(/"sliceRate":500/);
  choose(preset(), 'fast');
  await expect.poll(() => preset().value).toBe('fast');

  // An edit in the section reaches every grid and the label turns Custom.
  const step = labelled('Grid time step').querySelector<HTMLInputElement>('input[type="number"]')!;
  step.value = '0.5';
  step.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => pond(c)?.timeStep).toBe(0.5);
  await expect.poll(() => preset().value).toBe('custom');
  expect(Array.from(preset().options, (option) => option.textContent)).toContain('Custom');
  // A browser edit does too.
  choose(preset(), 'fast');
  await expect.poll(() => preset().value).toBe('fast');
  choose(labelled('Supersampling').querySelector('select')!, '4');
  await expect.poll(() => preset().value).toBe('custom');
  expect(c.error.value).toBe('');
});

test('scene quality settings save with the scene, and the budget and supersampling stay in this browser', async () => {
  const storage = memory(),
    c = await mount(storage);
  await wifiWithGrid(c);
  choose(preset(), 'accurate');
  await expect.poll(() => details(c)).toEqual([32, 32]);
  await expect.poll(() => pond(c)?.timeStep).toBe(0.99);
  const saved = JSON.stringify(c.snapshotForRecipe());
  expect(saved).toMatch(/"timeStep":0\.99/);
  expect(saved).toMatch(/"bandWidth":3/);
  expect(saved).toMatch(/"averaging":5/);
  expect(saved).toMatch(/"detail":32/);
  expect(saved).not.toMatch(/supersampling|analysisCells/);
  const cap = c.maxAnalysisCells.value;
  expect(JSON.parse(storage.value!)).toMatchObject({
    supersampling: 2,
    analysisCells: Math.min(8_000_000, cap),
  });
  // A Fast fade saves with the view's Look.
  choose(preset(), 'fast');
  await expect.poll(() => fades(c)).toEqual([false]);
  expect(JSON.stringify(c.snapshotForRecipe().workspace)).toMatch(/"fadeUnresolved":false/);
  choose(preset(), 'accurate');
  await expect.poll(() => preset().value).toBe('accurate');
  // A new page load in this browser keeps the browser parts, whatever the scene.
  mounted!.dispose();
  host!.remove();
  const again = await mount(storage);
  expect(again.display.value).toMatchObject({ supersampling: 2, analysisCells: Math.min(8_000_000, cap) });
  expect(labelled('Supersampling').querySelector('select')!.value).toBe('2');
});

import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { mainSceneCatalog } from '../app/main-controls';
import { patchLook } from '../looks';
import { desktopPresetFamilies } from '../model/desktop-preset-catalogue';
import { sceneGrids, type FieldDocument } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import type { WorkspaceView } from '../model/field-workspace';
import {
  familyPlay,
  resolveChoice,
  resolveSlider,
  resolveSwitch,
  selectedObject,
  type SceneControlChange,
} from '../model/scene-controls';
import type { ScenePlay } from '../model/scene-play';
import { lbmStepsPerSecond } from '../runtime/grid-solvers/lbm';
import { createScene, scenePresets } from '../scenes';

const catalog: readonly Readonly<{ id: string; description?: string; tryThis?: string; play?: ScenePlay }>[] =
  mainSceneCatalog;
const open = (id: string): Readonly<{ document: FieldDocument; view: WorkspaceView }> => {
  const { document, workspace } = initialMainRecipe(id);
  const view = workspace.viewState.views[0];
  // A scalar scene is picked with its own Look, where the first visit shows a plain one.
  const look = scenePresets.some((scene) => scene.id === id) ? createScene(id, 17).look : view.look;
  return { document, view: { ...view, look } };
};
const apply = (document: FieldDocument, change: SceneControlChange) =>
  'operations' in change ? applyFieldEdits(document, change.operations).document : document;

test('every authored slider and switch works in its scene, at both ends of its track', () => {
  for (const { id, play } of catalog) {
    if (!play) {
      continue;
    }
    const { document, view } = open(id);
    // As it opens, and with each version of it that a choice of values brings: some have sliders of their own.
    const versions = [
      document,
      ...(play.choices ?? []).flatMap((item) => {
        const when = [item.when ?? []].flat().at(-1),
          leads = play.choices!.find(
            ({ role, options }) =>
              when && role === when.role && options.some(({ value }) => value === when.value),
          ),
          from = leads
            ? apply(document, resolveChoice(leads, document, view)!.pick(String(when!.value)))
            : document;
        return item.role === undefined
          ? []
          : item.options.map(({ value }) =>
              apply(from, resolveChoice(item, from, view)!.pick(String(value))),
            );
      }),
    ];
    expect(
      play.sliders.length + (play.choices?.length ?? 0) + (play.events?.length ?? 0),
      id,
    ).toBeGreaterThanOrEqual(1);
    // As the card, which leaves out those of another choice.
    const shows = (slider: (typeof play.sliders)[number], version: FieldDocument) =>
      resolveSlider(slider, version, view) &&
      [slider.when ?? []]
        .flat()
        .every(({ role, value }) => resolveSlider({ label: '', role }, version, view)?.value === value);
    for (const version of versions) {
      const shown = play.sliders.filter((slider) => shows(slider, version));
      expect(shown.length, id).toBeLessThanOrEqual(4);
    }
    for (const slider of play.sliders) {
      const name = `${id}: ${slider.label}`;
      const own =
        versions.find((version) => shows(slider, version)) ??
        // Its choice is worth another value than any that brings values.
        versions.find((version) => resolveSlider(slider, version, view));
      expect(own, name).toBeDefined();
      const resolved = resolveSlider(slider, own!, view);
      expect(resolved, name).toBeDefined();
      expect(!!slider.unit !== !!slider.ends, `${name} shows a unit or two end words`).toBe(true);
      const [low, high] = slider.range ?? [resolved!.min, resolved!.max];
      expect(resolved!.value, `${name} starts on its track`).toBeGreaterThanOrEqual(low);
      expect(resolved!.value, `${name} starts on its track`).toBeLessThanOrEqual(high);
      for (const value of [low, high]) {
        expect(value, name).toBeGreaterThanOrEqual(resolved!.min);
        expect(value, name).toBeLessThanOrEqual(resolved!.max);
        const change = resolved!.change(value);
        if ('operations' in change) {
          const next = resolveSlider(slider, apply(own!, change), view);
          expect(next?.value, name).toBeCloseTo(value);
        }
      }
    }
    for (const item of play.choices ?? []) {
      if (item.role !== undefined) {
        for (const { label, value } of item.options) {
          const change = resolveChoice(item, document, view)!.pick(String(value));
          const seen = 'look' in change ? { ...view, look: patchLook(view.look, change.look) } : view;
          expect(resolveChoice(item, apply(document, change), seen)?.picked, `${id}: ${label}`).toBe(
            String(value),
          );
        }
        continue;
      }
      if (item.among !== undefined) {
        for (const { label } of item.options) {
          const next = apply(document, resolveChoice(item, document, view)!.pick(label));
          expect(resolveChoice(item, next, view)?.picked, `${id}: ${label}`).toBe(label);
        }
        continue;
      }
      for (const { label, of } of item.options) {
        const next = apply(document, resolveChoice(item, document, view)!.pick(of));
        const on = item.options.filter((option) => resolveSwitch({ label, of: option.of }, next, view)!.on);
        expect(on, `${id}: ${label}`).toEqual([{ label, of }]);
      }
    }
    for (const item of play.switches ?? []) {
      const resolved = resolveSwitch(item, document, view);
      expect(resolved, `${id}: ${item.label}`).toBeDefined();
      const next = apply(document, resolved!.change(!resolved!.on));
      expect(resolveSwitch(item, next, view)?.on, `${id}: ${item.label}`).toBe(!resolved!.on);
    }
  }
});

test('the wrecking ball opens the city at its own speed of time, and charges at theirs', () => {
  const { document, view } = open('city-collapse');
  const tool = catalog
    .find(({ id }) => id === 'city-collapse')!
    .play!.choices!.find(({ label }) => label === 'Wreck it with')!;
  const pick = (from: FieldDocument, value: string) =>
    apply(from, resolveChoice(tool, from, view)!.pick(value));
  const time = (from: FieldDocument) =>
    resolveSlider({ label: 'Time', role: '@grid.params.pace' }, from, view)!.value;
  const ball = pick(document, '1');
  expect([time(document), time(ball), time(pick(ball, '0'))]).toEqual([0.4, 0.7, 0.4]);
});

test('more wind keeps the steps a second of the tunnel', () => {
  const steps = (root: FieldDocument) => lbmStepsPerSecond(sceneGrids(root)[0].node.grid);
  // The Kármán street has a lattice speed of its own.
  for (const id of ['grid-lbm-wind-tunnel', 'grid-lbm-karman']) {
    const { document, view } = open(id);
    const wind = resolveSlider({ label: 'Wind', role: '@grid.wind' }, document, view)!;
    expect(steps(apply(document, wind.change(0.55))), id).toBeCloseTo(steps(document));
  }
});

test('scene descriptions fit on the card', () => {
  for (const { id, description } of catalog) {
    expect((description ?? '').length, id).toBeLessThanOrEqual(280);
  }
});

test('hints are at most two sentences and name no key, tool or tab', () => {
  for (const { id, tryThis, play } of catalog) {
    expect(tryThis, id).toBeTruthy();
    const picked = play?.choices?.flatMap((item) =>
      item.role === undefined && item.among === undefined
        ? []
        : item.options.flatMap((option: { tryThis?: string }) => option.tryThis ?? []),
    );
    for (const hint of [tryThis!, ...(picked ?? [])]) {
      expect(hint, id).not.toMatch(
        /\bPress\b|\b[A-Z] key\b|\bTouch\b|\bProbe\b|\bObjects\b|\bX-ray\b|\bLook tab\b/,
      );
      expect(hint.match(/[.!?](\s|$)/g)?.length, id).toBeLessThanOrEqual(2);
    }
  }
});

test('every way to show a scene says in one or two plain sentences what one sees', () => {
  for (const [family, { views }] of Object.entries(desktopPresetFamilies)) {
    for (const { id, hint } of views) {
      const name = `${family}/${id}`;
      expect(hint.length, name).toBeLessThanOrEqual(54);
      expect(hint.match(/[.!?](\s|$)/g)?.length, name).toBeLessThanOrEqual(2);
      expect(hint, name).not.toMatch(
        /palette|ribbon|\bcurl\b|divergence|gradient|scalar|vector|viridis|inferno|magma|berlin|ψ|normali/i,
      );
    }
  }
});

test('a scene without a record still offers the settings of its kind', () => {
  const { document, view } = open('grid-fluid-room');
  expect(familyPlay(document, view).sliders.map(({ label }) => label)).toEqual([
    'Fan',
    'AC air',
    'Window opening',
    'Outside',
  ]);
});

test('a scene that waits can be started without its record, as in an opened recipe', () => {
  const { document, view } = open('grid-whispering-gallery');
  expect(familyPlay(document, view).events?.[0].buttons).toEqual([{ label: 'Start', event: 'start' }]);
});

test('a wave front moves as one and keeps its soft edges', () => {
  const { document, view } = open('grid-optical-ring-drop');
  const amplitudes = (root: FieldDocument) =>
    JSON.stringify(root)
      .match(/"amplitude":\[[^,]+/g)!
      .map((text) => Number(text.split('[')[1]));
  const front = selectedObject(document, view, ['ring-launch-3'])!;
  expect(front.name).toBe('Launch');
  const strength = resolveSlider(front.sliders[1], document, view)!;
  const before = amplitudes(document);
  const after = amplitudes(apply(document, strength.change(strength.value * 2)));
  after.forEach((value, index) => expect(value).toBeCloseTo(2 * before[index]));
});

test('the selected objects do not repeat a slider the card already has', () => {
  const { document, view } = open('grid-optical-half-adder');
  const { sliders } = catalog.find(({ id }) => id === 'grid-optical-half-adder')!.play!;
  const { selection } = initialMainRecipe('grid-optical-half-adder').workspace;
  expect(selectedObject(document, view, selection)!.sliders.map(({ role }) => role)).toEqual([
    'frequency',
    'strength',
  ]);
  expect(selectedObject(document, view, selection, sliders)!.sliders.map(({ role }) => role)).toEqual([
    'strength',
  ]);
});

test('a lower pitch leaves a repeating sound room for its longer pulse, and a higher one brings the rhythm back', () => {
  const { document, view } = open('grid-sound-open-air');
  const repeat = (root: FieldDocument) => JSON.stringify(root).match(/"repeat":([\d.]+)/)?.[1];
  const pitch = { label: 'Pitch', role: 'frequency', of: 'open-air-speaker' } as const;
  const low = apply(document, resolveSlider(pitch, document, view)!.change(0.2));
  expect(Number(repeat(low))).toBeCloseTo(15);
  expect(Number(repeat(apply(low, resolveSlider(pitch, low, view)!.change(0.5))))).toBeCloseTo(6);
});

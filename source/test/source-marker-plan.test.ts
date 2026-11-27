import { expect, test } from 'vite-plus/test';

import { radioStrengthOutputs } from '../app/emitter-skin';
import { initialMainRecipe } from '../app/main-controller';
import { planSceneCallouts, scenePresentationObjects } from '../app/scene-callout-plan';
import type { SourceMarker } from '../app/scene-presentation-overlay';
import {
  climbSelection,
  hitSourceMarker,
  planSourceMarkers,
  sourceMarkTypes,
} from '../app/source-marker-plan';
import { sourceColorHex } from '../colors';
import { defaultMotionSettings } from '../field';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene, createPoissonScene } from '../model/field-scenes';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createViewTransform, viewWorldToCss } from '../model/view-transform';
import { hatchbackForceRegions, hatchbacksInTunnel } from '../runtime/hatchback-geometry';
import { createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';

const view = createViewTransform(
  { x: 0.5, y: 0.5, zoom: 1 },
  { cssWidth: 240, cssHeight: 240, width: 240, height: 240 },
);
function scalar(id: string, patch: Partial<ScalarFieldObject> = {}): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
    gain: 1,
    offset: 0,
    ...patch,
  };
}
function group(
  id: string,
  children: readonly FieldObjectDefinition[],
  patch: Partial<FieldGroupDefinition> = {},
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    kind: 'group',
    aggregate: null,
    memberMotion: { mode: 'inherit' },
    children,
    ...patch,
  };
}
function fixture(children: readonly FieldObjectDefinition[] = [scalar('a'), scalar('b')]) {
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: group(
      'root',
      [
        scalar('painted', {
          producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
          motion: { mode: 'still' },
        }),
        group('living', children, { motion: { mode: 'still' } }),
      ],
      { motion: { mode: 'still' } },
    ),
  };
  return { document, state: createSpatialState(document.root) };
}
function marker(id: string, x: number, y: number): SourceMarker {
  return { id, x, y, color: '#64b5f6', selected: false, label: id };
}

test('projects committed nested rotated/scaled leaf centers through the canonical camera without mutating inputs', () => {
  const { document, state } = fixture([
    group('outer', [group('inner', [scalar('a', { color: '#64b5f6' })])]),
  ]);
  const committed = {
    ...state,
    update: 30,
    time: 0.5,
    poses: {
      ...state.poses,
      outer: { ...state.poses.outer, frame: { x: 0.6, y: 0.4, size: 2, rotation: Math.PI / 2 } },
      inner: { ...state.poses.inner, frame: { x: 0.75, y: 0.25, size: 0.5, rotation: Math.PI / 2 } },
      a: { ...state.poses.a, frame: { x: 0.75, y: 0.25, size: 0.01, rotation: 1.2 } },
    },
  };
  const cameraView = createViewTransform(
    { x: 0.8, y: 1, zoom: 2 },
    { cssWidth: 240, cssHeight: 160, width: 480, height: 320 },
  );
  const before = JSON.stringify({ document, committed });
  const markers = planSourceMarkers(document, committed, 'living', ['outer'], cameraView);
  const expected = viewWorldToCss(cameraView, { x: 0.85, y: 1.15 });
  expect(markers).toHaveLength(1);
  expect(markers[0].x).toBeCloseTo(expected.x, 10);
  expect(markers[0].y).toBeCloseTo(expected.y, 10);
  expect(markers[0]).toMatchObject({ id: 'a', color: '#64b5f6', selected: true, label: '1' });
  expect(planSourceMarkers(document, state, 'living', [], cameraView)[0].x).not.toBeCloseTo(markers[0].x, 5);
  expect(JSON.stringify({ document, committed })).toBe(before);
});

test('marks every marker faint when asked, at the same places', () => {
  const { document, state } = fixture([scalar('a')]);
  const plain = planSourceMarkers(document, state, 'living', [], view);
  const faint = planSourceMarkers(document, state, 'living', [], view, true);
  expect(plain[0].faint).toBeUndefined();
  expect(faint).toEqual(plain.map((entry) => ({ ...entry, faint: true })));
});

test('Sod diaphragm follows the common planar initial gas boundary', () => {
  const { document, workspace } = createFieldScene('grid-gas-dynamics-sod');
  const tube = (scene: FieldDocument) =>
    planSourceMarkers(
      scene,
      createSpatialState(scene.root),
      workspace.experiments.living,
      [],
      view,
      false,
      true,
    ).find(({ glassTube }) => glassTube)?.glassTube;
  expect(tube(document)?.diaphragm).toBeCloseTo(-0.3);
  const extended = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'left-strip', patch: { frame: { x: 0.2 } } },
  ]).document;
  expect(tube(extended)?.diaphragm).toBeCloseTo(-12.3);
  const partial = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'left-strip', patch: { frame: { y: 0 } } },
  ]).document;
  expect(tube(partial)?.diaphragm).toBeUndefined();
});

test('hatchback drag is attributed only while the accepted obstacle regions are separate', () => {
  const { document, workspace } = createFieldScene('grid-lbm-car');
  const drag = (scene: FieldDocument) => {
    const state = createSpatialState(scene.root);
    const frames = spatialWorldFrames(scene.root, state);
    const { enabled } = scenePresentationObjects(scene, workspace.experiments.living, state);
    const grid = enabled.get('grid-lbm-car-grid')!;
    if (grid.kind !== 'grid') {
      throw Error('Expected the wind tunnel grid');
    }
    const { bodies, isolated } = hatchbacksInTunnel(grid, enabled, frames, state);
    return isolated && hatchbackForceRegions(grid, frames.get(grid.id)!, bodies);
  };
  expect(drag(document)).toHaveLength(2);
  const overlap = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'follower-car', patch: { frame: { x: 0.3 } } },
  ]).document;
  expect(drag(overlap)).toBeUndefined();
});

test('an elastic cross-section follows the moved bound core and hides an absent restart source', () => {
  const { document, workspace } = createFieldScene('grid-elastic-earth');
  const plan = (scene: FieldDocument) =>
    planSourceMarkers(
      scene,
      createSpatialState(scene.root),
      workspace.experiments.living,
      [],
      view,
      false,
      true,
    ).find((marker) => marker.elastic)?.elastic;
  const initial = plan(document)!;
  expect(initial.rock).toMatchObject({ circle: true, liquid: true, pSpeed: 0.45 });
  expect(initial.source?.label).toBe('Fault slip');
  const edited = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'core', patch: { frame: { x: 0.65 } } },
    {
      kind: 'patch-grid-parameter',
      target: 'grid-elastic-earth-grid',
      parameter: 'sourceStrength',
      value: 0,
    },
  ]).document;
  expect(plan(edited)?.rock?.box.x).toBeCloseTo(initial.rock!.box.x + 24);
  expect(plan(edited)?.source).toBeUndefined();
});

test('numbers all Living leaves stably across disabled subtrees while drawing only enabled descendants', () => {
  const a = scalar('a'),
    b = scalar('b'),
    c = scalar('c');
  const hidden = fixture([group('hidden', [a, b], { enabled: false }), c]);
  const shown = fixture([group('hidden', [a, b]), c]);
  const disabledLeaf = fixture([a, { ...b, enabled: false }, c]);
  expect(
    planSourceMarkers(hidden.document, hidden.state, 'living', [], view).map(({ id, label }) => [id, label]),
  ).toEqual([['c', '3']]);
  expect(
    planSourceMarkers(shown.document, shown.state, 'living', [], view).map(({ id, label }) => [id, label]),
  ).toEqual([
    ['a', '1'],
    ['b', '2'],
    ['c', '3'],
  ]);
  expect(
    planSourceMarkers(disabledLeaf.document, disabledLeaf.state, 'living', [], view).map(({ id, label }) => [
      id,
      label,
    ]),
  ).toEqual([
    ['a', '1'],
    ['c', '3'],
  ]);
  const rootOff = { ...shown.document, root: { ...shown.document.root, enabled: false } };
  expect(planSourceMarkers(rootOff, shown.state, 'living', [], view)).toEqual([]);
  const livingOff = {
    ...shown.document,
    root: {
      ...shown.document.root,
      children: shown.document.root.children.map((node) =>
        node.id === 'living' ? { ...node, enabled: false } : node,
      ),
    },
  };
  expect(planSourceMarkers(livingOff, shown.state, 'living', [], view)).toEqual([]);
});

test('selection highlights descendants of selected ancestors without leaking to siblings or the other branch', () => {
  const { document, state } = fixture([group('nested', [scalar('a')]), scalar('b')]);
  const selection = (ids: readonly string[]) =>
    planSourceMarkers(document, state, 'living', ids, view).map(({ selected }) => selected);
  expect(selection(['a'])).toEqual([true, false]);
  expect(selection(['nested'])).toEqual([true, false]);
  expect(selection(['living'])).toEqual([true, true]);
  expect(selection(['root'])).toEqual([true, true]);
  expect(selection(['painted', 'unknown'])).toEqual([false, false]);
});

test('scalar, vector and complex leaves remain markers regardless of zero/negative strength or tiny/large size', () => {
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('flow'),
    kind: 'vector-field',
    frame: { x: 0.5, y: 0.5, size: 0.001, rotation: 0 },
    producer: { kind: 'velocity', kernel: 'vortex', strength: -1, scale: 1, seed: 7 },
  };
  const wave: FieldObjectDefinition = {
    ...scalarObjectDefaults('wave'),
    kind: 'complex-field',
    producer: {
      kind: 'complex-wave',
      geometry: 'plane',
      coefficient: [0, 0],
      wavenumber: 1,
      angularFrequency: 1,
    },
  };
  const { document, state } = fixture([
    scalar('zero', { gain: 0 }),
    scalar('negative', { gain: -2, frame: { x: 0.5, y: 0.5, size: 10, rotation: 0 } }),
    flow,
    wave,
  ]);
  const markers = planSourceMarkers(document, state, 'living', [], view);
  expect(markers.map(({ id, label }) => [id, label])).toEqual([
    ['zero', '1'],
    ['negative', '2'],
    ['flow', '3'],
    ['wave', '4'],
  ]);
  expect(markers.every(({ x, y }) => x === 120 && y === 120)).toBe(true);
  expect(markers.map(({ id, color }) => color === sourceColorHex({ id }))).toEqual([true, true, true, true]);
  expect(hitSourceMarker(markers, view, { x: 134, y: 120 })).toBe('wave');
  expect(hitSourceMarker(markers, view, { x: 134.01, y: 120 })).toBeUndefined();
  expect(hitSourceMarker(markers, view, { x: 220, y: 120 })).toBeUndefined();
});

test('planning and fixed-radius hits are independent of physical DPR', () => {
  const { document, state } = fixture();
  const highDpi = createViewTransform(view.camera, { ...view.raster, width: 480, height: 480 });
  const normal = planSourceMarkers(document, state, 'living', [], view);
  expect(planSourceMarkers(document, state, 'living', [], highDpi)).toEqual(normal);
  for (const point of [
    { x: 120, y: 120 },
    { x: 134, y: 120 },
    { x: 134.01, y: 120 },
  ]) {
    expect(hitSourceMarker(normal, highDpi, point)).toBe(hitSourceMarker(normal, view, point));
  }
});

test('Capacitor Skins shows the accepted plates and hits their ends while Markers keeps the center dots', () => {
  const { document, workspace } = createPoissonScene('grid-poisson-capacitor');
  const state = createSpatialState(document.root);
  const living = workspace.experiments.living;
  const skins = planSourceMarkers(document, state, living, [], view, false, true);
  const markers = planSourceMarkers(document, state, living, [], view);
  const live = skins.find(({ id }) => id === 'live-strip')!;
  const end = { x: live.x + 0.3 * view.pixelsPerWorld, y: live.y };
  expect(skins.filter(({ metalPlate }) => metalPlate).map(({ id }) => id)).toEqual([
    'live-strip',
    'ground-strip',
  ]);
  expect(hitSourceMarker(skins, view, end)).toBe(live.id);
  expect(hitSourceMarker(markers, view, end)).toBeUndefined();
  const dot = marker('dot', end.x, end.y);
  expect(hitSourceMarker([dot, live], view, end)).toBe(live.id);
  expect(hitSourceMarker([live, dot], view, end)).toBe(dot.id);
});

test('Gray–Scott dish follows the accepted lattice and selects only its rim', () => {
  const { document, workspace } = createFieldScene('grid-gray-scott-coral');
  const living = workspace.experiments.living;
  const grid = validateFieldDocument(document, workspace.experiments).get('grid-gray-scott-coral-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the Gray–Scott grid fixture');
  }
  const altered = applyFieldEdits(document, [
    {
      kind: 'replace-grid',
      target: grid.id,
      grid: {
        ...grid.grid,
        size: 257,
        extent: { width: 0.73, height: 0.448 },
        params: { ...grid.grid.params, feed: 13, kill: 14 },
      },
    },
  ]).document;
  const state = createSpatialState(altered.root);
  const dish = planSourceMarkers(altered, state, living, [], view, false, true).find(
    ({ petriDish }) => petriDish,
  )!;
  expect(dish.petriDish).toMatchObject({ feed: 13, kill: 14, rotation: 0 });
  const { halfWidth, halfHeight } = dish.petriDish!;
  expect(halfWidth).toBeCloseTo((188 * view.pixelsPerWorld) / (2 * 257));
  expect(halfHeight).toBeCloseTo((115 * view.pixelsPerWorld) / (2 * 257));
  expect(dish.x).toBeCloseTo(120);
  expect(dish.y).toBeCloseTo(120 + view.pixelsPerWorld / (2 * 257));
  expect(hitSourceMarker([dish], view, { x: dish.x, y: dish.y - halfHeight - 5 })).toBe(grid.id);
  expect(hitSourceMarker([dish], view, { x: dish.x, y: dish.y - halfHeight - 7 })).toBeUndefined();
  expect(hitSourceMarker([dish], view, { x: dish.x, y: dish.y })).toBeUndefined();
  expect(planSourceMarkers(altered, state, living, [], view).some(({ petriDish }) => petriDish)).toBe(false);
});

test('the Heater artwork follows the closed grid and enabled Dye source', () => {
  const { document, workspace } = createFieldScene('grid-fluid-heater');
  const living = workspace.experiments.living;
  const grid = validateFieldDocument(document, workspace.experiments).get('grid-fluid-heater-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the Heater fluid grid');
  }
  const pane = createViewTransform(
    { x: 0.5, y: 0.5, zoom: 0.7 },
    { cssWidth: 240, cssHeight: 240, width: 240, height: 240 },
  );
  const plan = (scene: FieldDocument, skins = true) =>
    planSourceMarkers(scene, createSpatialState(scene.root), living, [], pane, false, skins);
  const before = plan(document);
  const room = before.find(({ heaterRoom }) => heaterRoom)!;
  const radiator = before.find(({ radiator }) => radiator)!;
  expect(room.heaterRoom?.halfWidth).toBeCloseTo(pane.pixelsPerWorld / 2);
  expect(radiator.radiator?.halfWidth).toBeCloseTo(pane.pixelsPerWorld * 0.1);
  expect(hitSourceMarker(before, pane, { x: room.x + room.heaterRoom!.halfWidth + 3, y: room.y })).toBe(
    grid.id,
  );
  expect(hitSourceMarker(before, pane, { x: room.x, y: room.y })).toBeUndefined();
  expect(hitSourceMarker(before, pane, { x: radiator.x + 10, y: radiator.y })).toBe('heater-strip');
  const rounded = applyFieldEdits(document, [
    { kind: 'patch-scalar-values', targets: ['heater-strip'], patch: { offset: 0.02 } },
    { kind: 'patch-scalar-aggregate', target: 'heater', patch: { offset: -0.01 } },
  ]).document;
  const larger = plan(rounded).find(({ radiator }) => radiator)!;
  const radius = pane.pixelsPerWorld * 0.01;
  expect(larger.radiator?.halfWidth).toBeCloseTo(radiator.radiator!.halfWidth + radius);
  expect(larger.radiator?.cornerRadius).toBeCloseTo(radius);
  const edge = { x: larger.x + larger.radiator!.halfWidth - radius / 4, y: larger.y };
  expect(hitSourceMarker([larger], pane, edge)).toBe('heater-strip');
  expect(
    hitSourceMarker([larger], pane, { ...edge, y: larger.y + larger.radiator!.halfHeight }),
  ).toBeUndefined();
  const unbound = applyFieldEdits(document, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(unbound).some(({ radiator }) => radiator)).toBe(false);
  expect(plan(unbound).some(({ heaterRoom }) => heaterRoom)).toBe(true);
  const open = applyFieldEdits(document, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, edges: 'open' } },
  ]).document;
  expect(plan(open).some(({ heaterRoom }) => heaterRoom)).toBe(false);
  expect(plan(open).some(({ radiator }) => radiator)).toBe(true);
  expect(plan(document, false).some(({ radiator, heaterRoom }) => radiator || heaterRoom)).toBe(false);
});

test('quantum apparatus follows packet and detector cells, and slit artwork follows the bound wall', () => {
  const { document, workspace } = createFieldScene('quantum-hits');
  const living = workspace.experiments.living;
  const grid = validateFieldDocument(document, workspace.experiments).get('quantum-hits-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the quantum detector grid');
  }
  const edited = applyFieldEdits(document, [
    {
      kind: 'replace-grid',
      target: grid.id,
      grid: {
        ...grid.grid,
        params: { ...grid.grid.params, packetX: 0.25, packetY: 0.7, screenX: 0.8, fireRepeatedly: 0 },
      },
    },
  ]).document;
  const plan = (scene: FieldDocument, skins = true) =>
    planSourceMarkers(scene, createSpatialState(scene.root), living, [], view, false, skins);
  const art = plan(edited);
  const apparatus = art.find(({ quantum }) => quantum)!.quantum!;
  expect(apparatus.gun.x).toBeCloseTo(((1 + 0.25 * 255) * 240) / 256);
  expect(apparatus.gun.y).toBeCloseTo(((1 + 0.7 * 255) * 240) / 256);
  expect(apparatus.gun.repeats).toBe(false);
  expect(apparatus.detector.x).toBeCloseTo(((1 + 204) * 240) / 256);
  expect(hitSourceMarker(art, view, { x: apparatus.gun.x - 24, y: apparatus.gun.y })).toBe(grid.id);
  expect(hitSourceMarker(art, view, { x: apparatus.detector.x, y: 90 })).toBe(grid.id);
  expect(hitSourceMarker(art, view, { x: 96, y: 60 })).toBe('wall-low');
  expect(hitSourceMarker(art, view, { x: 96, y: 83 })).toBeUndefined();
  const unbound = applyFieldEdits(edited, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(unbound).filter(({ boundWall }) => boundWall)).toHaveLength(0);
  expect(plan(edited, false).some(({ quantum, boundWall }) => quantum || boundWall)).toBe(false);
});

test('radio skins follow emitter units and admit only strength outputs', () => {
  const radio = createFieldScene('wifi-router');
  const deadSpots = createFieldScene('wifi-dead-spots');
  const plan = (scene: FieldDocument, living: string) => {
    const state = createSpatialState(scene.root);
    const objects = scenePresentationObjects(scene, living, state);
    const markers = planSourceMarkers(scene, state, living, [], view, false, true, objects);
    const radioIds = new Set(markers.filter(({ device }) => device?.kind === 'router').map(({ id }) => id));
    return { markers, outputs: radioStrengthOutputs(objects.enabled, radioIds) };
  };
  const { document, workspace } = radio;
  const living = workspace.experiments.living;
  const grid = validateFieldDocument(document, workspace.experiments).get('wifi-router-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the Router wave grid');
  }
  const builtIn = plan(document, living);
  const router = builtIn.markers.find(({ device }) => device)!;
  expect(router.device).toMatchObject({ kind: 'router', label: 'Router · 3.75 GHz' });
  expect(hitSourceMarker(builtIn.markers, view, { x: router.x - 18, y: router.y - 24 })).toBe(router.id);
  expect(builtIn.outputs).not.toContainEqual({ object: grid.id, output: 'value' });
  const sound = applyFieldEdits(document, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, units: 'sound' } },
  ]).document;
  expect(plan(sound, living).markers.find(({ device }) => device)?.device?.kind).toBe('speaker');
  const scaled = applyFieldEdits(document, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, units: 'scaled' } },
  ]).document;
  expect(plan(scaled, living).markers.some(({ device }) => device)).toBe(false);
  expect(plan(deadSpots.document, deadSpots.workspace.experiments.living).outputs).toContainEqual({
    object: 'wifi-dead-spots-view',
    output: 'value',
  });
});

test('Gas partition selection follows the editable wall gap and the closed grid', () => {
  const { document, workspace } = createFieldScene('grid-gas-box');
  const living = workspace.experiments.living;
  const grid = validateFieldDocument(document, workspace.experiments).get('grid-gas-box-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the gas grid');
  }
  const pane = createViewTransform(
    { x: 0.5, y: 0.5, zoom: 0.7 },
    { cssWidth: 240, cssHeight: 240, width: 240, height: 240 },
  );
  const plan = (scene: FieldDocument) =>
    planSourceMarkers(scene, createSpatialState(scene.root), living, [], pane, false, true);
  const before = plan(document);
  expect(before.find(({ gasBox }) => gasBox)?.gasBox?.count).toBe(20000);
  expect(hitSourceMarker(before, pane, { x: 120, y: 104 })).toBe('wall-top');
  expect(hitSourceMarker(before, pane, { x: 120, y: 120 })).toBeUndefined();
  expect(hitSourceMarker(before, pane, { x: 120, y: 144 })).toBe('wall-bottom');
  const widened = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'wall-top', patch: { frame: { y: 0.08 } } },
  ]).document;
  expect(hitSourceMarker(plan(widened), pane, { x: 120, y: 104 })).toBeUndefined();
  const unbound = applyFieldEdits(widened, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(unbound).some(({ boundWall }) => boundWall?.kind === 'gas-partition')).toBe(false);
  expect(plan(unbound).some(({ gasBox }) => gasBox)).toBe(true);
});

test('Sunny pool rings select actual bound emitters and disappear when they are disconnected', () => {
  const { document, workspace } = createFieldScene('caustics-pool');
  const living = workspace.experiments.living;
  const grid = validateFieldDocument(document, workspace.experiments).get('caustics-pool-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the Sunny pool grid');
  }
  const plan = (scene: FieldDocument, skins = true) =>
    planSourceMarkers(scene, createSpatialState(scene.root), living, [], view, false, skins);
  const before = plan(document);
  expect(before.find(({ poolRim }) => poolRim)?.id).toBe(grid.id);
  expect(before.filter(({ drip }) => drip).map(({ id }) => id)).toEqual([
    'drip-1',
    'drip-2',
    'drip-3',
    'drip-4',
  ]);
  const after = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'drip-1', patch: { frame: { x: 0.45, y: 0.3 } } },
    { kind: 'set-enabled', targets: ['drip-2'], enabled: false },
  ]).document;
  const rings = plan(after).filter(({ drip }) => drip);
  expect(rings).toHaveLength(3);
  expect(rings[0]).toMatchObject({ x: 108, y: 72, id: 'drip-1' });
  expect(hitSourceMarker(rings, view, { x: 118, y: 72 })).toBe('drip-1');
  const mirrored = applyFieldEdits(after, [
    { kind: 'set-symmetry', symmetry: { mirrors: 1, twins: 'same' } },
  ]).document;
  const [mirror] = plan(mirrored).find(({ id }) => id === 'drip-1')!.dripImages!;
  expect(mirror.x).toBeCloseTo(132);
  expect(mirror.y).toBeCloseTo(72);
  expect(hitSourceMarker(plan(mirrored), view, mirror)).toBeUndefined();
  expect(plan(after, false).some(({ drip, poolRim }) => drip || poolRim)).toBe(false);
  const unbound = applyFieldEdits(after, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(unbound).some(({ drip }) => drip)).toBe(false);
  expect(plan(unbound).some(({ poolRim }) => poolRim)).toBe(true);
});

test('Capacitor callouts follow the accepted mapping and binding and fade at the pane edge', () => {
  const { document, workspace } = createPoissonScene('grid-poisson-capacitor');
  const living = workspace.experiments.living;
  const plan = (scene: FieldDocument, pane = view) => {
    const state = createSpatialState(scene.root);
    const markers = planSourceMarkers(scene, state, living, [], pane, false, true);
    return {
      markers,
      callouts: planSceneCallouts(scene, state, pane, scenePresentationObjects(scene, living, state)),
    };
  };
  const before = plan(document);
  expect(before.callouts.map(({ text }) => text)).toEqual(['+1 V', '0 V · ground', 'Fringe field']);
  expect(before.callouts[0].point.y).toBeLessThan(before.callouts[1].point.y);
  const grid = validateFieldDocument(document, workspace.experiments).get('grid-poisson-capacitor-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the Poisson grid fixture');
  }
  const rebound = applyFieldEdits(document, [
    {
      kind: 'replace-grid',
      target: grid.id,
      grid: {
        ...grid.grid,
        inputs: { conductor: { object: 'ground-plate', mapping: { held: -0.25, level: 0 } } },
      },
    },
  ]).document;
  const after = plan(rebound);
  expect(after.markers.filter(({ metalPlate }) => metalPlate).map(({ id }) => id)).toEqual(['ground-strip']);
  expect(after.callouts[0]).toMatchObject({ text: '-0.25 V', point: before.callouts[1].point });
  const plain = applyFieldEdits(rebound, [
    { kind: 'set-object-appearance', target: 'ground-plate', appearance: null },
  ]).document;
  expect(plan(plain).markers.some(({ metalPlate }) => metalPlate)).toBe(false);
  expect(plan(plain).callouts[0]).toEqual(after.callouts[0]);
  const disabled = applyFieldEdits(rebound, [
    { kind: 'set-enabled', targets: ['ground-plate'], enabled: false },
  ]).document;
  expect(plan(disabled).callouts.map(({ text }) => text)).toEqual(['Fringe field']);
  const nearEdge = (pixels: number) =>
    createViewTransform(
      { ...view.camera, x: 0.72 + (view.center.x - pixels) / view.pixelsPerWorld },
      view.raster,
    );
  expect(plan(document, nearEdge(12)).callouts.find(({ id }) => id === 'fringe')?.opacity).toBeCloseTo(0.5);
  expect(plan(document, nearEdge(-1)).callouts.find(({ id }) => id === 'fringe')).toBeUndefined();
});

test('Glass lens and emitter bar use the accepted bindings as draggable group skins', () => {
  const { document, workspace } = createFieldScene('grid-glass-lens');
  const living = workspace.experiments.living;
  const plan = (scene: FieldDocument, skins = true) =>
    planSourceMarkers(scene, createSpatialState(scene.root), living, [], view, false, skins);
  const original = plan(document);
  const lens = original.find(({ glassLens }) => glassLens)!;
  const bar = original.find(({ emitterBar }) => emitterBar)!;
  expect(original.map(({ id }) => id)).toEqual(['grid-glass-lens-grid', 'lens', 'grid-glass-lens-emitters']);
  expect(lens.glassLens?.index).toBeCloseTo(1.778, 2);
  expect(hitSourceMarker(original, view, { x: lens.x, y: lens.y })).toBe('lens');
  expect(hitSourceMarker(original, view, { x: bar.x, y: bar.y + 60 })).toBe(bar.id);
  expect(plan(document, false).map(({ id }) => id)).toContain('front-1');

  const edited = applyFieldEdits(document, [
    { kind: 'patch-scalar-aggregate', target: 'lens', patch: { gain: 3.5 } },
    { kind: 'patch-spatial-transform', target: 'lens', patch: { frame: { y: 0.62 } } },
  ]).document;
  const moved = plan(edited).find(({ glassLens }) => glassLens)!;
  expect(moved.y - lens.y).toBeCloseTo(0.12 * view.pixelsPerWorld);
  expect(moved.glassLens?.index).toBeCloseTo(1 + (lens.glassLens!.index - 1) / 2);
  const grid = validateFieldDocument(edited, workspace.experiments).get('grid-glass-lens-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the wave grid fixture');
  }
  const detached = applyFieldEdits(edited, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(detached).some(({ glassLens, emitterBar }) => glassLens || emitterBar)).toBe(false);
});

test('Field lines wire marks and magnet poles follow the signed source and accepted rotation', () => {
  const { document, workspace } = initialMainRecipe('field-lines');
  const living = workspace.experiments.living;
  const plan = (scene: FieldDocument, skins = true) =>
    planSourceMarkers(scene, createSpatialState(scene.root), living, [], view, false, skins);
  const drawn = plan(document);
  const currents = drawn.filter(({ wireCurrent }) => wireCurrent !== undefined);
  expect(currents.map(({ wireCurrent }) => Math.sign(wireCurrent!))).toEqual([1, -1]);
  const magnet = drawn.find((marker) => marker.magnet)!;
  expect(magnet.magnet?.northAtPositiveX).toBe(true);
  expect(plan(document, false).some(({ magnet, wireCurrent }) => magnet || wireCurrent !== undefined)).toBe(
    false,
  );

  const edited = applyFieldEdits(document, [
    { kind: 'patch-scalar-values', targets: [currents[0].id], patch: { gain: 0 } },
    { kind: 'patch-scalar-values', targets: [magnet.id], patch: { gain: -1 } },
    { kind: 'patch-spatial-transform', target: magnet.id, patch: { frame: { rotation: Math.PI / 2 } } },
  ]).document;
  const next = plan(edited);
  expect(next.find(({ id }) => id === currents[0].id)?.wireCurrent).toBe(0);
  const rotated = next.find(({ id }) => id === magnet.id)!;
  expect(rotated.magnet).toMatchObject({ northAtPositiveX: false, rotation: Math.PI / 2 });
  expect(hitSourceMarker(next, view, { x: rotated.x, y: rotated.y + rotated.magnet!.halfWidth - 1 })).toBe(
    magnet.id,
  );
  expect(
    hitSourceMarker(next, view, { x: rotated.x + rotated.magnet!.halfWidth - 1, y: rotated.y }),
  ).toBeUndefined();
});

test('Solar system separates body contact radius, current mass, and starting orbital guides', () => {
  const { document, workspace } = createFieldScene('gravity-solar-system');
  const living = workspace.experiments.living;
  const plan = (scene: FieldDocument, state = createSpatialState(scene.root), skins = true) =>
    planSourceMarkers(scene, state, living, [], view, false, skins);
  const before = plan(document);
  expect(before.filter(({ solar }) => solar)).toHaveLength(9);
  expect(before.filter(({ solar }) => solar?.orbit)).toHaveLength(8);
  expect(plan(document, undefined, false).every(({ solar }) => !solar)).toBe(true);
  const sun = before.find(({ id }) => id === 'sun')!;
  const earth = before.find(({ id }) => id === 'earth')!;
  expect(sun.solar?.radius).toBeCloseTo(0.03 * view.pixelsPerWorld);
  expect(earth.solar?.radius).toBe(4);
  expect(earth.solar?.orbit?.rx).toBeCloseTo(0.145 * view.pixelsPerWorld);
  expect(hitSourceMarker(before, view, { x: sun.x + 6, y: sun.y })).toBe('sun');

  const initial = createSpatialState(document.root);
  const merged = {
    ...initial,
    poses: {
      ...initial.poses,
      sun: { ...initial.poses.sun, absorbedStrength: 0.5 },
      earth: { ...initial.poses.earth, frame: { ...initial.poses.earth.frame, y: 0.65 } },
    },
  };
  const after = plan(document, merged);
  const star = after.find(({ id }) => id === 'sun')!;
  const planet = after.find(({ id }) => id === 'earth')!;
  expect(star.solar).toMatchObject({ mass: 1.5, radius: sun.solar!.radius });
  expect(planet.y).not.toBe(earth.y);
  expect(planet.solar?.orbit).toEqual(earth.solar?.orbit);

  const inertial = applyFieldEdits(document, [
    {
      kind: 'patch-motion',
      targets: ['gravity-solar-system-system'],
      patch: { memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, forceStrength: 0 } } },
    },
  ]).document;
  expect(plan(inertial).every(({ solar }) => !solar?.orbit)).toBe(true);
  const softened = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'sun', patch: { frame: { size: 0.2 } } },
  ]).document;
  expect(plan(softened).find(({ id }) => id === 'earth')?.solar?.orbit).toBeUndefined();
});

test('hits choose the nearest circle within 14 CSS pixels and later-drawn markers on equal distance', () => {
  const markers = [marker('left', 100, 120), marker('right', 120, 120)];
  expect(hitSourceMarker(markers, view, { x: 106, y: 120 })).toBe('left');
  expect(hitSourceMarker(markers, view, { x: 110, y: 120 })).toBe('right');
  expect(hitSourceMarker([...markers].toReversed(), view, { x: 110, y: 120 })).toBe('left');
  expect(
    hitSourceMarker([marker('bottom', 120, 120), marker('top', 120, 120)], view, { x: 120, y: 120 }),
  ).toBe('top');
  expect(hitSourceMarker([marker('a', 120, 120)], view, { x: 120, y: 134 })).toBe('a');
  expect(hitSourceMarker(markers, view, { x: 200, y: 200 })).toBeUndefined();
  expect(hitSourceMarker([], view, { x: 120, y: 120 })).toBeUndefined();
});

test('clip gates all four edges in CSS pixels while partially clipped marker centers stay absolute', () => {
  const markers = [
    marker('left', 5.25, 120),
    marker('right', 234.75, 120),
    marker('top', 120, 5.25),
    marker('bottom', 120, 234.75),
  ];
  for (const [point, id] of [
    [{ x: 0, y: 120 }, 'left'],
    [{ x: 240, y: 120 }, 'right'],
    [{ x: 120, y: 0 }, 'top'],
    [{ x: 120, y: 240 }, 'bottom'],
  ] as const) {
    expect(hitSourceMarker(markers, view, point)).toBe(id);
  }
  for (const point of [
    { x: -0.01, y: 120 },
    { x: 240.01, y: 120 },
    { x: 120, y: -0.01 },
    { x: 120, y: 240.01 },
  ]) {
    expect(hitSourceMarker(markers, view, point)).toBeUndefined();
  }
  const rectangular = createViewTransform(view.camera, {
    cssWidth: 240,
    cssHeight: 120,
    width: 480,
    height: 240,
  });
  expect(hitSourceMarker([marker('top', 100, 2)], rectangular, { x: 100, y: 0 })).toBe('top');
  expect(hitSourceMarker([marker('top', 100, 2)], rectangular, { x: 100, y: -0.01 })).toBeUndefined();
});

test('does not select offscreen or nonfinite anchors and propagates missing committed-pose failures', () => {
  const markers = [
    marker('offscreen', -100, 120),
    marker('invalid', NaN, 120),
    marker('infinite', Infinity, 120),
  ];
  expect(hitSourceMarker(markers, view, { x: 10, y: 120 })).toBeUndefined();
  expect(hitSourceMarker([marker('a', 120, 120)], view, { x: NaN, y: 120 })).toBeUndefined();
  expect(hitSourceMarker([marker('a', 120, 120)], view, { x: 120, y: Infinity })).toBeUndefined();
  const { document, state } = fixture();
  expect(() => planSourceMarkers(document, { ...state, poses: {} }, 'living', [], view)).toThrow(
    /Missing runtime pose/,
  );
});

test('sink, vortex, noise blob, wire and dipole markers carry their glyph and a wall carries a dashed segment that sways with time', () => {
  const influence = (formula: string) => ({
    producer: { kind: 'influence' as const, formula, code: '', softness: 0.12 },
    frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 },
  });
  const { document, state } = fixture([
    scalar('sink', influence('sink')),
    scalar('vortex', influence('vortex')),
    scalar('noise', influence('noiseBlob')),
    scalar('wall', influence('wall')),
    scalar('wire', influence('wire')),
    scalar('dipole', influence('dipole')),
    scalar('plain'),
  ]);
  const at = (time: number) => planSourceMarkers(document, { ...state, time }, 'living', [], view);
  expect(at(0).map(({ glyph }) => glyph)).toEqual(['↓', '↻', '~', undefined, '⊙', '↔', undefined]);
  const [start, end] = at(0)[3].wall!;
  // Half-length 2.2 sizes = 0.22 world units = 52.8 CSS pixels either side, level at time 0.
  expect(end.x - start.x).toBeCloseTo(105.6, 3);
  expect(end.y).toBeCloseTo(start.y, 3);
  expect(at(Math.PI * 2.5)[3].wall![1].y).not.toBeCloseTo(start.y, 1);
  expect(at(0)[6].wall).toBeUndefined();
});

test('a source a merge removed loses its marker until Reset and keeps the others numbered as before', () => {
  const { document, state } = fixture([scalar('a'), scalar('b'), scalar('c')]);
  const merged = { ...state, poses: { ...state.poses, b: { ...state.poses.b, removed: true } } };
  expect(planSourceMarkers(document, merged, 'living', [], view).map(({ id, label }) => [id, label])).toEqual(
    [
      ['a', '1'],
      ['c', '3'],
    ],
  );
  expect(planSourceMarkers(document, state, 'living', [], view)).toHaveLength(3);
  // A removed group takes its subtree's markers with it, as a disabled one does.
  const nested = fixture([scalar('a'), group('inner', [scalar('b'), scalar('c')]), scalar('d')]);
  const gone = {
    ...nested.state,
    poses: { ...nested.state.poses, inner: { ...nested.state.poses.inner, removed: true } },
  };
  expect(
    planSourceMarkers(nested.document, gone, 'living', [], view).map(({ id, label }) => [id, label]),
  ).toEqual([
    ['a', '1'],
    ['d', '4'],
  ]);
});

test('the marker key lists the marked types among enabled Living sources only', () => {
  const typed = (id: string, formula: 'well' | 'sink', patch: Partial<ScalarFieldObject> = {}) =>
    scalar(id, { producer: { kind: 'influence', formula, code: '', softness: 0.2 }, ...patch });
  const { document, state } = fixture([
    scalar('charge'),
    typed('w', 'well'),
    typed('off', 'sink', { enabled: false }),
  ]);
  expect(sourceMarkTypes(document, state, 'living')).toEqual([['well', '•']]);
  expect(sourceMarkTypes(document, state, 'painted')).toEqual([]);
});

test('a click climbs from the piece through its groups and loops back below the living root', () => {
  const { document } = fixture([
    scalar('solo'),
    group('wing', [scalar('nose'), group('body', [scalar('top')])]),
  ]);
  const climb = (selection: string[]) => climbSelection(document, 'living', 'top', selection);
  expect(climb([])).toEqual({ covered: false, next: 'top' });
  expect(climb(['nose'])).toEqual({ covered: false, next: 'top' });
  expect(climb(['top'])).toEqual({ covered: true, next: 'body' });
  expect(climb(['body'])).toEqual({ covered: true, next: 'wing' });
  expect(climb(['wing'])).toEqual({ covered: true, next: 'top' });
  expect(climb(['living'])).toEqual({ covered: false, next: 'top' });
  expect(climbSelection(document, 'living', 'solo', ['solo'])).toEqual({ covered: true, next: 'solo' });
});

import { expect, test } from 'vite-plus/test';

import { radioStrengthOutputs } from '../app/emitter-skin';
import { initialMainRecipe } from '../app/main-controller';
import { planSceneCallouts, scenePresentationObjects } from '../app/scene-callout-plan';
import { paintScenePresentation, type SourceMarker } from '../app/scene-presentation-overlay';
import {
  climbSelection,
  grabAt,
  bubblesMovedBy,
  gridsStartedBy,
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
import { createFieldScene, createPoissonScene, fieldScenePresets } from '../model/field-scenes';
import { gridPresetDials } from '../model/grid-setup-preset';
import { scalarObjectDefaults } from '../model/scalar-document';
import { landHeight, thunderGround, thunderMetres } from '../model/thunder-scene';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../model/view-transform';
import { advanceSpatialState, createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';
import { windBodies, windForceRegions } from '../runtime/wind-bodies';
import { createScene } from '../scenes';

const view = createViewTransform(
  { x: 0.5, y: 0.5, zoom: 1 },
  { cssWidth: 240, cssHeight: 240, width: 240, height: 240 },
);
function scalar(id: string, patch: Partial<ScalarFieldObject> = {}): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', softness: 0.2 },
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
    version: 3,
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

test('each vehicle gets the force of its own stretch of the tunnel, and neither while they overlap', () => {
  const { document } = createFieldScene('grid-lbm-car');
  const regions = (rear: number) => {
    const scene = applyFieldEdits(document, [
      { kind: 'patch-spatial-transform', target: 'rear', patch: { frame: { x: rear } } },
    ]).document;
    const state = createSpatialState(scene.root);
    const frames = spatialWorldFrames(scene.root, state);
    const { enabled } = scenePresentationObjects(scene, document.root.id, state);
    const grid = enabled.get('grid-lbm-car-grid')!;
    if (grid.kind !== 'grid') {
      throw Error('Expected the wind tunnel grid');
    }
    const bodies = windBodies(grid, enabled, frames);
    expect(bodies.map(({ id, form }) => [id, form])).toEqual([
      ['front', 'front-van'],
      ['rear', 'rear-ahmed'],
    ]);
    return windForceRegions(grid, frames.get(grid.id)!, bodies, [1000, 440]);
  };
  const [front, rear] = regions(0.86)!;
  expect(front.x1).toBe(rear.x0);
  expect(front.x1).toBeGreaterThan(512 * (0.2 + 0.18 + 0.48));
  expect(rear.x0).toBeLessThan(512 * (0.86 - 0.17 + 0.48));
  expect(regions(0.4)).toBeUndefined();
});

test('a quake scene labels its ground and draws no number on its own things; a moved quake restarts it', () => {
  const { document } = createFieldScene('grid-elastic-earth');
  const plan = (scene: FieldDocument) =>
    planSourceMarkers(scene, createSpatialState(scene.root), document.root.id, [], view, false, true);
  const markers = plan(document);
  expect(markers.map(({ id }) => id)).toEqual(['grid-elastic-earth-grid']);
  const shadow = markers[0].quake!.shadows[0];
  const edited = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'quake', patch: { frame: { x: 0.8, y: 0.3 } } },
  ]).document;
  expect(plan(edited)[0].quake!.shadows[0].from).not.toBeCloseTo(shadow.from, 1);
  expect(gridsStartedBy(document, 'quake')).toEqual(['grid-elastic-earth-grid']);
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
  const { document } = createPoissonScene('grid-poisson-capacitor');
  const state = createSpatialState(document.root);
  const living = document.root.id;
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

test('the electric and flow scenes draw their bodies: rod, cloud, cage and cylinder', () => {
  const skins = (id: Parameters<typeof createFieldScene>[0], off?: string) => {
    const scene = createFieldScene(id).document,
      document = off
        ? applyFieldEdits(scene, [{ kind: 'set-enabled', targets: [off], enabled: false }]).document
        : scene;
    return planSourceMarkers(
      document,
      createSpatialState(document.root),
      document.root.id,
      [],
      view,
      false,
      true,
    );
  };
  const plates = (markers: readonly SourceMarker[]) =>
    markers.filter(({ metalPlate }) => metalPlate).map(({ id }) => id);
  const rod = skins('grid-poisson-lightning-rod');
  expect(plates(rod)).toEqual(['ground-plane', 'rod-base', 'rod-mid', 'rod-upper', 'rod-tip-point']);
  expect(rod.find(({ id }) => id === 'charge-cloud')?.cloud).toBeCloseTo(0.08 * view.pixelsPerWorld);

  const cage = skins('grid-poisson-faraday-cage');
  expect(plates(cage)).toEqual(['left-electrode-live', 'right-electrode-ground', 'cage-outer']);
  const { halfWidth, hole } = cage.find(({ id }) => id === 'cage-outer')!.metalPlate!;
  expect(hole! / halfWidth).toBeCloseTo(0.135 / 0.17);
  // The plates stay when the cage goes.
  expect(plates(skins('grid-poisson-faraday-cage', 'cage-ring'))).toEqual([
    'left-electrode-live',
    'right-electrode-ground',
  ]);
  expect(plates(skins('flow-cylinder'))).toEqual(['cylinder-core']);
  expect(plates(skins('grid-fluid-cylinder'))).toEqual(['cylinder-disc']);
});

test('point charges carry their sign and no number', () => {
  const { document } = initialMainRecipe('quadrupole');
  expect(createScene('quadrupole').look.frame?.objects).toBe('skins');
  const markers = planSourceMarkers(
    document,
    createSpatialState(document.root),
    document.root.id,
    [],
    view,
    false,
    true,
  );
  expect(markers.map(({ charge, label }) => [charge, label])).toEqual([
    [1, ''],
    [-1, ''],
    [1, ''],
    [-1, ''],
  ]);
});

test('Gray–Scott dish follows the accepted lattice and selects only its rim', () => {
  const { document } = createFieldScene('grid-gray-scott-coral');
  const living = document.root.id;
  const grid = validateFieldDocument(document).get('grid-gray-scott-coral-grid');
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
  expect(dish.petriDish).toMatchObject({ rotation: 0 });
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

test('the room skin keeps a switched-off device in place and a drag takes the drawn bodies', () => {
  const { document } = createFieldScene('grid-fluid-room');
  const pane = createViewTransform(
    { x: 0.43, y: 0.5, zoom: 0.8 },
    { cssWidth: 1600, cssHeight: 900, width: 1600, height: 900 },
  );
  const room = (scene: FieldDocument) => {
    const state = createSpatialState(scene.root);
    const objects = scenePresentationObjects(scene, scene.root.id, state);
    return planSceneCallouts(scene, state, pane, objects).find((sprite) => 'room' in sprite)!.room;
  };
  const devices = (scene: FieldDocument) =>
    Object.fromEntries(room(scene).devices.map(({ id, on }) => [id, on]));
  expect(devices(document)).toEqual({ 'room-ac': true, 'room-radiator': true, 'room-sash-tilted': true });
  const off = applyFieldEdits(document, [
    { kind: 'set-enabled', targets: ['room-ac', 'room-sash-tilted'], enabled: false },
    { kind: 'set-enabled', targets: ['room-sash-shut'], enabled: true },
  ]).document;
  expect(devices(off)).toEqual({ 'room-ac': false, 'room-radiator': true, 'room-sash-shut': false });
  const box = (scene: FieldDocument) => room(scene).devices.find(({ id }) => id === 'room-ac');
  expect(box(off)).toEqual({ ...box(document), on: false });
  // The unit drawn beside its outlet is taken through the room's own grab.
  expect(grabbed(document, 0.13, 0.22)).toBe('room-ac');
  expect(grabbed(document, 0.9, 0.9)).toBe('room-radiator');
  // The sash is worked by its own grip, never dragged off the wall.
  expect(grabbed(document, 1.406, 0.5, ['room-walls', 'room-outside', 'room-sash-tilted'])).toBeUndefined();
});

test('the room dials show °C and store the grid temperature; other Fluid scenes have none of them', () => {
  const { document } = createFieldScene('grid-fluid-room');
  const target = 'grid-fluid-room-grid';
  const role = '@input:leaks.mapping.outside';
  const grid = (scene: FieldDocument, id = target) => {
    const node = validateFieldDocument(scene).get(id);
    if (node?.kind !== 'grid') {
      throw Error('Expected the Fluid grid');
    }
    return node.grid;
  };
  expect(gridPresetDials(grid(document)).find((dial) => dial.role === role)).toMatchObject({
    min: 8,
    max: 36,
  });
  const winter = applyFieldEdits(document, [
    { kind: 'patch-grid-preset-dial', target, role, value: 8 },
  ]).document;
  expect(grid(winter).inputs.leaks!.mapping.outside).toBeCloseTo(-1);
  const heater = createFieldScene('grid-fluid-heater').document;
  expect(gridPresetDials(grid(heater, 'grid-fluid-heater-grid'))).toEqual([]);
});

test('the Heater artwork follows the closed grid and enabled Dye source', () => {
  const { document } = createFieldScene('grid-fluid-heater');
  const living = document.root.id;
  const grid = validateFieldDocument(document).get('grid-fluid-heater-grid');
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
  // The box is a whole number of cells wide.
  const { extent, size } = grid.grid;
  expect(room.heaterRoom?.halfWidth).toBeCloseTo(
    (pane.pixelsPerWorld * Math.round(extent.width * size)) / size / 2,
  );
  expect(radiator.radiator?.halfWidth).toBeCloseTo(pane.pixelsPerWorld * 0.1);
  expect(hitSourceMarker(before, pane, { x: room.x, y: room.y - room.heaterRoom!.halfHeight - 3 })).toBe(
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
  const { document } = createFieldScene('quantum-hits');
  const living = document.root.id;
  const grid = validateFieldDocument(document).get('quantum-hits-grid');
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
  const { document } = radio;
  const living = document.root.id;
  const grid = validateFieldDocument(document).get('wifi-router-grid');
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
  expect(plan(deadSpots.document, deadSpots.document.root.id).outputs).toContainEqual({
    object: 'wifi-dead-spots-view',
    output: 'value',
  });
});

test('Gas partition selection follows the wall, its gate and the closed grid', () => {
  const { document: shut } = createFieldScene('grid-gas-box'),
    { document } = applyFieldEdits(shut, [{ kind: 'set-enabled', targets: ['gate'], enabled: false }]);
  const living = document.root.id;
  const grid = validateFieldDocument(document).get('grid-gas-box-grid');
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
  expect(before.find(({ gasBox }) => gasBox)?.gasBox).toBeDefined();
  expect(hitSourceMarker(plan(shut), pane, { x: 120, y: 120 })).toBe('gate');
  expect(hitSourceMarker(before, pane, { x: 120, y: 90 })).toBe('wall-top');
  expect(hitSourceMarker(before, pane, { x: 120, y: 120 })).toBeUndefined();
  expect(hitSourceMarker(before, pane, { x: 120, y: 150 })).toBe('wall-bottom');
  const widened = applyFieldEdits(document, [
    { kind: 'patch-spatial-transform', target: 'wall-top', patch: { frame: { y: 0.08 } } },
  ]).document;
  expect(hitSourceMarker(plan(widened), pane, { x: 120, y: 90 })).toBeUndefined();
  const unbound = applyFieldEdits(widened, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(unbound).some(({ boundWall }) => boundWall?.kind === 'gas-partition')).toBe(false);
  expect(plan(unbound).some(({ gasBox }) => gasBox)).toBe(true);
});

test('Sunny pool rings select actual bound emitters and disappear when they are disconnected', () => {
  const { document } = createFieldScene('caustics-pool');
  const living = document.root.id;
  const grid = validateFieldDocument(document).get('caustics-pool-grid');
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
  const { document } = createPoissonScene('grid-poisson-capacitor');
  const living = document.root.id;
  const plan = (scene: FieldDocument, pane = view) => {
    const state = createSpatialState(scene.root);
    const markers = planSourceMarkers(scene, state, living, [], pane, false, true);
    return {
      markers,
      callouts: planSceneCallouts(scene, state, pane, scenePresentationObjects(scene, living, state)).filter(
        (sprite) => 'text' in sprite,
      ),
    };
  };
  const before = plan(document);
  expect(before.callouts.map(({ text }) => text)).toEqual(['+1 V', '0 V · ground', 'Fringe field']);
  expect(before.callouts[0].point.y).toBeLessThan(before.callouts[1].point.y);
  const grid = validateFieldDocument(document).get('grid-poisson-capacitor-grid');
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
  const { document } = createFieldScene('grid-glass-lens');
  const living = document.root.id;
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
  const grid = validateFieldDocument(edited).get('grid-glass-lens-grid');
  if (grid?.kind !== 'grid') {
    throw Error('Expected the wave grid fixture');
  }
  const detached = applyFieldEdits(edited, [
    { kind: 'replace-grid', target: grid.id, grid: { ...grid.grid, inputs: {} } },
  ]).document;
  expect(plan(detached).some(({ glassLens, emitterBar }) => glassLens || emitterBar)).toBe(false);
});

test('the glass of a light circuit is one filled body with its holes, and its plates stay loose', () => {
  const plan = (id: Parameters<typeof createFieldScene>[0], edit = (scene: FieldDocument) => scene) => {
    const document = edit(createFieldScene(id).document);
    const markers = planSourceMarkers(
      document,
      createSpatialState(document.root),
      document.root.id,
      [],
      view,
      false,
      true,
    );
    return { markers, pieces: markers.find(({ glassBody }) => glassBody)?.glassBody?.glass.pieces ?? [] };
  };
  // Painted glass: two guides, two prisms, 6 by 16 rods, each one closed outline with few corners.
  for (const [id, rings] of [
    ['grid-optical-half-adder', 2],
    ['grid-prism-gap-wide', 2],
    ['grid-photonic-crystal-pass', 96],
  ] as const) {
    const [piece] = plan(id).pieces;
    expect(piece, id).toHaveLength(rings);
    expect(
      piece.every((ring) => ring.length < 80),
      id,
    ).toBe(true);
  }
  const [left] = plan('grid-prism-gap-wide')
    .pieces[0].map((ring) => ring.map(({ x }) => 0.5 + 2 * x))
    .toSorted((a, b) => Math.min(...a) - Math.min(...b));
  expect(Math.min(...left)).toBeCloseTo(0.5 - 250 / 320, 2);
  expect(Math.max(...left)).toBeCloseTo(0.5, 2);
  // The ring is a piece with a hole and goes with its switch.
  expect(plan('grid-optical-ring-drop').pieces.map((piece) => piece.length)).toEqual([1, 1, 2]);
  const open = plan(
    'grid-optical-ring-drop',
    (scene) =>
      applyFieldEdits(scene, [{ kind: 'set-enabled', targets: ['racetrack'], enabled: false }]).document,
  );
  expect(open.pieces).toHaveLength(2);
  const plates = plan('grid-mach-zehnder');
  expect(plates.pieces).toHaveLength(3);
  expect(plates.markers.some(({ id }) => id === 'mach-zehnder-phase-plate')).toBe(true);
  // Two inputs say which is which; one front needs no name.
  const labels = (id: Parameters<typeof createFieldScene>[0]) =>
    plan(id).markers.flatMap(({ emitterBar }) => (emitterBar ? [emitterBar.label] : []));
  expect(labels('grid-mach-zehnder-phase-switch')).toEqual(['Left beam', 'Lower beam']);
  expect(labels('grid-optical-ring-drop')).toEqual([undefined]);
});

test('the overlay fills the glass of a light circuit', () => {
  const { document } = createFieldScene('grid-optical-half-adder');
  const markers = planSourceMarkers(
    document,
    createSpatialState(document.root),
    document.root.id,
    [],
    view,
    false,
    true,
  );
  const fills: unknown[] = [];
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get: (own, key) =>
      Reflect.get(own, key) ??
      ((...args: unknown[]) => {
        if (key === 'fill') {
          fills.push(args[0]);
        }
        return { width: 0, addColorStop: () => undefined };
      }),
  });
  const bodies = (shown: typeof markers) => {
    fills.length = 0;
    paintScenePresentation(context, shown);
    return fills.filter((rule) => rule === 'evenodd').length;
  };
  expect(bodies(markers)).toBe(1);
  expect(bodies(markers.filter(({ glassBody }) => !glassBody))).toBe(0);
});

test('Field lines wire marks and magnet poles follow the signed source and accepted rotation', () => {
  const { document } = initialMainRecipe('field-lines');
  const living = document.root.id;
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
  const { document } = createFieldScene('gravity-solar-system');
  const living = document.root.id;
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
    producer: { kind: 'influence' as const, formula, softness: 0.12 },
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
    scalar(id, { producer: { kind: 'influence', formula, softness: 0.2 }, ...patch });
  const { document, state } = fixture([
    scalar('charge'),
    typed('w', 'well'),
    typed('off', 'sink', { enabled: false }),
  ]);
  expect(sourceMarkTypes(document, state, 'living')).toEqual([['well', '•']]);
  expect(sourceMarkTypes(document, state, 'painted')).toEqual([]);
});

test('a click climbs from the piece through its groups and loops back below the scene root', () => {
  const { document } = fixture([
    scalar('solo'),
    group('wing', [scalar('nose'), group('body', [scalar('top')])]),
  ]);
  const root = {
    ...document,
    root: { ...document.root, children: (document.root.children[1] as FieldGroupDefinition).children },
  };
  const climb = (selection: string[]) => climbSelection(root, 'top', selection);
  expect(climb([])).toEqual({ covered: false, next: 'top' });
  expect(climb(['nose'])).toEqual({ covered: false, next: 'top' });
  expect(climb(['top'])).toEqual({ covered: true, next: 'body' });
  expect(climb(['body'])).toEqual({ covered: true, next: 'wing' });
  expect(climb(['wing'])).toEqual({ covered: true, next: 'top' });
  expect(climb(['living'])).toEqual({ covered: false, next: 'top' });
  expect(climbSelection(root, 'solo', ['solo'])).toEqual({ covered: true, next: 'solo' });
});

const stageView = createViewTransform(
  { x: 0.5, y: 0.5, zoom: 1 },
  { cssWidth: 900, cssHeight: 900, width: 900, height: 900 },
);
/** What a drag from world (x, y) moves with the Look hiding objects. */
function grabbed(document: FieldDocument, x: number, y: number, fixed?: readonly string[]) {
  return grabAt(
    document,
    createSpatialState(document.root),
    stageView,
    viewWorldToCss(stageView, { x, y }),
    [],
    { fixed },
  )?.id;
}

test('a drag takes a shape anywhere on its body and a point source near its centre', () => {
  const flow = createFieldScene('grid-fluid-cylinder').document;
  expect(grabbed(flow, 0.3 + 0.066, 0.5)).toBe('cylinder-disc');
  expect(grabbed(flow, 0.3 + 0.1, 0.5)).toBeUndefined();
  // The room is a grid: its rim and centre stay put.
  expect(grabbed(createFieldScene('grid-fluid-heater').document, 0.5, 0.5)).toBeUndefined();
  const { document: pair } = fixture([
    scalar('left', { frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 } }),
    scalar('right', { frame: { x: 0.52, y: 0.5, size: 0.1, rotation: 0 } }),
    scalar('off', { frame: { x: 0.2, y: 0.2, size: 0.1, rotation: 0 }, enabled: false }),
    scalar('haze', { producer: { kind: 'influence', formula: 'noise', softness: 0.2 } }),
  ]);
  expect(grabbed(pair, 0.508, 0.5)).toBe('left');
  expect(grabbed(pair, 0.512, 0.5)).toBe('right');
  expect(grabbed(pair, 0.2, 0.2)).toBeUndefined();
});

test('built-up bodies and wave fronts move whole, separate pieces alone', () => {
  const cars = createFieldScene('grid-lbm-car').document;
  expect(grabbed(cars, 0.2, 0.77)).toBe('front');
  // Inside the big box that cuts the van's windscreen, but above the van: open air.
  expect(grabbed(cars, 0.2, 0.4)).toBeUndefined();
  // The tunnel's own wing is bolted to its strut.
  expect(grabbed(createFieldScene('grid-lbm-wind-tunnel').document, 0.3, 0.43)).toBeUndefined();
  const cage = createPoissonScene('grid-poisson-faraday-cage').document;
  expect(grabbed(cage, 0.65, 0.5)).toBe('cage-ring');
  expect(grabbed(cage, 0.5, 0.5)).toBeUndefined();
  const slits = createFieldScene('grid-double-slit').document;
  expect(grabbed(slits, 0.35, 0.5)).toBe('wall-middle');
  expect(grabbed(slits, 0.08, 0.5)).toBe('grid-double-slit-emitters');
  expect(grabbed(createFieldScene('caustics-pool').document, 0.28, 0.32)).toBe('drip-1');
});

test('under the storm the cloud, the mast, the church and the tree move whole', () => {
  const storm = createFieldScene('grid-growth-lightning').document,
    taken = (x: number, y: number) => grabbed(storm, x, y, ['storm-ground']);
  expect(taken(0.5, 0.14)).toBe('storm-cloud');
  // Also low down, where its picture hangs into the clear air.
  expect(taken(0.5, 0.24)).toBe('storm-cloud');
  expect(taken(0.1, 0.06)).toBe('storm-cloud');
  expect(taken(0.624, 0.8)).toBe('storm-mast');
  expect(taken(0.17, 0.83)).toBe('storm-church');
  expect(taken(0.25, 0.92)).toBe('storm-church');
  expect(taken(1.03, 0.89)).toBe('storm-tree');
  expect(taken(0.3, 0.5)).toBeUndefined();
});

test('fixed objects exist and stay put', () => {
  const beach = createFieldScene('water-beach').document;
  expect(grabbed(beach, 1.3, 0.5)).toBe('coast');
  expect(grabbed(beach, 1.3, 0.5, ['coast'])).toBeUndefined();
  expect(grabbed(beach, 0.84, 0.83, ['coast'])).toBe('breakwater');
  for (const preset of fieldScenePresets) {
    if ('fixed' in preset) {
      const frames = spatialWorldFrames(
        createFieldScene(preset.id).document.root,
        createSpatialState(createFieldScene(preset.id).document.root),
      );
      expect(
        preset.fixed.filter((id) => !frames.has(id)),
        preset.id,
      ).toEqual([]);
    }
  }
});

test('moving a seed or a wall in the way of a packet restarts its grid, moving a live obstacle does not', () => {
  const started = (scene: Parameters<typeof createFieldScene>[0], id: string) =>
    gridsStartedBy(createFieldScene(scene).document, id);
  expect(started('grid-gray-scott-coral', 'seed-a')).toEqual(['grid-gray-scott-coral-grid']);
  expect(started('quantum-double-slit', 'wall-middle')).toEqual(['quantum-double-slit-grid']);
  expect(started('grid-heat-insulator', 'hot-spot')).toEqual(['grid-heat-insulator-grid']);
  expect(started('grid-heat-insulator', 'wall-low')).toEqual([]);
  expect(started('grid-fluid-cylinder', 'cylinder-disc')).toEqual([]);
});

test('a moved ring blows a bubble as large as it and restarts nothing', () => {
  const { document } = createFieldScene('grid-gas-shock-bubble');
  const [{ grid, pokes }] = bubblesMovedBy(document, 'ring-3');
  expect(grid).toBe('grid-gas-shock-bubble-grid');
  // The scene's own bubbles are 0.08 across their radius, this ring 0.13.
  expect(pokes).toEqual([{ x: 0.72, y: 0.45, amplitude: 0.13 / 0.08 }]);
  expect(bubblesMovedBy(document, 'rings')[0].pokes).toHaveLength(3);
  expect(bubblesMovedBy(document, 'floor')).toEqual([]);
  expect(gridsStartedBy(document, 'ring-3')).toEqual([]);
});

test('a campfire log takes its embers along, and the night air stays put', () => {
  const { document } = createFieldScene('grid-fluid-campfire');
  expect(grabbed(document, 0.5, 0.96, ['night-air'])).toBe('log-a');
  expect(grabbed(document, 0.5, 0.4, ['night-air'])).toBeUndefined();
  const fire = document.root.children.find(({ id }) => id === 'grid-fluid-campfire-grid');
  if (fire?.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(gridPresetDials(fire.grid).map(({ label }) => label)).toEqual(['Fuel', 'Updraft', 'Cooling']);
  // The embers wander, and the lowest log's do so past the ground without a refusal.
  const start = createSpatialState(document.root);
  const later = advanceSpatialState(document.root, start, 5, 60);
  const ember = 'log-a-ember-1';
  const { x, y } = start.poses[ember].frame;
  const moved = Math.hypot(later.poses[ember].frame.x - x, later.poses[ember].frame.y - y);
  expect(moved).toBeGreaterThan(0);
  expect(moved).toBeLessThan(0.041);
});

test('the outline of a mountain that is taken lies on its rock and ends at the ground', () => {
  const { document } = initialMainRecipe('thunder-valley');
  const land = landHeight([{ x: 1560, size: 1.15 }], 1560);
  const at = viewWorldToCss(stageView, {
    x: 1560 / thunderMetres + 0.5,
    y: thunderGround - land / 2 / thunderMetres,
  });
  const grab = grabAt(document, createSpatialState(document.root), stageView, at, [], {
    fixed: ['valley-floor'],
  });
  expect(grab?.id).toBe('mountain-right');
  const ring = grab!.ring;
  if (ring.kind !== 'outline') {
    throw Error('expected an outline');
  }
  const points = ring.points.map((point) => {
    const world = viewCssToWorld(stageView, point);
    return { x: (world.x - 0.5) * thunderMetres, up: (thunderGround - world.y) * thunderMetres };
  });
  expect(Math.max(...points.map(({ up }) => up))).toBeGreaterThan(900);
  for (const { x, up } of points) {
    expect(up).toBeCloseTo(landHeight([{ x: 1560, size: 1.15 }], x), 0);
  }
});

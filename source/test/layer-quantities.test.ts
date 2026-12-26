import { expect, test } from 'vite-plus/test';

import { descendants, outputChoices } from '../app/output-choices';
import {
  firstMarks,
  fitLook,
  drawnQuantities,
  layerOf,
  layerReason,
  passLook,
  patchLook,
  resolve,
  sameQuantity,
  scaleOf,
  viewQuantity,
  type Look,
} from '../looks';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import { createFieldScene } from '../model/field-scenes';
import {
  activeViews,
  drawnNumericReadings,
  drawnScalars,
  policyOf,
  subjectPolicy,
  thresholdChoices,
  validateWorkspaceLook,
  viewScalars,
  withSelectedOutput,
  withViewLook,
  withViewLookChanges,
  withViewPolicy,
} from '../model/field-workspace';
import { withSpeedAndPressure } from './fixtures/speed-and-pressure';

const flow: FieldRef = { object: 'grid', output: 'velocity', meaning: 'velocity' },
  scalar: FieldRef = { object: 'grid', kind: 'scalar', output: 'named', name: 'pressure' },
  speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;

test('a Look fitted to another output stores the default reading its drawings need there (Q4)', () => {
  const heatmap: Look = {
    layers: [
      { kind: 'field', draw: 'palette' },
      { kind: 'contours', levels: {} },
    ],
    scales: [{ quantity: { from: 'view' }, palette: 'magma' }],
  };
  const onFlow = fitLook(heatmap, flow);
  expect(layerOf(onFlow, 'field')!.quantity).toEqual(speed);
  expect(layerOf(onFlow, 'contours')!.quantity).toEqual(speed);
  // The scale follows its quantity, so the picked palette stays.
  expect(scaleOf(onFlow, speed)?.palette).toBe('magma');
  expect(layerReason(layerOf(onFlow, 'field')!, flow)).toBeUndefined();
  // Back on a scalar the speed chain is refused, so the value reads the scalar itself again.
  const back = fitLook(onFlow, scalar);
  expect(layerOf(back, 'field')!.quantity).toBeUndefined();
  expect(scaleOf(back, undefined)?.palette).toBe('magma');
  // A cycle on a Flow draws its direction; on a scalar, its slope's.
  const cycle = fitLook({ layers: [{ kind: 'field', draw: 'cyclic' }] }, flow);
  expect(layerOf(cycle, 'field')!.quantity).toEqual({ from: 'view', derive: [{ op: 'direction' }] });
  expect(layerOf(fitLook(cycle, scalar), 'field')!.quantity).toEqual({
    from: 'view',
    derive: [{ op: 'gradient' }, { op: 'direction' }],
  });
});

test('the wind Look colours the Flow by speed and draws levels of pressure on their own scale', () => {
  const wind: Look = {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'contours', quantity: scalar, levels: {} },
    ],
    scales: [
      { quantity: speed, palette: 'magma' },
      { quantity: scalar, palette: 'berlin', mapping: 'log' },
    ],
  };
  validateWorkspaceLook(wind);
  const pass = passLook(wind, flow);
  expect(pass.quantities).toEqual({ field: { ...flow, derive: [{ op: 'magnitude' }] }, lines: scalar });
  expect(pass.look.fieldScale).toMatchObject({ palette: 'magma', mapping: 'linear' });
  expect(pass.look.lineScale).toMatchObject({ palette: 'berlin', mapping: 'log' });
  expect(pass.look.coloredLevels).toBe(true);
  // Levels on the heatmap's own quantity would match the colour beneath, so they draw white.
  const same = passLook(
    { ...wind, layers: [wind.layers[0], { kind: 'contours', quantity: speed, levels: {} }] },
    flow,
  );
  expect(same.look.coloredLevels).toBe(false);
  // Any number of distinct quantities draw: caustics of the curl and analysis of the divergence are evaluated too,
  // each with its own policy.
  const more: Look = {
    ...wind,
    layers: [
      ...wind.layers,
      { kind: 'caustics', quantity: { from: 'view', derive: [{ op: 'curl' }] } },
      { kind: 'analysis', quantity: { from: 'view', derive: [{ op: 'divergence' }] }, grid: true },
    ],
  };
  expect(layerReason(layerOf(more, 'caustics')!, flow)).toBeUndefined();
  const view = { subject: flow, policies: [], look: more };
  expect(drawnScalars(view)).toEqual({
    lines: scalar,
    field: { ...flow, derive: [{ op: 'magnitude' }] },
    caustics: { ...flow, derive: [{ op: 'curl' }] },
    analysis: { ...flow, derive: [{ op: 'divergence' }] },
  });
  expect(viewScalars(view)).toHaveLength(4);
});

test('skins without a layer still offer their subject to probes', () => {
  const speed = { object: 'ground', output: 'velocity', derive: [{ op: 'magnitude' }] } as FieldRef,
    layers = [{ kind: 'field' as const, draw: 'palette' as const, hidden: true as const }];
  expect(drawnNumericReadings({ subject: speed, look: { layers, frame: { objects: 'skins' } } })).toEqual([
    speed,
  ]);
  expect(drawnNumericReadings({ subject: speed, look: { layers } })).toEqual([]);
});

test('a cyclic Field observes its resolved native direction or phase without assigning it scalar policy', () => {
  const cycle = fitLook({ layers: [{ kind: 'field', draw: 'cyclic' }] }, flow),
    direction = { ...flow, derive: [{ op: 'direction' }] } as FieldRef<ScalarSelection>,
    flowView = { subject: flow, policies: [], look: cycle },
    complex = { object: 'orbital', output: 'amplitude' } as FieldRef,
    density = { object: 'orbital', output: 'amplitude', derive: [{ op: 'density' }] } as FieldRef,
    phase = { object: 'orbital', output: 'amplitude', derive: [{ op: 'phase' }] } as FieldRef,
    phaseLook = fitLook({ layers: [{ kind: 'field', draw: 'cyclic' }] }, complex),
    phaseView = { subject: complex, policies: [], look: phaseLook };

  expect(drawnQuantities(cycle, flow).field).toBeUndefined();
  expect(passLook(cycle, flow).look.shading).toBe('direction');
  expect(drawnNumericReadings(flowView)).toEqual([direction]);
  const flowSpeed = { ...flow, derive: [{ op: 'magnitude' }] } as FieldRef<ScalarSelection>,
    explicitFlow = {
      layers: [
        {
          kind: 'field' as const,
          quantity: { from: 'view' as const, derive: [{ op: 'direction' as const }] },
          draw: 'cyclic' as const,
        },
        {
          kind: 'contours' as const,
          quantity: { from: 'view' as const, derive: [{ op: 'magnitude' as const }] },
          levels: {},
        },
      ],
      scales: [],
    };
  expect(drawnNumericReadings({ subject: flow, look: explicitFlow })).toEqual([flowSpeed, direction]);
  const explicitDirection = {
    layers: [{ kind: 'field' as const, quantity: direction, draw: 'cyclic' as const }],
  };
  expect(drawnNumericReadings({ subject: flow, look: explicitDirection })).toEqual([direction]);
  expect(passLook(phaseLook, complex).look.shading).toBe('heatmap');
  expect(drawnQuantities(phaseLook, complex).field).toEqual(density);
  expect(drawnNumericReadings(phaseView)).toEqual([density, phase]);

  const absolute = {
    layers: [{ kind: 'field' as const, quantity: phase, draw: 'cyclic' as const }],
    scales: [],
  };
  expect(drawnQuantities(absolute, complex).field).toEqual(phase);
  expect(passLook(absolute, complex).look.shading).toBe('cyclic');
  const absoluteView = { subject: complex, policies: [], look: absolute };
  expect(drawnNumericReadings(absoluteView)).toEqual([phase]);
  expect(drawnScalars(absoluteView)).toEqual({ lines: density });
  expect(viewScalars(absoluteView)).toEqual([density]);
  expect(thresholdChoices(absoluteView)).toEqual([]);
  expect(subjectPolicy(absoluteView)).toBeUndefined();
  expect(passLook({ layers: [{ kind: 'field', draw: 'cyclic' }] }, phase).look).toMatchObject({
    shading: 'cyclic',
    fieldScale: { palette: 'twilight' },
  });
});

test('a chosen angular line quantity keeps its exact ref through the current v3 recipe', () => {
  const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel')),
    [view] = activeViews(scene.workspace),
    direction = { ...view.subject, derive: [{ op: 'direction' }] } as FieldRef<ScalarSelection>,
    shownWorkspace = withViewLookChanges(scene.workspace, [view.id], {
      layers: { field: { draw: 'cyclic', quantity: { from: 'view', derive: [{ op: 'direction' }] } } },
    }),
    line = { view: view.id, start: [0, 0] as const, end: [1, 1] as const, quantity: direction },
    workspace = { ...shownWorkspace, probes: { ...shownWorkspace.probes, line } };
  expect(drawnNumericReadings(activeViews(workspace)[0]!)).toContainEqual(direction);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, workspace));
  expect(drawnNumericReadings(activeViews(decoded.workspace)[0]!)).toContainEqual(direction);
  expect(decoded.workspace.probes.line?.quantity).toEqual(direction);
});

test('portable sibling and explicit contour settings survive a recipe round trip', () => {
  const scene = createFieldScene('grid-lbm-karman');
  const view = scene.workspace.viewState.views[0];
  const sibling = { from: 'subject-object', kind: 'scalar', output: 'named', name: 'pressure' } as const;
  const absolute = { ...scalar, object: view.subject.object };
  const next = withViewLookChanges(scene.workspace, [view.id], {
    layers: { contours: { quantity: sibling, threshold: {}, at: 0.25 } },
  });
  const loaded = decodeFieldRecipe(encodeFieldRecipe(scene.document, next)).workspace.viewState.views[0];
  expect(layerOf(loaded.look, 'contours')).toMatchObject({ quantity: sibling, at: 0.25 });
  expect(sameQuantity(sibling, absolute)).toBe(false);
  expect(resolve({ ...view.subject, object: 'other-grid' }, sibling)?.ref).toEqual({
    ...scalar,
    object: 'other-grid',
  });
  expect(passLook(loaded.look, loaded.subject, () => false).look.overlays.contour).toBe(false);
  for (const at of [1e300, 1e-300]) {
    expect(() => validateWorkspaceLook({ layers: [{ kind: 'contours', at }] })).toThrow(/Float32/);
  }
});

test('fitting keeps a reading the output takes and every absolute quantity', () => {
  const curl = { from: 'view', derive: [{ op: 'curl' }] } as const;
  const picked: Look = {
    layers: [
      { kind: 'field', quantity: curl, draw: 'palette' },
      { kind: 'contours', quantity: scalar, levels: {} },
    ],
  };
  expect(fitLook(picked, flow)).toBe(picked);
  // On a scalar the curl is refused and becomes the default reading; the absolute pressure stays.
  const onScalar = fitLook(picked, { object: 'other', output: 'value' });
  expect(layerOf(onScalar, 'field')!.quantity).toBeUndefined();
  expect(layerOf(onScalar, 'contours')!.quantity).toEqual(scalar);
});

test('a scale refuses an unknown mapping and a gamma out of range', () => {
  const look = (scale: object): Look => ({
    layers: [{ kind: 'field', draw: 'palette' }],
    scales: [{ quantity: { from: 'view' }, ...scale }] as Look['scales'],
  });
  expect(() => validateWorkspaceLook(look({ mapping: 'gamma', gamma: 2, reversed: true }))).not.toThrow();
  expect(() => validateWorkspaceLook(look({ mapping: 'bogus' }))).toThrow();
  expect(() => validateWorkspaceLook(look({ mapping: 'gamma', gamma: 50 }))).toThrow();
  expect(() => validateWorkspaceLook(look({ reversed: false }))).toThrow();
});

test('a Look on speed and pressure survives its recipe, and showing the pressure colours the pressure itself', () => {
  const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel'));
  const [a] = activeViews(scene.workspace);
  expect(layerOf(a.look, 'field')!.quantity).toEqual(speed);
  expect(layerOf(a.look, 'contours')!.quantity).toMatchObject({ output: 'named', name: 'pressure' });
  const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, scene.workspace));
  expect(activeViews(decoded.workspace)[0].look).toEqual(a.look);
  // Showing the pressure keeps the contours on it and colours the pressure itself.
  const pressure = outputChoices(descendants(scene.document.root)).find(
    (choice) => choice.output.output === 'named' && choice.output.name === 'pressure',
  )!.output;
  const shown = activeViews(withSelectedOutput(scene.workspace, [a.id], pressure))[0];
  expect(layerOf(shown.look, 'field')!.quantity).toBeUndefined();
  expect(passLook(shown.look, shown.subject).quantities.lines).toEqual(pressure);
});

test.each([
  { hidden: false, existing: undefined, expected: 'magma' },
  { hidden: false, existing: 'plasma', expected: 'plasma' },
  { hidden: true, existing: undefined, expected: 'berlin' },
])(
  'converging readings save $expected (heatmap hidden: $hidden, saved scale: $existing)',
  ({ hidden, existing, expected }) => {
    const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel'));
    const [view] = activeViews(scene.workspace);
    const pressure = outputChoices(descendants(scene.document.root)).find(
      ({ output }) => output.output === 'named' && output.name === 'pressure',
    )!.output;
    const divergence = { from: 'view', derive: [{ op: 'divergence' }] } as const;
    let workspace = withViewLookChanges(scene.workspace, [view.id], {
      layers: {
        field: { hidden: hidden ? true : undefined },
        contours: { quantity: divergence, levels: {} },
      },
      scale: { quantity: speed, palette: 'magma', colorRange: 'fixed', fixedBounds: { min: 0, max: 0.1 } },
    });
    workspace = withViewLookChanges(workspace, [view.id], {
      scale: { quantity: divergence, palette: 'berlin' },
    });
    if (existing) {
      workspace = withViewLookChanges(workspace, [view.id], {
        scale: { quantity: viewQuantity, palette: existing },
      });
    }
    const switched = withSelectedOutput(workspace, [view.id], pressure);
    const reopened = decodeFieldRecipe(encodeFieldRecipe(scene.document, switched));
    const [shown] = activeViews(reopened.workspace);
    const pass = passLook(shown.look, shown.subject);
    expect(pass.quantities.lines).toEqual(pressure);
    expect(pass.quantities.field).toEqual(hidden ? undefined : pressure);
    expect(pass.look.lineScale).toMatchObject({ palette: expected, colorRange: 'field' });
    expect(pass.look.coloredLevels).toBe(hidden);
    expect(scaleOf(shown.look, speed)).toMatchObject({
      palette: 'magma',
      fixedBounds: { min: 0, max: 0.1 },
    });
    expect(scaleOf(shown.look, divergence)?.palette).toBe('berlin');
  },
);

test('a non-coloring reading adapting with the heatmap preserves the only color scale', () => {
  const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel'));
  const [view] = activeViews(scene.workspace);
  const pressure = outputChoices(descendants(scene.document.root)).find(
    ({ output }) => output.output === 'named' && output.name === 'pressure',
  )!.output;
  const scale = {
    palette: 'magma',
    colorRange: 'fixed',
    fixedBounds: { min: 0, max: 0.1 },
    mapping: 'gamma',
    gamma: 2,
    reversed: true,
  } as const;
  const tuned = withViewLookChanges(scene.workspace, [view.id], {
    layers: { analysis: { grid: true, quantity: { from: 'view', derive: [{ op: 'divergence' }] } } },
    scale: { quantity: speed, ...scale },
  });
  const switched = withSelectedOutput(tuned, [view.id], pressure);
  const reopened = decodeFieldRecipe(encodeFieldRecipe(scene.document, switched));
  const [shown] = activeViews(reopened.workspace);
  expect(passLook(shown.look, shown.subject).look.fieldScale).toMatchObject(scale);
});

test.each(['grid-lbm-wind-tunnel', 'grid-poisson-capacitor'] as const)(
  '%s keeps the implicit heatmap palette when tuned levels join its reading',
  (id) => {
    const scene = createFieldScene(id);
    const [view] = activeViews(scene.workspace);
    const outputs = outputChoices(descendants(scene.document.root));
    const poisson = id === 'grid-poisson-capacitor';
    const initial = poisson
      ? withSelectedOutput(
          scene.workspace,
          [view.id],
          outputs.find(({ output }) => output.output === 'named' && output.name === 'field')!.output,
        )
      : scene.workspace;
    const divergence = { from: 'view', derive: [{ op: 'divergence' }] } as const;
    const tuned = withViewLook(
      initial,
      [view.id],
      {
        layers: [
          { kind: 'field', draw: 'palette', quantity: poisson ? viewQuantity : speed },
          { kind: 'contours', quantity: divergence, levels: {} },
        ],
        scales: [{ quantity: divergence, palette: 'berlin' }],
      },
      'custom',
    );
    const reading = poisson
      ? view.subject
      : outputs.find(({ output }) => output.output === 'named' && output.name === 'pressure')!.output;
    const switched = withSelectedOutput(tuned, [view.id], reading);
    const reopened = decodeFieldRecipe(encodeFieldRecipe(scene.document, switched));
    const [shown] = activeViews(reopened.workspace);
    expect(passLook(shown.look, shown.subject).look.fieldScale.palette).toBe('viridis');
    expect(scaleOf(shown.look, divergence)?.palette).toBe('berlin');
  },
);

test('switching Show keeps the policy for pressure contours that still draw', () => {
  const scene = withSpeedAndPressure(createFieldScene('grid-lbm-wind-tunnel'));
  const [view] = activeViews(scene.workspace);
  const living = scene.document.root!;
  const outputs = outputChoices(descendants(living));
  const pressure = outputs.find(
    ({ output }) => output.output === 'named' && output.name === 'pressure',
  )!.output;
  const obstacles = outputs.find(
    ({ output }) => output.object !== pressure.object && output.output === 'value',
  )!.output;
  const showingPressure = withSelectedOutput(scene.workspace, [view.id], pressure);
  const pinned = withViewLookChanges(showingPressure, [view.id], {
    layers: { contours: { quantity: pressure, levels: {} } },
  });
  const tuned = withViewPolicy(pinned, [view.id], (policy) => ({
    ...policy,
    threshold: 0.37,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: -1, max: 1 },
  }));
  const switched = withSelectedOutput(tuned, [view.id], obstacles);
  const reopened = decodeFieldRecipe(encodeFieldRecipe(scene.document, switched));
  const [shown] = activeViews(reopened.workspace);
  expect(shown.subject).toEqual(obstacles);
  expect(drawnScalars(shown).lines).toEqual(pressure);
  expect(policyOf(shown, pressure)).toMatchObject({
    threshold: 0.37,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: -1, max: 1 },
  });
  expect(subjectPolicy(shown)?.autoThreshold).toBe(true);
});

test('a named vector defaults to a readable scalar for a heatmap', () => {
  const field: FieldRef = { object: 'grid', kind: 'vector', output: 'named', name: 'field' };
  const fitted = fitLook({ layers: [{ kind: 'field', draw: 'palette' }] }, field);
  expect(layerOf(fitted, 'field')!.quantity).toEqual({ from: 'view', derive: [{ op: 'magnitude' }] });
  expect(layerReason(layerOf(fitted, 'field')!, field)).toBeUndefined();
});

test.each(['contours', 'analysis'] as const)('switching %s on for the first time draws something', (kind) => {
  for (const subject of [
    createFieldScene('grid-oil-and-water').workspace.viewState.views[0].subject,
    createFieldScene('grid-lbm-wind-tunnel').workspace.viewState.views[0].subject,
  ]) {
    const look = patchLook(
      { layers: [] },
      { layers: { [kind]: { hidden: undefined, ...firstMarks(kind, undefined, subject) } } },
    );
    const { levels, overlays } = passLook(fitLook(look, subject), subject).look;
    expect(kind === 'contours' ? levels : overlays.grid).toBe(true);
    expect(firstMarks(kind, look.layers[0], subject)).toEqual({});
  }
});

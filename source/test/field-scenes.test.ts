import { expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../app/main-controller';
import { mainSceneCatalog } from '../app/main-controls';
import { colorScaleOf, createLook, layerOf, on, scaleOf, type RibbonLine } from '../looks';
import { orbitalNormalizationStatus } from '../model/complex-field';
import { desktopShowPresets } from '../model/desktop-preset-catalogue';
import {
  directionalCouplerFixture,
  directionalCouplerLength,
  directionalCouplerLengths,
  directionalCouplerPatches,
  directionalCouplerSceneId,
} from '../model/directional-coupler';
import { emitterTiming } from '../model/emitter';
import {
  drivingEmitters,
  fieldOutputAvailable,
  fieldOutputUnits,
  sceneGrids,
  validateFieldDocument,
  type FieldObjectDefinition,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { allocateFieldIds, remapFieldRef, remapFieldSubtree } from '../model/field-ids';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import {
  createCoherentOrbitalScene,
  createFieldScene,
  createFlowCylinderScene,
  createFlowVortexScene,
  createLensCrescentScene,
  createSignedOrbitalScene,
  fieldScenePresets,
  isStockOpticalHalfAdder,
  sceneLookReference,
} from '../model/field-scenes';
import {
  defaultScalarPolicy,
  policyOf,
  subjectPolicy,
  validateMainWorkspaceBindings,
} from '../model/field-workspace';
import { tubeSolution } from '../model/gas-tube-scene';
import {
  gasInletLine,
  gridBandCells,
  gridCellTransform,
  gridEmitterWavelength,
  gridLattice,
  validateGridDefinition,
} from '../model/grid-field';
import { heatSceneCatalogue } from '../model/heat-scenes';
import { squareLattice } from '../model/lattice';
import {
  machZehnderPhaseSwitch,
  machZehnderPhaseSwitchIds,
  machZehnderPhaseSwitchSceneId,
} from '../model/mach-zehnder-phase-switch';
import { opticalHalfAdderCalibration, opticalHalfAdderFixture } from '../model/optical-half-adder';
import { opticalRingSceneIds } from '../model/optical-ring-scene';
import { photonicCrystalSceneIds } from '../model/photonic-crystal-scene';
import { kindOf } from '../model/quantity';
import { createFieldRecipeLink } from '../model/recipe-link';
import { resolveSlider } from '../model/scene-controls';
import { labSetup, windLab } from '../model/wind-lab';
import { windSceneCatalogue } from '../model/wind-scenes';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import { createScene } from '../scenes';
import { referenceVelocity } from './fixtures/flow-reference';

function poses(
  document: ReturnType<typeof createCoherentOrbitalScene>['document'],
): SpatialRuntimeState['poses'] {
  const result: Record<string, SpatialRuntimeState['poses'][string]> = {};
  const visit = (node: FieldObjectDefinition): void => {
    result[node.id] = { frame: { ...node.frame }, velocity: { ...node.initialVelocity } };
    if (node.kind === 'group') {
      node.children.forEach(visit);
    }
  };
  visit(document.root);
  return result;
}

test('Gas Streamlines seeds the first column in the accepted pose of a moved grid', () => {
  const id = 'grid-gas-dynamics-sod';
  const { document } = createFieldScene(id);
  const [{ node }] = sceneGrids(document);
  const frame = { ...node.frame, x: node.frame.x + 0.14, y: node.frame.y - 0.09, rotation: 0.2 };
  const opened = {
    ...node,
    grid: { ...node.grid, edges: 'open' as const, params: { ...node.grid.params, inflowSpeed: 0.45 } },
  };
  const choices = (object: typeof node) =>
    desktopShowPresets({
      root: document.root,
      object,
      subject: { object: node.id, output: 'velocity', meaning: 'velocity' },
      available: (ref) => fieldOutputAvailable(new Map([[object.id, object]]), ref),
      reference: sceneLookReference(id),
    });
  expect(choices(node).find(({ id }) => id === 'stream')).toBeUndefined();
  const stream = choices(opened).find(({ id }) => id === 'stream');
  expect(layerOf(stream!.look, 'field')?.quantity).toEqual({ from: 'subject-object', output: 'value' });
  expect(layerOf(stream!.look, 'ribbons')?.line).toBe('@gas.inlet');
  const line = gasInletLine(opened, frame)!;
  const { ny } = gridLattice(opened.grid, opened.frame);
  const [a, b, c, d, e, f] = gridCellTransform(opened, frame);
  for (const [index, [x, y]] of line.entries()) {
    expect(a * x + b * y + c).toBeCloseTo(0.5);
    expect(d * x + e * y + f).toBeCloseTo(index === 0 ? 0 : ny - 1);
  }
});

test('Flow vortex scene rides ribbons on its velocity and has a real velocity-magnitude scalar aggregate', () => {
  const first = createFlowVortexScene(1234);
  const second = createFlowVortexScene(1234);
  const { document, workspace } = first;
  const index = validateMainWorkspaceBindings(document, workspace);
  expect(on(layerOf(workspace.viewState.views[0].look, 'ribbons'))).toBe(true);
  const aggregateId = workspace.scalarAggregate;
  if (aggregateId === null) {
    throw Error('Expected a speed aggregate');
  }
  const aggregate = index.get(aggregateId);
  expect(aggregate?.kind).toBe('group');
  if (aggregate?.kind !== 'group') {
    throw new Error('Expected scalar aggregate');
  }
  const flow = aggregate.children[0];
  expect(flow?.kind).toBe('vector-field');
  if (flow?.kind !== 'vector-field') {
    throw new Error('Expected native Flow object');
  }
  expect(flow.producer).toEqual({
    kind: 'velocity',
    kernel: 'vortex',
    strength: 1.2,
    scale: 0.9,
    seed: 17,
  });
  expect(on(layerOf(workspace.viewState.views[0].look, 'ribbons'))).toBe(true);
  expect(aggregate.aggregate).toMatchObject({
    kind: 'scalar',
    units: 'world/scene-second',
    childOutputs: { [flow.id]: { output: 'velocity', derive: [{ op: 'magnitude' }] } },
  });
  expect(fieldOutputUnits(index, workspace.viewState.views[0].subject)).toBe('world/scene-second');
  expect(workspace.playback.playing).toBe(true);
  expect(second.document).toEqual(document);
  expect(second.workspace).toEqual(workspace);
  expect(second.document).not.toBe(document);
});

test('analytic cylinder preset keeps the reference core outside its Flow sum and matches the exterior oracle', () => {
  const { document, workspace } = createFlowCylinderScene(1234),
    index = validateMainWorkspaceBindings(document, workspace),
    flow = index.get('cylinder-flow'),
    core = index.get('cylinder-core'),
    view = workspace.viewState.views[0],
    look = view.look;
  expect(workspace.playback.playing).toBe(true);
  expect(workspace.scalarAggregate).toBeNull();
  expect(flow?.kind).toBe('group');
  if (flow?.kind !== 'group' || flow.aggregate?.kind !== 'velocity-sum') {
    throw Error('Expected a native velocity sum');
  }
  expect(flow.children.map(({ id }) => id)).toEqual(['cylinder-uniform', 'cylinder-doublet']);
  const uniform = flow.children[0],
    doublet = flow.children[1];
  expect(uniform?.kind).toBe('vector-field');
  expect(doublet?.kind).toBe('vector-field');
  if (uniform?.kind !== 'vector-field' || doublet?.kind !== 'vector-field') {
    throw Error('Expected analytic Flow leaves');
  }
  expect(uniform.producer).toMatchObject({ kernel: 'uniform', strength: 0.74, seed: 17 });
  expect(doublet.producer).toMatchObject({ kernel: 'doublet', strength: 0.74, scale: 0.46, seed: 17 });
  expect(core).toMatchObject({
    kind: 'field',
    name: 'Cylinder',
    appearance: 'metal-plate',
    frame: { x: 0.5, y: 0.5, size: 0.23 },
    producer: { kind: 'shape', shape: 'circle' },
  });
  expect(view.subject).toEqual({ object: flow.id, output: 'velocity', meaning: 'velocity' });
  expect(on(layerOf(look, 'ribbons'))).toBe(true);

  // The normalized chart has R=.46; the model converts chart velocity to world units by 1/2.
  const at = (theta: number) => {
    const x = 0.46 * Math.cos(theta),
      y = 0.46 * Math.sin(theta),
      base = referenceVelocity(x, y, uniform.producer),
      scattered = referenceVelocity(x, y, doublet.producer);
    return { x: base.x + scattered.x, y: base.y + scattered.y };
  };
  for (let i = 0; i < 64; i++) {
    const theta = (2 * Math.PI * i) / 64,
      velocity = at(theta);
    expect(velocity.x * Math.cos(theta) + velocity.y * Math.sin(theta)).toBeCloseTo(0, 12);
  }
  const side = at(Math.PI / 2);
  expect(Math.hypot(side.x, side.y) / 2).toBeCloseTo(0.74, 12);
});

test('coherent orbital scene links a normalized moving superposition and its density scalar', () => {
  const { document, workspace } = createCoherentOrbitalScene();
  const index = validateMainWorkspaceBindings(document, workspace);
  const aggregateId = workspace.scalarAggregate;
  if (aggregateId === null) {
    throw Error('Expected a density aggregate');
  }
  const aggregate = index.get(aggregateId);
  expect(aggregate?.kind).toBe('group');
  if (aggregate?.kind !== 'group') {
    throw new Error('Expected scalar aggregate');
  }
  const superposition = aggregate.children[0];
  expect(superposition?.kind).toBe('group');
  if (superposition?.kind !== 'group') {
    throw new Error('Expected coherent superposition');
  }
  expect(superposition.aggregate).toEqual({ kind: 'coherent-amplitude', units: 'a0^-3/2' });
  const orbital = superposition.children[0];
  expect(orbital?.kind).toBe('complex-field');
  if (orbital?.kind !== 'complex-field' || orbital.producer.kind !== 'orbital') {
    throw new Error('Expected native orbital producer');
  }
  expect(orbital.producer.terms.map(({ n, l, m }) => [n, l, m])).toEqual([
    [1, 0, 0],
    [2, 1, 1],
  ]);
  expect(orbital.producer.terms.map(({ coefficient }) => coefficient)).toEqual([
    [0.2, 0],
    [0, Math.sqrt(0.96)],
  ]);
  expect(
    orbital.producer.terms.reduce(
      (norm, { coefficient: [real, imaginary] }) => norm + real ** 2 + imaginary ** 2,
      0,
    ),
  ).toBeCloseTo(1, 14);
  expect(orbital.producer.slice.bohrPerLocalUnit).toBe(5);
  expect(orbitalNormalizationStatus(orbital.producer)).toBe('normalized');
  expect(orbital.producer.modelTimeRate).toBe(1);
  expect(aggregate.aggregate).toMatchObject({
    kind: 'scalar',
    units: 'a0^-3',
    childOutputs: {
      [superposition.id]: { output: 'amplitude', derive: [{ op: 'density' }] },
    },
  });
  const phaseView = workspace.viewState.views[0],
    phaseField = layerOf(phaseView.look, 'field')!;
  expect(kindOf(phaseView.subject)).toBe('complex');
  expect(phaseView.subject).toMatchObject({ object: superposition.id, output: 'amplitude' });
  expect(phaseField.draw).toBe('cyclic');
  expect(scaleOf(phaseView.look, phaseField.quantity)?.weightBounds).toEqual([0, 0.04 / Math.PI]);
  expect(workspace.viewState.views[0].samples).toBe(64);
  expect(workspace.selection).toEqual(['orbital-wavefunction']);
  expect(index.get(workspace.selection[0])?.kind).toBe('complex-field');
  expect(workspace.playback.playing).toBe(true);

  const refs = [workspace.viewState.views[0].subject, workspace.viewState.views[0].subject];
  const program = createOrderedFieldProgram(
    document,
    index,
    refs.map((ref) => ({ ref, lattice: squareLattice(16) })),
  );
  const state = (time: number): SpatialRuntimeState => ({
    update: Math.round(time * 60),
    time,
    poses: poses(document),
  });
  const atStart = prepareFieldProgram(program, document, state(0), []);
  const later = prepareFieldProgram(program, document, state(2), []);
  expect(atStart.descriptors.find((item) => item.kind === 'complex-orbital')).toMatchObject({ modelTime: 0 });
  expect(later.descriptors.find((item) => item.kind === 'complex-orbital')).toMatchObject({ modelTime: 2 });
  expect(fieldOutputUnits(index, workspace.viewState.views[0].subject)).toBe('a0^-3/2');
  expect(fieldOutputUnits(index, { object: aggregate.id, output: 'value' })).toBe('a0^-3');
});

test('typed scenes survive the versioned recipe codec with all bindings intact', () => {
  for (const scene of [
    createFlowVortexScene(987),
    createFlowCylinderScene(987),
    createCoherentOrbitalScene(),
    createSignedOrbitalScene(),
    createLensCrescentScene(),
    createFieldScene('water-rotating-tank'),
    createFieldScene('grid-poisson-lightning-rod'),
    createFieldScene('grid-poisson-faraday-cage'),
    createFieldScene('grid-poisson-cut-plate'),
    createFieldScene('grid-poisson-seepage'),
  ]) {
    const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, scene.workspace));
    expect(decoded.document).toEqual(scene.document);
    expect(decoded.workspace).toEqual(scene.workspace);
    validateMainWorkspaceBindings(decoded.document, decoded.workspace);
  }
});

test('Heat flow follows the computed flux in every heat scene, on the colors of the scene', () => {
  for (const id of [
    'grid-heat-insulator',
    'grid-heat-contact',
    ...heatSceneCatalogue.map(({ id }) => id),
  ] as const) {
    const { document, workspace } = createFieldScene(id);
    const object = sceneGrids(document)[0].node;
    if (object.grid.solver !== 'heat') {
      continue;
    }
    const reference = sceneLookReference(id);
    const { look } = desktopShowPresets({
      root: document.root,
      object,
      subject: workspace.viewState.views[0].subject,
      available: (ref) => fieldOutputAvailable(new Map([[object.id, object]]), ref),
      reference,
    }).find(({ key }) => key === 'heat/heat-flow')!;
    expect(layerOf(look, 'ribbons')?.quantity, id).toMatchObject({ output: 'named', name: 'flux' });
    expect(colorScaleOf(look).fixedBounds, id).toEqual(reference.bounds);
  }
});

test('the cut plate and seepage scenes show how much flows, with ribbons along it', () => {
  for (const [id, barrier] of [
    ['grid-poisson-cut-plate', 'plate-conductivity'],
    ['grid-poisson-seepage', 'sheet-pile'],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      grid = sceneGrids(document)[0]!.node,
      view = workspace.viewState.views[0]!;
    expect(grid.grid.inputs.conductivity?.object).toBe(barrier);
    expect(view.subject).toEqual({
      object: grid.id,
      kind: 'vector',
      output: 'named',
      name: 'flux',
    });
    expect(layerOf(view.look, 'field')?.quantity).toMatchObject({
      name: 'flux',
      derive: [{ op: 'magnitude' }],
    });
    expect(on(layerOf(view.look, 'ribbons'))).toBe(true);
  }
});

test('field scene catalog IDs produce typed preset workspaces and their real Look references', () => {
  expect(fieldScenePresets.map(({ id }) => id)).toEqual([
    'field-vortex',
    'flow-curl-currents',
    'flow-cylinder',
    'orbital-superposition',
    'orbital-beat',
    'orbital-signed',
    'orbital-4d',
    'orbital-4s',
    'orbital-bonding',
    'orbital-antibonding',
    'optical-vortices',
    'wifi-router',
    'wifi-dead-spots',
    'wave-pulses',
    'wave-two-slits',
    'wave-grating',
    'wave-beam-steering',
    'wave-chladni',
    'wave-doppler',
    'shape-union',
    'shape-depth',
    'shape-lens-crescent',
    'shape-jelly',
    'shape-liquid-drops',
    'paint-islands',
    'paint-saddle',
    'paint-gradient',
    'paint-empty',
    'grid-paint-wall',
    'grid-double-slit',
    'grid-glass-lens',
    'grid-whispering-gallery',
    'grid-zone-plate',
    'grid-fibre',
    'grid-prism-gap-narrow',
    'grid-prism-gap-wide',
    directionalCouplerSceneId,
    'grid-sound-open-air',
    'grid-sound-two-speakers',
    opticalRingSceneIds.drop,
    opticalRingSceneIds.through,
    photonicCrystalSceneIds.pass,
    photonicCrystalSceneIds.stop,
    photonicCrystalSceneIds.bend,
    'grid-optical-half-adder',
    'grid-optical-two-bit-adder',
    'grid-lensing',
    'grid-lensing-point',
    'grid-lensing-binary',
    'grid-slit-row',
    'grid-thin-film-bare',
    'grid-thin-film-coated',
    'grid-mach-zehnder',
    machZehnderPhaseSwitchSceneId,
    'splash-dam-break',
    'splash-pouring',
    'liquids-oil-and-water',
    'liquids-lava-lamp',
    'grid-fluid-room',
    'house-airing',
    'grid-fluid-campfire',
    'grid-heat-insulator',
    'grid-heat-contact',
    'grid-heat-copper-pan',
    'grid-heat-double-glazing',
    'grid-heat-sink-fins',
    'grid-heat-thermal-cloak',
    'grid-fluid-schlieren',
    'grid-barkley-spiral',
    'grid-gray-scott-coral',
    'grid-smoothlife-blobs',
    'grid-oil-and-water',
    'grid-lenia-gliders',
    'grid-lenia-colony',
    'grid-fluid-cylinder',
    'grid-fluid-splitter',
    'grid-fluid-heater',
    'water-island',
    'water-beach',
    'water-rotating-tank',
    'quantum-tunnel',
    'quantum-double-slit',
    'quantum-hits',
    'quantum-trap',
    'quantum-scars',
    'quantum-flux-slit',
    'spin-curie',
    'spin-hysteresis',
    'spin-kt',
    'grid-gas-box',
    'grid-gas-dynamics-sod',
    'grid-gas-bullet',
    'grid-gas-sonic-boom',
    'grid-gas-shock-bubble',
    'grid-gas-blast-wave',
    'grid-gas-district',
    'grid-poisson-capacitor',
    'grid-poisson-lightning-rod',
    'grid-poisson-faraday-cage',
    'grid-poisson-cut-plate',
    'grid-poisson-seepage',
    'grid-growth-lightning',
    'grid-growth-crystal',
    'light-prism',
    'light-lens',
    'light-raindrop',
    'light-slits',
    'light-rays',
    'grid-lbm-wind-tunnel',
    'grid-lbm-karman',
    'grid-lbm-car',
    'grid-lbm-spinning-ball',
    'grid-lbm-stirring-rod',
    'piston-boiling',
    'city-collapse',
    'city-big',
    'city-ground',
    'city-quake',
    'bridge-trucks',
    'save-the-tower',
    'tornado',
    'tree-storm',
    'two-strings',
    'avalanche',
    'building-fall',
    'glass-tension',
    'wine-glass',
    'glass-drop',
    'force-lab',
    'motor-lamps',
    'stirling-engine',
    'petrol-engine',
    'fusion-reactor',
    'fridge-cycle',
    'steam-train',
    'sand-chains',
    'cloud-chamber',
    'load-the-ship',
    'magnet-table',
    'magnet-brake',
    'chain-reaction',
    'reactor-rods',
    'gravity-rutherford',
    'thunder-valley',
    'grid-radar',
    'grid-radar-stealth',
    'grid-radar-answer',
    'grid-radar-speed',
    'radar-harbour',
    'weather-radar',
    'weather-snow',
    'weather-storm',
    'grid-elastic-earthquake',
    'grid-elastic-earth',
    'grid-elastic-conversion',
    'quake-fault',
    'house-two-machines',
    'solar-wind',
    'gravity-solar-system',
    'gravity-binary-stars',
    'gravity-two-galaxies',
    'gravity-tidal-breakup',
    'gravity-figure-eight',
    'gravity-slingshot',
    'gravity-lagrange',
    'gravity-sandbox',
    'caustics-pool',
    'caustics-lens',
    'grid-crystal-freeze',
    'grid-crystal-hot-plate',
  ]);
  for (const preset of fieldScenePresets) {
    const scene = createFieldScene(preset.id, 321),
      reference = sceneLookReference(preset.id, 321);
    expect(scene.workspace.viewState.provenance).toEqual({ kind: 'preset', id: preset.id, seed: 321 });
    expect(scene.workspace.viewState.views.every(({ look }) => look.frame?.objects === 'skins')).toBe(true);
    const view = scene.workspace.viewState.views[0];
    expect(createLook('recommended', reference)).toEqual(view.look);
    // The chip's and the house's views are of the air, and their colors are of the heat.
    const { bounds } =
      preset.id === 'grid-heat-sink-fins' || preset.id === 'house-airing'
        ? policyOf(view, { object: view.subject.object, output: 'value' })
        : (subjectPolicy(view) ?? defaultScalarPolicy());
    expect(reference.bounds).toEqual(bounds);
  }
});

test('the Mach–Zehnder preset admits its fixed optical bench and selects the movable plate', () => {
  const { document, workspace } = createFieldScene('grid-mach-zehnder');
  const index = validateFieldDocument(document);
  validateMainWorkspaceBindings(document, workspace);
  const grid = index.get('grid-mach-zehnder-grid');
  const plate = index.get('mach-zehnder-phase-plate');
  const emitters = index.get('grid-mach-zehnder-emitters');
  if (grid?.kind !== 'grid' || plate?.kind !== 'field' || emitters?.kind !== 'group') {
    throw Error('Expected the authored interferometer and its plate and emitter group');
  }
  expect(grid.grid).toMatchObject({
    solver: 'wave',
    units: 'scaled',
    size: 320,
    extent: { width: 3.2, height: 1.9 },
    edges: 'open',
    reference: 'mach-zehnder-front-5',
    params: { bandWidth: 2 },
  });
  expect(emitters.children).toHaveLength(11);
  expect(workspace.selection).toEqual([plate.id]);
  expect(document.callouts?.map(({ text }) => text)).toEqual(['Glass plate', 'Right exit', 'Upper exit']);
  const view = workspace.viewState.views[0];
  expect(view.subject).toEqual({ object: grid.id, output: 'amplitude' });
  expect(layerOf(view.look, 'field')?.quantity).toEqual({ from: 'subject-object', output: 'value' });
});

test('the Mach–Zehnder phase switch saves either coherent drive and refuses an incomplete launch', () => {
  const { document, workspace } = createFieldScene(machZehnderPhaseSwitchSceneId);
  const zero = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
  const phase = machZehnderPhaseSwitch(zero.document)!;
  expect(phase.opposed).toBe(false);
  const edited = applyFieldEdits(zero.document, phase.operations);
  const pi = decodeFieldRecipe(encodeFieldRecipe(edited.document, zero.workspace));
  expect(machZehnderPhaseSwitch(pi.document)?.opposed).toBe(true);
  expect(applyFieldEdits(edited.document, edited.inverse).document).toEqual(zero.document);
  const incomplete = applyFieldEdits(pi.document, [
    { kind: 'set-enabled', targets: [machZehnderPhaseSwitchIds.south], enabled: false },
  ]).document;
  expect(machZehnderPhaseSwitch(incomplete)).toBeUndefined();

  const { id, producer } = drivingEmitters(zero.document.root, machZehnderPhaseSwitchIds.south)[0];
  const real = producer.amplitude[0];
  const rounded = [real * (1 + Number.EPSILON), Number.MIN_VALUE] as const;
  expect(rounded[0]).not.toBe(real);
  expect(rounded.map(Math.fround)).toEqual(producer.amplitude.map(Math.fround));
  const phaseAfterReopen = (amplitude: typeof producer.amplitude) => {
    const revised = applyFieldEdits(zero.document, [
      { kind: 'replace-complex-producer', target: id, producer: { ...producer, amplitude } },
    ]).document;
    return machZehnderPhaseSwitch(decodeFieldRecipe(encodeFieldRecipe(revised, zero.workspace)).document);
  };
  expect(phaseAfterReopen(rounded)?.opposed).toBe(false);
  expect(phaseAfterReopen([real * 1.01, 0])).toBeUndefined();
});

test('the phase switch still recognizes a launch when Browse remaps any one owned ID', () => {
  const { document, workspace } = createFieldScene(machZehnderPhaseSwitchSceneId);
  const index = validateFieldDocument(document);
  const phases = Object.values(machZehnderPhaseSwitchIds).map((rootId) => {
    const ids = allocateFieldIds(
      [...index.keys()].filter((id) => id !== document.root.id),
      new Set([rootId]),
    );
    const loaded = {
      ...document,
      root: {
        ...document.root,
        id: rootId,
        children: document.root.children.map((child) => remapFieldSubtree(child, ids)),
      },
    };
    const phase = machZehnderPhaseSwitch(loaded);
    if (!phase) {
      return undefined;
    }
    const opposed = applyFieldEdits(loaded, phase.operations).document;
    const viewState = {
      ...workspace.viewState,
      views: workspace.viewState.views.map((view) => ({
        ...view,
        subject: remapFieldRef(view.subject, ids),
      })),
    };
    const reopened = decodeFieldRecipe(encodeFieldRecipe(opposed, { ...workspace, viewState }));
    return machZehnderPhaseSwitch(reopened.document)?.opposed;
  });
  expect(phases).toEqual([true, true, true, true]);
});

test('legacy scene Look references remain sourced from createScene', () => {
  const legacy = createScene('ring', 51),
    reference = sceneLookReference('ring', 51);
  expect(reference.bounds).toEqual(legacy.bounds);
  expect(createLook('recommended', reference)).toEqual(createLook('recommended', legacy));
});

test('art Looks pick their level line style; the rest keep the default', () => {
  const levels = (id: string) => layerOf(createLook(id), 'contours')?.levels;
  expect(levels('art-warm')?.style).toBe('strength');
  expect(levels('art-cool-glass')?.style).toBe('thicker');
  expect(levels('topographic')?.style).toBeUndefined();
  expect(['art-warm', 'art-cool-glass', 'topographic'].map((id) => levels(id)?.spacing)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

test('art Looks keep the scene palette, and the removed ones are no longer presets', () => {
  const reference = sceneLookReference('terrain', 51);
  expect(colorScaleOf(reference.look).palette).toBe('batlow');
  for (const id of [
    'art-glow',
    'art-warm',
    'art-cool-glass',
    'art-flow',
    'art-field-lines',
    'art-contour-flow',
    'art-falling-orbits',
  ]) {
    expect(colorScaleOf(createLook(id, reference)).palette).toBe(colorScaleOf(reference.look).palette);
  }
  expect(createLook('art-warm').effects?.bloom?.tint).toBe('#ffb070');
  expect(() => createLook('art-neon')).toThrow();
  expect(createLook('art-flow').effects?.bloom).toMatchObject({
    line: 2,
    field: 0.05,
    threshold: 0.3,
    spread: 20,
  });
});

test('open-space wave scenes hold valid emitters and plane waves, and plan distance tables once they emit', () => {
  for (const preset of fieldScenePresets.filter(
    ({ group }) => group === 'Wi-Fi' || group === 'Wave patterns',
  )) {
    const { document, workspace } = createFieldScene(preset.id);
    const index = validateMainWorkspaceBindings(document, workspace);
    const program = createOrderedFieldProgram(document, index, [
      { ref: workspace.viewState.views[0].subject, lattice: squareLattice(65) },
    ]);
    const state: SpatialRuntimeState = { time: 4, update: 1, poses: poses(document) };
    const prepared = prepareFieldProgram(program, document, state, [], new Map(), {
      extent: { left: 0, top: 0, right: 1, bottom: 1 },
      firstWord: 0,
    });
    const emitters = prepared.descriptors.filter((descriptor) => descriptor.kind === 'complex-emitter');
    if (preset.id === 'wave-chladni') {
      expect(emitters).toEqual([]);
      continue;
    }
    expect(emitters.length).toBeGreaterThan(0);
    // Steady emitters past their hand-over everywhere in view need no table; everything else has one.
    expect(
      emitters.some((descriptor) => descriptor.table),
      preset.id,
    ).toBe(true);
  }
});

test('reaction-diffusion scenes bind roles to root-level groups beside each grid and survive a recipe round trip', () => {
  for (const [id, solver, roles] of [
    ['grid-heat-insulator', 'heat', { conductivity: 'insulator', initial: 'heater' }],
    ['grid-heat-contact', 'heat', { held: 'hot-block', capacity: 'cold-body' }],
    ['grid-barkley-spiral', 'barkley', { excited: 'front', refractory: 'recovery' }],
    ['grid-gray-scott-coral', 'gray-scott', { seed: 'seeds' }],
    ['grid-smoothlife-blobs', 'smoothlife', { seed: 'blobs' }],
    ['grid-lenia-gliders', 'lenia', { walls: 'stones' }],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      index = validateMainWorkspaceBindings(document, workspace),
      grid = index.get(`${id}-grid`)!;
    if (grid.kind !== 'grid') {
      throw Error('expected a grid');
    }
    expect(grid.grid.solver).toBe(solver);
    expect(
      Object.fromEntries(Object.entries(grid.grid.inputs).map(([role, input]) => [role, input!.object])),
    ).toEqual(roles);
    const rootChildren = new Set(document.root.children.map(({ id }) => id));
    expect(rootChildren.has(grid.id)).toBe(true);
    for (const object of Object.values(roles)) {
      expect(rootChildren.has(object)).toBe(true);
    }
    expect(workspace.scalarAggregate).toBeNull();
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
});

test('fluid scenes bind obstacles and dye sources to root-level objects and show cylinder velocity', () => {
  for (const [id, edges, roles, binding] of [
    [
      'grid-fluid-room',
      'reflect',
      { vents: 'room-ac', heat: 'room-radiator', obstacles: 'room-walls', leaks: 'room-outside' },
      'vector',
    ],
    ['grid-fluid-cylinder', 'open', { obstacles: 'cylinder', dyeSource: 'dye-bars' }, 'vector'],
    ['grid-fluid-heater', 'reflect', { dyeSource: 'heater' }, 'scalar'],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      index = validateMainWorkspaceBindings(document, workspace),
      grid = index.get(`${id}-grid`)!;
    if (grid.kind !== 'grid') {
      throw Error('expected a grid');
    }
    expect(grid.grid.solver).toBe('fluid');
    expect(grid.grid.edges).toBe(edges);
    expect(
      Object.fromEntries(Object.entries(grid.grid.inputs).map(([role, input]) => [role, input!.object])),
    ).toEqual(roles);
    const rootChildren = new Set(document.root.children.map(({ id }) => id));
    expect(rootChildren.has(grid.id)).toBe(true);
    for (const object of Object.values(roles)) {
      expect(rootChildren.has(object)).toBe(true);
    }
    expect(workspace.scalarAggregate).toBeNull();
    expect(kindOf(workspace.viewState.views[0].subject)).toBe(binding);
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
  const cylinder = createFieldScene('grid-fluid-cylinder').workspace.viewState.views[0].look;
  expect(on(layerOf(cylinder, 'ribbons'))).toBe(true);
  expect(
    layerOf(createFieldScene('grid-fluid-heater').workspace.viewState.views[0].look, 'field')?.draw,
  ).toBe('palette');
});

test("the shock tube fills its left half through one region, and its exact solution is Sod's", () => {
  const { document, workspace } = createFieldScene('grid-gas-dynamics-sod'),
    grid = validateMainWorkspaceBindings(document, workspace).get('grid-gas-dynamics-sod-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.inputs.density?.object).toBe('left-gas');
  expect(grid.grid.inputs.pressure?.object).toBe('left-gas');
  const { star, speeds, ends } = tubeSolution(grid)!;
  // Toro's table for Sod's problem, a hundredth in pressure and so a tenth in speed.
  expect(star.pressure).toBeCloseTo(0.0030313, 6);
  expect(star.left).toBeCloseTo(0.42632, 4);
  expect(star.right).toBeCloseTo(0.26557, 4);
  expect(speeds.contact).toBeCloseTo(0.092745, 4);
  expect(speeds.shock).toBeCloseTo(0.17522, 4);
  expect(ends).toBeCloseTo(0.5 / 0.17522, 2);
});

test('the gas scene binds a wall and an initial density beside the grid and survives a recipe round trip', () => {
  const { document, workspace } = createFieldScene('grid-gas-box'),
    index = validateMainWorkspaceBindings(document, workspace),
    grid = index.get('grid-gas-box-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.solver).toBe('gas');
  expect(grid.grid.inputs.walls?.object).toBe('wall');
  expect(grid.grid.inputs.initial?.object).toBe('left-half');
  const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
  expect(decoded.document).toEqual(document);
  expect(decoded.workspace).toEqual(workspace);
});

test('quantum scenes bind walls and potentials beside the grid, show its wave function and survive a recipe round trip', () => {
  for (const [id, edges, roles] of [
    ['quantum-tunnel', 'open', { potential: 'barrier' }],
    ['quantum-double-slit', 'open', { walls: 'slit-wall' }],
    ['quantum-hits', 'open', { walls: 'slit-wall' }],
    ['quantum-trap', 'reflect', { potential: 'trap-well' }],
    ['quantum-scars', 'reflect', { walls: 'stadium-wall' }],
    ['quantum-flux-slit', 'open', { walls: 'slit-wall' }],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      index = validateMainWorkspaceBindings(document, workspace),
      grid = index.get(`${id}-grid`)!;
    if (grid.kind !== 'grid') {
      throw Error('expected a grid');
    }
    expect(grid.grid.solver).toBe('quantum');
    expect(grid.grid.edges).toBe(edges);
    expect(
      Object.fromEntries(Object.entries(grid.grid.inputs).map(([role, input]) => [role, input!.object])),
    ).toEqual(roles);
    expect(workspace.scalarAggregate).toBeNull();
    expect(kindOf(workspace.viewState.views[0].subject)).toBe('complex');
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
});

test('the flux scene puts the solenoid disc in its wall, at the solenoid params, with a flux the row allows', () => {
  for (const [id, flux, centre] of [['quantum-flux-slit', 0, [0.4, 0.5]]] as const) {
    const { document, workspace } = createFieldScene(id),
      index = validateMainWorkspaceBindings(document, workspace),
      grid = index.get(`${id}-grid`)!,
      disc = index.get('solenoid')!;
    if (grid.kind !== 'grid') {
      throw Error('expected a grid');
    }
    expect(grid.grid.params).toMatchObject({ flux, solenoidX: centre[0], solenoidY: centre[1] });
    expect([disc.frame.x, disc.frame.y]).toEqual(centre);
    expect(() => validateGridDefinition(grid.grid)).not.toThrow();
  }
});

test('the stadium scars scene launches the packet down the bouncing-ball orbit and opens on the moving wave', () => {
  const { document, workspace } = createFieldScene('quantum-scars'),
    grid = validateMainWorkspaceBindings(document, workspace).get('quantum-scars-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.params).toMatchObject({ packetX: 0.5, momentumX: 0, momentumY: 100 });
  // An orbit takes 4 s: a time constant of the same order would show the packet, not its paths (the browser test cannot tell).
  expect(grid.grid.params.averaging).toBeGreaterThanOrEqual(10);
  expect(workspace.viewState.views[0].subject).toMatchObject({ output: 'amplitude' });
});

test('the one-particle double slit waits for the first particle and shows the wave and the screen in one view', () => {
  const { document, workspace } = createFieldScene('quantum-hits'),
    grid = validateMainWorkspaceBindings(document, workspace).get('quantum-hits-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.params).toMatchObject({ screenX: 0.9, fireRepeatedly: 0 });
  expect(grid.grid.waits).toBe(true);
  expect(workspace.viewState.views.map(({ subject }) => kindOf(subject))).toEqual(['complex']);
});

test('every wind scene is one view with smoke lines, which start out of sight or at the rake', () => {
  for (const { id } of windSceneCatalogue) {
    const { document, workspace } = createFieldScene(id);
    validateMainWorkspaceBindings(document, workspace);
    expect(workspace.viewState.views).toHaveLength(1);
    const [{ subject, look }] = workspace.viewState.views;
    expect(subject).toMatchObject({ output: 'velocity', meaning: 'velocity' });
    const smoke = layerOf(look, 'ribbons')!;
    expect(on(smoke)).toBe(true);
    expect(smoke).toMatchObject({ follow: 'smoke', start: 'line' });
    const grid = document.root.children.find((node) => node.kind === 'grid')!,
      [[x]] = smoke.line as RibbonLine;
    if (grid.kind === 'grid' && labSetup(grid.grid)) {
      expect(x).toBeGreaterThan(windLab.rake);
      expect(x).toBeLessThan(windLab.pitot.x);
    } else {
      // A 16:9 picture shows x from -0.39.
      expect(x).toBeLessThan(-0.4);
    }
  }
});

test('the slits slider keeps the wall centred and closed outside its slits, from one slit to ten', () => {
  const { document, workspace } = createFieldScene('grid-slit-row'),
    view = workspace.viewState.views[0],
    slider = { label: 'Slits', role: 'slits', of: 'walls' } as const;
  expect(resolveSlider(slider, document, view)!.value).toBe(10);
  for (const count of [1, 2, 6, 10]) {
    const change = resolveSlider(slider, document, view)!.change(count);
    if (!('operations' in change)) {
      throw Error('expected an edit');
    }
    const next = applyFieldEdits(document, change.operations).document,
      walls = validateMainWorkspaceBindings(next, workspace).get('walls')!;
    if (walls.kind !== 'group') {
      throw Error('expected a wall group');
    }
    expect(resolveSlider(slider, next, view)!.value).toBe(count);
    const edges = walls.children
      .filter(({ enabled }) => enabled)
      .flatMap(({ frame }) => [frame.y - frame.size, frame.y + frame.size]);
    // Past the picture's edge at -0.04 and 1.04.
    expect(edges[0]).toBeLessThan(-0.6);
    expect(edges.at(-1)).toBeGreaterThan(1.6);
    const slits = Array.from({ length: count }, (_, k) => [edges[2 * k + 1], edges[2 * k + 2]]);
    slits.forEach(([low, high], k) => {
      expect(high - low).toBeCloseTo(0.025, 12);
      expect((low + high) / 2).toBeCloseTo(0.5 + (k - (count - 1) / 2) * 0.1, 12);
    });
  }
});

test('wave-grid scenes put an open-edged grid, its medium and plane directly under the scene root', () => {
  for (const [id, role, medium, elements] of [
    ['grid-double-slit', 'walls', 'walls', 29],
    ['grid-glass-lens', 'index', 'lens', 29],
  ] as const) {
    const scene = createFieldScene(id),
      { document, workspace } = scene;
    const index = validateMainWorkspaceBindings(document, workspace),
      root = document.root;
    expect(workspace.scalarAggregate).toBeNull();
    expect(root.aggregate).toBe(null);
    expect(root.children.map((child) => child.id)).toEqual([`${id}-grid`, medium, `${id}-emitters`]);
    const grid = index.get(`${id}-grid`)!;
    if (grid.kind !== 'grid') {
      throw Error('expected a grid');
    }
    expect(grid.grid.edges).toBe('open');
    // A wall is the boxes' inside, so its level is 0, not the role's 0.5.
    expect(grid.grid.inputs).toEqual({
      [role]: { object: medium, mapping: role === 'walls' ? { level: 0 } : {} },
      emitters: { object: `${id}-emitters`, mapping: {} },
    });
    // The plane front: steady emitters half a wavelength (0.04) apart across the whole extent, within the 64 per grid.
    const front = index.get(`${id}-emitters`)!;
    const ys = front.kind === 'group' ? front.children.map((child) => child.frame.y) : [];
    expect(ys).toHaveLength(elements);
    expect(ys[0]).toBeCloseTo(0.5 - 0.02 * (elements - 1));
    expect(ys.at(-1)).toBeCloseTo(0.5 + 0.02 * (elements - 1));
    expect(ys[0] - 0.04).toBeLessThan(0.5 - grid.grid.extent.height / 2);
    expect(workspace.viewState.views[0].subject).toEqual({
      object: grid.id,
      output: 'value',
    });
    // The medium is a bound entry of the program, evaluated through its group's reducer (gain included).
    const program = createOrderedFieldProgram(document, index, [
      { ref: workspace.viewState.views[0].subject, lattice: squareLattice(65) },
    ]);
    expect(program.bound.map((entry) => program.instructions[entry.instruction])).toMatchObject([
      { id: medium, kind: 'scalar-reducer' },
    ]);
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
});

test('the two optical ring presets hold one apparatus and change the whole steady launch', () => {
  const setups = [
    [opticalRingSceneIds.drop, 3.072],
    [opticalRingSceneIds.through, 3.104],
  ] as const;
  const results = setups.map(([id, frequency]) => {
    const { document, workspace } = createFieldScene(id);
    const index = validateMainWorkspaceBindings(document, workspace);
    const [{ node }] = sceneGrids(document);
    const emitters = drivingEmitters(document.root, node.grid.inputs.emitters?.object);
    expect(emitters).toHaveLength(25);
    expect(
      emitters.every(
        ({ producer }) => producer.frequency === frequency && producer.waveform.kind === 'steady',
      ),
    ).toBe(true);
    expect(node.grid.reference).toBe(emitters[12].id);
    const band = gridBandCells(node.grid, gridEmitterWavelength(emitters.map(({ producer }) => producer)));
    expect(gridLattice(node.grid, node.frame)).toMatchObject({ nx: 640, ny: 384 });
    expect(band).toBe(57);
    const [view] = workspace.viewState.views;
    const density = { object: node.id, output: 'density' } as const;
    expect(view.subject).toEqual({ object: node.id, output: 'amplitude' });
    expect(layerOf(view.look, 'field')?.quantity).toEqual(density);
    expect(workspace.playback).toEqual({ playing: true, speed: 12 });
    return {
      grid: node.grid,
      index: index.get(node.grid.inputs.index!.object),
      sourceFrames: emitters.map(({ frame, producer }) => [frame, producer.amplitude]),
      look: view.look,
      callouts: document.callouts,
    };
  });
  expect(results[0]).toEqual(results[1]);
});

test('matched crystal packets keep the measured rod mask, open padding and single launch through Save JSON', async () => {
  const observed = [];
  for (const [id, frequency] of [
    [photonicCrystalSceneIds.pass, 1 / 3],
    [photonicCrystalSceneIds.stop, 0.5066666666666667],
  ] as const) {
    const { document, workspace } = createFieldScene(id);
    const index = validateMainWorkspaceBindings(document, workspace);
    const [{ node }] = sceneGrids(document);
    const emitters = drivingEmitters(document.root, node.grid.inputs.emitters?.object);
    expect(node.grid).toMatchObject({
      solver: 'wave',
      size: 64,
      extent: { width: 4.6875, height: 2.625 },
      edges: 'open',
      units: 'scaled',
      params: { averaging: 2, dropWidth: 0.01 },
      reference: emitters[12].id,
    });
    expect(gridLattice(node.grid, node.frame)).toMatchObject({ nx: 300, ny: 168 });
    expect(gridBandCells(node.grid, gridEmitterWavelength(emitters.map(({ producer }) => producer)))).toBe(
      72,
    );
    expect(emitters).toHaveLength(25);
    for (const { producer } of emitters) {
      expect(producer.frequency).toBeCloseTo(frequency, 13);
      expect(producer.waveform).toMatchObject({ kind: 'burst' });
      expect(producer.start).toBe(0);
      expect(emitterTiming(producer).window).toBeCloseTo(36, 13);
    }
    expect([emitters[0].frame, emitters[12].frame, emitters[24].frame].map(({ x, y }) => [x, y])).toEqual([
      [-0.53125, -1.375],
      [-0.53125, 0.5],
      [-0.53125, 2.375],
    ]);
    expect(emitters[0].producer.amplitude).toEqual([0, 0]);
    expect(emitters[1].producer.amplitude[0]).toBeCloseTo(0.0625, 13);
    expect(emitters[3].producer.amplitude).toEqual([0.25, 0]);
    expect(emitters[24].producer.amplitude).toEqual([0, 0]);
    const rods = index.get(node.grid.inputs.index!.object);
    if (rods?.kind !== 'field' || rods.producer.kind !== 'painted') {
      throw Error('Missing painted rod mask');
    }
    expect(rods.frame).toEqual({ x: 0.5, y: 0.5, size: 3, rotation: 0 });
    expect(rods.producer.samples).toBe(1025);
    // The exact binary Index, including sample order: inside the outline. Its middle 12 rows are the measured fixture.
    expect(
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            Uint8Array.from(rods.producer.values, (value) => (value >= 1 ? 2 : 0)),
          ),
        ),
        (byte) => byte.toString(16).padStart(2, '0'),
      ).join(''),
    ).toBe('d6158cf191f3ec68eba94b506637f1eeff8c2af36a138bc920404fd3ef6d6fcb');
    const [view] = workspace.viewState.views;
    expect(layerOf(view.look, 'field')?.quantity).toEqual({ from: 'subject-object', output: 'value' });
    expect(workspace.playback).toEqual({ playing: true, speed: 4 });
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
    await expect(createFieldRecipeLink('https://example.test/', document, workspace)).resolves.toContain(
      '#field=',
    );
    observed.push(emitters.map(({ frame, producer }) => [frame, producer.amplitude]));
  }
  expect(observed[0]).toEqual(observed[1]);
});

test('the photonic-crystal bend saves the exact measured missing row and finite launch', async () => {
  const { document, workspace } = createFieldScene(photonicCrystalSceneIds.bend);
  const index = validateMainWorkspaceBindings(document, workspace);
  const [{ node }] = sceneGrids(document);
  expect(node.grid).toMatchObject({
    solver: 'wave',
    size: 64,
    extent: { width: 4.6875, height: 2.625 },
    timeStep: 0.9,
    edges: 'open',
    units: 'scaled',
  });
  const emitters = drivingEmitters(document.root, node.grid.inputs.emitters?.object);
  expect(emitters).toHaveLength(1);
  const [emitter] = emitters;
  expect(emitter.frame).toEqual({ x: -0.625, y: 0.5, size: 1, rotation: 0 });
  expect(node.grid.reference).toBe(emitter.id);
  expect(emitter.producer).toMatchObject({
    frequency: 0.5066666666666667,
    amplitude: [0.25, 0],
    start: 0,
    phaseRate: 0,
    waveform: { kind: 'burst' },
  });
  expect(emitterTiming(emitter.producer).window).toBeCloseTo(48, 13);
  expect(gridBandCells(node.grid, gridEmitterWavelength([emitter.producer]))).toBe(72);
  const rods = index.get(node.grid.inputs.index!.object);
  if (rods?.kind !== 'field' || rods.producer.kind !== 'painted') {
    throw Error('Missing painted rod mask');
  }
  expect(rods.frame).toEqual({ x: 0.5, y: 0.5, size: 8, rotation: 0 });
  expect(rods.producer.samples).toBe(1025);
  // Exact bytes from the same native Chromium and Firefox corner witness: inside the outline.
  const digest = await crypto.subtle.digest(
    'SHA-256',
    Uint8Array.from(rods.producer.values, (value) => (value >= 1 ? 2 : 0)),
  );
  expect(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')).toBe(
    'fd025f7bbd261301b3276d5c9df5807d2160ef63a7a9649522a9adb74a50a665',
  );
  expect(workspace.playback).toEqual({ playing: true, speed: 4 });
  expect(document.callouts?.map(({ text }) => text)).toEqual(['Light goes in', 'Bend', 'Light comes out']);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
  expect(decoded.document).toEqual(document);
  expect(decoded.workspace).toEqual(workspace);
  await expect(createFieldRecipeLink('https://example.test/', document, workspace)).resolves.toContain(
    '#field=',
  );
});

test('the fibre shares its painted glass between the grid and its outline, and the bend slider redraws it', () => {
  const { document, workspace } = createFieldScene('grid-fibre'),
    index = validateMainWorkspaceBindings(document, workspace),
    grid = index.get('grid-fibre-grid')!,
    view = workspace.viewState.views[0],
    slider = { label: 'Bend', role: 'bend', of: 'fibre-index' } as const;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.inputs).toEqual({
    index: { object: 'fibre-index', mapping: {} },
    emitters: { object: 'grid-fibre-emitters', mapping: {} },
  });
  expect(layerOf(view.look, 'contours')?.quantity).toEqual({ object: 'fibre-index', output: 'value' });
  for (const radius of [0.055, 0.12, 0.25]) {
    const change = resolveSlider(slider, document, view)!.change(radius);
    if (!('operations' in change)) {
      throw Error('expected an edit');
    }
    const next = applyFieldEdits(document, change.operations).document;
    expect(resolveSlider(slider, next, view)!.value).toBe(radius);
  }
});

test('the coupler guide uses a sparse reversible edit and reopens at the chosen length', () => {
  const { document, workspace } = createFieldScene(directionalCouplerSceneId);
  const fixture = directionalCouplerFixture(document);
  if (!fixture) {
    throw Error('Missing directional coupler');
  }
  expect(opticalHalfAdderFixture(document)).toBeUndefined();
  expect(fixture.grid.grid.size).toBe(320);
  expect(fixture.launch.children).toHaveLength(25);
  const view = workspace.viewState.views[0];
  expect(view.subject).toEqual({ object: fixture.grid.id, output: 'density' });
  expect(subjectPolicy(view)).toMatchObject({
    threshold: 0.0125,
    autoThreshold: false,
    rangeMode: 'manual',
    bounds: { min: 0, max: 0.025 },
  });
  const [short, long] = directionalCouplerLengths;
  expect(directionalCouplerLength(fixture.guide.producer)).toBe(short);
  expect(directionalCouplerPatches(short, short)).toEqual([]);
  const patches = directionalCouplerPatches(short, long);
  expect(patches).toHaveLength(2608);
  const edited = applyFieldEdits(document, [
    { kind: 'patch-painted-values', target: fixture.guide.id, patches },
  ]);
  const reopened = decodeFieldRecipe(encodeFieldRecipe(edited.document, workspace));
  const longFixture = directionalCouplerFixture(reopened.document);
  expect(longFixture && directionalCouplerLength(longFixture.guide.producer)).toBe(long);
  const restored = directionalCouplerFixture(applyFieldEdits(edited.document, edited.inverse).document);
  expect(restored && directionalCouplerLength(restored.guide.producer)).toBe(short);
});

test('the optical half-adder scene owns its calibrated fixture and survives recipe round-trip', () => {
  const scene = createFieldScene('grid-optical-half-adder');
  const fixture = opticalHalfAdderFixture(scene.document);
  expect(fixture).toBeDefined();
  if (!fixture) {
    throw Error('Missing optical half-adder fixture');
  }
  expect(fixture.grid.grid).toMatchObject({
    solver: 'wave',
    size: 320,
    extent: { width: 2.4, height: 1.5 },
    units: 'scaled',
    reference: opticalHalfAdderCalibration.referenceEmitterId,
    inputs: {
      index: { object: opticalHalfAdderCalibration.guideId },
      emitters: { object: opticalHalfAdderCalibration.emitterGroupId },
    },
  });
  expect(fixture.guide.producer).toMatchObject({ kind: 'painted', samples: 993 });
  expect(fixture.inputs.map((input) => input.enabled)).toEqual([true, false]);
  expect(fixture.inputs.map((input) => input.children.length)).toEqual([25, 25]);
  const secondInputSource = fixture.inputs[1].children[0];
  expect(secondInputSource).toMatchObject({
    kind: 'complex-field',
    producer: { kind: 'emitter', frequency: 3.125, amplitude: [expect.any(Number), expect.any(Number)] },
  });
  expect(fixture.assembly.frame).toEqual({ x: 0.5, y: 0.5, size: 1, rotation: 0 });
  expect(opticalHalfAdderCalibration.apertures).toEqual({
    sum: { x: 1.8, y: 0.4, halfWidth: 0.03 },
    carry: { x: 1.8, y: 0.6, halfWidth: 0.03 },
  });
  expect(isStockOpticalHalfAdder(scene.document)).toBe(true);

  const movedAndToggled = {
    ...scene.document,
    root: {
      ...scene.document.root,
      children: scene.document.root.children.map((node) =>
        node.id === fixture.assembly.id && node.kind === 'group'
          ? {
              ...node,
              frame: { ...node.frame, x: 0.3, y: 0.7, rotation: 0.4 },
              children: node.children.map((part) =>
                part.id === fixture.emitterGroup.id && part.kind === 'group'
                  ? {
                      ...part,
                      children: part.children.map((input) =>
                        input.id === fixture.inputs[0].id || input.id === fixture.inputs[1].id
                          ? { ...input, enabled: input.id === fixture.inputs[0].id }
                          : input,
                      ),
                    }
                  : part,
              ),
            }
          : node,
      ),
    },
  };
  expect(isStockOpticalHalfAdder(movedAndToggled)).toBe(true);
  const roundTrip = decodeFieldRecipe(encodeFieldRecipe(movedAndToggled, scene.workspace));
  expect(roundTrip.document).toEqual(movedAndToggled);
  expect(opticalHalfAdderFixture(roundTrip.document)?.inputs.map((input) => input.enabled)).toEqual([
    true,
    false,
  ]);
  expect(isStockOpticalHalfAdder(roundTrip.document)).toBe(true);

  const editedGrid = {
    ...movedAndToggled,
    root: {
      ...movedAndToggled.root,
      children: movedAndToggled.root.children.map((node) =>
        node.id === fixture.assembly.id && node.kind === 'group'
          ? {
              ...node,
              children: node.children.map((part) =>
                part.id === fixture.grid.id && part.kind === 'grid'
                  ? { ...part, grid: { ...part.grid, size: 321 } }
                  : part,
              ),
            }
          : node,
      ),
    },
  };
  expect(isStockOpticalHalfAdder(editedGrid)).toBe(false);

  const editedGuide = {
    ...movedAndToggled,
    root: {
      ...movedAndToggled.root,
      children: movedAndToggled.root.children.map((node) =>
        node.id === fixture.assembly.id && node.kind === 'group'
          ? {
              ...node,
              children: node.children.map((part) =>
                part.id === fixture.guide.id && part.kind === 'field' && part.producer.kind === 'painted'
                  ? {
                      ...part,
                      producer: {
                        ...part.producer,
                        values: part.producer.values.map((value, index) =>
                          index === 0 ? 0.5 - value : value,
                        ),
                      },
                    }
                  : part,
              ),
            }
          : node,
      ),
    },
  };
  expect(isStockOpticalHalfAdder(editedGuide)).toBe(false);
  expect(isStockOpticalHalfAdder(editedGuide)).toBe(false);
});

test('a saved optical recipe stays calibrated when emitter coefficients pack to the same Wave source', () => {
  const { document, workspace } = createFieldScene(opticalHalfAdderCalibration.sceneId);
  const source = opticalHalfAdderFixture(document)?.inputs[1].children[0];
  if (source?.kind !== 'complex-field' || source.producer.kind !== 'emitter') {
    throw Error('Expected an optical emitter');
  }
  const { id, producer } = source;
  const [real, imaginary] = producer.amplitude;
  const perturbed = [real * (1 + Number.EPSILON), imaginary * (1 - Number.EPSILON)] as const;
  expect(perturbed[0]).not.toBe(real);
  expect(perturbed[1]).not.toBe(imaginary);
  expect(perturbed.map(Math.fround)).toEqual(producer.amplitude.map(Math.fround));

  const calibratedAfterReopen = (amplitude: typeof producer.amplitude) => {
    const edited = applyFieldEdits(document, [
      { kind: 'replace-complex-producer', target: id, producer: { ...producer, amplitude } },
    ]).document;
    return isStockOpticalHalfAdder(decodeFieldRecipe(encodeFieldRecipe(edited, workspace)).document);
  };
  expect(calibratedAfterReopen(perturbed)).toBe(true);

  const nextPacked = new Float32Array([imaginary]);
  new Uint32Array(nextPacked.buffer)[0] += 1;
  expect(calibratedAfterReopen([perturbed[0], nextPacked[0]])).toBe(false);
});

test('the spin scenes start at the temperature and push their sliders show, on a grid without a seam', () => {
  for (const [id, solver, role, temperature] of [
    ['spin-curie', 'ising', 'initial', 2],
    ['spin-hysteresis', 'ising', 'field', 1.9],
    ['spin-kt', 'xy', 'temperature', 0.3],
  ] as const) {
    const { document, workspace } = createFieldScene(id),
      index = validateMainWorkspaceBindings(document, workspace),
      grid = index.get(`${id}-grid`)!;
    if (grid.kind !== 'grid') {
      throw Error('expected a grid');
    }
    expect(grid.grid.solver).toBe(solver);
    expect(grid.grid.params.temperature).toBe(temperature);
    expect(index.has(grid.grid.inputs[role]!.object)).toBe(true);
    // Nothing adds to the temperature of the magnets behind the slider, and nothing pushes until the user does.
    if (solver === 'ising') {
      expect(grid.grid.inputs.temperature).toBeUndefined();
      expect([grid.grid.params.field, grid.grid.inputs.field?.mapping.scale ?? 0]).toEqual([0, 0]);
    }
    const { nx, ny } = gridLattice(grid.grid, grid.frame);
    expect([nx, ny]).toEqual([480, 272]);
  }
});

test('the Optical vortices scene is three plane waves at 120 degrees in one coherent group, marked with Phase singularities', () => {
  const { document, workspace } = createFieldScene('optical-vortices'),
    index = validateMainWorkspaceBindings(document, workspace),
    group = index.get('optical-vortices-waves')!,
    view = workspace.viewState.views[0];
  if (group.kind !== 'group') {
    throw Error('expected a group');
  }
  expect(group.aggregate).toMatchObject({ kind: 'coherent-amplitude' });
  expect(
    group.children.map((child) => [
      child.kind === 'complex-field' && child.producer.kind,
      child.frame.rotation,
    ]),
  ).toEqual([
    ['complex-wave', 0],
    ['complex-wave', (2 * Math.PI) / 3],
    ['complex-wave', (4 * Math.PI) / 3],
  ]);
  expect(kindOf(view.subject)).toBe('complex');
  expect(view.subject).toMatchObject({ object: group.id });
  // The vortex of a wave sum is also a density pit, so Critical points would mark every one a second time.
  expect(layerOf(view.look, 'analysis')?.phaseSingularities).toBe(true);
  expect(layerOf(view.look, 'analysis')?.criticalPoints).not.toBe(true);
  const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
  expect(decoded.workspace).toEqual(workspace);
});

test('a scene opens in one of its views, which leads back to the opening look, and no view is there twice', () => {
  const chosen: string[] = [];
  for (const { id } of mainSceneCatalog) {
    const { document, workspace } = initialMainRecipe(id);
    const nodes = new Map<string, FieldObjectDefinition>();
    const add = (node: FieldObjectDefinition) => {
      nodes.set(node.id, node);
      if (node.kind === 'group') {
        node.children.forEach(add);
      }
    };
    add(document.root);
    const reference = sceneLookReference(id),
      { subject } = workspace.viewState.views[0];
    const shows = desktopShowPresets({
      root: document.root,
      object: nodes.get(subject.object)!,
      subject,
      available: (ref) => fieldOutputAvailable(nodes, ref),
      reference,
      sceneId: id,
    });
    if (!shows.length || id === 'droplets') {
      continue;
    }
    const opening = shows.filter((show) => show.opening);
    expect(opening, id).toHaveLength(1);
    expect(opening[0].look, id).toEqual(reference.look);
    expect(opening[0].hint, id).toBeTruthy();
    const looks = shows.map(({ look }) =>
      JSON.stringify([look.layers, look.scales, look.effects, look.frame?.skinView]),
    );
    expect(new Set(looks).size, id).toBe(looks.length);
    chosen.push(`${id} ${opening[0].label}`);
  }
  // The chip opens in the thermal camera with streaks of air; the lines of the cloak make a view of their own.
  expect(chosen).toEqual(
    expect.arrayContaining([
      'grid-heat-sink-fins Thermal camera',
      'grid-heat-double-glazing Thermal camera',
      'grid-heat-thermal-cloak Plate and boxes',
      'grid-crystal-freeze Grains',
      'grid-gas-box Atoms',
      'wifi-router Waves',
      'wave-beam-steering Waves',
      'grid-optical-half-adder Light',
      // Their pictures bring their own colors, so another palette changes nothing.
      'water-beach Sea',
      'light-prism Light',
      'orbital-beat Phase × density',
      'quantum-tunnel Moving wave',
      'quantum-hits Moving wave',
      'quantum-scars Moving wave',
      'spin-curie Up and down',
      'spin-kt Vortices',
      'grid-fluid-schlieren Schlieren',
      // Flows by how fast they run, electric fields by how strong they are, never by where they point.
      'field-vortex Speed',
      'flow-curl-currents Speed',
      'flow-cylinder Speed',
      'grid-fluid-cylinder Speed',
      'grid-poisson-capacitor Potential',
      'grid-poisson-lightning-rod Field strength',
      'grid-poisson-faraday-cage Field strength',
      'grid-poisson-cut-plate Flow',
      'grid-poisson-seepage Flow',
      'dipole Potential',
      'moving-dipole Potential',
      'quadrupole Potential',
      'charge-merging Potential',
      'falling-wells Potential well',
      'gravity-binary-stars Orbits only',
      'grid-gas-bullet Schlieren',
    ]),
  );
});

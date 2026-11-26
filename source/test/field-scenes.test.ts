import { expect, test } from 'vite-plus/test';

import { colorScaleOf, createLook, layerOf, on, scaleOf } from '../looks';
import { orbitalNormalizationStatus } from '../model/complex-field';
import { fieldOutputUnits, type FieldObjectDefinition } from '../model/field-document';
import { decodeFieldRecipe, encodeFieldRecipe } from '../model/field-recipe';
import {
  createCoherentOrbitalScene,
  createFieldScene,
  createFlowVortexScene,
  createLensCrescentScene,
  createSignedOrbitalScene,
  fieldScenePresets,
  sceneLookReference,
} from '../model/field-scenes';
import { defaultScalarPolicy, subjectPolicy, validateMainWorkspaceBindings } from '../model/field-workspace';
import { validateGridDefinition } from '../model/grid-field';
import { squareLattice } from '../model/lattice';
import { kindOf } from '../model/quantity';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import { createScene } from '../scenes';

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

test('Flow vortex scene rides ribbons on its velocity and has a real velocity-magnitude scalar aggregate', () => {
  const first = createFlowVortexScene(1234);
  const second = createFlowVortexScene(1234);
  const { document, workspace } = first;
  const index = validateMainWorkspaceBindings(document, workspace);
  // Scene recommended, not the plain preset it builds on: no swirl of 0 set (fx-ktv applies to presets).
  expect(layerOf(workspace.modes.living.views[0].look, 'ribbons')?.swirl).toBeUndefined();
  const living = index.get(workspace.experiments.living);
  expect(living?.kind).toBe('group');
  if (living?.kind !== 'group') {
    throw new Error('Expected Living wrapper');
  }
  const aggregateId = workspace.experiments.scalarAggregate;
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
    seed: 1234,
  });
  expect(on(layerOf(workspace.modes.living.views[0].look, 'ribbons'))).toBe(true);
  expect(aggregate.aggregate).toMatchObject({
    kind: 'scalar',
    units: 'world/scene-second',
    childOutputs: { [flow.id]: { output: 'velocity', derive: [{ op: 'magnitude' }] } },
  });
  expect(fieldOutputUnits(index, workspace.modes.living.views[0].subject)).toBe('world/scene-second');
  expect(workspace.playback.playing).toBe(true);
  expect(second.document).toEqual(document);
  expect(second.workspace).toEqual(workspace);
  expect(second.document).not.toBe(document);
});

test('coherent orbital scene links a normalized moving superposition and its density scalar', () => {
  const { document, workspace } = createCoherentOrbitalScene();
  const index = validateMainWorkspaceBindings(document, workspace);
  const aggregateId = workspace.experiments.scalarAggregate;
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
  const phaseView = workspace.modes.living.views[0],
    phaseField = layerOf(phaseView.look, 'field')!;
  expect(kindOf(phaseView.subject)).toBe('complex');
  expect(phaseView.subject).toMatchObject({ object: superposition.id, output: 'amplitude' });
  expect(phaseField.draw).toBe('cyclic');
  expect(scaleOf(phaseView.look, phaseField.quantity)?.weightBounds).toEqual([0, 0.04 / Math.PI]);
  expect(workspace.modes.living.views[0].samples).toBe(64);
  expect(workspace.selection).toEqual(['orbital-wavefunction']);
  expect(index.get(workspace.selection[0])?.kind).toBe('complex-field');
  expect(workspace.playback.playing).toBe(true);

  const refs = [workspace.modes.living.views[0].subject, workspace.modes.living.views[0].subject];
  const program = createOrderedFieldProgram(
    document,
    index,
    workspace.experiments,
    'living',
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
  expect(fieldOutputUnits(index, workspace.modes.living.views[0].subject)).toBe('a0^-3/2');
  expect(fieldOutputUnits(index, { object: aggregate.id, output: 'value' })).toBe('a0^-3');
});

test('typed scenes survive the versioned recipe codec with all bindings intact', () => {
  for (const scene of [
    createFlowVortexScene(987),
    createCoherentOrbitalScene(),
    createSignedOrbitalScene(),
    createLensCrescentScene(),
  ]) {
    const decoded = decodeFieldRecipe(encodeFieldRecipe(scene.document, scene.workspace));
    expect(decoded.document).toEqual(scene.document);
    expect(decoded.workspace).toEqual(scene.workspace);
    expect(decoded.customCode).toEqual([]);
    validateMainWorkspaceBindings(decoded.document, decoded.workspace);
  }
});

test('field scene catalog IDs produce typed preset workspaces and their real Look references', () => {
  expect(fieldScenePresets.map(({ id, name, group }) => ({ id, name, group }))).toEqual([
    { id: 'field-vortex', name: 'Vortex flow', group: 'Flow fields' },
    { id: 'orbital-superposition', name: 'Moving orbital superposition', group: 'Complex fields' },
    { id: 'orbital-signed', name: 'Turning 3d orbital', group: 'Complex fields' },
    { id: 'orbital-bonding', name: 'Bonding orbital', group: 'Complex fields' },
    { id: 'orbital-antibonding', name: 'Antibonding orbital', group: 'Complex fields' },
    { id: 'optical-vortices', name: 'Optical vortices', group: 'Complex fields' },
    { id: 'wifi-router', name: 'Router in open space', group: 'Wi-Fi' },
    { id: 'wifi-dead-spots', name: 'Two routers and dead spots', group: 'Wi-Fi' },
    { id: 'wave-pulses', name: 'Pulse, burst and chirp', group: 'Wave patterns' },
    { id: 'wave-two-slits', name: 'Two slits', group: 'Wave patterns' },
    { id: 'wave-grating', name: 'Grating', group: 'Wave patterns' },
    { id: 'wave-beam-steering', name: 'Beam steering', group: 'Wave patterns' },
    { id: 'wave-chladni', name: 'Chladni mode', group: 'Wave patterns' },
    { id: 'shape-union', name: 'Smooth union', group: 'Shape fields' },
    { id: 'shape-lens-crescent', name: 'Lens and crescent', group: 'Shape fields' },
    { id: 'grid-double-slit', name: 'Double slit in a wall', group: 'Wave grid' },
    { id: 'grid-glass-lens', name: 'Glass lens', group: 'Wave grid' },
    { id: 'grid-fibre-gentle', name: 'Gentle fibre bend', group: 'Wave grid' },
    { id: 'grid-fibre-tight', name: 'Tight fibre bend', group: 'Wave grid' },
    { id: 'grid-lensing', name: 'Gravitational lensing', group: 'Wave grid' },
    { id: 'grid-lensing-point', name: 'Lensing a point source', group: 'Wave grid' },
    { id: 'grid-talbot-carpet', name: 'Talbot carpet', group: 'Wave grid' },
    { id: 'grid-heat-insulator', name: 'Heat round an insulator', group: 'Reaction-diffusion grid' },
    { id: 'grid-barkley-spiral', name: 'Spiral from a broken front', group: 'Reaction-diffusion grid' },
    { id: 'grid-gray-scott-coral', name: 'Gray-Scott coral', group: 'Reaction-diffusion grid' },
    { id: 'grid-smoothlife-blobs', name: 'SmoothLife blobs', group: 'Reaction-diffusion grid' },
    { id: 'grid-fluid-cylinder', name: 'Flow past a cylinder', group: 'Fluid grid' },
    { id: 'grid-fluid-splitter', name: 'Smoke splitter', group: 'Fluid grid' },
    { id: 'grid-fluid-heater', name: 'Heater in a box', group: 'Fluid grid' },
    { id: 'water-island', name: 'Waves round a low island', group: 'Water' },
    { id: 'water-beach', name: 'Waves on a beach', group: 'Water' },
    { id: 'quantum-tunnel', name: 'Tunnelling through a barrier', group: 'Quantum grid' },
    { id: 'quantum-double-slit', name: 'Double slit for a wave packet', group: 'Quantum grid' },
    { id: 'quantum-hits', name: 'Double slit one particle at a time', group: 'Quantum grid' },
    { id: 'quantum-trap', name: 'Packet in a trap', group: 'Quantum grid' },
    { id: 'quantum-scars', name: 'Stadium scars', group: 'Quantum grid' },
    { id: 'quantum-flux-slit', name: 'Aharonov-Bohm double slit', group: 'Quantum grid' },
    { id: 'spin-curie', name: 'Ising magnet through the Curie point', group: 'Spin grid' },
    { id: 'spin-hysteresis', name: 'Hysteresis loop', group: 'Spin grid' },
    { id: 'spin-kt', name: 'KT transition', group: 'Spin grid' },
    { id: 'grid-gas-box', name: 'Gas through a gap', group: 'Gas grid' },
    { id: 'grid-gas-dynamics-sod', name: 'Sod shock tube', group: 'Gas dynamics grid' },
    { id: 'grid-poisson-capacitor', name: 'Capacitor fringe field', group: 'Poisson grid' },
    { id: 'grid-lbm-wind-tunnel', name: 'Wind tunnel', group: 'Lattice Boltzmann grid' },
    { id: 'grid-lbm-karman', name: 'Kármán street', group: 'Lattice Boltzmann grid' },
    { id: 'grid-lbm-car', name: 'Hatchbacks in a draft', group: 'Lattice Boltzmann grid' },
    { id: 'grid-elastic-earthquake', name: 'Earthquake in layered ground', group: 'Elastic grid' },
    { id: 'grid-elastic-earth', name: 'Earth cross-section', group: 'Elastic grid' },
    { id: 'grid-elastic-conversion', name: 'Mode conversion at a layer', group: 'Elastic grid' },
    { id: 'gravity-rutherford', name: 'Rutherford scattering', group: 'Gravity' },
    { id: 'gravity-solar-system', name: 'Solar system', group: 'Gravity' },
    { id: 'gravity-binary-stars', name: 'Binary stars', group: 'Gravity' },
    { id: 'gravity-two-galaxies', name: 'Two galaxies', group: 'Gravity' },
    { id: 'gravity-figure-eight', name: 'Figure-eight', group: 'Gravity' },
    { id: 'gravity-slingshot', name: 'Slingshot', group: 'Gravity' },
    { id: 'gravity-lagrange', name: 'Lagrange points', group: 'Gravity' },
    { id: 'gravity-sandbox', name: 'Gravity sandbox', group: 'Gravity' },
    { id: 'caustics-pool', name: 'Sunny pool', group: 'Caustics' },
    { id: 'caustics-lens', name: 'Focusing bump', group: 'Caustics' },
  ]);
  for (const preset of fieldScenePresets) {
    const scene = createFieldScene(preset.id, 321),
      reference = sceneLookReference(preset.id, 321);
    expect(scene.workspace.modes.living.provenance).toEqual({ kind: 'preset', id: preset.id, seed: 321 });
    const view = scene.workspace.modes.living.views[0];
    expect(createLook('recommended', reference)).toEqual(view.look);
    expect(reference.bounds).toEqual((subjectPolicy(view) ?? defaultScalarPolicy()).bounds);
  }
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
  expect(levels('art-cool')?.style).toBe('thicker');
  expect(levels('topographic')?.style).toBeUndefined();
  expect(['art-warm', 'art-cool', 'topographic'].map((id) => levels(id)?.spacing)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

test('art Looks keep the scene palette, and the removed ones are no longer presets', () => {
  const reference = sceneLookReference('terrain', 51);
  expect(colorScaleOf(reference.look).palette).toBe('batlow');
  for (const id of ['art-glow', 'art-warm', 'art-cool', 'art-flow']) {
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
    const program = createOrderedFieldProgram(document, index, workspace.experiments, 'living', [
      { ref: workspace.modes.living.views[0].subject, lattice: squareLattice(65) },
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

test('reaction-diffusion scenes bind their roles to groups beside the grid in an organization Living and survive a recipe round trip', () => {
  for (const [id, solver, roles] of [
    ['grid-heat-insulator', 'heat', { conductivity: 'insulator', initial: 'heater' }],
    ['grid-barkley-spiral', 'barkley', { excited: 'front', refractory: 'recovery' }],
    ['grid-gray-scott-coral', 'gray-scott', { seed: 'seeds' }],
    ['grid-smoothlife-blobs', 'smoothlife', { seed: 'blobs' }],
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
    expect(workspace.experiments.scalarAggregate).toBeNull();
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
});

test('fluid scenes bind obstacles and dye sources beside the grid in an organization Living, the cylinder showing its velocity', () => {
  for (const [id, edges, roles, binding] of [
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
    expect(workspace.experiments.scalarAggregate).toBeNull();
    expect(kindOf(workspace.modes.living.views[0].subject)).toBe(binding);
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
  // The cylinder colours its Flow by direction with ribbons following it; the heater paints a palette.
  const cylinder = createFieldScene('grid-fluid-cylinder').workspace.modes.living.views[0].look;
  expect(layerOf(cylinder, 'field')?.draw).toBe('cyclic');
  expect(on(layerOf(cylinder, 'ribbons'))).toBe(true);
  expect(
    layerOf(createFieldScene('grid-fluid-heater').workspace.modes.living.views[0].look, 'field')?.draw,
  ).toBe('palette');
});

test('the Sod scene binds one region to the initial density and pressure, shows its density and probes along the tube', () => {
  const { document, workspace } = createFieldScene('grid-gas-dynamics-sod'),
    index = validateMainWorkspaceBindings(document, workspace),
    grid = index.get('grid-gas-dynamics-sod-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.solver).toBe('gas-dynamics');
  expect(grid.grid.inputs.density?.object).toBe('left-gas');
  expect(grid.grid.inputs.pressure?.object).toBe('left-gas');
  expect(
    scaleOf(workspace.modes.living.views[0]!.look, {
      object: grid.id,
      kind: 'scalar',
      output: 'named',
      name: 'schlieren',
    }),
  ).toMatchObject({
    colorRange: 'fixed',
    fixedBounds: { min: 0.001, max: 0.3 },
    mapping: 'log',
    reversed: true,
  });
  expect(workspace.probes.line).toEqual({ view: 0, start: [0.05, 0.5], end: [0.95, 0.5] });
  const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
  expect(decoded.document).toEqual(document);
  expect(decoded.workspace).toEqual(workspace);
});

test('the gas scene binds a wall and an initial density beside the grid, shows its density and survives a recipe round trip', () => {
  const { document, workspace } = createFieldScene('grid-gas-box'),
    index = validateMainWorkspaceBindings(document, workspace),
    grid = index.get('grid-gas-box-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.solver).toBe('gas');
  expect(grid.grid.inputs.walls?.object).toBe('wall');
  expect(grid.grid.inputs.initial?.object).toBe('left-half');
  expect(layerOf(workspace.modes.living.views[0].look, 'field')?.draw).toBe('palette');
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
    expect(workspace.experiments.scalarAggregate).toBeNull();
    expect(kindOf(workspace.modes.living.views[0].subject)).toBe(
      id === 'quantum-scars' ? 'scalar' : 'complex',
    );
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
});

test('the flux scene puts the solenoid disc in its wall, at the solenoid params, with a flux the row allows', () => {
  for (const [id, flux, centre] of [['quantum-flux-slit', 0.5, [0.4, 0.5]]] as const) {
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

test('the stadium scars scene launches the packet down the bouncing-ball orbit and views the average density', () => {
  const { document, workspace } = createFieldScene('quantum-scars'),
    grid = validateMainWorkspaceBindings(document, workspace).get('quantum-scars-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.params).toMatchObject({ packetX: 0.5, momentumX: 0, momentumY: 100 });
  // An orbit takes 4 s: a time constant of the same order would show the packet, not its paths (the browser test cannot tell).
  expect(grid.grid.params.averaging).toBeGreaterThanOrEqual(10);
  expect(workspace.modes.living.views[0].subject).toMatchObject({ output: 'density' });
});

test('the one-particle double slit fires repeatedly at a screen near the right edge and shows the hits in view B', () => {
  const { document, workspace } = createFieldScene('quantum-hits'),
    grid = validateMainWorkspaceBindings(document, workspace).get('quantum-hits-grid')!;
  if (grid.kind !== 'grid') {
    throw Error('expected a grid');
  }
  expect(grid.grid.params).toMatchObject({ screenX: 0.9, fireRepeatedly: 1 });
  expect(workspace.modes.living.views.map(({ subject }) => kindOf(subject))).toEqual(['complex', 'scalar']);
  expect(workspace.modes.living.views[1].subject).toMatchObject({ output: 'named', name: 'hits' });
});

test('the Lattice Boltzmann scenes open with the velocity ribbons in view A and the vorticity in view B', () => {
  for (const id of ['grid-lbm-wind-tunnel', 'grid-lbm-karman', 'grid-lbm-car'] as const) {
    const { document, workspace } = createFieldScene(id);
    validateMainWorkspaceBindings(document, workspace);
    const [a, b] = workspace.modes.living.views;
    // The car scene opens a pressure view before the vorticity, so the vorticity is the last view.
    const vorticity = workspace.modes.living.views.at(-1)!;
    expect(workspace.modes.living.views).toHaveLength(id === 'grid-lbm-car' ? 3 : 2);
    expect(a.subject).toMatchObject({ output: 'velocity', meaning: 'velocity' });
    expect(on(layerOf(a.look, 'ribbons'))).toBe(true);
    expect(vorticity.subject).toMatchObject({ object: `${id}-grid`, output: 'value' });
    expect(on(layerOf(vorticity.look, 'ribbons'))).toBe(false);
    expect(on(layerOf(b.look, 'ribbons'))).toBe(false);
  }
});

test('the wind tunnel wing is one tilted group: a nose blended into a body that intersects the upper and lower surfaces', () => {
  const { document, workspace } = createFieldScene('grid-lbm-wind-tunnel'),
    index = validateMainWorkspaceBindings(document, workspace),
    obstacles = index.get('obstacles'),
    wing = index.get('wing'),
    body = index.get('wing-body');
  if (obstacles?.kind !== 'group' || wing?.kind !== 'group' || body?.kind !== 'group') {
    throw Error('expected the obstacle, wing and body groups');
  }
  expect(obstacles.children.map((child) => child.id)).toEqual(['wing']);
  expect(wing.children.map((child) => child.id)).toEqual(['wing-nose', 'wing-body']);
  expect(body.children.map((child) => child.id)).toEqual(['wing-upper', 'wing-lower']);
  expect(wing.aggregate).toMatchObject({ method: 'union', units: 'world' });
  expect(body.aggregate).toMatchObject({ method: 'intersection', units: 'world' });
  // Both blends round the section; the tilt is the group's rotation, nose up.
  for (const group of [wing, body]) {
    expect(group.aggregate?.kind === 'scalar' && group.aggregate.blend!.width).toBeGreaterThan(0);
  }
  expect(wing.frame.rotation).toBeGreaterThan(0);
});

test('the car scene is two hatchbacks, a draggable follower and a spoiler on the leader, with smoke from the nose and a pressure view', () => {
  const { document, workspace } = createFieldScene('grid-lbm-car'),
    index = validateMainWorkspaceBindings(document, workspace),
    obstacles = index.get('obstacles');
  if (obstacles?.kind !== 'group') {
    throw Error('expected the obstacle group');
  }
  expect(obstacles.children.map((child) => [child.id, child.kind])).toEqual([
    ['leader-car', 'group'],
    ['follower-car', 'group'],
  ]);
  // The follower moves as one by its group frame and the spoiler tilts by its own rotation.
  const follower = index.get('follower-car'),
    spoiler = index.get('leader-spoiler');
  expect(follower?.kind === 'group' && follower.children.length).toBeGreaterThan(3);
  expect(follower?.kind === 'group' && follower.children.some((child) => child.id.includes('spoiler'))).toBe(
    false,
  );
  expect(spoiler?.kind).toBe('field');
  expect(spoiler?.frame.rotation).not.toBe(0);
  const [smoke, pressure] = workspace.modes.living.views;
  expect(on(layerOf(smoke.look, 'ribbons'))).toBe(true);
  expect(layerOf(smoke.look, 'ribbons')).toMatchObject({ start: 'line' });
  expect(layerOf(smoke.look, 'ribbons')!.line![0][0]).toBeLessThan(0.1);
  expect(kindOf(pressure.subject)).toBe('scalar');
  expect(pressure.subject).toMatchObject({ output: 'named', name: 'pressure' });
});

test('the Talbot carpet scene is a six-slit grating wall on a 320 grid, viewed as mean-square strength', () => {
  const { document, workspace } = createFieldScene('grid-talbot-carpet'),
    index = validateMainWorkspaceBindings(document, workspace),
    grid = index.get('grid-talbot-carpet-grid')!,
    walls = index.get('walls')!;
  if (grid.kind !== 'grid' || walls.kind !== 'group') {
    throw Error('expected a grid and a wall group');
  }
  expect(grid.grid.size).toBe(320);
  expect(grid.grid.inputs.walls).toEqual({ object: 'walls', mapping: { level: 0 } });
  // Seven pieces leave six slits.
  expect(walls.children).toHaveLength(7);
  expect(workspace.modes.living.views[0].subject).toMatchObject({ output: 'density' });
});

test('wave-grid scenes put an open-edged grid, its medium and a plane front side by side in an organization Living', () => {
  for (const [id, role, medium] of [
    ['grid-double-slit', 'walls', 'walls'],
    ['grid-glass-lens', 'index', 'lens'],
  ] as const) {
    const scene = createFieldScene(id),
      { document, workspace } = scene;
    const index = validateMainWorkspaceBindings(document, workspace),
      living = index.get(workspace.experiments.living)!;
    expect(workspace.experiments.scalarAggregate).toBeNull();
    expect(living.kind === 'group' && living.aggregate).toBe(null);
    expect(living.kind === 'group' && living.children.map((child) => child.id)).toEqual([
      `${id}-grid`,
      medium,
      `${id}-emitters`,
    ]);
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
    // The plane front: steady emitters half a wavelength apart across the whole extent, within the 64 per grid.
    const front = index.get(`${id}-emitters`)!;
    const ys = front.kind === 'group' ? front.children.map((child) => child.frame.y) : [];
    expect(ys).toHaveLength(25);
    expect(ys[0]).toBeCloseTo(0.02);
    expect(ys[24]).toBeCloseTo(0.98);
    expect(workspace.modes.living.views[0].subject).toEqual({
      object: grid.id,
      output: 'value',
    });
    // The medium is a bound entry of the program, evaluated through its group's reducer (gain included).
    const program = createOrderedFieldProgram(document, index, workspace.experiments, 'living', [
      { ref: workspace.modes.living.views[0].subject, lattice: squareLattice(65) },
    ]);
    expect(program.bound.map((entry) => program.instructions[entry.instruction])).toMatchObject([
      { id: medium, kind: 'scalar-reducer' },
    ]);
    const decoded = decodeFieldRecipe(encodeFieldRecipe(document, workspace));
    expect(decoded.document).toEqual(document);
    expect(decoded.workspace).toEqual(workspace);
  }
});

test('fibre scenes share the painted index between the grid and its visible contour', () => {
  for (const id of ['grid-fibre-gentle', 'grid-fibre-tight'] as const) {
    const scene = createFieldScene(id);
    const index = validateMainWorkspaceBindings(scene.document, scene.workspace);
    const grid = index.get(`${id}-grid`)!;
    const fibre = index.get('fibre-index')!;
    const launch = index.get(`${id}-emitters`)!;
    const view = scene.workspace.modes.living.views[0];
    if (
      grid.kind !== 'grid' ||
      fibre.kind !== 'field' ||
      fibre.producer.kind !== 'painted' ||
      launch.kind !== 'group'
    ) {
      throw Error('Expected a fibre index, wave grid and pulse launch');
    }
    expect(grid.grid).toMatchObject({
      size: 320,
      extent: { width: 1, height: 2.5 },
      units: 'scaled',
      params: { averaging: 0.25 },
      inputs: { index: { object: fibre.id, mapping: {} }, emitters: { object: launch.id, mapping: {} } },
    });
    expect(fibre.producer).toMatchObject({ kind: 'painted', samples: 641 });
    expect(fibre.producer.values.some((value) => value === 0.5)).toBe(true);
    expect(view.look.layers).toContainEqual({
      kind: 'contours',
      quantity: { object: fibre.id, output: 'value' },
      threshold: { color: '#49a6cc' },
    });
    expect(scene.workspace.camera).toEqual({ x: 0.52, y: 0.72, zoom: 0.72 });
    expect(launch.children).toHaveLength(25);
  }
});

test('the spin scenes bind their temperature or field role to a source and start at their own T', () => {
  for (const [id, solver, role, temperature] of [
    ['spin-curie', 'ising', 'temperature', 3.4],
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
  }
});

test('the Optical vortices scene is three plane waves at 120 degrees in one coherent group, marked with Phase singularities', () => {
  const { document, workspace } = createFieldScene('optical-vortices'),
    index = validateMainWorkspaceBindings(document, workspace),
    group = index.get('optical-vortices-waves')!,
    view = workspace.modes.living.views[0];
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

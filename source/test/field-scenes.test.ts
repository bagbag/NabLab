import { expect, test } from 'vite-plus/test';

import { createLook } from '../looks';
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
import { defaultScalarPolicy, validateMainWorkspaceBindings } from '../model/field-workspace';
import { squareLattice } from '../model/lattice';
import { createOrderedFieldProgram, prepareFieldProgram } from '../runtime/field-plan';
import type { SpatialRuntimeState } from '../runtime/spatial-state';
import { createScene, scenePresets } from '../scenes';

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
  expect(workspace.modes.living.views[0].look.ribbonSwirl).toBeUndefined();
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
  expect(workspace.modes.living.views[0].look.particles).toBe(true);
  expect(aggregate.aggregate).toMatchObject({
    kind: 'scalar',
    units: 'world/scene-second',
    childOutputs: { [flow.id]: { kind: 'scalar', output: 'velocity', projection: { kind: 'magnitude' } } },
  });
  expect(fieldOutputUnits(index, workspace.modes.living.views[0].binding.output)).toBe('world/scene-second');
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
      [superposition.id]: { kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } },
    },
  });
  expect(workspace.modes.living.views[0].binding).toMatchObject({
    kind: 'phase-density',
    output: { object: superposition.id, kind: 'complex', output: 'amplitude' },
    densityBounds: [0, 0.04 / Math.PI],
  });
  expect(workspace.modes.living.views[0].samples).toBe(64);
  expect(workspace.selection).toEqual(['orbital-wavefunction']);
  expect(index.get(workspace.selection[0])?.kind).toBe('complex-field');
  expect(workspace.playback.playing).toBe(true);

  const refs = [
    workspace.modes.living.views[0].binding.output,
    workspace.modes.living.views[0].binding.output,
  ];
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
  expect(fieldOutputUnits(index, workspace.modes.living.views[0].binding.output)).toBe('a0^-3/2');
  expect(fieldOutputUnits(index, { object: aggregate.id, kind: 'scalar', output: 'value' })).toBe('a0^-3');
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
    { id: 'wifi-router', name: 'Router in open space', group: 'Wi-Fi' },
    { id: 'wifi-dead-spots', name: 'Two routers and dead spots', group: 'Wi-Fi' },
    { id: 'wave-pulses', name: 'Pulse, burst and chirp', group: 'Wave patterns' },
    { id: 'wave-two-slits', name: 'Two slits', group: 'Wave patterns' },
    { id: 'wave-grating', name: 'Grating', group: 'Wave patterns' },
    { id: 'wave-beam-steering', name: 'Beam steering', group: 'Wave patterns' },
    { id: 'wave-chladni', name: 'Chladni mode', group: 'Wave patterns' },
    { id: 'shape-union', name: 'Smooth union', group: 'Shape fields' },
    { id: 'shape-lens-crescent', name: 'Lens and crescent', group: 'Shape fields' },
  ]);
  for (const preset of fieldScenePresets) {
    const scene = createFieldScene(preset.id, 321),
      reference = sceneLookReference(preset.id, 321);
    expect(scene.workspace.modes.living.provenance).toEqual({ kind: 'preset', id: preset.id, seed: 321 });
    const view = scene.workspace.modes.living.views[0];
    expect(createLook('recommended', reference)).toEqual(view.look);
    expect(reference.bounds).toEqual(
      view.binding.kind === 'scalar' ? view.binding.policy.bounds : defaultScalarPolicy().bounds,
    );
  }
});

test('legacy scene Look references remain sourced from createScene', () => {
  expect(scenePresets).toHaveLength(29);
  const legacy = createScene('ring', 51),
    reference = sceneLookReference('ring', 51);
  expect(reference.bounds).toEqual(legacy.bounds);
  expect(createLook('recommended', reference)).toEqual(createLook('recommended', legacy));
});

test('art Looks pick their level line style; the rest keep the default', () => {
  expect(createLook('art-warm').levelStyle).toBe('strength');
  expect(createLook('art-cool').levelStyle).toBe('thicker');
  expect(createLook('topographic').levelStyle).toBeUndefined();
  expect(['art-warm', 'art-cool', 'topographic'].map((id) => createLook(id).levelSpacing)).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

test('art Looks keep the scene palette, and the removed ones are no longer presets', () => {
  const reference = sceneLookReference('terrain', 51);
  expect(reference.palette).toBe('batlow');
  for (const id of ['art-glow', 'art-warm', 'art-cool', 'art-flow']) {
    expect(createLook(id, reference).palette).toBe(reference.palette);
  }
  expect(createLook('art-warm').bloomTint).toBe('#ffb070');
  expect(() => createLook('art-neon')).toThrow();
  expect(createLook('art-flow')).toMatchObject({
    bloomLine: 2,
    bloomField: 0.05,
    bloomThreshold: 0.3,
    bloomSpread: 20,
  });
});

test('open-space wave scenes hold valid emitters and plane waves, and plan Detail lattices once they emit', () => {
  for (const preset of fieldScenePresets.filter(
    ({ group }) => group === 'Wi-Fi' || group === 'Wave patterns',
  )) {
    const { document, workspace } = createFieldScene(preset.id);
    const index = validateMainWorkspaceBindings(document, workspace);
    const program = createOrderedFieldProgram(document, index, workspace.experiments, 'living', [
      { ref: workspace.modes.living.views[0].binding.output, lattice: squareLattice(65) },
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
    // Steady emitters past their hand-over everywhere in view need no lattice; everything else has one.
    expect(
      emitters.some((descriptor) => descriptor.lattice),
      preset.id,
    ).toBe(true);
  }
});

import { createLook } from '../looks';
import type { LookReference, LookSettings } from '../looks';
import { createScene } from '../scenes';
import { identityOrbitalOrientation, xyOrbitalSlice } from './complex-field';
import type { Axes3, Vec3 } from './complex-field';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import { defaultMainWorkspace, type MainWorkspace } from './field-workspace';
import { scalarObjectDefaults } from './scalar-document';

export type FieldScene = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
export const fieldScenePresets = [
  { id: 'field-vortex', name: 'Vortex with tracers', group: 'Flow fields' },
  { id: 'orbital-superposition', name: 'Moving orbital superposition', group: 'Complex fields' },
] as const;
export type FieldSceneId = (typeof fieldScenePresets)[number]['id'];

const identityFrame = { x: 0.5, y: 0.5, size: 1, rotation: 0 } as const;

function copyAxis(axis: Vec3): Vec3 {
  return [axis[0], axis[1], axis[2]];
}

function copyAxes(axes: Axes3): Axes3 {
  return [copyAxis(axes[0]), copyAxis(axes[1]), copyAxis(axes[2])];
}

function validateSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Field scene seed must be an unsigned 32-bit integer');
  }
}

function group(
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'],
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'group',
    children,
    aggregate,
    memberMotion: { mode: 'still' },
  };
}

function paintedBranch(): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults('$painted'),
    name: 'Painted',
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
  };
}

function recipe(
  id: FieldSceneId,
  seed: number,
  scalarAggregate: FieldGroupDefinition,
  primary: MainWorkspace['modes']['living']['primary'],
  selection: readonly string[],
  look: LookSettings,
): FieldScene {
  const painted = '$painted';
  const living = group('$living', 'Living', [scalarAggregate], null);
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$document', 'Field experiments', [paintedBranch(), living], null),
  };
  const workspace = defaultMainWorkspace(
    { painted, living: living.id, scalarAggregate: scalarAggregate.id },
    { painted: look, living: look },
  );
  return {
    document,
    workspace: {
      ...workspace,
      selection: [...selection],
      modes: {
        ...workspace.modes,
        living: {
          ...workspace.modes.living,
          provenance: { kind: 'preset', id, seed },
          lookId: 'color-field',
          primary,
        },
      },
    },
  };
}

function recommendedFieldLook(id: FieldSceneId): LookSettings {
  const base = createLook('color-field');
  return { ...base, shading: id === 'field-vortex' ? 'direction' : 'heatmap' };
}

/** A native prescribed vortex with attached, GPU-resident tracers and its actual speed magnitude output. */
export function createFlowVortexScene(seed = 17): FieldScene {
  validateSeed(seed);
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('vortex-flow'),
    name: 'Vortex velocity',
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'vortex', strength: 1.2, scale: 0.9, seed },
    tracers: { tracerCount: 256, seed, lifetime: 8, boundary: 'respawn', substeps: 8 },
  };
  const scalarAggregate = group('vortex-speed', 'Vortex speed', [flow], {
    kind: 'scalar',
    method: 'sum',
    units: 'world/scene-second',
    gain: 1,
    offset: 0,
    childOutputs: {
      [flow.id]: { kind: 'scalar', output: 'velocity', projection: { kind: 'magnitude' } },
    },
  });
  return recipe(
    'field-vortex',
    seed,
    scalarAggregate,
    {
      kind: 'velocity',
      output: { object: flow.id, kind: 'vector', output: 'velocity', meaning: 'velocity' },
      appearance: {
        arrows: true,
        tracers: true,
        arrowDensity: 3,
        arrowColor: '#75f1d1',
        tracerColor: '#e5eaff',
        tracerRadiusCss: 1.5,
      },
    },
    [flow.id],
    recommendedFieldLook('field-vortex'),
  );
}

/** A normalized 1s/2p coherent orbital superposition whose relative phase evolves with scene time. */
export function createCoherentOrbitalScene(seed = 17): FieldScene {
  validateSeed(seed);
  const superposition = group(
    'orbital-superposition',
    'Moving 1s + 2p orbital superposition',
    [
      {
        ...scalarObjectDefaults('orbital-wavefunction'),
        name: '1s + 2p wavefunction',
        frame: { ...identityFrame },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'orbital',
          terms: [
            { n: 1, l: 0, m: 0, coefficient: [0.2, 0] },
            { n: 2, l: 1, m: 1, coefficient: [0, Math.sqrt(0.96)] },
          ],
          slice: { ...xyOrbitalSlice, bohrPerLocalUnit: 5 },
          orientation: copyAxes(identityOrbitalOrientation),
          modelTimeRate: 1,
        },
      },
    ],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const scalarAggregate = group('orbital-density', 'Orbital probability density', [superposition], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
    childOutputs: {
      [superposition.id]: {
        kind: 'scalar',
        output: 'amplitude',
        projection: { kind: 'density' },
      },
    },
  });
  return recipe(
    'orbital-superposition',
    seed,
    scalarAggregate,
    {
      kind: 'phase-density',
      output: { object: superposition.id, kind: 'complex', output: 'amplitude' },
      // The normalized 1s component's density at the nucleus is a readable intensity reference.
      densityBounds: [0, 0.04 / Math.PI],
    },
    ['orbital-wavefunction'],
    recommendedFieldLook('orbital-superposition'),
  );
}

export function createFieldScene(id: FieldSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'field-vortex':
      return createFlowVortexScene(seed);
    case 'orbital-superposition':
      return createCoherentOrbitalScene(seed);
    default:
      throw new Error(`Unknown field scene '${id as string}'`);
  }
}

/** Catalog-authoritative Look and numeric bounds for legacy and native field scenes. */
export function sceneLookReference(id: string, seed = 17): LookReference {
  const fieldPreset = fieldScenePresets.find((preset) => preset.id === id);
  if (fieldPreset) {
    const scene = createFieldScene(fieldPreset.id, seed);
    const bounds = scene.workspace.scalarPolicies.find(
      (policy) => policy.output.object === scene.workspace.experiments.scalarAggregate,
    )?.bounds;
    if (!bounds) {
      throw new Error(`Field scene '${id}' has no scalar aggregate bounds`);
    }
    return { ...scene.workspace.modes.living.look, bounds: { ...bounds } };
  }
  const scene = createScene(id, seed);
  return { ...scene, bounds: { ...scene.bounds } };
}

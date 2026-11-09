import { orbitalPosition, type OrbitPath } from '../field';
import { createLook } from '../looks';
import type { LookReference, LookSettings } from '../looks';
import { createScene } from '../scenes';
import { identityOrbitalOrientation, xyOrbitalSlice } from './complex-field';
import type { Axes3, ComplexProducer, EmitterProducer, Vec3 } from './complex-field';
import { defaultEmitterDetail, openSpaceSpeed } from './emitter';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import {
  defaultMainWorkspace,
  defaultScalarPolicy,
  type MainWorkspace,
  type ViewBinding,
} from './field-workspace';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';

export type FieldScene = Readonly<{ document: FieldDocument; workspace: MainWorkspace }>;
export const fieldScenePresets = [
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
  binding: ViewBinding,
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
          views: [{ ...workspace.modes.living.views[0], lookId: 'color-field', binding }],
        },
      },
    },
  };
}

function recommendedFieldLook(id: FieldSceneId): LookSettings {
  // A Scene recommended Look, not the plain preset, so it keeps the default swirl.
  const { ribbonSwirl: _plain, ...base } = createLook('color-field');
  return id === 'field-vortex'
    ? { ...base, shading: 'direction', particles: true }
    : id === 'orbital-signed'
      ? { ...base, shading: 'heatmap', palette: 'berlin', levels: true }
      : id.startsWith('shape-')
        ? {
            ...base,
            shading: 'heatmap',
            palette: 'berlin',
            levels: true,
            overlays: { ...base.overlays, contour: true },
          }
        : { ...base, shading: 'heatmap' };
}

/** A native prescribed vortex with ribbons riding its velocity, and its actual speed magnitude output. */
export function createFlowVortexScene(seed = 17): FieldScene {
  validateSeed(seed);
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('vortex-flow'),
    name: 'Vortex velocity',
    frame: { ...identityFrame },
    motion: { mode: 'still' },
    kind: 'vector-field',
    producer: { kind: 'velocity', kernel: 'vortex', strength: 1.2, scale: 0.9, seed },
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
      appearance: { arrows: true, arrowDensity: 3, arrowColor: '#75f1d1' },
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
      // Fit follows the density's range; the typed bounds, the normalized 1s component's density at the nucleus,
      // are a readable intensity reference when fit is off.
      densityBounds: [0, 0.04 / Math.PI],
      densityFit: true,
    },
    ['orbital-wavefunction'],
    recommendedFieldLook('orbital-superposition'),
  );
}

/**
 * A 3d (m = 2) eigenstate's signed amplitude Re(ψ·e^(−iθ)) ∝ cos(2φ − Et − θ): four lobes of alternating sign
 * that turn at E/2 as its phase advances; the view's Reference phase θ turns them by hand.
 */
export function createSignedOrbitalScene(seed = 17): FieldScene {
  validateSeed(seed);
  const orbital = group(
    'orbital-3d',
    '3d orbital',
    [
      {
        ...scalarObjectDefaults('orbital-3d-wavefunction'),
        name: '3d (m = 2) wavefunction',
        frame: { ...identityFrame },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'orbital',
          terms: [{ n: 3, l: 2, m: 2, coefficient: [1, 0] }],
          slice: { ...xyOrbitalSlice, bohrPerLocalUnit: 28 },
          orientation: copyAxes(identityOrbitalOrientation),
          // E₃ = −1/18 hartree, so the lobes turn at 18/36 = 0.5 rad per scene second.
          modelTimeRate: 18,
        },
      },
    ],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const signed = { kind: 'signed-amplitude', referencePhase: 0 } as const;
  const scalarAggregate = group('orbital-3d-signed', '3d orbital signed amplitude', [orbital], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3/2',
    gain: 1,
    offset: 0,
    childOutputs: { [orbital.id]: { kind: 'scalar', output: 'amplitude', projection: signed } },
  });
  return recipe(
    'orbital-signed',
    seed,
    scalarAggregate,
    {
      // The view reads the orbital's own amplitude, so the Field tab offers its Reference phase.
      kind: 'scalar',
      output: { object: orbital.id, kind: 'scalar', output: 'amplitude', projection: signed },
      policy: { ...defaultScalarPolicy(), threshold: 0, autoRule: 'zero', bounds: { min: -0.02, max: 0.02 } },
    },
    ['orbital-3d-wavefunction'],
    recommendedFieldLook('orbital-signed'),
  );
}

type WaveSceneId = Exclude<
  FieldSceneId,
  'field-vortex' | 'orbital-superposition' | 'orbital-signed' | 'shape-union' | 'shape-lens-crescent'
>;
type Member = Readonly<{
  id: string;
  name: string;
  x: number;
  y: number;
  rotation?: number;
  producer: ComplexProducer;
}>;

const emitter = (frequency: number, patch: Partial<EmitterProducer> = {}): EmitterProducer => ({
  kind: 'emitter',
  waveform: { kind: 'steady' },
  frequency,
  amplitude: [0.25, 0],
  phaseRate: 0,
  start: 0,
  detail: defaultEmitterDetail,
  ...patch,
});
/** Cycles per scene second for a wavelength in world units. */
const frequencyFor = (wavelength: number) => openSpaceSpeed / wavelength;

/**
 * Open-space wave scenes: coherent members summed as amplitudes, shown as the signed real part (moving crests) or
 * the density |u|² (coverage, where interference leaves its dead spots). No grid: emitters show their exact field.
 */
function waveScene(
  id: WaveSceneId,
  seed: number,
  members: readonly Member[],
  show: 'signed' | 'density',
): FieldScene {
  validateSeed(seed);
  const name = fieldScenePresets.find((preset) => preset.id === id)!.name;
  const sources = group(
    `${id}-sources`,
    'Sources',
    members.map((member) => ({
      ...scalarObjectDefaults(member.id),
      name: member.name,
      frame: { x: member.x, y: member.y, size: 1, rotation: member.rotation ?? 0 },
      motion: { mode: 'still' as const },
      kind: 'complex-field' as const,
      producer: member.producer,
    })),
    { kind: 'coherent-amplitude', units: 'dimensionless' },
  );
  const scalarAggregate = group(`${id}-view`, name, [sources], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 1,
    offset: 0,
    childOutputs: {
      [sources.id]: {
        kind: 'scalar',
        output: 'amplitude',
        projection: show === 'signed' ? { kind: 'signed-amplitude', referencePhase: 0 } : { kind: 'density' },
      },
    },
  });
  const look = recommendedFieldLook(id);
  return recipe(
    id,
    seed,
    scalarAggregate,
    {
      kind: 'scalar',
      output: { object: scalarAggregate.id, kind: 'scalar', output: 'value' },
      policy: {
        ...defaultScalarPolicy(),
        bounds: show === 'signed' ? { min: -0.5, max: 0.5 } : { min: 0, max: 0.25 },
      },
    },
    members.map((member) => member.id),
    look,
  );
}

/** A line of coherent emitters along y through x, spaced by `spacing`, centred on the view. */
function emitterLine(
  prefix: string,
  count: number,
  x: number,
  spacing: number,
  producer: (n: number) => EmitterProducer,
) {
  return Array.from({ length: count }, (_, n) => ({
    id: `${prefix}-${n + 1}`,
    name: `Element ${n + 1}`,
    x,
    y: 0.5 + (n - (count - 1) / 2) * spacing,
    producer: producer(n),
  }));
}

export function createWaveScene(id: WaveSceneId, seed = 17): FieldScene {
  const wavelength = 0.08,
    f = frequencyFor(wavelength);
  switch (id) {
    case 'wifi-router':
      return waveScene(
        id,
        seed,
        [{ id: 'router', name: 'Router', x: 0.5, y: 0.5, producer: emitter(f) }],
        'signed',
      );
    case 'wifi-dead-spots':
      return waveScene(
        id,
        seed,
        [
          { id: 'router-a', name: 'Router A', x: 0.35, y: 0.45, producer: emitter(f) },
          { id: 'router-b', name: 'Router B', x: 0.62, y: 0.58, producer: emitter(f) },
        ],
        'density',
      );
    case 'wave-pulses':
      return waveScene(
        id,
        seed,
        [
          {
            id: 'pulse',
            name: 'Smooth pulse',
            x: 0.3,
            y: 0.35,
            producer: emitter(f, { waveform: { kind: 'pulse' }, start: 0.5, amplitude: [0.6, 0] }),
          },
          {
            id: 'burst',
            name: 'Burst',
            x: 0.7,
            y: 0.4,
            producer: emitter(f, { waveform: { kind: 'burst', cycles: 4 }, start: 1.5, amplitude: [0.4, 0] }),
          },
          {
            id: 'chirp',
            name: 'Chirp',
            x: 0.5,
            y: 0.7,
            producer: emitter(f / 2, {
              waveform: { kind: 'chirp', endFrequency: 1.5 * f, duration: 3 },
              start: 3,
              amplitude: [0.4, 0],
            }),
          },
        ],
        'signed',
      );
    case 'wave-two-slits':
      // Each slit is its own coherent source, as a slit narrower than the wavelength radiates.
      return waveScene(
        id,
        seed,
        emitterLine('slit', 2, 0.15, 4 * wavelength, () => emitter(f)),
        'signed',
      );
    case 'wave-grating':
      return waveScene(
        id,
        seed,
        emitterLine('line', 9, 0.15, 2.5 * wavelength, () => emitter(f, { amplitude: [0.12, 0] })),
        'signed',
      );
    case 'wave-beam-steering':
      // Neighbours drift apart in phase at a steady rate, so the beam sweeps; half-wavelength spacing keeps one beam.
      return waveScene(
        id,
        seed,
        emitterLine('antenna', 8, 0.2, wavelength / 2, (n) =>
          emitter(f, { amplitude: [0.1, 0], phaseRate: 0.25 * (n - 3.5) }),
        ),
        'signed',
      );
    case 'wave-chladni': {
      // A plate mode cos(mπx)cos(nπy) − cos(nπx)cos(mπy) from Ideal plane waves, four per product; sand gathers on
      // its nodal lines, the dark curves of the density.
      const [m, n] = [3, 5],
        k = Math.PI * Math.hypot(m, n),
        angles = [Math.atan2(n, m), Math.atan2(m, n)];
      const members = angles.flatMap((angle, product) =>
        [angle, -angle, Math.PI + angle, Math.PI - angle].map((rotation, i) => ({
          id: `plane-${product + 1}-${i + 1}`,
          name: `Plane wave ${product * 4 + i + 1}`,
          x: 0.5,
          y: 0.5,
          rotation,
          producer: {
            kind: 'complex-wave' as const,
            geometry: 'plane' as const,
            coefficient: [product === 0 ? 0.25 : -0.25, 0] as const,
            wavenumber: k,
            angularFrequency: 2 * Math.PI * 0.5,
          },
        })),
      );
      return waveScene(id, seed, members, 'density');
    }
  }
}

function shape(
  id: string,
  name: string,
  frame: Readonly<{ x: number; y: number; size: number; rotation: number }>,
  producer: ShapeProducer,
): FieldObjectDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    frame: { ...frame },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer,
  };
}

/** Two circles rounded into one by a smooth union, and a box too far away to blend, filled at depth 0. */
export function createShapeUnionScene(seed = 17): FieldScene {
  validateSeed(seed);
  const shapes = group(
    'shapes',
    'Shapes',
    [
      shape(
        'circle-a',
        'Circle A',
        { x: 0.42, y: 0.48, size: 0.1, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      shape(
        'circle-b',
        'Circle B',
        { x: 0.57, y: 0.5, size: 0.07, rotation: 0 },
        { kind: 'shape', shape: 'circle' },
      ),
      shape(
        'box',
        'Box',
        { x: 0.52, y: 0.75, size: 0.05, rotation: 0.4 },
        { kind: 'shape', shape: 'box', aspect: 1.6 },
      ),
    ],
    {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0.03, profile: 'cubic' },
    },
  );
  return shapeScene('shape-union', seed, shapes);
}

/** A world-unit shape group as the view's output: filled at depth 0, depth levels on Berlin. */
function shapeScene(id: FieldSceneId, seed: number, shapes: FieldGroupDefinition): FieldScene {
  return recipe(
    id,
    seed,
    shapes,
    {
      kind: 'scalar',
      output: { object: shapes.id, kind: 'scalar', output: 'value' },
      policy: { ...defaultScalarPolicy(), threshold: 0, autoRule: 'zero', bounds: { min: -0.1, max: 0.1 } },
    },
    [],
    recommendedFieldLook(id),
  );
}

/**
 * Circular-profile Intersection and Cut, each its own shape group, side by side under a hard Union. The bite
 * swings through the moon on a flat orbit, so the crescent waxes to a full moon and wanes to a thin ring.
 */
export function createLensCrescentScene(seed = 17): FieldScene {
  validateSeed(seed);
  const circle = (id: string, name: string, x: number, y: number, size: number) =>
    shape(id, name, { x, y, size, rotation: 0 }, { kind: 'shape', shape: 'circle' });
  const shapeGroup = (
    id: string,
    name: string,
    children: readonly FieldObjectDefinition[],
    method: 'union' | 'intersection' | 'cut',
    width: number,
  ) =>
    group(id, name, children, {
      kind: 'scalar',
      method,
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width, profile: 'circular' },
    });
  // Just clear of the moon (full) at the ends of the orbit, over its centre (a ring) in the middle; about 6 s a turn.
  const orbit: OrbitPath = { cx: 0.68, cy: 0.5, rx: 0.27, ry: 0.06, angle: -0.3, phase: 0.8, speed: 1 };
  const start = orbitalPosition(orbit);
  const bite: FieldObjectDefinition = {
    ...circle('bite', 'Bite', start.x, start.y, 0.13),
    motion: { mode: 'orbit' },
    orbit,
  };
  const shapes = shapeGroup(
    'shapes',
    'Shapes',
    [
      // Where two circles overlap; the blend rounds the lens's two points.
      shapeGroup(
        'lens',
        'Lens',
        [
          circle('lens-left', 'Left circle', 0.27, 0.5, 0.15),
          circle('lens-right', 'Right circle', 0.41, 0.5, 0.15),
        ],
        'intersection',
        0.03,
      ),
      // The second circle cuts from the first; the blend rounds the crescent's horns.
      shapeGroup('crescent', 'Crescent', [circle('moon', 'Moon', 0.68, 0.5, 0.16), bite], 'cut', 0.03),
    ],
    'union',
    0,
  );
  return shapeScene('shape-lens-crescent', seed, shapes);
}

export function createFieldScene(id: FieldSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'shape-union':
      return createShapeUnionScene(seed);
    case 'shape-lens-crescent':
      return createLensCrescentScene(seed);
    case 'field-vortex':
      return createFlowVortexScene(seed);
    case 'orbital-superposition':
      return createCoherentOrbitalScene(seed);
    case 'orbital-signed':
      return createSignedOrbitalScene(seed);
    case 'wifi-router':
    case 'wifi-dead-spots':
    case 'wave-pulses':
    case 'wave-two-slits':
    case 'wave-grating':
    case 'wave-beam-steering':
    case 'wave-chladni':
      return createWaveScene(id, seed);
    default:
      throw new Error(`Unknown field scene '${id as string}'`);
  }
}

/** Catalog-authoritative Look and numeric bounds for legacy and native field scenes. */
export function sceneLookReference(id: string, seed = 17): LookReference {
  const fieldPreset = fieldScenePresets.find((preset) => preset.id === id);
  if (fieldPreset) {
    const scene = createFieldScene(fieldPreset.id, seed);
    const view = scene.workspace.modes.living.views[0],
      bounds = view.binding.kind === 'scalar' ? view.binding.policy.bounds : defaultScalarPolicy().bounds;
    return { ...view.look, bounds: { ...bounds } };
  }
  const scene = createScene(id, seed);
  return { ...scene, bounds: { ...scene.bounds } };
}

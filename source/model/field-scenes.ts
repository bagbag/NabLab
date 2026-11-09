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
  type WorkspaceView,
} from './field-workspace';
import { defaultGridDefinition, quantumHbarOverMass, type GridDefinition } from './grid-field';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';

/**
 * `carriesViews`: loading sets the workspace's living views, each with its output and Look, instead of keeping
 * yours (fx-4udlg); without it a scene's single view only supplies the output and Look the load rule applies.
 */
export type FieldScene = Readonly<{ document: FieldDocument; workspace: MainWorkspace; carriesViews?: true }>;
export const fieldScenePresets = [
  {
    id: 'field-vortex',
    name: 'Vortex flow',
    group: 'Flow fields',
    tryThis: 'Press E and drag the vortex to see the flow follow it.',
  },
  {
    id: 'orbital-superposition',
    name: 'Moving orbital superposition',
    group: 'Complex fields',
    tryThis: 'Press B to fast-forward and watch the two orbitals beat.',
  },
  {
    id: 'orbital-signed',
    name: 'Turning 3d orbital',
    group: 'Complex fields',
    tryThis: 'Press B to fast-forward and watch the orbital turn.',
  },
  {
    id: 'orbital-bonding',
    name: 'Bonding orbital',
    group: 'Complex fields',
    tryThis:
      'Press E and drag a nucleus away to watch the charge between them thin out, then flip the sign of one coefficient.',
  },
  {
    id: 'orbital-antibonding',
    name: 'Antibonding orbital',
    group: 'Complex fields',
    tryThis:
      'Press E and drag a nucleus to move the node, then flip the sign of one coefficient to let the charge pile up.',
  },
  {
    id: 'wifi-router',
    name: 'Router in open space',
    group: 'Wi-Fi',
    tryThis: 'Press E and drag the router to see the signal reach new places.',
  },
  {
    id: 'wifi-dead-spots',
    name: 'Two routers and dead spots',
    group: 'Wi-Fi',
    tryThis: 'Press E and move a router to find and remove the dead spots.',
  },
  {
    id: 'wave-pulses',
    name: 'Pulse, burst and chirp',
    group: 'Wave patterns',
    tryThis: 'Press B to fast-forward and compare the pulse, burst and chirp.',
  },
  {
    id: 'wave-two-slits',
    name: 'Two slits',
    group: 'Wave patterns',
    tryThis: 'Press I or P and probe the bands behind the slits.',
  },
  {
    id: 'wave-grating',
    name: 'Grating',
    group: 'Wave patterns',
    tryThis: 'Press I or P and probe the beams behind the grating.',
  },
  {
    id: 'wave-beam-steering',
    name: 'Beam steering',
    group: 'Wave patterns',
    tryThis: 'Press E and edit an emitter to steer the beam.',
  },
  {
    id: 'wave-chladni',
    name: 'Chladni mode',
    group: 'Wave patterns',
    tryThis: 'Press P and probe a node, then an antinode.',
  },
  {
    id: 'shape-union',
    name: 'Smooth union',
    group: 'Shape fields',
    tryThis: 'Press E and drag a shape close to the other to watch the union smooth.',
  },
  {
    id: 'shape-lens-crescent',
    name: 'Lens and crescent',
    group: 'Shape fields',
    tryThis: 'Press E and drag a circle across the other to reshape the lens and crescent.',
  },
  {
    id: 'grid-double-slit',
    name: 'Double slit in a wall',
    group: 'Wave grid',
    tryThis: 'Press E and drag the wall between the slits to move the fringes.',
  },
  {
    id: 'grid-glass-lens',
    name: 'Glass lens',
    group: 'Wave grid',
    tryThis: 'Press E and drag the lens to move its focus.',
  },
  {
    id: 'grid-lensing',
    name: 'Gravitational lensing',
    group: 'Wave grid',
    tryThis:
      'Press E and drag the mass off-axis to split the ring into two arcs, and press P to probe behind it.',
  },
  {
    id: 'grid-talbot-carpet',
    name: 'Talbot carpet',
    group: 'Wave grid',
    tryThis: 'Press E and drag a wall piece to close a slit, then watch the carpet lose its repeats there.',
  },
  {
    id: 'grid-heat-insulator',
    name: 'Heat round an insulator',
    group: 'Reaction-diffusion grid',
    tryThis: 'Press E and drag the wall to open or close the gap the heat flows through.',
  },
  {
    id: 'grid-barkley-spiral',
    name: 'Spiral from a broken front',
    group: 'Reaction-diffusion grid',
    tryThis: 'Press E and drag the front, then Restart to curl a new spiral.',
  },
  {
    id: 'grid-gray-scott-coral',
    name: 'Gray-Scott coral',
    group: 'Reaction-diffusion grid',
    tryThis: 'Press E and drag the seeds, then Restart to grow from new places.',
  },
  {
    id: 'grid-fluid-cylinder',
    name: 'Flow past a cylinder',
    group: 'Fluid grid',
    tryThis: 'Press E and drag the cylinder, or show the Dye output to see the streaks bend round it.',
  },
  {
    id: 'grid-fluid-heater',
    name: 'Heater in a box',
    group: 'Fluid grid',
    tryThis: 'Press E and drag the heater, or set Buoyancy negative to make the dye sink.',
  },
  {
    id: 'water-island',
    name: 'Waves round a low island',
    group: 'Water',
    tryThis: 'Press E and drag the island or the wave maker to change where the waves bend and break.',
  },
  {
    id: 'water-beach',
    name: 'Waves on a beach',
    group: 'Water',
    tryThis: 'Press E and drag the beach to see the waves slow, steepen and run up it.',
  },
  {
    id: 'quantum-tunnel',
    name: 'Tunnelling through a barrier',
    group: 'Quantum grid',
    tryThis: 'Press E and drag the barrier thinner or wider to see how little gets through, then Restart.',
  },
  {
    id: 'quantum-double-slit',
    name: 'Double slit for a wave packet',
    group: 'Quantum grid',
    tryThis: 'Press E and drag the wall between the slits, then Restart to send the packet again.',
  },
  {
    id: 'quantum-trap',
    name: 'Packet in a trap',
    group: 'Quantum grid',
    tryThis: 'Press E and drag the trap to catch the packet off centre, then Restart.',
  },
  {
    id: 'spin-curie',
    name: 'Ising magnet through the Curie point',
    group: 'Spin grid',
    tryThis:
      'Watch the domains form as it cools below T = 2.27 and melt as it warms; press E and set the field h.',
  },
  {
    id: 'spin-hysteresis',
    name: 'Hysteresis loop',
    group: 'Spin grid',
    tryThis:
      'Watch the magnet lag behind the swept field; press E and lower the temperature to widen the loop.',
  },
  {
    id: 'spin-kt',
    name: 'KT transition',
    group: 'Spin grid',
    tryThis:
      'As the temperature ramps, the cold side shows smooth hue domains and the hot side noise, either side of T = 0.89.',
  },
  {
    id: 'grid-gas-box',
    name: 'Gas through a gap',
    group: 'Gas grid',
    tryThis:
      'Press E and drag the wall to open or close the gap, or poke the right half and watch the gas spread.',
  },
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
  return livingRecipe(id, seed, [scalarAggregate], scalarAggregate.id, binding, selection, look);
}

/** `recipe` over any Living children; a null `scalarAggregate` leaves Living organization-only. */
function livingRecipe(
  id: FieldSceneId,
  seed: number,
  children: readonly FieldObjectDefinition[],
  scalarAggregate: string | null,
  binding: ViewBinding,
  selection: readonly string[],
  look: LookSettings,
): FieldScene {
  const painted = '$painted';
  const living = group('$living', 'Living', children, null);
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: group('$document', 'Field experiments', [paintedBranch(), living], null),
  };
  const workspace = defaultMainWorkspace(
    { painted, living: living.id, scalarAggregate },
    { painted: look, living: look },
    binding,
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
  // The cylinder opens on velocity, which forces direction shading; heatmap is what a picked Dye shows.
  if (id === 'grid-fluid-cylinder') {
    return { ...base, shading: 'heatmap', palette: 'berlin', particles: true };
  }
  return id === 'field-vortex'
    ? { ...base, shading: 'direction', particles: true }
    : id.startsWith('grid-') || id.startsWith('water-')
      ? { ...base, shading: 'heatmap', palette: 'berlin' }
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

/**
 * The scene opens on its own views (fx-4udlg): `living` joins the Living branch beside the scene's group, and
 * `views` follow A, each with its own output and Look. A carried preset `lookId` is rebuilt for the scene on load,
 * so A names `recommended` (the scene's Look) rather than the plain preset `recipe` stamps.
 */
function withCarriedViews(
  scene: FieldScene,
  living: readonly FieldObjectDefinition[],
  views: readonly Pick<WorkspaceView, 'binding' | 'lookId'>[],
): FieldScene {
  const { root } = scene.document,
    { workspace } = scene,
    a = { ...workspace.modes.living.views[0], lookId: 'recommended' };
  return {
    carriesViews: true,
    document: {
      ...scene.document,
      root: {
        ...root,
        children: root.children.map((node) =>
          node.id === workspace.experiments.living && node.kind === 'group'
            ? { ...node, children: [...node.children, ...living] }
            : node,
        ),
      },
    },
    workspace: {
      ...workspace,
      modes: {
        ...workspace.modes,
        living: {
          ...workspace.modes.living,
          views: [a, ...views.map((view, index) => ({ ...a, ...view, id: index + 1 }))],
        },
      },
    },
  };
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

type BondingSceneId = 'orbital-bonding' | 'orbital-antibonding';
const bondNucleus = (key: 'a' | 'b', x: number, coefficient: number): FieldObjectDefinition => ({
  ...scalarObjectDefaults(`bond-${key}`),
  name: `1s on nucleus ${key.toUpperCase()}`,
  frame: { x, y: 0.5, size: 1, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 1, l: 0, m: 0, coefficient: [coefficient, 0] }],
    slice: { ...xyOrbitalSlice, bohrPerLocalUnit: 5 },
    orientation: copyAxes(identityOrbitalOrientation),
    modelTimeRate: 1,
  },
});

/**
 * Two hydrogen 1s orbitals 1.5 a0 apart, summed as amplitudes and shown as density |ψA ± ψB|²: in phase the charge
 * piles between the nuclei, out of phase a node opens there. Drag a nucleus, or flip the second coefficient's sign.
 */
export function createBondingScene(id: BondingSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const sign = id === 'orbital-bonding' ? 1 : -1;
  const orbitals = group(
    'bond-orbitals',
    'Two 1s orbitals',
    [bondNucleus('a', 0.35, 1), bondNucleus('b', 0.65, sign)],
    { kind: 'coherent-amplitude', units: 'a0^-3/2' },
  );
  const scalarAggregate = group('bond-density', 'Bond probability density', [orbitals], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
    childOutputs: { [orbitals.id]: { kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } } },
  });
  return recipe(
    id,
    seed,
    scalarAggregate,
    {
      kind: 'scalar',
      output: { object: scalarAggregate.id, kind: 'scalar', output: 'value' },
      // The in-phase peak at a nucleus is (1 + e^-1.5)² / π ≈ 0.48 a0^-3.
      policy: { ...defaultScalarPolicy(), bounds: { min: 0, max: 0.5 } },
    },
    ['bond-a', 'bond-b'],
    recommendedFieldLook(id),
  );
}

type WaveSceneId = Exclude<
  FieldSceneId,
  | 'field-vortex'
  | 'orbital-superposition'
  | 'orbital-signed'
  | BondingSceneId
  | 'shape-union'
  | 'shape-lens-crescent'
  | GridSceneId
  | ReactionSceneId
  | WaterSceneId
  | FluidSceneId
  | QuantumSceneId
  | GasSceneId
  | SpinSceneId
>;
type GridSceneId = 'grid-double-slit' | 'grid-glass-lens' | 'grid-lensing' | 'grid-talbot-carpet';
type WaterSceneId = 'water-island' | 'water-beach';
type ReactionSceneId = 'grid-heat-insulator' | 'grid-barkley-spiral' | 'grid-gray-scott-coral';
type FluidSceneId = 'grid-fluid-cylinder' | 'grid-fluid-heater';
type QuantumSceneId = 'quantum-tunnel' | 'quantum-double-slit' | 'quantum-trap';
type GasSceneId = 'grid-gas-box';
type SpinSceneId = 'spin-curie' | 'spin-hysteresis' | 'spin-kt';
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

/** The members as one coherent group, the group an exact view shows and a wave grid's emitters role binds. */
function sourceGroup(id: string, name: string, members: readonly Member[]): FieldGroupDefinition {
  return group(
    id,
    name,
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
}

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
  const sources = sourceGroup(`${id}-sources`, 'Sources', members);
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
    case 'wifi-router': {
      // The exact view (A) beside a wave grid the router drives (B): the grid starts at rest and its front lags the
      // exact field until it has crossed the view.
      const scene = waveScene(
        id,
        seed,
        [{ id: 'router', name: 'Router', x: 0.5, y: 0.5, producer: emitter(f) }],
        'signed',
      );
      const grid: FieldObjectDefinition = {
        ...scalarObjectDefaults(`${id}-grid`),
        name: 'Wave grid',
        motion: { mode: 'still' },
        kind: 'grid',
        grid: {
          ...defaultGridDefinition('wave'),
          edges: 'open',
          inputs: { emitters: { object: `${id}-sources`, mapping: {} } },
        },
      };
      const exact = scene.workspace.modes.living.views[0].binding;
      return withCarriedViews(
        scene,
        [grid],
        [
          {
            // The same signed range, so both views read one colour scale.
            binding: {
              kind: 'scalar',
              output: { object: grid.id, kind: 'scalar', output: 'value' },
              policy: exact.kind === 'scalar' ? exact.policy : defaultScalarPolicy(),
            },
            lookId: 'recommended',
          },
        ],
      );
    }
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

type GridMedium = Readonly<{
  role: string;
  medium: FieldGroupDefinition;
  mapping: Readonly<Record<string, number>>;
}>;

/**
 * A wave-grid scene (field-experiments.md#grid-foundation, Medium and initial inputs): the grid, its medium groups and
 * its emitter group as siblings under an organization-only Living, each medium bound to its role and the emitters to
 * `emitters`, with open edges so only walls reflect. The view shows the grid's `output`: the wave or its mean-square
 * strength. fx-dshrp's floor plans reuse it.
 */
function gridScene(
  id: GridSceneId,
  seed: number,
  media: readonly GridMedium[],
  members: readonly Member[],
  output: 'value' | 'density',
  // `size` sets the grid's nodes per unit; `colors` fixes the colour range, for a scene whose emitters' near field
  // would otherwise set the fitted one.
  { size, colors }: Readonly<{ size?: number; colors?: Readonly<{ min: number; max: number }> }> = {},
): FieldScene {
  validateSeed(seed);
  const emitters = sourceGroup(`${id}-emitters`, 'Emitters', members);
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Wave grid',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('wave'),
      ...(size === undefined ? {} : { size }),
      edges: 'open',
      inputs: {
        ...Object.fromEntries(
          media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
        ),
        emitters: { object: emitters.id, mapping: {} },
      },
    },
  };
  return livingRecipe(
    id,
    seed,
    [grid, ...media.map(({ medium }) => medium), emitters],
    null,
    {
      kind: 'scalar',
      output: { object: grid.id, kind: 'scalar', output },
      policy: {
        ...defaultScalarPolicy(),
        bounds: output === 'value' ? { min: -0.5, max: 0.5 } : { min: 0, max: 0.25 },
      },
    },
    [],
    colors
      ? { ...recommendedFieldLook(id), colorRange: 'fixed', fixedColorBounds: { ...colors } }
      : recommendedFieldLook(id),
  );
}

/**
 * Walled and lensed wave-grid scenes. A plane front is a line of steady emitters half a wavelength apart across the
 * whole extent (the wave row has no plane-wave role); amplitude 0.12 each gives a front of about 0.3, |A|/(2·d·k·c0²).
 */
export function createGridScene(id: GridSceneId, seed = 17): FieldScene {
  const wavelength = 0.08,
    front = emitterLine('front', 25, 0.08, wavelength / 2, () =>
      emitter(frequencyFor(wavelength), { amplitude: [0.12, 0] }),
    );
  switch (id) {
    case 'grid-double-slit': {
      // A wall 0.02 thick (10 cells) with two slits a wavelength wide, four wavelengths apart as in Two slits; its
      // outer pieces run past the extent so nothing slips round through the band. Level 0: a wall is the boxes' inside.
      const piece = (pieceId: string, name: string, from: number, to: number) =>
        shape(
          pieceId,
          name,
          { x: 0.35, y: (from + to) / 2, size: (to - from) / 2, rotation: 0 },
          { kind: 'shape', shape: 'box', aspect: 0.01 / ((to - from) / 2) },
        );
      const walls = group(
        'walls',
        'Walls',
        [
          piece('wall-low', 'Lower wall', -0.3, 0.3),
          piece('wall-middle', 'Wall between the slits', 0.38, 0.62),
          piece('wall-high', 'Upper wall', 0.7, 1.3),
        ],
        {
          kind: 'scalar',
          method: 'union',
          units: 'world',
          gain: 1,
          offset: 0,
          blend: { width: 0, profile: 'circular' },
        },
      );
      return gridScene(id, seed, [{ role: 'walls', medium: walls, mapping: { level: 0 } }], front, 'value');
    }
    case 'grid-glass-lens': {
      // Two circles' intersection, 0.24 thick and 0.57 across. Index is 1 + depth with no scale, and the depth peaks at
      // 0.12, so the group's gain 7 makes the centre's index about 1.8 and focuses about 0.4 behind the lens.
      const circle = (circleId: string, name: string, x: number) =>
        shape(circleId, name, { x, y: 0.5, size: 0.4, rotation: 0 }, { kind: 'shape', shape: 'circle' });
      const lens = group(
        'lens',
        'Lens',
        [circle('lens-left', 'Left face', 0.07), circle('lens-right', 'Right face', 0.63)],
        // The blend rounds the lens's two points.
        {
          kind: 'scalar',
          method: 'intersection',
          units: 'world',
          gain: 7,
          offset: 0,
          blend: { width: 0.03, profile: 'circular' },
        },
      );
      return gridScene(id, seed, [{ role: 'index', medium: lens, mapping: {} }], front, 'value');
    }
    case 'grid-lensing': {
      // The well is negative, so the group's negative gain turns it into n - 1 > 0 (n = 1 + value), about
      // 2 · 0.02 / d from the mass, and the front bends into a focus behind it.
      const mass: FieldObjectDefinition = {
        ...scalarObjectDefaults('lens-mass'),
        name: 'Mass',
        frame: { x: 0.45, y: 0.5, size: 0.25, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'well', code: '', softness: 1 },
      };
      const well = group('lens', 'Mass well', [mass], {
        kind: 'scalar',
        method: 'sum',
        units: 'dimensionless',
        gain: -2,
        offset: 0,
      });
      return gridScene(id, seed, [{ role: 'index', medium: well, mapping: {} }], front, 'density');
    }
    case 'grid-talbot-carpet': {
      // Six slits a wavelength (0.025) wide, d = 4 wavelengths apart. Behind the wall the mean-square strength repeats
      // the slits' image every Talbot length 2d²/λ = 32 wavelengths = 0.8, at 8 cells per wavelength (320 nodes a
      // side), with the image shifted half a period at half of it. Six slits, not ten: a Living holds 32 leaves, and
      // the grid, seven wall pieces and a front of 24 emitters spaced 0.95 wavelength (under one, so no side lobes)
      // fill them. The outer pieces run past the extent so nothing slips round.
      const lambda = 0.025,
        period = 4 * lambda,
        left = 0.1,
        right = left + 0.012,
        slits = Array.from({ length: 6 }, (_, k) => 0.5 + (k - 2.5) * period),
        edges = [-0.3, ...slits.flatMap((y) => [y - lambda / 2, y + lambda / 2]), 1.3],
        pieces = Array.from({ length: 7 }, (_, k) =>
          strip(`wall-${k + 1}`, `Wall piece ${k + 1}`, left, right, edges[2 * k], edges[2 * k + 1]),
        ),
        spacing = 0.95 * lambda;
      return gridScene(
        id,
        seed,
        [{ role: 'walls', medium: mediumGroup('walls', 'Walls', pieces), mapping: { level: 0 } }],
        // The front's strength is |A|/(2·spacing·k·c0²) = 0.3, as in the other scenes.
        emitterLine('front', 24, 0.05, spacing, () =>
          emitter(frequencyFor(lambda), {
            amplitude: [0.6 * spacing * ((2 * Math.PI) / lambda) * 0.0625, 0],
          }),
        ),
        'density',
        { size: 320, colors: { min: 0, max: 0.1 } },
      );
    }
  }
}

/** A box strip of `from` to `to` along y at x in `[left, right]`, a medium source whose inside is its value. */
const strip = (stripId: string, name: string, left: number, right: number, from: number, to: number) =>
  shape(
    stripId,
    name,
    { x: (left + right) / 2, y: (from + to) / 2, size: (to - from) / 2, rotation: 0 },
    { kind: 'shape', shape: 'box', aspect: (right - left) / 2 / ((to - from) / 2) },
  );

/** The union of shapes as a medium or initial group. */
const mediumGroup = (groupId: string, name: string, shapes: readonly FieldObjectDefinition[]) =>
  group(groupId, name, shapes, {
    kind: 'scalar',
    method: 'union',
    units: 'world',
    gain: 1,
    offset: 0,
    blend: { width: 0, profile: 'circular' },
  });

/**
 * Heat, Barkley and Gray-Scott scenes (fx-qrdw9): the grid and its medium or initial groups as siblings under an
 * organization-only Living, each bound to its role, the view showing the grid's value in the range `bounds`. Shapes
 * give a role the depth inside them in world units, so the role's scale turns that depth into 0..1.
 */
function reactionScene(
  id: ReactionSceneId,
  seed: number,
  solver: 'heat' | 'barkley' | 'gray-scott',
  name: string,
  grid: Partial<GridDefinition>,
  media: readonly GridMedium[],
  bounds: Readonly<{ min: number; max: number }>,
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition(solver),
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  return livingRecipe(
    id,
    seed,
    [object, ...media.map(({ medium }) => medium)],
    null,
    {
      kind: 'scalar',
      output: { object: object.id, kind: 'scalar', output: 'value' },
      policy: { ...defaultScalarPolicy(), bounds: { ...bounds } },
    },
    [],
    { ...recommendedFieldLook(id), palette: 'viridis' },
  );
}

const seedCircle = (circleId: string, name: string, x: number, y: number) =>
  shape(circleId, name, { x, y, size: 0.03, rotation: 0 }, { kind: 'shape', shape: 'circle' });

export function createReactionScene(id: ReactionSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'grid-heat-insulator': {
      // A wall 0.02 thick with a gap at the middle, conductivity 0 inside (gain -1000 reaches 0 within a node); no
      // conductor, so the largest conductivity is 1. The heat starts as a cone 0.12 wide on its left.
      const wall = mediumGroup('insulator', 'Insulator', [
        strip('wall-low', 'Lower wall', 0.49, 0.51, -0.3, 0.44),
        strip('wall-high', 'Upper wall', 0.49, 0.51, 0.56, 1.3),
      ]);
      const heat = mediumGroup('heater', 'Heat', [
        shape(
          'hot-spot',
          'Hot spot',
          { x: 0.25, y: 0.5, size: 0.12, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
      return reactionScene(
        id,
        seed,
        'heat',
        'Heat grid',
        { edges: 'reflect', params: { ...defaultGridDefinition('heat').params, diffusivity: 0.0015 } },
        [
          { role: 'conductivity', medium: wall, mapping: { gain: -1000, min: 0, max: 1 } },
          { role: 'initial', medium: heat, mapping: { scale: 8 } },
        ],
        { min: 0, max: 0.5 },
      );
    }
    case 'grid-barkley-spiral': {
      // The front at x 0.04-0.08 with the recovery beside it, along the upper half only: the front cannot run into the
      // recovery, so it climbs the strip and its free end at the middle curls round.
      const front = mediumGroup('front', 'Front', [strip('front-strip', 'Front', 0.04, 0.08, 0.5, 1)]);
      const tail = mediumGroup('recovery', 'Recovery', [
        strip('recovery-strip', 'Recovery', 0.08, 0.125, 0.5, 1),
      ]);
      return reactionScene(
        id,
        seed,
        'barkley',
        'Excitable grid',
        { edges: 'reflect' },
        [
          { role: 'excited', medium: front, mapping: { scale: 500 } },
          { role: 'refractory', medium: tail, mapping: { scale: 500 } },
        ],
        { min: 0, max: 1 },
      );
    }
    case 'grid-gray-scott-coral': {
      const seeds = mediumGroup('seeds', 'Seeds', [
        seedCircle('seed-a', 'Seed A', 0.5, 0.5),
        seedCircle('seed-b', 'Seed B', 0.3, 0.62),
        seedCircle('seed-c', 'Seed C', 0.66, 0.36),
      ]);
      return reactionScene(
        id,
        seed,
        'gray-scott',
        'Gray-Scott grid',
        { edges: 'wrap' },
        [{ role: 'seed', medium: seeds, mapping: { scale: 200 } }],
        { min: 0, max: 0.35 },
      );
    }
  }
}

/**
 * Fluid scenes: the grid and its obstacle and dye-source groups as siblings under an organization-only Living, each
 * bound to its role, the view showing the grid's `output` (the velocity as a Flow ribbons follow, or the dye).
 */
function fluidScene(
  id: FluidSceneId,
  seed: number,
  name: string,
  grid: Partial<GridDefinition>,
  media: readonly GridMedium[],
  output: 'velocity' | 'value',
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('fluid'),
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  return livingRecipe(
    id,
    seed,
    [object, ...media.map(({ medium }) => medium)],
    null,
    output === 'velocity'
      ? {
          kind: 'velocity',
          output: { object: object.id, kind: 'vector', output: 'velocity', meaning: 'velocity' },
          appearance: { arrows: false, arrowDensity: 3, arrowColor: '#75f1d1' },
        }
      : {
          kind: 'scalar',
          output: { object: object.id, kind: 'scalar', output },
          policy: { ...defaultScalarPolicy(), bounds: { min: 0, max: 1 } },
        },
    [],
    { ...recommendedFieldLook(id), palette: 'viridis' },
  );
}

export function createFluidScene(id: FluidSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'grid-fluid-cylinder': {
      // An open channel at inflow 2 (a unit box in half a second) round a cylinder 0.14 across, about 36 cells: the
      // street sheds at roughly 2.9 Hz (Strouhal 0.2). Five thin bars upstream hold dye (their depth reaches 0.01,
      // which scale 200 turns into full dye); the cylinder group is the obstacles, solid inside at level 0.
      const cylinder = mediumGroup('cylinder', 'Cylinder', [
        shape(
          'cylinder-disc',
          'Cylinder',
          { x: 0.3, y: 0.5, size: 0.07, rotation: 0 },
          { kind: 'shape', shape: 'circle' },
        ),
      ]);
      const bars = mediumGroup(
        'dye-bars',
        'Dye bars',
        [0.3, 0.4, 0.5, 0.6, 0.7].map((y, k) =>
          strip(`dye-bar-${k}`, `Dye bar ${k + 1}`, 0.03, 0.08, y - 0.01, y + 0.01),
        ),
      );
      return fluidScene(
        id,
        seed,
        'Fluid grid',
        { edges: 'open', params: { ...defaultGridDefinition('fluid').params, inflow: 2 } },
        [
          { role: 'obstacles', medium: cylinder, mapping: { level: 0 } },
          { role: 'dyeSource', medium: bars, mapping: { scale: 200 } },
        ],
        'velocity',
      );
    }
    case 'grid-fluid-heater': {
      // A closed box seen side-on (y grows downward), a heater strip on the floor holding dye at 1 that Buoyancy 3
      // lifts in plumes (peak about 1.2·sqrt(3) = 2.1 a second); dye fades at 0.4 a second, so the box does not fill.
      const heater = mediumGroup('heater', 'Heater', [strip('heater-strip', 'Heater', 0.4, 0.6, 0.92, 0.96)]);
      return fluidScene(
        id,
        seed,
        'Fluid grid',
        { edges: 'reflect', params: { ...defaultGridDefinition('fluid').params, buoyancy: 3, dyeFade: 0.4 } },
        [{ role: 'dyeSource', medium: heater, mapping: { scale: 200 } }],
        'value',
      );
    }
  }
}

/**
 * A shape whose value is the bed height itself in the water scenes' ground (level 0, scale 1): a cone of height `apex` at
 * its centre falling `slope` per world unit, which the ground clamp floors. An object's value is gain · (depth + offset),
 * and `size` only places the shape's own edge, which the offset compensates.
 */
const cone = (coneId: string, name: string, x: number, y: number, apex: number, slope: number) => ({
  ...shape(coneId, name, { x, y, size: 0.1, rotation: 0 }, { kind: 'shape', shape: 'circle' }),
  gain: slope,
  offset: apex / slope - 0.1,
});

/** A `strip` valued gain · (depth + offset): a ramp or ridge in the water scenes' ground. */
const slab = (
  slabId: string,
  name: string,
  [left, right, from, to]: readonly [number, number, number, number],
  gain: number,
  offset: number,
) => ({
  ...shape(
    slabId,
    name,
    { x: (left + right) / 2, y: (from + to) / 2, size: (to - from) / 2, rotation: 0 },
    { kind: 'shape', shape: 'box', aspect: (right - left) / 2 / ((to - from) / 2) },
  ),
  gain,
  offset,
});

/**
 * A water scene (fx-no0gn): the grid and its ground group as siblings under an organization-only Living, the view on the
 * grid's surface. Nothing disturbs the water at load, so a moving shape in the ground makes the waves. The ground's
 * level is 0 and its scale 1, so the shapes' values are bed heights above the sea (0) and the clamp floors the sea at -0.1.
 */
function waterScene(id: WaterSceneId, seed: number, ground: FieldGroupDefinition): FieldScene {
  validateSeed(seed);
  const grid: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Water grid',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('shallow-water'),
      size: 256,
      edges: 'reflect',
      inputs: { ground: { object: ground.id, mapping: { level: 0, scale: 1, deepest: 0.1 } } },
    },
  };
  return livingRecipe(
    id,
    seed,
    [grid, ground],
    null,
    {
      kind: 'scalar',
      output: { object: grid.id, kind: 'scalar', output: 'value' },
      policy: { ...defaultScalarPolicy(), bounds: { min: -0.03, max: 0.03 } },
    },
    [],
    recommendedFieldLook(id),
  );
}

export function createWaterScene(id: WaterSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'water-island': {
      // A cone island 0.03 high with its coast 0.1 out, shelving to the floor, and a submerged mound 0.05 high that
      // circles in the open water to the left: the waves it pushes slow over the shelf and bend round the island.
      const orbit: OrbitPath = { cx: 0.22, cy: 0.5, rx: 0.03, ry: 0.03, angle: 0, phase: 0, speed: 5 };
      const start = orbitalPosition(orbit);
      const maker: FieldObjectDefinition = {
        ...cone('wave-maker', 'Wave maker', start.x, start.y, -0.05, 0.5),
        motion: { mode: 'orbit' },
        orbit,
      };
      return waterScene(
        id,
        seed,
        mediumGroup('ground', 'Ground', [cone('island', 'Island', 0.68, 0.5, 0.03, 0.3), maker]),
      );
    }
    case 'water-beach': {
      // A beach rising 0.2 per unit from a floor at x = 0.1 to land at x = 0.6, with a ridge across the floor that
      // sways to and fro and sends plane waves up it.
      const orbit: OrbitPath = { cx: 0.1, cy: 0.5, rx: 0.02, ry: 0.02, angle: 0, phase: 0, speed: 5 };
      const start = orbitalPosition(orbit);
      const ridge: FieldObjectDefinition = {
        ...slab('wave-maker', 'Wave maker', [start.x - 0.02, start.x + 0.02, -0.3, 1.3], 0.5, -0.16),
        motion: { mode: 'orbit' },
        orbit,
      };
      const beach = slab('beach', 'Beach', [0.5, 1.6, -0.3, 1.3], 0.2, -0.1);
      return waterScene(id, seed, mediumGroup('ground', 'Ground', [beach, ridge]));
    }
  }
}

/**
 * A quantum scene (fx-sc6h2): the grid and the objects its walls and potential roles bind as siblings under an
 * organization-only Living, the view on the wave function's phase and density. The packet is the grid's params; a packet
 * of wavenumber k has the energy α·k²/2 and moves at α·k.
 */
function quantumScene(
  id: QuantumSceneId,
  seed: number,
  grid: Partial<GridDefinition>,
  media: readonly Readonly<{
    role: string;
    object: FieldObjectDefinition;
    mapping: Readonly<Record<string, number>>;
  }>[],
  densityMax = 1,
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name: 'Quantum grid',
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition('quantum'),
      size: 256,
      ...grid,
      inputs: Object.fromEntries(
        media.map(({ role, object: medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  return livingRecipe(
    id,
    seed,
    [object, ...media.map(({ object: medium }) => medium)],
    null,
    {
      kind: 'phase-density',
      output: { object: object.id, kind: 'complex', output: 'amplitude' },
      densityBounds: [0, densityMax],
      densityFit: false,
    },
    [],
    recommendedFieldLook(id),
  );
}

const quantumParams = (patch: Record<string, number>) => ({
  ...defaultGridDefinition('quantum').params,
  ...patch,
});

export function createQuantumScene(id: QuantumSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'quantum-tunnel': {
      // A packet at wavenumber 100 (energy 12.5) meets a barrier 0.035 thick (9 cells) at 1.3 times its energy: the
      // rectangular barrier transmits 6.86 percent on this grid (exact 7.77). The scale saturates the clamp
      // within a cell, so the barrier is flat; outside the shape the clamp floors the potential at 0.
      const height = 1.3 * ((quantumHbarOverMass * 100 ** 2) / 2);
      return quantumScene(
        id,
        seed,
        { edges: 'open', params: quantumParams({ packetWidth: 0.08, momentumX: 100 }) },
        [
          {
            role: 'potential',
            object: mediumGroup('barrier', 'Barrier', [
              strip('barrier-strip', 'Barrier', 0.55, 0.585, -0.3, 1.3),
            ]),
            mapping: { scale: 1e4, min: 0, max: height },
          },
        ],
      );
    }
    case 'quantum-double-slit': {
      // An opaque wall (pinned nodes) 0.02 thick with two slits a wavelength (0.08) wide and four apart, as in Double
      // slit in a wall; the packet is wide enough to light both.
      const wall = mediumGroup('slit-wall', 'Wall', [
        strip('wall-low', 'Lower wall', 0.39, 0.41, -0.3, 0.3),
        strip('wall-middle', 'Wall between the slits', 0.39, 0.41, 0.38, 0.62),
        strip('wall-high', 'Upper wall', 0.39, 0.41, 0.7, 1.3),
      ]);
      return quantumScene(
        id,
        seed,
        {
          edges: 'open',
          params: quantumParams({ packetX: 0.17, packetWidth: 0.09, momentumX: (2 * Math.PI) / 0.08 }),
        },
        [{ role: 'walls', object: wall, mapping: { level: 0 } }],
        // The fringes carry about a tenth of the packet's peak density, so the packet itself saturates.
        0.15,
      );
    }
    case 'quantum-trap': {
      // A Gaussian well 40 deep and 0.25 wide, harmonic near its bottom with the angular frequency sqrt(2 · 40 · α) / 0.25 = 1.8 per second
      // (a period of 3.5 s); the packet starts 0.2 off centre at rest and swings through it. Reflecting edges.
      const well: FieldObjectDefinition = {
        ...scalarObjectDefaults('trap-well'),
        name: 'Trap',
        frame: { x: 0.5, y: 0.5, size: 0.25, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
      };
      return quantumScene(
        id,
        seed,
        {
          edges: 'reflect',
          params: quantumParams({ packetX: 0.3, packetWidth: 0.03, momentumX: 0 }),
        },
        [{ role: 'potential', object: well, mapping: { scale: -40, min: -40, max: 0 } }],
      );
    }
  }
}

/**
 * A gas scene (fx-qbfee): the grid, its walls and its initial density as siblings under an organization-only Living,
 * the view on the density. A wall across the box leaves a gap; the gas starts in the left half and leaks through.
 */
export function createGasScene(id: GasSceneId, seed = 17): FieldScene {
  validateSeed(seed);
  const walls = mediumGroup('wall', 'Wall', [
      strip('wall-top', 'Wall top', 0.48, 0.52, -0.1, 0.42),
      strip('wall-bottom', 'Wall bottom', 0.48, 0.52, 0.58, 1.1),
    ]),
    left = mediumGroup('left-half', 'Left half', [strip('left-strip', 'Left half', 0, 0.48, 0, 1)]),
    object: FieldObjectDefinition = {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Gas grid',
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('gas'),
        size: 128,
        inputs: {
          walls: { object: walls.id, mapping: { level: 0 } },
          initial: { object: left.id, mapping: { scale: 200 } },
        },
      },
    };
  return livingRecipe(
    id,
    seed,
    [object, walls, left],
    null,
    {
      kind: 'scalar',
      output: { object: object.id, kind: 'scalar', output: 'value' },
      policy: { ...defaultScalarPolicy(), bounds: { min: 0, max: 4 } },
    },
    [],
    { ...recommendedFieldLook(id), palette: 'viridis' },
  );
}

/**
 * A spin scene: the Ising or XY grid and the sources its temperature and field roles bind, as siblings under an
 * organization-only Living. A plane wave on a frame much wider than the grid is uniform in space and sweeps with scene
 * time (period 2π s), 0.5 + 0.5 sin(6x′ − t) with x′ = (x − frame x) / size, so `phase` places the start on that cycle.
 */
function spinScene(
  id: SpinSceneId,
  seed: number,
  solver: 'ising' | 'xy',
  name: string,
  params: Record<string, number>,
  media: readonly Readonly<{
    role: string;
    object: FieldObjectDefinition;
    mapping: Readonly<Record<string, number>>;
  }>[],
): FieldScene {
  validateSeed(seed);
  const object: FieldObjectDefinition = {
    ...scalarObjectDefaults(`${id}-grid`),
    name,
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaultGridDefinition(solver),
      size: 256,
      params: { ...defaultGridDefinition(solver).params, ...params },
      inputs: Object.fromEntries(
        media.map(({ role, object: medium, mapping }) => [role, { object: medium.id, mapping }]),
      ),
    },
  };
  const ising = solver === 'ising';
  return livingRecipe(
    id,
    seed,
    [object, ...media.map(({ object: medium }) => medium)],
    null,
    ising
      ? {
          kind: 'scalar',
          output: { object: object.id, kind: 'scalar', output: 'value' },
          policy: { ...defaultScalarPolicy(), bounds: { min: -1, max: 1 } },
        }
      : {
          kind: 'phase-density',
          output: { object: object.id, kind: 'complex', output: 'amplitude' },
          densityBounds: [0, 1],
          densityFit: false,
        },
    [],
    ising ? { ...recommendedFieldLook(id), palette: 'classic' } : recommendedFieldLook(id),
  );
}

/** A plane wave over the whole grid, gain · (w + offset) with w = 0.5 + 0.5 sin(phase − t), as a medium group. */
const sweepGroup = (groupId: string, name: string, phase: number, gain: number, offset: number) =>
  group(
    groupId,
    name,
    [
      {
        ...scalarObjectDefaults(`${groupId}-wave`),
        name: 'Plane wave',
        frame: { x: 0.5 - (phase * 40) / 6, y: 0.5, size: 40, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'field',
        gain: 1,
        offset: 0,
        producer: { kind: 'influence', formula: 'wave', code: '', softness: 1 },
      },
    ],
    { kind: 'scalar', method: 'sum', units: 'dimensionless', gain, offset },
  );

export function createSpinScene(id: SpinSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'spin-curie': {
      // T = 3.4 - 2.4 w with w from 0 (hot) to 1 (cold) and back: it crosses the Curie point twice a period, starting
      // hot (phase -π/2).
      const cooling = sweepGroup('cooling', 'Cooling', -Math.PI / 2, 1, 0);
      return spinScene(id, seed, 'ising', 'Ising grid', { temperature: 3.4, sweeps: 120 }, [
        { role: 'temperature', object: cooling, mapping: { scale: -2.4 } },
      ]);
    }
    case 'spin-hysteresis': {
      // h = 0.6 (2 w - 1) swings between ±0.6 at T = 1.9, below the Curie point at 2.269: nucleation is quick enough for
      // the magnet to follow, late.
      const sweep = sweepGroup('sweep', 'Field sweep', 0, 2, -0.5);
      return spinScene(id, seed, 'ising', 'Ising grid', { temperature: 1.9, sweeps: 120 }, [
        { role: 'field', object: sweep, mapping: { scale: 0.6 } },
      ]);
    }
    case 'spin-kt': {
      // A temperature ramp from 0.3 at x = 0.5 to 1.5 at the right edge, the depth inside a strip times 2.4, crosses
      // the transition at 0.89 about x = 0.87.
      const hot = mediumGroup('ramp', 'Temperature ramp', [strip('ramp-strip', 'Ramp', 0.5, 1.5, -0.3, 1.3)]);
      return spinScene(id, seed, 'xy', 'XY grid', { temperature: 0.3, sweeps: 120 }, [
        { role: 'temperature', object: hot, mapping: { scale: 2.4 } },
      ]);
    }
  }
}

export function createFieldScene(id: FieldSceneId, seed = 17): FieldScene {
  switch (id) {
    case 'spin-curie':
    case 'spin-hysteresis':
    case 'spin-kt':
      return createSpinScene(id, seed);
    case 'grid-gas-box':
      return createGasScene(id, seed);
    case 'quantum-tunnel':
    case 'quantum-double-slit':
    case 'quantum-trap':
      return createQuantumScene(id, seed);
    case 'water-island':
    case 'water-beach':
      return createWaterScene(id, seed);
    case 'grid-fluid-cylinder':
    case 'grid-fluid-heater':
      return createFluidScene(id, seed);
    case 'grid-heat-insulator':
    case 'grid-barkley-spiral':
    case 'grid-gray-scott-coral':
      return createReactionScene(id, seed);
    case 'grid-double-slit':
    case 'grid-glass-lens':
    case 'grid-lensing':
    case 'grid-talbot-carpet':
      return createGridScene(id, seed);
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
    case 'orbital-bonding':
    case 'orbital-antibonding':
      return createBondingScene(id, seed);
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

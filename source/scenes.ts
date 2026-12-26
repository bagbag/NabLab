import {
  compositionSources,
  createComposition,
  groupNode,
  sourceNode,
  validateComposition,
} from './composition.ts';
import type { GroupNode, SourceNode } from './composition.ts';
import {
  clumpDamping,
  clumpSoftness,
  createSources,
  defaultMotionSettings,
  orbitalPosition,
  sourceFormulas,
} from './field.ts';
import type { CombineMethod, FieldSource, MotionMode, MotionSettings, OrbitPath } from './field.ts';
import { gradientQuantity, patchLook, type Look, type LookPatch } from './looks.ts';
import type { AmbiguityRule } from './model/field-output.ts';
import { level, lines, ribbons, trails, type ScenePlay } from './model/scene-play.ts';
export type SceneDefinition = {
  root: GroupNode;
  readonly sources: SourceNode[];
  n: number;
  method: CombineMethod;
  threshold: number;
  autoThreshold: boolean;
  autoRule: 'otsu' | 'relative' | 'zero';
  autoFraction: number;
  bounds: { min: number; max: number };
  motion: MotionMode;
  motionSettings: MotionSettings;
  speed: number;
  /** A lap in scene seconds; absent = no Loop. */
  loop?: number;
  /** Sweeps the drawn threshold level (docs/architecture.md); absent = off. */
  breathe?: { amount: number; period: number };
  /** The scene's own Look: Scene recommended. */
  look: Look;
  running: boolean;
  inspect: boolean;
  ambiguity: AmbiguityRule;
  description: string;
};

type ScenePreset = {
  id: string;
  name: string;
  description: string;
  group: string;
  /** One muted line on the title card saying what to try. */
  tryThis?: string;
  /** The card's sliders and switches; without it, those of the scene's kind. */
  play?: ScenePlay;
};

export const scenePresets: readonly ScenePreset[] = Object.freeze(
  [
    {
      id: 'droplets',
      group: 'Sources & motion',
      name: 'Droplets',
      tryThis: 'Drag a droplet into another and watch them merge.',
      play: {
        sliders: [
          { label: 'Liveliness', role: 'motion.activity', of: 'root', ends: ['calm', 'lively'] },
          level(),
          {
            label: 'Droplets',
            role: 'size',
            of: ['source-1', 'source-2', 'source-3', 'source-4', 'source-5'],
            range: [0.12, 0.6],
            scale: 'log',
            ends: ['small', 'big'],
          },
        ],
      } satisfies ScenePlay,
      description:
        'Soft positive and negative drops drift. The threshold line shows where the drops join or split.',
    },
    {
      id: 'kaleido-droplets',
      group: 'Sources & motion',
      name: 'Kaleido Droplets',
      tryThis: 'Drag a droplet and watch its eleven twins follow.',
      description:
        'Droplets seen through six mirror lines: every droplet has eleven rotated and reflected twins that merge and split with it.',
    },
    {
      id: 'nucleus',
      group: 'Illustrations',
      name: 'Nucleus',
      tryThis: 'Watch the electrons wander around the nucleus.',
      description:
        'A carbon-12 illustration: six protons, six neutrons and six electrons wander within separate bounded regions. Not a physical simulation.',
    },
    {
      id: 'cluster',
      group: 'Sources & motion',
      name: 'Cluster',
      tryThis: 'Raise the level until the cluster breaks into blobs.',
      description: 'Seven overlapping droplets form an attracting cluster with a visible field gradient.',
    },
    {
      id: 'ring',
      group: 'Cell study',
      name: 'Ring',
      tryThis: 'Drag the ring, or make it bigger. Its outlines follow.',
      play: {
        sliders: [
          {
            label: 'Ring',
            role: 'size',
            of: 'source-1',
            range: [0.1, 0.45],
            scale: 'log',
            ends: ['small', 'big'],
          },
          level(),
          lines(),
        ],
      } satisfies ScenePlay,
      description: 'A centered annular field exposes inner and outer contours and opposing gradients.',
    },
    {
      id: 'noise',
      group: 'Landscapes',
      name: 'Noise',
      tryThis: 'Raise the level to flood the noise, or lower it to drain it.',
      play: {
        sliders: [
          level(),
          {
            label: 'Pattern',
            role: 'size',
            of: 'source-1',
            range: [0.05, 0.5],
            scale: 'log',
            ends: ['fine', 'coarse'],
          },
        ],
      } satisfies ScenePlay,
      description: 'A stationary noise source evolves through its function as simulation time advances.',
    },
    {
      id: 'signed-noise',
      group: 'Landscapes',
      name: 'Signed noise',
      tryThis: 'Raise the level to follow the warm patches, or lower it for the cool ones.',
      play: {
        sliders: [
          level(),
          {
            label: 'Pattern',
            role: 'size',
            of: 'source-1',
            range: [0.05, 0.5],
            scale: 'log',
            ends: ['fine', 'coarse'],
          },
        ],
      } satisfies ScenePlay,
      description:
        'Zero-centered coherent noise evolves through positive and negative regions with a zero contour.',
    },
    {
      id: 'terrain',
      group: 'Landscapes',
      name: 'Terrain',
      tryThis: 'Add lines to see every slope of the hills.',
      play: {
        sliders: [
          lines([2, 30]),
          {
            label: 'Hills',
            role: 'size',
            of: 'source-1',
            range: [0.05, 0.5],
            scale: 'log',
            ends: ['small', 'big'],
          },
          level(),
        ],
      } satisfies ScenePlay,
      description: 'A layered fractal noise field evolves as a colored landscape with topographic contours.',
    },
    {
      id: 'signed-terrain',
      group: 'Landscapes',
      name: 'Flood the pass',
      tryThis: 'Raise the water until the two lakes meet. Lower it to split them again.',
      play: {
        sliders: [
          level('Water level'),
          {
            label: 'Rocks',
            role: 'size',
            of: 'source-4',
            range: [0.04, 0.4],
            scale: 'log',
            ends: ['fine', 'coarse'],
          },
          { label: 'Ridge', role: 'strength', of: 'source-1', range: [0, 0.6], ends: ['low', 'high'] },
        ],
      } satisfies ScenePlay,
      description:
        'An elevation map with two basins separated by a low pass. The bright line marks the waterline.',
    },
    {
      id: 'waves',
      group: 'Waves',
      name: 'Waves',
      tryThis: 'Stretch one of the waves and watch the pattern change.',
      play: {
        sliders: [
          {
            label: 'Straight wave',
            role: 'size',
            of: 'source-1',
            range: [0.06, 0.5],
            scale: 'log',
            ends: ['short', 'long'],
          },
          {
            label: 'Round wave',
            role: 'size',
            of: 'source-2',
            range: [0.06, 0.5],
            scale: 'log',
            ends: ['short', 'long'],
          },
          level(),
        ],
      } satisfies ScenePlay,
      description:
        'A plane wave and a radial wave interfere; phase shading shows their combined wave angle while gradients show field direction.',
    },
    {
      id: 'noisy-waves',
      group: 'Waves',
      name: 'Noisy waves',
      tryThis: 'Raise the level to change which patches join.',
      description: 'A centered radial wave and stronger fine coherent noise reshape a shared zero contour.',
    },
    {
      id: 'holes',
      group: 'Signed fields',
      name: 'Holes',
      tryThis: 'Watch Gravity gather the cutouts, or drag one across the field.',
      description:
        'Three Gaussian cutouts fall together under Gravity. Max keeps their overlapping hole from deepening in the positive field.',
    },
    {
      id: 'random',
      group: 'Sources & motion',
      name: 'Random',
      tryThis: 'Drag a source to see how the arrangement reacts.',
      description: 'A reproducible seeded arrangement of four to eight native sources.',
    },
    {
      id: 'vortex',
      group: 'Sources & motion',
      name: 'Vortex',
      tryThis: 'Watch the droplets circle the middle.',
      description: 'Eight colored droplets circulate around a shared vortex.',
    },
    {
      id: 'whirlpool',
      group: 'Sources & motion',
      name: 'Whirlpool',
      tryThis: 'Drag the charges to bend the spiral arms.',
      play: {
        sliders: [
          { label: 'Swirl', role: 'strength', of: 'source-1', range: [0, 3], ends: ['weak', 'strong'] },
          {
            label: 'Charges',
            role: 'strength',
            of: ['source-2', 'source-3'],
            range: [0.05, 2],
            ends: ['weak', 'strong'],
          },
          ribbons(),
        ],
      } satisfies ScenePlay,
      description: 'A vortex with spiral arms sits between a positive and a negative charge.',
    },
    {
      id: 'walls',
      group: 'Sources & motion',
      name: 'Walls',
      tryThis: 'Drag a wall to reshape the signed field.',
      description: 'Two swaying wall segments, a charge and a sink shape the signed field.',
    },
    {
      id: 'nebula',
      group: 'Sources & motion',
      name: 'Nebula',
      tryThis: 'Watch the texture slide inside the still blobs.',
      description:
        'Two fixed noise blobs sit beside a sink; their texture slides within each blob as time advances.',
    },
    {
      id: 'field-lines',
      group: 'Signed fields',
      name: 'Field lines',
      tryThis: 'Drag a wire to bend the field lines.',
      play: {
        sliders: [
          {
            label: 'Wires',
            role: 'strength',
            of: ['source-1', 'source-2'],
            range: [0.05, 3],
            ends: ['weak', 'strong'],
          },
          { label: 'Magnet', role: 'strength', of: 'source-3', range: [0, 3], ends: ['weak', 'strong'] },
          lines(),
        ],
      } satisfies ScenePlay,
      description:
        'A magnetic dipole orbits two fixed wires carrying opposite currents. Their flux contours show the changing field lines.',
    },
    {
      id: 'flow-garden',
      group: 'Sources & motion',
      name: 'Flow garden',
      tryThis: 'Drag a shape and watch the flow follow it.',
      description: 'Seven different soft shapes drift through an evolving noise flow.',
    },
    {
      id: 'dipole',
      group: 'Signed fields',
      name: 'Dipole',
      tryThis: 'Drag the two poles together, then pull them apart.',
      play: {
        sliders: [
          { label: 'Plus pole', role: 'strength', of: 'source-1', range: [0, 2], ends: ['weak', 'strong'] },
          {
            label: 'Minus pole',
            role: 'strength',
            of: 'source-2',
            range: [0.02, 2],
            ends: ['weak', 'strong'],
          },
          lines(),
        ],
      } satisfies ScenePlay,
      description:
        'Equal positive and negative Gaussian fields form a signed dipole with a zero contour and gradient arrows.',
    },
    {
      id: 'contour-lab',
      group: 'Cell study',
      name: 'Contour lab',
      tryThis: 'Drag a blob and watch the outlines join and split.',
      play: {
        sliders: [
          level(),
          {
            label: 'Blobs',
            role: 'size',
            of: ['source-1', 'source-2'],
            range: [0.05, 0.3],
            scale: 'log',
            ends: ['small', 'big'],
          },
          {
            label: 'Ring',
            role: 'size',
            of: 'source-3',
            range: [0.1, 0.45],
            scale: 'log',
            ends: ['small', 'big'],
          },
        ],
      } satisfies ScenePlay,
      description:
        'A 16 by 16 cell field exposes sample values, corner classes and saddle choices in Inspect.',
    },
    {
      id: 'moving-dipole',
      group: 'Signed fields',
      name: 'Moving dipole',
      tryThis: 'Watch the two charges circle each other. Drag one to push it aside.',
      play: {
        sliders: [
          {
            label: 'Plus charge',
            role: 'strength',
            of: 'source-1',
            range: [0, 2.5],
            ends: ['weak', 'strong'],
          },
          {
            label: 'Minus charge',
            role: 'strength',
            of: 'source-2',
            range: [0.02, 2.5],
            ends: ['weak', 'strong'],
          },
          lines(),
        ],
      } satisfies ScenePlay,
      description:
        'Unequal positive and negative Gaussian fields follow different ellipses, bending and sweeping the zero contour.',
    },
    {
      id: 'quadrupole',
      group: 'Signed fields',
      name: 'Quadrupole',
      tryThis: 'Drag a charge and watch the borders between plus and minus move.',
      play: {
        sliders: [
          {
            label: 'Plus charges',
            role: 'strength',
            of: ['source-1', 'source-3'],
            range: [0.02, 2],
            ends: ['weak', 'strong'],
          },
          {
            label: 'Minus charges',
            role: 'strength',
            of: ['source-2', 'source-4'],
            range: [0.02, 2],
            ends: ['weak', 'strong'],
          },
          {
            label: 'Charges',
            role: 'size',
            of: ['source-1', 'source-2', 'source-3', 'source-4'],
            range: [0.08, 0.4],
            scale: 'log',
            ends: ['small', 'big'],
          },
        ],
      } satisfies ScenePlay,
      description:
        'Four alternating charges flow from a square arrangement, reshaping signed lobes and zero-contour saddles.',
    },
    {
      id: 'charge-dance',
      group: 'Signed fields',
      name: 'Charge dance',
      tryThis: 'Watch the borders between the charges break and join again.',
      play: {
        sliders: [
          {
            label: 'Plus charges',
            role: 'strength',
            of: ['source-1', 'source-3', 'source-5'],
            range: [0.02, 3],
            ends: ['weak', 'strong'],
          },
          {
            label: 'Minus charges',
            role: 'strength',
            of: ['source-2', 'source-4', 'source-6'],
            range: [0.02, 3],
            ends: ['weak', 'strong'],
          },
          ribbons(),
        ],
      } satisfies ScenePlay,
      description:
        'Three positive and three negative charges follow opposing ellipses with different phases and speeds, reconnecting the zero contours.',
    },
    {
      id: 'standing-waves',
      group: 'Waves',
      name: 'Standing waves',
      tryThis: 'Turn off the returning wave and watch the pattern start to travel.',
      play: {
        sliders: [
          {
            label: 'Waves',
            role: 'size',
            of: ['source-1', 'source-2'],
            range: [0.06, 0.5],
            scale: 'log',
            ends: ['short', 'long'],
          },
          level(),
        ],
        switches: [{ label: 'Returning wave', of: 'source-2' }],
      } satisfies ScenePlay,
      description:
        'Counter-propagating plane waves form stationary nodes and oscillating bands, with fitted colors and level contours.',
    },
    {
      id: 'crossing-waves',
      group: 'Waves',
      name: 'Crossing waves',
      tryThis: 'Stretch one of the two waves and watch the checks change.',
      play: {
        sliders: [
          {
            label: 'Sideways wave',
            role: 'size',
            of: 'source-1',
            range: [0.06, 0.5],
            scale: 'log',
            ends: ['short', 'long'],
          },
          {
            label: 'Upright wave',
            role: 'size',
            of: 'source-2',
            range: [0.06, 0.5],
            scale: 'log',
            ends: ['short', 'long'],
          },
          level(),
        ],
      } satisfies ScenePlay,
      description: 'Horizontal and vertical waves cross in a phase-colored interference grid.',
    },
    {
      id: 'ripple-interference',
      group: 'Waves',
      name: 'Ripple interference',
      tryThis: 'Drag a ripple and watch the pattern between them shift.',
      play: {
        sliders: [
          {
            label: 'Waves',
            role: 'size',
            of: ['source-1', 'source-2', 'source-3'],
            range: [0.06, 0.5],
            scale: 'log',
            ends: ['short', 'long'],
          },
          level(),
        ],
        switches: [
          { label: 'Ripple 1', of: 'source-1' },
          { label: 'Ripple 2', of: 'source-2' },
          { label: 'Ripple 3', of: 'source-3' },
        ],
      } satisfies ScenePlay,
      description:
        'Three stationary radial emitters create overlapping ripple fronts and phase-interference patterns.',
    },
    {
      id: 'charge-merging',
      group: 'Signed fields',
      name: 'Charge merging',
      tryThis: 'Watch opposite charges pull each other in and merge.',
      play: {
        sliders: [
          {
            label: 'Force',
            role: 'motion.forceStrength',
            of: 'root',
            range: [0, 1.5],
            ends: ['weak', 'strong'],
          },
          ribbons(),
          lines(),
        ],
      } satisfies ScenePlay,
      description:
        'Charges released at rest under Coulomb: like charges push apart, opposite ones pull together and merge, their charges adding by sign; the survivors keep moving after the mergers.',
    },
    {
      id: 'falling-wells',
      group: 'Gravity',
      name: 'Falling wells',
      tryThis: 'Drag a well and let go to throw it.',
      play: {
        sliders: [
          {
            label: 'Gravity',
            role: 'motion.forceStrength',
            of: 'root',
            range: [0, 3],
            ends: ['weak', 'strong'],
          },
          { label: 'Bounce', role: 'motion.restitution', of: 'root', ends: ['dull', 'lively'] },
          ribbons([100, 2000]),
        ],
      } satisfies ScenePlay,
      description:
        'Five mass wells released at rest fall together under Gravity and bounce into a jostling cluster; falling ribbons trace the pull.',
    },
    {
      id: 'cyclotron',
      group: 'Signed fields',
      name: 'Cyclotron',
      tryThis: 'Drag a charge and let go to throw it. The magnet bends its path.',
      play: {
        sliders: [
          { label: 'Magnet', role: 'motion.bz', of: 'root', range: [-3, 3], ends: ['one way', 'other way'] },
          {
            label: 'Force',
            role: 'motion.forceStrength',
            of: 'root',
            range: [0, 3],
            ends: ['weak', 'strong'],
          },
          trails(),
        ],
      } satisfies ScenePlay,
      description:
        'With Mass left at its default, charges thrown under Coulomb circle at the same radius v/(Force strength·|Bz|) at a given speed, independent of charge strength; heavier charges arc wider. Positive ones turn clockwise, negative ones counterclockwise, drifting as they push on each other.',
    },
    {
      id: 'exb-drift',
      group: 'Signed fields',
      name: 'E × B drift',
      tryThis: 'Weaken the magnet and watch the charges fly apart.',
      play: {
        sliders: [
          { label: 'Magnet', role: 'motion.bz', of: 'root', range: [-3, 3], ends: ['one way', 'other way'] },
          {
            label: 'Force',
            role: 'motion.forceStrength',
            of: 'root',
            range: [0, 3],
            ends: ['weak', 'strong'],
          },
          trails(),
        ],
      } satisfies ScenePlay,
      description:
        'A fixed charge repels two moving ones, one of each sign. In Bz they do not recede: both drift sideways at E/Bz, around the fixed charge in the same direction whatever their sign.',
    },
  ].map((preset) => Object.freeze(preset)),
);

export function createScene(id: string, seed = 1): SceneDefinition {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Scene seed must be an unsigned 32-bit integer');
  }
  const preset = scenePresets.find((scene) => scene.id === id);
  if (!preset) {
    throw new Error(`Unknown scene '${String(id)}'`);
  }
  const kaleidoStart = [
    { x: 0.2, y: 0.25, radius: 0.09 },
    { x: 0.82, y: 0.3, radius: 0.09 },
    { x: 0.5, y: 0.85, radius: 0.09 },
  ];
  const palette = [
    '#70dfc4',
    '#f8bc70',
    '#a697ff',
    '#ff83a8',
    '#73baff',
    '#d8e879',
    '#ff9770',
    '#83d990',
    '#dca1ef',
    '#83dce8',
    '#e6c6a4',
    '#c5d3f0',
  ];
  const scene: SceneDefinition = {
    root: createComposition([]),
    get sources() {
      return compositionSources(this.root);
    },
    get method() {
      return this.root.method;
    },
    set method(value: CombineMethod) {
      this.root = { ...this.root, method: value };
    },
    get motion() {
      return this.root.memberMotion.mode as MotionMode;
    },
    set motion(value: MotionMode) {
      this.root = { ...this.root, memberMotion: { ...this.root.memberMotion, mode: value } };
    },
    get motionSettings() {
      return this.root.memberMotion.settings!;
    },
    set motionSettings(value: MotionSettings) {
      this.root = { ...this.root, memberMotion: { ...this.root.memberMotion, settings: value } };
    },
    n: 64,
    threshold: 0.5,
    autoThreshold: true,
    autoRule: 'otsu',
    autoFraction: 0.5,
    bounds: { min: 0, max: 3 },
    speed: 1,
    // Threshold fill with the threshold line and object skins; the readout is on.
    look: {
      layers: [
        { kind: 'field', draw: 'threshold-fill' },
        { kind: 'contours', threshold: {} },
      ],
      scales: [{ quantity: { from: 'view' }, palette: 'viridis', colorRange: 'threshold' }],
      frame: { objects: 'skins', readout: true },
    },
    running: true,
    inspect: false,
    ambiguity: 'center',
    description: preset.description,
  };
  const look = (patch: LookPatch) => {
    scene.look = patchLook(scene.look, patch);
  };
  const add = (
    name: string,
    shape: string,
    x: number,
    y: number,
    radius: number,
    strength = 1,
    vx = 0,
    vy = 0,
  ): FieldSource & { color: string } => {
    const native = sourceFormulas.find((formula) => formula.id === shape);
    if (!native) {
      throw new Error(`Scene '${id}' requires native preset '${shape}'`);
    }
    const index = scene.sources.length;
    const source: FieldSource & { color: string } = {
      id: `source-${index + 1}`,
      name,
      x,
      y,
      vx,
      vy,
      radius,
      strength,
      softness: 0.12,
      shape: native.id,
      evaluate: native.evaluate,
      color: palette[index % palette.length],
    };
    const leaf = sourceNode(source) as SourceNode & { color: string };
    scene.root.children.push(leaf);
    return leaf;
  };
  if (['moving-dipole', 'quadrupole', 'charge-dance'].includes(id)) {
    scene.n = 128;
    scene.threshold = 0;
    scene.autoRule = 'zero';
    look({ layers: { field: { draw: 'palette' } } });
    look({ scale: { palette: 'berlin' } });
    look({ scale: { colorRange: 'field' } });
    look({ layers: { contours: { levels: {} } } });
    look({ layers: { arrows: { quantity: gradientQuantity } } });
  }
  if (['whirlpool', 'walls', 'nebula', 'field-lines'].includes(id)) {
    scene.n = 128;
    scene.threshold = 0;
    scene.autoRule = 'zero';
    scene.bounds = { min: -1, max: 1.2 };
    scene.motion = 'still';
    look({ layers: { field: { draw: 'palette' } } });
    look({ scale: { palette: 'berlin' } });
    look({ scale: { colorRange: 'field' } });
    look({ layers: { contours: { levels: {} } } });
  }
  if (['standing-waves', 'crossing-waves', 'ripple-interference'].includes(id)) {
    scene.n = 128;
    scene.threshold = 1;
    scene.bounds = { min: 0, max: 2 };
    scene.autoRule = 'relative';
    scene.motion = 'still';
    look({ layers: { field: { draw: 'wave-phase' } } });
    look({ scale: { colorRange: 'field' } });
  }
  switch (id) {
    case 'droplets': {
      scene.threshold = 0.25;
      scene.autoThreshold = false;
      scene.bounds = { min: -0.85, max: 1 };
      look({ scale: { palette: 'blue-sand-rust', colorRange: 'field' } });
      // Source centers, signed strengths and half-widths from the desktop handoff. Sink uses 0.12 in its profile.
      const drops = [
        [0.24, 0.48, 1, 0.1, 0.045, 0.018],
        [0.7, 0.59, -0.85, 0.09, -0.025, 0.025],
        [0.49, 0.27, 0.55, 0.06, 0.018, 0.03],
        [0.87, 0.34, 0.4, 0.05, -0.024, 0.012],
        [0.4, 0.74, -0.35, 0.07, 0.01, -0.028],
      ] as const;
      drops.forEach(([x, y, gain, width, vx, vy], index) =>
        add(`Source ${index + 1}`, 'sink', x, y, width / Math.sqrt(0.12), gain, vx, vy),
      );
      break;
    }
    case 'kaleido-droplets':
      // Kaleido starts the droplets off centre, but they drift back and their 12 images stack to a peak up to 12x
      // a lone droplet's; Auto's level would hold that peak and blank the canvas, so Kaleido keeps a fixed level.
      if (id === 'kaleido-droplets') {
        scene.autoThreshold = false;
        scene.threshold = 0.5;
      }
      scene.root.children = createSources().map((source, index) =>
        sourceNode({
          ...source,
          ...(id === 'kaleido-droplets' ? kaleidoStart[index] : {}),
          color: palette[index % palette.length],
        }),
      );
      break;
    case 'nucleus': {
      scene.n = 64;
      scene.method = 'max';
      scene.threshold = 0.25;
      scene.motion = 'wander';
      scene.bounds = { min: 0, max: 1 };
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'inferno' } });
      look({ scale: { colorRange: 'field' } });
      scene.autoRule = 'relative';
      scene.autoFraction = 0.25;
      let protons = 0,
        neutrons = 0;
      for (let i = 0; i < 12; i++) {
        const inner = i < 4,
          angle = inner ? (i * Math.PI) / 2 + Math.PI / 4 : ((i - 4) * Math.PI) / 4 + Math.PI / 8;
        const ring = inner ? 0.05 : 0.105,
          x = 0.5 + ring * Math.cos(angle),
          y = 0.5 + ring * Math.sin(angle);
        const proton = i % 2 === 0,
          source = add(
            proton ? `Proton ${++protons}` : `Neutron ${++neutrons}`,
            'blob',
            x,
            y,
            0.035,
            proton ? 1 : 0.7,
          );
        source.color = proton ? '#ef6655' : '#9da8bf';
        source.wander = { cx: x, cy: y, inner: 0, outer: 0.035, rate: 2 };
      }
      const radii = [0.26, 0.34, 0.39, 0.3, 0.37, 0.28],
        rates = [0.84, 1.07, 0.94, 1.18, 0.9, 1.04];
      for (let i = 0; i < 6; i++) {
        const angle = (i * 2 * Math.PI) / 6 + 0.13 * Math.sin(i * 2.1),
          radius = radii[i];
        const source = add(
          `Electron ${i + 1}`,
          'blob',
          0.5 + radius * Math.cos(angle),
          0.5 + radius * Math.sin(angle),
          0.035,
          0.45,
        );
        source.color = '#70bfff';
        source.wander = { cx: 0.5, cy: 0.5, inner: 0.23, outer: 0.44, rate: rates[i] };
      }
      break;
    }
    case 'cluster':
      scene.threshold = 1.2;
      scene.bounds = { min: 0, max: 4 };
      scene.motion = 'attract';
      scene.speed = 0.5;
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { colorRange: 'field' } });
      look({ layers: { contours: { levels: {} } } });
      look({ layers: { field: { mixMode: 'weighted' } } });
      look({ layers: { arrows: { quantity: gradientQuantity } } });
      scene.motionSettings.activity = 0.45;
      scene.motionSettings.spacing = 1.5;
      add('Cluster center', 'blob', 0.5, 0.5, 0.13, 0.85);
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3;
        add(
          `Cluster ${i + 1}`,
          'blob',
          0.5 + 0.18 * Math.cos(angle),
          0.5 + 0.18 * Math.sin(angle),
          0.13,
          0.85,
        );
      }
      break;
    case 'ring':
      scene.bounds = { min: 0, max: 1.5 };
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { colorRange: 'field' } });
      look({ layers: { contours: { levels: {} } } });
      look({ layers: { arrows: { quantity: gradientQuantity } } });
      scene.running = false;
      scene.autoRule = 'relative';
      add('Ring', 'ring', 0.5, 0.5, 0.28);
      break;
    case 'noise':
      scene.bounds = { min: 0, max: 1 };
      scene.threshold = 0.5;
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { colorRange: 'field' } });
      add('Evolving noise', 'noise', 0.5, 0.5, 0.18);
      break;
    case 'terrain':
      scene.n = 128;
      scene.bounds = { min: 0, max: 1 };
      scene.threshold = 0.5;
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'batlow' } });
      look({ scale: { colorRange: 'field' } });
      look({ layers: { contours: { levels: {} } } });
      add('Fractal terrain', 'fractal', 0.5, 0.5, 0.18);
      break;
    case 'signed-noise':
      scene.threshold = 0;
      scene.autoRule = 'zero';
      scene.bounds = { min: -0.5, max: 0.5 };
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'berlin', colorRange: 'field' } });
      add('Signed coherent noise', 'noise', 0.5, 0.5, 0.18).offset = -0.5;
      break;
    case 'signed-terrain':
      scene.n = 128;
      scene.threshold = -0.39;
      scene.autoThreshold = false;
      scene.autoRule = 'zero';
      scene.bounds = { min: -0.8, max: -0.05 };
      scene.motion = 'still';
      scene.running = false;
      look({
        layers: {
          field: { draw: 'palette' },
          contours: {
            threshold: { color: '#a8efff' },
            levels: { count: 11, style: 'strength', colored: true },
          },
        },
        scale: { palette: 'batlow', colorRange: 'fixed', fixedBounds: { min: -0.82, max: 0.45 } },
      });
      add('Upland', 'blob', 0.5, 0.5, 0.46, 0.29);
      add('West basin', 'blob', 0.3, 0.55, 0.18, -1);
      add('East basin', 'blob', 0.7, 0.51, 0.19, -0.94);
      add('Terrain texture', 'fractal', 0.5, 0.5, 0.13, 0.11).offset = -0.5;
      break;
    case 'waves':
      scene.n = 128;
      scene.bounds = { min: 0, max: 2 };
      scene.threshold = 1;
      scene.motion = 'still';
      look({ layers: { field: { draw: 'wave-phase' } } });
      // The phase field is easier to read without a gradient arrow at every sample; the Look chip can restore them.
      look({ layers: { arrows: null } });
      scene.autoRule = 'relative';
      add('Plane wave', 'wave', 0.38, 0.45, 0.2);
      add('Radial wave', 'radialWave', 0.65, 0.55, 0.16);
      break;
    case 'noisy-waves': {
      scene.n = 128;
      scene.threshold = 0;
      scene.autoRule = 'zero';
      scene.bounds = { min: -1.5, max: 1.5 };
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'berlin' } });
      look({ scale: { colorRange: 'field' } });
      look({ layers: { contours: { levels: {} } } });
      add('Centered radial wave', 'radialWave', 0.5, 0.5, 0.22).offset = -0.5;
      add('Centered coherent noise', 'noise', 0.5, 0.5, 0.07, 2).offset = -0.5;
      break;
    }
    case 'holes':
      // The field minus a Max group of cutouts: the root subtracts, the group built below takes the Max.
      scene.method = 'subtract';
      scene.bounds = { min: -1, max: 2 };
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'berlin' } });
      look({ scale: { colorRange: 'field' } });
      add('Positive field', 'blob', 0.5, 0.5, 0.34, 1.4);
      for (let i = 0; i < 3; i++) {
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
        add(
          `Cutout ${i + 1}`,
          'blob',
          0.5 + 0.13 * Math.cos(angle),
          0.5 + 0.13 * Math.sin(angle),
          0.075,
          2.2,
        );
      }
      break;
    case 'random': {
      let state = seed;
      const random = (): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
      };
      const count = 4 + Math.floor(random() * 5),
        shapes = ['blob', 'ellipse', 'ring', 'cone', 'flower'];
      scene.bounds = { min: 0, max: 6 };
      look({ layers: { field: { draw: 'source-colors' } } });
      for (let i = 0; i < count; i++) {
        const shape = shapes[Math.floor(random() * shapes.length)],
          radius = 0.08 + random() * 0.1,
          margin = radius * 1.4;
        const x = margin + random() * (1 - 2 * margin),
          y = margin + random() * (1 - 2 * margin);
        add(
          `Random ${i + 1}`,
          shape,
          x,
          y,
          radius,
          0.8 + random() * 0.8,
          (random() - 0.5) * 0.16,
          (random() - 0.5) * 0.16,
        );
      }
      break;
    }
    case 'vortex':
      scene.bounds = { min: 0, max: 2 };
      scene.motion = 'vortex';
      scene.speed = 0.8;
      look({ layers: { field: { draw: 'source-colors' } } });
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        add(
          `Vortex droplet ${i + 1}`,
          'blob',
          0.5 + 0.26 * Math.cos(angle),
          0.5 + 0.26 * Math.sin(angle),
          0.085,
          1,
          -0.12 * Math.sin(angle),
          0.12 * Math.cos(angle),
        );
      }
      break;
    // Prototype scenes: positions map [-1,1] to [0,1] and sizes halve; angles are the source rotation.
    case 'whirlpool':
    case 'walls':
    case 'nebula':
    case 'field-lines': {
      const type = (
        shape: string,
        name: string,
        x: number,
        y: number,
        size: number,
        strength: number,
        rotation = 0,
      ) => {
        const source = add(name, shape, 0.5 + x / 2, 0.5 + y / 2, size / 2, strength);
        source.rotation = rotation;
        source.color = strength < 0 ? '#63b8ef' : '#ef6655';
        return source;
      };
      if (id === 'whirlpool') {
        // Particles show the vortex swirl.
        look({ layers: { ribbons: {} } });
        type('vortex', 'Vortex', 0, 0, 0.5, 1);
        type('blob', 'Negative charge', 0.6, -0.45, 0.25, -0.8);
        type('blob', 'Positive charge', -0.55, 0.5, 0.25, 0.8);
      } else if (id === 'walls') {
        type('wall', 'Wall 1', -0.3, -0.38, 0.16, 1, 0.3);
        type('wall', 'Wall 2', 0.3, 0.38, 0.16, -1, -0.4);
        type('blob', 'Positive charge', 0, 0, 0.25, 0.8);
        type('sink', 'Sink', 0.62, -0.5, 0.2, -0.6);
      } else if (id === 'field-lines') {
        type('wire', 'Wire out', -0.55, -0.4, 0.2, 1);
        type('wire', 'Wire in', -0.55, 0.4, 0.2, -1);
        const dipole = type('dipole', 'Dipole', 0.45, 0, 0.3, 1);
        const rx = 0.36;
        const orbit: OrbitPath = {
          cx: dipole.x - rx,
          cy: dipole.y,
          rx,
          ry: 0.37,
          angle: 0,
          phase: 0,
          speed: 0.8,
        };
        Object.assign(dipole, { orbit, motion: { mode: 'orbit' } });
      } else {
        type('noiseBlob', 'Noise blob 1', -0.3, -0.1, 0.5, 1);
        type('noiseBlob', 'Noise blob 2', 0.35, 0.2, 0.45, -1);
        type('sink', 'Sink', 0, 0.62, 0.25, 0.8);
      }
      break;
    }
    case 'flow-garden': {
      scene.n = 128;
      scene.bounds = { min: 0, max: 3 };
      scene.motion = 'flow';
      scene.speed = 0.7;
      look({ layers: { field: { draw: 'source-colors' } } });
      const shapes = ['flower', 'heart', 'star', 'square', 'ellipse', 'diamond', 'cone'];
      for (let i = 0; i < shapes.length; i++) {
        const x = i < 4 ? 0.18 + i * 0.21 : 0.26 + (i - 4) * 0.24,
          y = i < 4 ? 0.28 : 0.72;
        add(`Flow shape ${i + 1}`, shapes[i], x, y, shapes[i] === 'cone' ? 0.15 : 0.085);
      }
      break;
    }
    case 'dipole':
      scene.threshold = 0;
      scene.bounds = { min: -1, max: 1 };
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'berlin' } });
      look({ scale: { colorRange: 'field' } });
      scene.running = false;
      look({ layers: { contours: { levels: {} } } });
      look({ layers: { arrows: { quantity: gradientQuantity } } });
      scene.autoRule = 'zero';
      add('Positive pole', 'blob', 0.35, 0.5, 0.22).color = '#ef6655';
      add('Negative pole', 'blob', 0.65, 0.5, 0.22, -1).color = '#63b8ef';
      break;
    case 'contour-lab':
      scene.n = 17;
      scene.bounds = { min: 0, max: 2.6 };
      scene.motion = 'still';
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { colorRange: 'field' } });
      scene.running = false;
      scene.inspect = true;
      scene.autoThreshold = false;
      look({
        layers: { analysis: { grid: true, points: true, values: true } },
      });
      add('Upper blob', 'blob', 0.37, 0.37, 0.12);
      add('Lower blob', 'blob', 0.63, 0.63, 0.12);
      add('Saddle ring', 'ring', 0.5, 0.5, 0.27, 0.6);
      break;
    case 'moving-dipole': {
      scene.bounds = { min: -1, max: 1.2 };
      scene.motion = 'orbit';
      look({ layers: { contours: { levels: { count: 6 } } } });
      const paths: OrbitPath[] = [
        { cx: 0.47, cy: 0.48, rx: 0.24, ry: 0.15, angle: 0.3, phase: Math.PI, speed: 0.65 },
        { cx: 0.53, cy: 0.53, rx: 0.22, ry: 0.12, angle: -0.6, phase: 0.15, speed: -0.9 },
      ];
      for (const [i, orbit] of paths.entries()) {
        const position = orbitalPosition(orbit),
          source = add(
            i === 0 ? 'Positive charge' : 'Negative charge',
            'blob',
            position.x,
            position.y,
            i === 0 ? 0.18 : 0.23,
            i === 0 ? 1.2 : -1,
          );
        source.color = i === 0 ? '#ef6655' : '#63b8ef';
        source.orbit = orbit;
      }
      break;
    }
    case 'quadrupole': {
      scene.bounds = { min: -2, max: 2 };
      scene.motion = 'flow';
      scene.speed = 0.8;
      const centers = [
        [0.32, 0.32],
        [0.68, 0.32],
        [0.68, 0.68],
        [0.32, 0.68],
      ];
      for (const [i, [x, y]] of centers.entries()) {
        const positive = i % 2 === 0,
          source = add(
            `${positive ? 'Positive' : 'Negative'} charge ${Math.floor(i / 2) + 1}`,
            'blob',
            x,
            y,
            0.17,
            positive ? 1 : -1,
          );
        source.color = positive ? '#ef6655' : '#63b8ef';
      }
      break;
    }
    case 'charge-dance': {
      scene.bounds = { min: -3, max: 3 };
      look({ layers: { field: { relief: {} } } });
      look({ effects: { bloom: {} } });
      look({ layers: { ribbons: {} } });
      // The trails show the same slope, and arrows over them read as clutter.
      look({ layers: { arrows: null } });
      scene.motion = 'orbit';
      scene.speed = 0.85;
      look({ layers: { contours: { levels: { count: 10 } } } });
      const phases = [0.2, 1, 2.2],
        radii = [0.14, 0.16, 0.15];
      for (let pair = 0; pair < 3; pair++) {
        for (let sign = 0; sign < 2; sign++) {
          const positive = sign === 0,
            orbit: OrbitPath = {
              cx: 0.5,
              cy: 0.5,
              rx: 0.3 - pair * 0.03,
              ry: 0.14 + pair * 0.035,
              angle: (pair * Math.PI) / 3,
              phase: phases[pair] + (positive ? 0 : Math.PI + 0.35),
              speed: positive ? 0.55 + pair * 0.17 : -0.65 - pair * 0.18,
            };
          const position = orbitalPosition(orbit),
            source = add(
              `${positive ? 'Positive' : 'Negative'} charge ${pair + 1}`,
              'blob',
              position.x,
              position.y,
              radii[pair] + (positive ? 0 : 0.015),
              positive ? 1 : -1,
            );
          source.color = positive ? '#ef6655' : '#63b8ef';
          source.orbit = orbit;
        }
      }
      break;
    }
    case 'standing-waves': {
      look({ layers: { field: { draw: 'palette' } } });
      look({ layers: { contours: { levels: {} } } });
      const radius = 0.2;
      add('Forward wave', 'wave', 0.5, 0.5, radius);
      // This phase makes the standing-wave envelope near its maximum when the default 0.75 s scene dissolve ends.
      add('Reverse wave', 'reverseWave', 0.5 + (Math.PI * radius) / 4, 0.5, radius);
      break;
    }
    case 'crossing-waves':
      look({ layers: { arrows: { quantity: gradientQuantity } } });
      add('Horizontal wave', 'wave', 0.5, 0.5, 0.2);
      add('Vertical wave', 'verticalWave', 0.5, 0.5, 0.2);
      break;
    case 'ripple-interference': {
      scene.threshold = 1.5;
      scene.bounds = { min: 0, max: 3 };
      const emitters = [
        [0.28, 0.33, 0.16],
        [0.72, 0.33, 0.19],
        [0.5, 0.72, 0.22],
      ];
      for (const [i, [x, y, radius]] of emitters.entries()) {
        add(`Ripple emitter ${i + 1}`, 'radialWave', x, y, radius);
      }
      break;
    }
    case 'charge-merging': {
      scene.n = 128;
      scene.threshold = 0;
      scene.autoRule = 'zero';
      scene.bounds = { min: -1.5, max: 1.5 };
      scene.motion = 'coulomb';
      // A gentler push and a slower clock stretch the merges over seconds; a little damping lets the survivors
      // settle apart instead of ricocheting off the walls forever.
      scene.speed = 0.5;
      scene.motionSettings = {
        ...defaultMotionSettings,
        collision: 'merge',
        forceStrength: 0.3,
        damping: 0,
      };
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'berlin' } });
      look({ scale: { colorRange: 'field' } });
      look({ layers: { contours: { levels: {} } } });
      look({ layers: { ribbons: { start: 'sources', coloring: 'sign' } } });
      // Net charge +1.5: after the merges, the positive survivors keep moving under their mutual repulsion.
      const charges = [
        [0.22, 0.24, 1],
        [0.5, 0.2, -1],
        [0.8, 0.26, 1.3],
        [0.2, 0.55, -0.5],
        [0.5, 0.5, 0.8],
        [0.8, 0.56, -0.4],
        [0.3, 0.8, 0.9],
        [0.7, 0.8, -0.6],
      ];
      for (const [i, [x, y, charge]] of charges.entries()) {
        const source = add(
          `${charge > 0 ? 'Positive' : 'Negative'} charge ${i + 1}`,
          'blob',
          x,
          y,
          0.05 + 0.025 * Math.abs(charge),
          charge,
        );
        source.color = charge > 0 ? '#ef6655' : '#63b8ef';
        // The core is the blob's size, so charges merge when their drawn blobs touch.
        source.softness = clumpSoftness('blob', source.softness ?? 0.12);
      }
      break;
    }
    case 'cyclotron':
    case 'exb-drift': {
      scene.n = 128;
      scene.threshold = 0;
      scene.autoRule = 'zero';
      scene.bounds = { min: -1.5, max: 1.5 };
      scene.motion = 'coulomb';
      // Equal-and-opposite Coulomb exchange uses charge on both sides. Keep the Cyclotron's historical orbit by
      // preserving forceStrength² = 0.5 and forceStrength·Bz = 1.5; E × B keeps the original unit Force strength.
      scene.motionSettings =
        id === 'cyclotron'
          ? { ...defaultMotionSettings, forceStrength: 0.7071067811865476, bz: 2.1213203435596424 }
          : { ...defaultMotionSettings, bz: 3 };
      look({ layers: { field: { draw: 'palette' }, trails: {} } });
      look({ scale: { palette: 'berlin' } });
      look({ scale: { colorRange: 'field' } });
      look({ layers: { contours: { levels: {} } } });
      const charges =
        id === 'cyclotron'
          ? [
              // Radius v / (forceStrength·Bz) = 0.15 / 1.5 = 0.1 for all four; the sign of q turns them either way.
              [0.3, 0.35, 0.03, 0.15, 0],
              [0.7, 0.35, -0.03, 0, 0.15],
              [0.3, 0.65, -0.03, 0, -0.15],
              [0.7, 0.65, 0.03, -0.15, 0],
            ]
          : [
              // The fixed charge's field E drifts them at E/Bz = G·S/(r²·Bz) = 0.083 world per second at r = 0.2.
              [0.5, 0.5, 0.5, 0, 0],
              [0.7, 0.5, 0.1, 0, -0.083],
              [0.3, 0.5, -0.1, 0, 0.083],
            ];
      for (const [i, [x, y, charge, vx, vy]] of charges.entries()) {
        const source = add(
          `${charge > 0 ? 'Positive' : 'Negative'} charge ${i + 1}`,
          'blob',
          x,
          y,
          0.05 + 0.025 * Math.abs(charge),
          charge,
          vx,
          vy,
        );
        source.color = charge > 0 ? '#ef6655' : '#63b8ef';
        source.softness = clumpSoftness('blob', source.softness ?? 0.12);
        if (id === 'exb-drift' && i === 0) {
          (source as unknown as SourceNode).motion = { mode: 'still' };
        }
      }
      break;
    }
    case 'falling-wells': {
      scene.n = 128;
      scene.autoThreshold = false;
      // One outline per well that joins as they close in: below the saddles between wells (-0.28 to -0.40 at
      // the start), above the shallowest well's floor.
      scene.threshold = -0.5;
      // Slower, so the infall reads before the cluster forms.
      scene.speed = 0.6;
      scene.bounds = { min: -1.5, max: 0 };
      scene.motion = 'gravity';
      scene.motionSettings = {
        ...defaultMotionSettings,
        collision: 'bounce',
        restitution: 0.99,
        damping: 0,
      };
      look({ layers: { field: { draw: 'palette' } } });
      look({ scale: { palette: 'inferno' } });
      look({ layers: { contours: { levels: {} } } });
      look({ layers: { field: { relief: { strength: 0.35 } } } });
      // Fall ribbons at strength 1 feel the masses' own pull (fx-pj263), starting at rest.
      look({ layers: { ribbons: {} } });
      look({ layers: { ribbons: { follow: 'fall' } } });
      look({ layers: { ribbons: { strength: 1, count: 200, opacity: 0.45 } } });
      const wells = [
        [0.5, 0.48, 1.5],
        [0.24, 0.3, 1],
        [0.78, 0.26, 0.8],
        [0.3, 0.76, 0.6],
        [0.74, 0.72, 0.5],
      ];
      for (const [i, [x, y, mass]] of wells.entries()) {
        const source = add(`Well ${i + 1}`, 'well', x, y, 0.1, mass);
        // Core and contact radius 0.04 world: the bodies touch rather than slingshot through each other.
        source.softness = 0.4;
        source.color = '#ffb35c';
      }
      break;
    }
  }
  if (id === 'nucleus') {
    const leaves = scene.root.children;
    const core = groupNode('core', leaves.slice(0, 12), {
      name: 'Core',
      method: 'max',
      memberMotion: { mode: 'wander', settings: { ...defaultMotionSettings } },
    });
    const electrons = groupNode('electrons', leaves.slice(12), {
      name: 'Electrons',
      method: 'max',
      memberMotion: { mode: 'wander', settings: { ...defaultMotionSettings } },
    });
    scene.root = {
      ...scene.root,
      children: [groupNode('atom', [core, electrons], { name: 'Atom', method: 'max' })],
    };
  } else if (id === 'holes') {
    const [base, ...cutouts] = scene.root.children;
    base.motion = { mode: 'still' };
    for (const cutout of cutouts as SourceNode[]) {
      cutout.softness = clumpSoftness(cutout.shape, cutout.softness ?? 0.12);
    }
    scene.root = {
      ...scene.root,
      children: [
        base,
        groupNode('cutouts', cutouts, {
          name: 'Cutouts',
          method: 'max',
          memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, damping: clumpDamping } },
        }),
      ],
    };
  }
  validateComposition(scene.root);
  return scene;
}

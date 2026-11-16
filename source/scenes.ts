import type { SourceColorMixMode } from './colors.ts';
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
import type { FieldView, RibbonBirth } from './looks.ts';
import type { AmbiguityRule } from './model/field-output.ts';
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
  shading: FieldView;
  palette: string;
  colorRange: 'field' | 'threshold' | 'fixed';
  fixedColorBounds?: { min: number; max: number };
  cyclicIntensity?: 'validity' | 'magnitude';
  levelCount: number;
  arrowDensity: number;
  colorBoost: number;
  coloredLevels: boolean;
  /** Where level lines fall, and how they are drawn. Absent means `levelDefaults`. */
  levelSpacing?: 'threshold' | 'log';
  levelStyle?: 'contrast' | 'strength' | 'thicker';
  /** Hill shading from the field's slope. Absent means off. */
  relief?: boolean;
  reliefStrength?: number;
  /** Light refracted by the shown height draws its net on a floor below (fx-rh944). Absent means off; settings in `causticSettings`. */
  caustics?: boolean;
  causticDepth?: number;
  causticIndex?: number;
  causticStrength?: number;
  /** Colours of waves turning faster than about half a pixel fade to their local mean, against moire. Absent means on. */
  fadeUnresolved?: boolean;
  /** How wave and quantum grid pictures reconstruct between nodes (fx-84vzq). Absent means `b-spline`; other grids always use Catmull-Rom. */
  gridUpscale?: 'b-spline' | 'catmull-rom';
  /** Glow around lines and bright color. Absent means off. */
  bloom?: boolean;
  /** A legend of the colors and their values. Absent means off. */
  colorScale?: boolean;
  /** Bloom and brightness settings. Absent means the value in `bloomSettings`. */
  bloomLine?: number;
  bloomField?: number;
  bloomThreshold?: number;
  bloomSpread?: number;
  /** A #rrggbb color the glow is multiplied by. */
  bloomTint?: string;
  /** A #rrggbb color for the threshold contour line. Absent means `contourColorDefault`. */
  contourColor?: string;
  bloomRings?: number;
  /** Scales the whole picture, before or after bloom. Absent means 1, after. */
  brightness?: number;
  brightnessAt?: 'before' | 'after';
  /** Gradient-following particles with trails. Absent means off. */
  particles?: boolean;
  /** Ribbon settings. Absent means what `ribbonLook` fills in. */
  ribbonFollow?: 'even' | 'true' | 'fall';
  ribbonSpeed?: number;
  ribbonCount?: number;
  ribbonTail?: number;
  ribbonWidth?: number;
  ribbonOpacity?: number;
  ribbonLifetime?: number;
  ribbonColoring?: 'sign' | 'speed' | 'single';
  /** A #rrggbb color for One color. */
  ribbonColor?: string;
  ribbonGlow?: number;
  /** Degrees. */
  ribbonSwirl?: number;
  ribbonStrength?: number;
  /** Where births start. Absent means random; sources in a scene without any fall back to random. */
  ribbonStart?: 'random' | 'sources' | 'point' | 'line';
  /** World positions the Point and Line starts use; absent means the defaults in `ribbonSettings`. */
  ribbonPoint?: readonly [number, number];
  ribbonLine?: readonly [readonly [number, number], readonly [number, number]];
  /** How fall ribbons are born moving. Absent means none: at rest. */
  ribbonBirth?: RibbonBirth;
  /** Rings at whole multiples of a world spacing from the Threshold outline. Absent means off. */
  offsetRings?: boolean;
  /** Offset ring settings. Absent means the value in `offsetRingSettings`. */
  offsetRingSpacing?: number;
  offsetRingCount?: number;
  offsetRingWidth?: number;
  offsetRingGlow?: number;
  mixMode: SourceColorMixMode;
  running: boolean;
  inspect: boolean;
  ambiguity: AmbiguityRule;
  overlays: {
    contour: boolean;
    grid: boolean;
    points: boolean;
    /** Peaks, pits and saddles of the analysis lattice; absent is off. */
    criticalPoints?: boolean;
    /** + and - marks where a complex output's phase winds; absent is off. */
    phaseSingularities?: boolean;
    /** The value chip beside the cursor in Pan and Inspect; absent is on. */
    readout?: boolean;
    values: boolean;
    markers: boolean;
    orbitPaths: boolean;
  };
  levels: boolean;
  gradient: boolean;
  description: string;
};

type ScenePreset = {
  id: string;
  name: string;
  description: string;
  group: string;
  /** One muted line on the title card saying what to try. */
  tryThis?: string;
};

export const scenePresets: readonly ScenePreset[] = Object.freeze(
  [
    {
      id: 'droplets',
      group: 'Sources & motion',
      name: 'Droplets',
      tryThis: 'Drag the threshold in the dock and watch the droplets merge and split.',
      description: 'Three drifting Gaussian droplets merge and separate at the threshold.',
    },
    {
      id: 'kaleido-droplets',
      group: 'Sources & motion',
      name: 'Kaleido Droplets',
      tryThis: 'Drag a droplet and watch its eleven twins follow; try Alternating in the Field tab.',
      description:
        'Droplets seen through six mirror lines: every droplet has eleven rotated and reflected twins that merge and split with it.',
    },
    {
      id: 'nucleus',
      group: 'Illustrations',
      name: 'Nucleus',
      tryThis: 'Press B to fast-forward and watch the electrons wander.',
      description:
        'A carbon-12 illustration: six protons, six neutrons and six electrons wander within separate bounded regions. Not a physical simulation.',
    },
    {
      id: 'cluster',
      group: 'Sources & motion',
      name: 'Cluster',
      tryThis: 'Raise the threshold in the dock until the cluster breaks into separate blobs.',
      description: 'Seven overlapping droplets form an attracting cluster with a visible field gradient.',
    },
    {
      id: 'ring',
      group: 'Cell study',
      name: 'Ring',
      tryThis: 'Press I and click the ring to inspect its inner and outer contours.',
      description: 'A centered annular field exposes inner and outer contours and opposing gradients.',
    },
    {
      id: 'noise',
      group: 'Landscapes',
      name: 'Noise',
      tryThis: 'Press Space to pause, then drag the threshold to carve the noise.',
      description: 'A stationary noise source evolves through its function as simulation time advances.',
    },
    {
      id: 'signed-noise',
      group: 'Landscapes',
      name: 'Signed noise',
      tryThis: 'Lower the threshold through zero and watch the positive and negative regions swap.',
      description:
        'Zero-centered coherent noise evolves through positive and negative regions with a zero contour.',
    },
    {
      id: 'terrain',
      group: 'Landscapes',
      name: 'Terrain',
      tryThis: 'Open the Look tab and change the level lines to read the landscape.',
      description: 'A stationary fractal field forms a colored landscape with topographic contours.',
    },
    {
      id: 'signed-terrain',
      group: 'Landscapes',
      name: 'Signed terrain',
      tryThis: 'Drag the threshold above and below zero to flood or drain the terrain.',
      description:
        'Zero-centered fractal terrain exposes signed elevations and a zero contour with topographic levels.',
    },
    {
      id: 'waves',
      group: 'Waves',
      name: 'Waves',
      tryThis: 'Open the Look tab and switch Shading between Wave phase and Field slope direction.',
      description:
        'A plane wave and a radial wave interfere; phase shading shows their combined wave angle while gradients show field direction.',
    },
    {
      id: 'noisy-waves',
      group: 'Waves',
      name: 'Noisy waves',
      tryThis: 'Press E and edit the noise to see how it bends the zero contour.',
      description: 'A centered radial wave and stronger fine coherent noise reshape a shared zero contour.',
    },
    {
      id: 'holes',
      group: 'Signed fields',
      name: 'Holes',
      tryThis: 'Press E and drag a hole across the field.',
      description:
        'Three Gaussian cutouts, merged by Max, are subtracted from a positive Gaussian field; overlapping cutouts stay one flat-bottomed hole.',
    },
    {
      id: 'random',
      group: 'Sources & motion',
      name: 'Random',
      tryThis: 'Press E and drag a source to see how the arrangement reacts.',
      description: 'A reproducible seeded arrangement of four to eight native sources.',
    },
    {
      id: 'vortex',
      group: 'Sources & motion',
      name: 'Vortex',
      tryThis: 'Press B to fast-forward and watch the droplets circulate.',
      description: 'Eight colored droplets circulate around a shared vortex.',
    },
    {
      id: 'whirlpool',
      group: 'Sources & motion',
      name: 'Whirlpool',
      tryThis: 'Press E and move the charges to bend the spiral arms.',
      description: 'A vortex with spiral arms sits between a positive and a negative charge.',
    },
    {
      id: 'walls',
      group: 'Sources & motion',
      name: 'Walls',
      tryThis: 'Press E and drag a wall to reshape the signed field.',
      description: 'Two swaying wall segments, a charge and a sink shape the signed field.',
    },
    {
      id: 'nebula',
      group: 'Sources & motion',
      name: 'Nebula',
      tryThis: 'Press B to fast-forward and watch the noise slide across each blob.',
      description: 'Two drifting noise blobs and a sink; the noise slides across each blob as time advances.',
    },
    {
      id: 'field-lines',
      group: 'Signed fields',
      name: 'Field lines',
      tryThis: 'Press E and move a wire to bend the field lines.',
      description:
        'Two opposite wires and a magnetic dipole; the contours are their magnetic field lines (exact flux functions).',
    },
    {
      id: 'flow-garden',
      group: 'Sources & motion',
      name: 'Flow garden',
      tryThis: 'Press Space to pause, then press E and drag a shape.',
      description: 'Seven different soft shapes drift through an evolving noise flow.',
    },
    {
      id: 'dipole',
      group: 'Signed fields',
      name: 'Dipole',
      tryThis: 'Press P and click near each pole to probe the field value.',
      description:
        'Equal positive and negative Gaussian fields form a signed dipole with a zero contour and gradient arrows.',
    },
    {
      id: 'contour-lab',
      group: 'Cell study',
      name: 'Contour lab',
      tryThis: 'Press I and click a cell to see its corner classes and saddle choice.',
      description:
        'A 16 by 16 cell field exposes sample values, corner classes and saddle choices in Inspect.',
    },
    {
      id: 'moving-dipole',
      group: 'Signed fields',
      name: 'Moving dipole',
      tryThis: 'Press Space to pause at a moment, then press I to inspect the zero contour.',
      description:
        'Unequal positive and negative Gaussian fields follow different ellipses, bending and sweeping the zero contour.',
    },
    {
      id: 'quadrupole',
      group: 'Signed fields',
      name: 'Quadrupole',
      tryThis: 'Press P and probe the lobes to see the signs alternate.',
      description:
        'Four alternating charges flow from a square arrangement, reshaping signed lobes and zero-contour saddles.',
    },
    {
      id: 'charge-dance',
      group: 'Signed fields',
      name: 'Charge dance',
      tryThis: 'Press B to fast-forward and watch the zero contours reconnect.',
      description:
        'Three positive and three negative charges follow opposing ellipses with different phases and speeds, reconnecting the zero contours.',
    },
    {
      id: 'standing-waves',
      group: 'Waves',
      name: 'Standing waves',
      tryThis: 'Press P and probe a node, then an antinode, to see the difference.',
      description:
        'Counter-propagating plane waves form stationary nodes and oscillating bands, with fitted colors and level contours.',
    },
    {
      id: 'crossing-waves',
      group: 'Waves',
      name: 'Crossing waves',
      tryThis: 'Change Speed on the strip to slow the crossing waves.',
      description: 'Horizontal and vertical waves cross in a phase-colored interference grid.',
    },
    {
      id: 'ripple-interference',
      group: 'Waves',
      name: 'Ripple interference',
      tryThis: 'Press E and move an emitter to shift the interference fronts.',
      description:
        'Three stationary radial emitters create overlapping ripple fronts and phase-interference patterns.',
    },
    {
      id: 'solar-system',
      group: 'Illustrations',
      name: 'Solar system',
      tryThis: 'Press B to fast-forward and watch the planets orbit.',
      description:
        'The Sun and eight named planets follow compressed illustrative orbits. Sizes, distances and periods are not to scale; this is not a physical simulation.',
    },
    {
      id: 'charge-merging',
      group: 'Signed fields',
      name: 'Charge merging',
      tryThis: 'Press B to fast-forward and watch opposite charges merge.',
      description:
        'Charges released at rest under Coulomb: like charges push apart, opposite ones pull together and merge, their charges adding by sign, until the leftover positive charges push apart.',
    },
    {
      id: 'falling-wells',
      group: 'Gravity',
      name: 'Falling wells',
      tryThis: 'Press B to fast-forward and watch the wells bounce into a cluster.',
      description:
        'Five mass wells released at rest fall together under Gravity and bounce off each other into a jostling cluster; falling ribbons trace the pull.',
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
    shading: 'solid',
    palette: 'viridis',
    colorRange: 'threshold',
    levelCount: 8,
    arrowDensity: 3,
    colorBoost: 0,
    coloredLevels: true,
    relief: false,
    bloom: false,
    particles: false,
    mixMode: 'weighted',
    running: true,
    inspect: false,
    ambiguity: 'center',
    overlays: { contour: true, grid: false, points: false, values: false, markers: true, orbitPaths: false },
    levels: false,
    gradient: false,
    description: preset.description,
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
      code: native.expression,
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
    scene.shading = 'heatmap';
    scene.palette = 'berlin';
    scene.colorRange = 'field';
    scene.levels = true;
    scene.gradient = true;
    scene.overlays.markers = false;
  }
  if (['whirlpool', 'walls', 'nebula', 'field-lines'].includes(id)) {
    scene.n = 128;
    scene.threshold = 0;
    scene.autoRule = 'zero';
    scene.bounds = { min: -1, max: 1.2 };
    scene.motion = 'still';
    scene.shading = 'heatmap';
    scene.palette = 'berlin';
    scene.colorRange = 'field';
    scene.levels = true;
  }
  if (['standing-waves', 'crossing-waves', 'ripple-interference'].includes(id)) {
    scene.n = 128;
    scene.threshold = 1;
    scene.bounds = { min: 0, max: 2 };
    scene.autoRule = 'relative';
    scene.motion = 'still';
    scene.shading = 'phase';
    scene.colorRange = 'field';
    scene.overlays.markers = false;
  }
  switch (id) {
    case 'droplets':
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
      scene.shading = 'heatmap';
      scene.palette = 'inferno';
      scene.colorRange = 'field';
      scene.overlays.markers = false;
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
      scene.shading = 'heatmap';
      scene.colorRange = 'field';
      scene.levels = true;
      scene.mixMode = 'weighted';
      scene.gradient = true;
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
      scene.shading = 'heatmap';
      scene.colorRange = 'field';
      scene.levels = true;
      scene.gradient = true;
      scene.running = false;
      scene.autoRule = 'relative';
      add('Ring', 'ring', 0.5, 0.5, 0.28);
      break;
    case 'noise':
      scene.bounds = { min: 0, max: 1 };
      scene.threshold = 0.5;
      scene.motion = 'still';
      scene.shading = 'heatmap';
      scene.colorRange = 'field';
      scene.overlays.markers = false;
      add('Evolving noise', 'noise', 0.5, 0.5, 0.18);
      break;
    case 'terrain':
      scene.n = 128;
      scene.bounds = { min: 0, max: 1 };
      scene.threshold = 0.5;
      scene.motion = 'still';
      scene.shading = 'heatmap';
      scene.palette = 'batlow';
      scene.colorRange = 'field';
      scene.levels = true;
      scene.overlays.markers = false;
      add('Fractal terrain', 'fractal', 0.5, 0.5, 0.18);
      break;
    case 'signed-noise':
    case 'signed-terrain': {
      const terrain = id === 'signed-terrain';
      scene.n = terrain ? 128 : 64;
      scene.threshold = 0;
      scene.autoRule = 'zero';
      scene.bounds = { min: -0.5, max: 0.5 };
      scene.motion = 'still';
      scene.shading = 'heatmap';
      scene.palette = 'berlin';
      scene.colorRange = 'field';
      scene.levels = terrain;
      scene.overlays.markers = false;
      const source = add(
        terrain ? 'Signed fractal terrain' : 'Signed coherent noise',
        terrain ? 'fractal' : 'noise',
        0.5,
        0.5,
        0.18,
      );
      source.offset = -0.5;
      break;
    }
    case 'waves':
      scene.n = 128;
      scene.bounds = { min: 0, max: 2 };
      scene.threshold = 1;
      scene.motion = 'still';
      scene.shading = 'phase';
      scene.gradient = true;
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
      scene.shading = 'heatmap';
      scene.palette = 'berlin';
      scene.colorRange = 'field';
      scene.levels = true;
      scene.overlays.markers = false;
      add('Centered radial wave', 'radialWave', 0.5, 0.5, 0.22).offset = -0.5;
      add('Centered coherent noise', 'noise', 0.5, 0.5, 0.07, 2).offset = -0.5;
      break;
    }
    case 'holes':
      // The field minus a Max group of cutouts: the root subtracts, the group built below takes the Max.
      scene.method = 'subtract';
      scene.bounds = { min: -1, max: 2 };
      scene.motion = 'still';
      scene.shading = 'heatmap';
      scene.palette = 'berlin';
      scene.colorRange = 'field';
      scene.running = false;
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
      scene.shading = 'mix';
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
      scene.shading = 'mix';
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
        scene.particles = true;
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
        type('dipole', 'Dipole', 0.45, 0, 0.3, 1);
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
      scene.shading = 'mix';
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
      scene.shading = 'heatmap';
      scene.palette = 'berlin';
      scene.colorRange = 'field';
      scene.running = false;
      scene.levels = true;
      scene.gradient = true;
      scene.autoRule = 'zero';
      add('Positive pole', 'blob', 0.35, 0.5, 0.22).color = '#ef6655';
      add('Negative pole', 'blob', 0.65, 0.5, 0.22, -1).color = '#63b8ef';
      break;
    case 'contour-lab':
      scene.n = 17;
      scene.bounds = { min: 0, max: 2.6 };
      scene.motion = 'still';
      scene.shading = 'heatmap';
      scene.colorRange = 'field';
      scene.running = false;
      scene.inspect = true;
      scene.autoThreshold = false;
      scene.overlays = { ...scene.overlays, grid: true, points: true, values: true, markers: false };
      add('Upper blob', 'blob', 0.37, 0.37, 0.12);
      add('Lower blob', 'blob', 0.63, 0.63, 0.12);
      add('Saddle ring', 'ring', 0.5, 0.5, 0.27, 0.6);
      break;
    case 'moving-dipole': {
      scene.bounds = { min: -1, max: 1.2 };
      scene.motion = 'orbit';
      scene.levelCount = 6;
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
      scene.relief = true;
      scene.bloom = true;
      scene.particles = true;
      // The trails show the same slope, and arrows over them read as clutter.
      scene.gradient = false;
      scene.motion = 'orbit';
      scene.speed = 0.85;
      scene.levelCount = 10;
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
      scene.shading = 'heatmap';
      scene.levels = true;
      const radius = 0.2;
      add('Forward wave', 'wave', 0.5, 0.5, radius);
      // A quarter-cycle phase offset avoids a flat initial sum of opposite waves.
      add('Reverse wave', 'reverseWave', 0.5 + (Math.PI * radius) / 12, 0.5, radius);
      break;
    }
    case 'crossing-waves':
      scene.gradient = true;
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
    case 'solar-system': {
      scene.n = 128;
      scene.method = 'max';
      scene.threshold = 0.24;
      scene.bounds = { min: 0, max: 1.2 };
      scene.motion = 'orbit';
      scene.speed = 0.7;
      scene.shading = 'heatmap';
      scene.palette = 'inferno';
      scene.colorRange = 'field';
      scene.autoRule = 'relative';
      scene.autoFraction = 0.2;
      scene.overlays.markers = false;
      scene.overlays.orbitPaths = true;
      const sun = add('Sun', 'blob', 0.5, 0.5, 0.045, 1.2);
      sun.color = '#ffd54f';
      sun.orbit = { cx: 0.5, cy: 0.5, rx: 0, ry: 0, angle: 0, phase: 0, speed: 0 };
      const planets = [
        {
          name: 'Mercury',
          rx: 0.08,
          ratio: 0.82,
          radius: 0.014,
          strength: 0.6,
          angle: 0,
          phase: 0.2,
          speed: 1.25,
          color: '#b8afa5',
        },
        {
          name: 'Venus',
          rx: 0.125,
          ratio: 0.9,
          radius: 0.019,
          strength: 0.75,
          angle: 0.2,
          phase: 2.1,
          speed: 1,
          color: '#e6c080',
        },
        {
          name: 'Earth',
          rx: 0.17,
          ratio: 0.86,
          radius: 0.02,
          strength: 0.8,
          angle: -0.1,
          phase: 4.2,
          speed: 0.8,
          color: '#64b5f6',
        },
        {
          name: 'Mars',
          rx: 0.215,
          ratio: 0.92,
          radius: 0.017,
          strength: 0.65,
          angle: 0.4,
          phase: 1.2,
          speed: 0.65,
          color: '#ef7960',
        },
        {
          name: 'Jupiter',
          rx: 0.265,
          ratio: 0.88,
          radius: 0.03,
          strength: 1,
          angle: 0.15,
          phase: 3.3,
          speed: 0.5,
          color: '#e4ad7c',
        },
        {
          name: 'Saturn',
          rx: 0.315,
          ratio: 0.86,
          radius: 0.027,
          strength: 0.9,
          angle: -0.25,
          phase: 5.4,
          speed: 0.4,
          color: '#d9c68a',
        },
        {
          name: 'Uranus',
          rx: 0.365,
          ratio: 0.9,
          radius: 0.023,
          strength: 0.85,
          angle: 0.35,
          phase: 2.6,
          speed: 0.32,
          color: '#80deea',
        },
        {
          name: 'Neptune',
          rx: 0.415,
          ratio: 0.84,
          radius: 0.022,
          strength: 0.85,
          angle: -0.2,
          phase: 0.7,
          speed: 0.25,
          color: '#798fe8',
        },
      ];
      for (const planet of planets) {
        const orbit: OrbitPath = {
          cx: 0.5,
          cy: 0.5,
          rx: planet.rx,
          ry: planet.rx * planet.ratio,
          angle: planet.angle,
          phase: planet.phase,
          speed: planet.speed,
        };
        const position = orbitalPosition(orbit),
          source = add(planet.name, 'blob', position.x, position.y, planet.radius, planet.strength);
        source.color = planet.color;
        source.orbit = orbit;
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
        coulombStrength: 0.3,
        damping: 0.15,
      };
      scene.shading = 'heatmap';
      scene.palette = 'berlin';
      scene.colorRange = 'field';
      scene.levels = true;
      scene.overlays.markers = false;
      // Net charge +1.5: merges leave a few positive charges, which end up pushing each other apart.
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
        restitution: 0.5,
        damping: 0.1,
      };
      scene.shading = 'heatmap';
      scene.palette = 'inferno';
      scene.levels = true;
      scene.overlays.markers = false;
      // Fall ribbons at strength 1 feel the masses' own pull (fx-pj263), starting at rest.
      scene.particles = true;
      scene.ribbonFollow = 'fall';
      scene.ribbonStrength = 1;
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

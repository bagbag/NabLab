import { smoothMax, smoothMin, type Blend } from './fields/shape-field';
import type { SpatialObjectBase } from './model/spatial-document';

export type Formula = (x: number, y: number, t: number, softness?: number) => number;
export type PhaseEvaluator = Formula & { phase?: (x: number, y: number, t: number) => number };
export type OrbitPath = {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
  phase: number;
  speed: number;
};
export type WanderRegion = { cx: number; cy: number; inner: number; outer: number; rate: number };
export type FieldSource = {
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  strength: number;
  offset?: number;
  enabled?: boolean;
  rotation?: number;
  softness?: number;
  color?: string;
  orbit?: OrbitPath;
  wander?: WanderRegion;
  shape: string;
  code: string;
  evaluate: Formula;
} & Pick<SpatialObjectBase, 'motionKey'>;
export type MotionActor = Pick<
  FieldSource,
  'id' | 'motionKey' | 'name' | 'x' | 'y' | 'vx' | 'vy' | 'radius' | 'enabled' | 'orbit' | 'wander'
>;
export type CombineMethod =
  | 'sum'
  | 'mean'
  | 'max'
  | 'min'
  | 'product'
  | 'rss'
  | 'subtract'
  | 'strongest'
  | 'saturate'
  | 'union'
  | 'intersection'
  | 'cut';
/** Distance reductions with their own menu (fx-uvyuu): under positive inside, smooth max, smooth min and Cut. */
export const shapeCombineMethods = [
  'union',
  'intersection',
  'cut',
] as const satisfies readonly CombineMethod[];
export type MotionMode =
  | 'drift'
  | 'attract'
  | 'repel'
  | 'orbit'
  | 'cursor'
  | 'still'
  | 'gravity'
  | 'coulomb'
  | 'vortex'
  | 'flow'
  | 'wander'
  | 'turbulent';
/** Gravity and Coulomb move masses together in one pair loop; every other mode is a per-object controller. */
export const pairLawModes = ['gravity', 'coulomb'] as const;
export type PairLaw = (typeof pairLawModes)[number];
export function isPairLaw(mode: string): mode is PairLaw {
  return pairLawModes.includes(mode as PairLaw);
}
export const motionCollisions = ['off', 'bounce', 'merge'] as const;
export type MotionCollision = (typeof motionCollisions)[number];
/** What letting go of a dragged object does (fx-oi6xf); Orbit and Still always stop. */
export const motionReleases = ['stop', 'throw', 'slingshot'] as const;
export type MotionRelease = (typeof motionReleases)[number];
/** Motions that keep a starting velocity, so a selected object shows its velocity arrow (fx-b4e7k); flow,
 * turbulent and wander steer it away within moments, orbit and still have none. */
export const startingVelocityModes: readonly MotionMode[] = [
  'drift',
  'attract',
  'repel',
  'vortex',
  'cursor',
  'gravity',
  'coulomb',
];
export type MotionSettings = {
  cohesion: number;
  spacing: number;
  activity: number;
  swirl: number;
  vortexRadius: number;
  flowScale: number;
  flowChange: number;
  wanderSpeed: number;
  wanderTurning: number;
  wanderRadius: number;
  flowStrength: number;
  flowInertia: number;
  /** Gravity and Coulomb: velocity decay per second. */
  damping: number;
  /** Gravity and Coulomb: factor on the pair force; at 1 it is the signed mass well's drawn field (fx-8wnfv, fx-kkl65). */
  forceStrength: number;
  /** Coulomb: uniform out-of-plane field Bz (signed, `bzRange`); turn rate is q·Bz/m, clockwise for positive. */
  bz?: number;
  /** Coulomb inertial mass; absent means |strength|. */
  mass?: number;
  /** Gravity and Coulomb bounce: the share of approach speed kept along the contact normal. */
  restitution: number;
  /** Gravity and Coulomb: what touching cores do (fx-80s96). */
  collision: MotionCollision;
  release: MotionRelease;
};
export const defaultMotionSettings: MotionSettings = {
  cohesion: 1,
  spacing: 1,
  activity: 0.4,
  swirl: 1,
  vortexRadius: 0.26,
  flowScale: 3,
  flowChange: 1,
  wanderSpeed: 1,
  wanderTurning: 1,
  wanderRadius: 1,
  flowStrength: 1,
  flowInertia: 1,
  damping: 0,
  forceStrength: 1,
  restitution: 1,
  collision: 'off',
  release: 'throw',
};

/** Drift activity ranges from quarter pace upward, with the default playing at authored speed. */
export function driftPace(activity: number): number {
  return 0.25 + 0.75 * (activity / defaultMotionSettings.activity);
}
/** Damping that draws a Gravity swarm into a clump within a few seconds that keeps jostling, as Collapse did,
 * rather than settling into a stack: Holes use it. */
export const clumpDamping = 0.15;
/** A clumping Gravity member's softness: a blob draws without softness, so there it only sets the core, and 1 makes
 * the core the blob's size; pinpoint cores would slingshot the infall apart instead of clumping. Other kinds keep
 * theirs, since it shapes what they draw. */
export function clumpSoftness(formula: string, softness: number): number {
  return formula === 'blob' ? 1 : softness;
}
export const motionSettingBounds = [
  ['cohesion', 0.1, 3],
  ['spacing', 0.3, 2],
  ['activity', 0, 1],
  ['swirl', 0, 3],
  ['vortexRadius', 0.05, 0.45],
  ['flowScale', 0.5, 8],
  ['flowChange', 0, 3],
  ['wanderSpeed', 0, 3],
  ['wanderTurning', 0.25, 4],
  ['wanderRadius', 0.25, 1.5],
  ['flowStrength', 0, 3],
  ['flowInertia', 0, 3],
  ['damping', 0, 2],
  ['forceStrength', 0, 3],
  ['restitution', 0, 1],
] as const;
export const bzRange = { min: -3, max: 3 } as const;
/** Maximum rate that fits the 0.2 rad substep limit at the 1/3840 s cap. */
export const pairTurnRateLimit = 3840 * 0.2;
export function isMass(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value > 0);
}
export function minimumCoulombMass(strength: number, settings: MotionSettings): number {
  // Use the full supported Bz range so a later setting edit or a merge onto a differently configured survivor
  // cannot exceed the solver's turn-rate cap.
  return (Math.abs(strength) * settings.forceStrength * bzRange.max) / pairTurnRateLimit;
}
export function validateResolvedPairMotion(
  mode: MotionMode,
  settings: MotionSettings,
  strength: number,
): void {
  if (mode === 'gravity' && (settings.bz !== undefined || settings.mass !== undefined)) {
    throw new Error('Gravity motion cannot have Bz or an explicit mass');
  }
  if (mode === 'coulomb') {
    const mass = settings.mass ?? Math.abs(strength);
    if (mass < minimumCoulombMass(strength, settings)) {
      throw new Error('Coulomb mass is below the Bz turn-rate limit');
    }
  }
}
/** An absent Bz is 0, so only a present value is checked. */
export function isBz(value: unknown): boolean {
  return (
    value === undefined ||
    (Number.isFinite(value) && (value as number) >= bzRange.min && (value as number) <= bzRange.max)
  );
}
export function isMotionCollision(value: unknown): value is MotionCollision {
  return motionCollisions.includes(value as MotionCollision);
}
export function isMotionRelease(value: unknown): value is MotionRelease {
  return motionReleases.includes(value as MotionRelease);
}

export type NoiseFormula = Formula & {
  /** CPU twin of ni_gradient (omitted axis in bits 2+, signs in bits 0-1); the Flow reference fixture reads it. */
  gradient: (ix: number, iy: number, iz: number) => number;
};

// The factory itself is copyable: it is shown as the noise formula's expression, so it stays self-contained.
export function createNoiseEvaluator(octaves: number): NoiseFormula {
  const period = 4294967296;
  const fade = (v: number): number => v * v * v * (10 + v * (6 * v - 15));
  const gradient = (ix: number, iy: number, iz: number): number => {
    let hash = Math.imul(ix, 0x1f123bb5) ^ Math.imul(iy, 0x5f356495) ^ Math.imul(iz, 0x6c8e9cf5);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    hash = (hash ^ (hash >>> 16)) >>> 0;
    // Two signs and the omitted axis encode the twelve gradient directions without allocations.
    return ((hash % 3) << 2) | (hash & 3);
  };
  // Gradient component k (0 x, 1 y, 2 z) of a packed gradient; mirrors ni_gradient.
  const component = (packed: number, k: number): number => {
    const axis = packed >>> 2;
    if (axis === k) {
      return 0;
    }
    const first = packed & 1 ? -1 : 1,
      second = packed & 2 ? -1 : 1;
    // The omitted axis shifts the signs: axis 0 -> (0, a, b), axis 1 -> (a, 0, b), axis 2 -> (a, b, 0).
    return k === 0 || (k === 1 && axis === 0) ? first : second;
  };
  let normalization = 0;
  for (let octave = 0, amplitude = 1; octave < octaves; octave++, amplitude *= 0.5) {
    normalization += amplitude;
  }
  const evaluate = function coherentNoise(x: number, y: number, t: number): number {
    // Fixed rotation (0.6 rad about x, then 0.4 rad about y) of (x, y, 0.2 t) takes the time axis off every
    // lattice axis; otherwise a scene second slices through lattice points, where the noise is zero, and the
    // contrast dips 12% every 5 s. Twin of ni_noiseAxes.
    const z = t * 0.2;
    let px = (0.9210609940028851 * x + 0.219882135986551 * y + 0.3214008270064177 * z) % period,
      py = (0.8253356149096783 * y - 0.5646424733950354 * z) % period,
      pz = (-0.3894183423086505 * x + 0.5200701578014789 * y + 0.7601844418546907 * z) % period,
      sum = 0,
      amplitude = 1;
    for (let octave = 0; octave < octaves; octave++) {
      const ix = Math.floor(px),
        iy = Math.floor(py),
        iz = Math.floor(pz);
      const fx = px - ix,
        fy = py - iy,
        fz = pz - iz;
      const u = fade(fx),
        v = fade(fy),
        w = fade(fz);
      let noise = 0;
      for (let cy = 0; cy < 2; cy++) {
        for (let cx = 0; cx < 2; cx++) {
          const a = gradient(ix + cx, iy + cy, iz),
            b = gradient(ix + cx, iy + cy, iz + 1);
          const gx = component(a, 0) * (1 - w) + component(b, 0) * w,
            gy = component(a, 1) * (1 - w) + component(b, 1) * w;
          const gz = component(a, 2) * fz * (1 - w) + component(b, 2) * (fz - 1) * w;
          noise += (gx * (fx - cx) + gy * (fy - cy) + gz) * (cx ? u : 1 - u) * (cy ? v : 1 - v);
        }
      }
      sum += amplitude * noise;
      px *= 2;
      py *= 2;
      pz *= 2;
      amplitude *= 0.5;
    }
    return 0.5 + sum / (4 * normalization);
  } as NoiseFormula;
  evaluate.gradient = gradient;
  return evaluate;
}

/** Sway of a wall about its aimed angle, in radians at scene time t (ni_wall and the wall formula repeat it; keep all three in step). */
export const wallWobble = (t: number): number => 0.25 * Math.sin(0.2 * t);

export const sourceFormulas: {
  id: string;
  name: string;
  expression: string;
  evaluate: Formula;
  family: 'shapes' | 'noise' | 'waves';
  readonly outputBounds: Readonly<{ min: number; max: number }>;
  supportsSoftness?: boolean;
  supportsPhase?: boolean;
}[] = (
  [
    {
      id: 'blob',
      name: 'Gaussian blob',
      evaluate: (x, y) => Math.exp(-(x * x + y * y)),
    },
    {
      id: 'ellipse',
      name: 'Ellipse',
      evaluate: (x, y) => Math.exp(-(4 * x * x + y * y)),
    },
    {
      id: 'ring',
      name: 'Ring',
      evaluate: (x, y) => Math.exp(-8 * (Math.hypot(x, y) - 1) ** 2),
    },
    {
      id: 'square',
      name: 'Soft square',
      evaluate: (x, y) => Math.exp(-(x ** 4 + y ** 4)),
    },
    {
      id: 'diamond',
      name: 'Diamond',
      evaluate: (x, y) => Math.exp(-((Math.abs(x) + Math.abs(y)) ** 2)),
    },
    {
      id: 'ripple',
      name: 'Ripple',
      evaluate: (x, y) => {
        const envelope = Math.exp(-(x * x + y * y) / 2);
        return envelope === 0 ? 0 : (envelope * (1 + Math.cos(8 * Math.hypot(x, y)))) / 2;
      },
    },
    {
      id: 'cone',
      name: 'Cone',
      supportsSoftness: true,
      evaluate: (x, y, _t, softness = 0.12) => 1 / (1 + Math.exp((Math.hypot(x, y) - 0.5) / softness)),
    },
    {
      id: 'heart',
      name: 'Heart',
      supportsSoftness: true,
      evaluate: (x, y, _t, softness = 0.12) => {
        // Cube-rooting the implicit equation preserves its sign and zero set.
        // Radial normalization approximates distance; it is not Euclidean near the cusps.
        const scale = Math.max(1, Math.abs(x), Math.abs(y));
        const nx = x / scale,
          up = -y / scale,
          inverse = 1 / scale;
        const cusp = Math.cbrt(Math.abs(x)) ** 2 / scale;
        const residual = nx * nx + up * up - inverse * inverse - cusp * up;
        const distance = (residual / (Math.hypot(nx, up) + inverse)) * scale;
        return 1 / (1 + Math.exp(distance / softness));
      },
    },
    {
      id: 'bat',
      name: 'Bat silhouette',
      supportsSoftness: true,
      evaluate: function bat(x, y, _t, softness = 0.12) {
        // Cache on the named function so its toString() remains a standalone expression.
        const cache = bat as Formula & { edges?: number[][] };
        const edges = (cache.edges ??= [
          [0, -0.3],
          [0.16, -0.65],
          [0.24, -0.22],
          [0.45, -0.22],
          [0.75, -0.45],
          [1.1, -0.5],
          [1.5, -0.3],
          [1.2, 0],
          [1.03, -0.05],
          [0.96, 0.18],
          [0.75, 0.03],
          [0.62, 0.34],
          [0.4, 0.16],
          [0.2, 0.45],
          [0, 0.72],
          [-0.2, 0.45],
          [-0.4, 0.16],
          [-0.62, 0.34],
          [-0.75, 0.03],
          [-0.96, 0.18],
          [-1.03, -0.05],
          [-1.2, 0],
          [-1.5, -0.3],
          [-1.1, -0.5],
          [-0.75, -0.45],
          [-0.45, -0.22],
          [-0.24, -0.22],
          [-0.16, -0.65],
        ].map(([bx, by], i, outline) => {
          const [ax, ay] = outline[(i + outline.length - 1) % outline.length];
          const dx = bx - ax,
            dy = by - ay;
          return [ax, ay, bx, by, dx, dy, 1 / (dx * dx + dy * dy)];
        }));
        let inside = false,
          distanceSquared = Infinity;
        for (const [ax, ay, _bx, by, dx, dy, inverseLength] of edges) {
          const projection = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) * inverseLength));
          const px = x - ax - projection * dx,
            py = y - ay - projection * dy;
          distanceSquared = Math.min(distanceSquared, px * px + py * py);
          if (ay > y !== by > y && x < ax + ((y - ay) * dx) / dy) {
            inside = !inside;
          }
        }
        // At these magnitudes the bounded polygon is smaller than a floating-point ULP.
        const distance = distanceSquared === Infinity ? Math.hypot(x, y) : Math.sqrt(distanceSquared);
        return 1 / (1 + Math.exp((inside ? -distance : distance) / softness));
      },
    },
    {
      id: 'star',
      name: 'Five-point star',
      supportsSoftness: true,
      evaluate: (x, y, _t, softness = 0.12) => {
        const step = Math.PI / 5;
        const angle = (Math.atan2(y, x) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
        const sector = Math.floor(angle / step),
          local = angle - sector * step;
        const from = sector % 2 === 0 ? 1.2 : 0.5,
          to = sector % 2 === 0 ? 0.5 : 1.2;
        const boundary =
          (from * to * Math.sin(step)) / (to * Math.sin(step - local) + from * Math.sin(local));
        // Signed radial distance preserves the outline; it is not nearest-edge distance.
        return 1 / (1 + Math.exp((Math.hypot(x, y) - boundary) / softness));
      },
    },
    {
      id: 'flower',
      name: 'Six-petal flower',
      supportsSoftness: true,
      evaluate: (x, y, _t, softness = 0.12) => {
        const boundary = 0.95 + 0.25 * Math.cos(6 * Math.atan2(y, x));
        // Signed radial distance preserves the outline; it is not nearest-edge distance.
        return 1 / (1 + Math.exp((Math.hypot(x, y) - boundary) / softness));
      },
    },
    {
      id: 'noise',
      name: 'Coherent noise',
      evaluate: createNoiseEvaluator(1),
      expression: `(${createNoiseEvaluator.toString()})(1)`,
    },
    {
      id: 'fractal',
      name: 'Fractal noise',
      evaluate: createNoiseEvaluator(3),
      expression: `(${createNoiseEvaluator.toString()})(3)`,
    },
    {
      id: 'wave',
      name: 'Plane wave',
      supportsPhase: true,
      evaluate: function wave(x, y, t) {
        const phase = ((wave as PhaseEvaluator).phase ??= (x, y, t) => {
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new Error('Wave coordinates must be finite');
          }
          if (!Number.isFinite(t) || t < 0) {
            throw new Error('Simulation time t must be finite and nonnegative');
          }
          const radians = 6 * x - t;
          if (Number.isFinite(radians)) {
            return radians;
          }
          // Preserve a finite equivalent phase when the unwrapped angle overflows.
          const turn = 2 * Math.PI;
          return 6 * (x % (turn / 6)) - (t % turn);
        });
        return 0.5 + 0.5 * Math.sin(phase(x, y, t));
      },
    },
    {
      id: 'radialWave',
      name: 'Radial wave',
      supportsPhase: true,
      evaluate: function radialWave(x, y, t) {
        const phase = ((radialWave as PhaseEvaluator).phase ??= (x, y, t) => {
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new Error('Wave coordinates must be finite');
          }
          if (!Number.isFinite(t) || t < 0) {
            throw new Error('Simulation time t must be finite and nonnegative');
          }
          const radius = Math.hypot(x, y),
            radians = 6 * radius - t;
          if (Number.isFinite(radians)) {
            return radians;
          }
          const turn = 2 * Math.PI,
            period = turn / 6;
          if (Number.isFinite(radius)) {
            return 6 * (radius % period) - (t % turn);
          }
          // Scale before hypot when even the radius is outside the finite range.
          const scale = Math.max(Math.abs(x), Math.abs(y));
          const factor = Math.hypot(x / scale, y / scale);
          return 6 * ((scale % (period / factor)) * factor) - (t % turn);
        });
        return 0.5 + 0.5 * Math.sin(phase(x, y, t));
      },
    },
    {
      id: 'reverseWave',
      name: 'Reverse wave',
      supportsPhase: true,
      evaluate: function reverseWave(x, y, t) {
        const phase = ((reverseWave as PhaseEvaluator).phase ??= (x, y, t) => {
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new Error('Wave coordinates must be finite');
          }
          if (!Number.isFinite(t) || t < 0) {
            throw new Error('Simulation time t must be finite and nonnegative');
          }
          const radians = -6 * x - t;
          if (Number.isFinite(radians)) {
            return radians;
          }
          const turn = 2 * Math.PI;
          return -6 * (x % (turn / 6)) - (t % turn);
        });
        return 0.5 + 0.5 * Math.sin(phase(x, y, t));
      },
    },
    {
      id: 'verticalWave',
      name: 'Vertical wave',
      supportsPhase: true,
      evaluate: function verticalWave(x, y, t) {
        const phase = ((verticalWave as PhaseEvaluator).phase ??= (x, y, t) => {
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            throw new Error('Wave coordinates must be finite');
          }
          if (!Number.isFinite(t) || t < 0) {
            throw new Error('Simulation time t must be finite and nonnegative');
          }
          const radians = 6 * y - t;
          if (Number.isFinite(radians)) {
            return radians;
          }
          const turn = 2 * Math.PI;
          return 6 * (y % (turn / 6)) - (t % turn);
        });
        return 0.5 + 0.5 * Math.sin(phase(x, y, t));
      },
    },
    {
      id: 'sink',
      name: 'Sink',
      // Lorentzian: sharp core and a heavy tail, unlike the Gaussian blob.
      evaluate: (x, y) => 1 / (1 + (x * x + y * y) / 0.12),
    },
    {
      id: 'vortex',
      name: 'Vortex',
      // Signed spiral arms; the phase turns at one radian per second. Not a velocity field.
      outputBounds: { min: -0.3, max: 1 },
      evaluate: (x, y, t) => {
        const envelope = Math.exp(-(x * x + y * y));
        return envelope === 0
          ? 0
          : envelope *
              (0.35 +
                0.65 * Math.cos(3 * (x === 0 && y === 0 ? 0 : Math.atan2(y, x)) + 6 * Math.hypot(x, y) - t));
      },
    },
    {
      id: 'wall',
      name: 'Wall',
      // Capsule around a segment of half-length 2.2 and width 0.35; the source rotation aims it and the
      // segment sways about that by wallWobble(t). Inlined because the code string must stand alone.
      evaluate: (x, y, t) => {
        const angle = 0.25 * Math.sin(0.2 * t),
          c = Math.cos(angle),
          s = Math.sin(angle),
          along = Math.max(-2.2, Math.min(2.2, x * c + y * s));
        return Math.exp(-((x - along * c) ** 2 + (y - along * s) ** 2) / 0.1225);
      },
    },
    {
      id: 'noiseBlob',
      name: 'Noise blob',
      // The noise also slides across the blob at (0.3, 0.17) lattice cells per second.
      evaluate: ((noise) => (x: number, y: number, t: number) => {
        const envelope = Math.exp(-(x * x + y * y));
        return envelope === 0 ? 0 : envelope * (0.2 + 0.8 * noise(3 * x + 0.3 * t, 3 * y + 0.17 * t, t));
      })(createNoiseEvaluator(2)),
      expression: `((noise) => (x, y, t) => { const envelope = Math.exp(-(x * x + y * y)); return envelope === 0 ? 0 : envelope * (0.2 + 0.8 * noise(3 * x + 0.3 * t, 3 * y + 0.17 * t, t)); })((${createNoiseEvaluator.toString()})(2))`,
    },
    {
      id: 'wire',
      name: 'Wire',
      // Flux function of a straight wire out of the plane, A = -ln(r) up to scale and offset, softened as
      // r² + ε² with ε² = 0.12 (the sink's) so the centre stays finite; A(0) = 1. The tail is logarithmic,
      // so there is no lower bound. Contours are the field lines (circles); several wires sum.
      outputBounds: { min: -Infinity, max: 1 },
      evaluate: (x, y) => 1 + Math.log(Math.sqrt(0.12)) - Math.log(Math.hypot(Math.sqrt(0.12), x, y)),
    },
    {
      id: 'dipole',
      name: 'Magnetic dipole',
      // Flux function of a 2D dipole, A = (m × r)/(r² + ε²) with m along the source's local +x (the source
      // rotation aims it), ε² = 0.12 and scaled by 2ε so the extremes are ±1 at (0, ±ε). Contours are the
      // field lines; several dipoles sum.
      outputBounds: { min: -1, max: 1 },
      evaluate: (x, y) => (2 * Math.sqrt(0.12) * y) / (x * x + y * y + 0.12),
    },
    {
      id: 'well',
      name: 'Mass well',
      // Newtonian potential of a unit mass times the gravity constant 0.02 (gravityConstant), softened by the
      // Gadget-2 cubic spline with support = softness and exactly -0.02/r beyond it (fx-9cfd8). Coordinates are
      // in source sizes, so the plan scales the value by 1/size (influenceSizeGain) to a potential per world
      // distance that Gravity's pull matches (pairAcceleration). Inlined because the code string must stand alone.
      supportsSoftness: true,
      outputBounds: { min: -Infinity, max: 0 },
      evaluate: (x, y, _t, softness = 0.12) => {
        const u = Math.hypot(x, y) / softness;
        const w =
          u >= 1
            ? -1 / u
            : u < 0.5
              ? (16 / 3) * u * u - (48 / 5) * u ** 4 + (32 / 5) * u ** 5 - 14 / 5
              : 1 / (15 * u) +
                (32 / 3) * u * u -
                16 * u ** 3 +
                (48 / 5) * u ** 4 -
                (32 / 15) * u ** 5 -
                16 / 5;
        return (0.02 * w) / softness;
      },
    },
  ] satisfies {
    id: string;
    name: string;
    evaluate: Formula;
    expression?: string;
    outputBounds?: Readonly<{ min: number; max: number }>;
    supportsSoftness?: boolean;
    supportsPhase?: boolean;
  }[]
).map((shape) => ({
  ...shape,
  family:
    shape.id === 'noise' || shape.id === 'fractal'
      ? 'noise'
      : 'supportsPhase' in shape && shape.supportsPhase
        ? 'waves'
        : 'shapes',
  outputBounds: Object.freeze({
    min: ('outputBounds' in shape ? shape.outputBounds?.min : undefined) ?? 0,
    max: ('outputBounds' in shape ? shape.outputBounds?.max : undefined) ?? 1,
  }),
  expression: ('expression' in shape ? shape.expression : undefined) ?? shape.evaluate.toString(),
}));

export const phaseEvaluators = new Map<string, PhaseEvaluator>();
for (const preset of sourceFormulas) {
  if (preset.supportsPhase) {
    phaseEvaluators.set(preset.id, preset.evaluate);
  }
}

// Coordinates are already local; strength and display metadata do not alter wave phase.
export function sourcePhaseAt(source: FieldSource, localX: number, localY: number, t: number): number | null {
  const evaluate = phaseEvaluators.get(source.shape);
  if (!evaluate || source.evaluate !== evaluate) {
    return null;
  }
  if (!evaluate.phase) {
    evaluate(0, 0, 0);
  }
  return evaluate.phase!(localX, localY, t);
}

// Trusted JavaScript only. The caller must compile AND invoke inside its timed worker.
export function compileJavaScript(code: string): Formula {
  if (typeof code !== 'string' || code.trim() === '') {
    throw new Error('Custom JavaScript must be a function expression');
  }
  let evaluate: unknown;
  try {
    evaluate = new Function(`"use strict"; return (\n${code}\n);`)();
  } catch (error) {
    throw new Error(
      `Cannot compile custom JavaScript: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (typeof evaluate !== 'function') {
    throw new Error('Custom JavaScript must return a function of (x, y, t, softness)');
  }
  const formula = evaluate as Formula;
  return (x: number, y: number, t: number, softness = 0.12): number => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error('Custom JavaScript coordinates must be finite');
    }
    if (!Number.isFinite(t) || t < 0) {
      throw new Error('Simulation time t must be finite and nonnegative');
    }
    if (!Number.isFinite(softness) || softness <= 0) {
      throw new Error('Softness must be finite and positive');
    }
    const value = formula(x, y, t, softness);
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error('Custom JavaScript must return a finite number');
    }
    return value;
  };
}

/** The parameters a method takes: `blend` on the shape methods and Max/Min, `level` on `saturate`. */
export type CombineSettings = Readonly<{ blend?: Blend; level?: number }>;

/**
 * Shape methods and a blended Max/Min fold left in child order, since the smooth kernel is not associative.
 * Max and Min without a blend are hard; `saturate` is k·tanh(Σ/k) with k = `level`.
 */
export function createCombiner(
  method: CombineMethod,
  { blend, level = 1 }: CombineSettings = {},
): (values: number[]) => number {
  const shapeBlend: Blend = blend ?? { width: 0, profile: 'cubic' };
  let initial: number;
  let reduce: (result: number, value: number, count: number) => number;
  switch (method) {
    case 'union':
    case 'intersection':
    case 'cut': {
      const fold = (values: readonly number[], join: (a: number, b: number, blend: Blend) => number) =>
        values.reduce((result, value) => join(result, value, shapeBlend));
      return (values) => {
        if (values.length === 0) {
          return 0;
        }
        if (!values.every(Number.isFinite)) {
          throw new Error('Combined inputs must be finite');
        }
        if (method === 'union') {
          return fold(values, smoothMax);
        }
        if (method === 'intersection') {
          return fold(values, smoothMin);
        }
        // The later children cut from the first: inside the first and outside every other.
        return values.length === 1
          ? values[0]
          : smoothMin(values[0], -fold(values.slice(1), smoothMax), shapeBlend);
      };
    }
    case 'sum':
      initial = 0;
      reduce = (a, b) => a + b;
      break;
    case 'subtract':
      return (values) => {
        if (values.length === 0) {
          return 0;
        }
        const first = values[0];
        if (!Number.isFinite(first)) {
          throw new Error('Combined inputs must be finite');
        }
        // First minus the accumulated remainder, rather than a left-associative subtraction chain.
        let rest = 0;
        for (let i = 1; i < values.length; i++) {
          if (!Number.isFinite(values[i])) {
            throw new Error('Combined inputs must be finite');
          }
          rest += values[i];
          if (!Number.isFinite(rest)) {
            throw new Error('Combined result is not finite');
          }
        }
        const result = first - rest;
        if (!Number.isFinite(result)) {
          throw new Error('Combined result is not finite');
        }
        return result;
      };

    case 'mean':
      initial = 0;
      reduce = (a, b, count) => a + b / count;
      break;
    case 'max':
      initial = -Infinity;
      reduce = blend ? (a, b) => smoothMax(a, b, blend) : (a, b) => Math.max(a, b);
      break;
    case 'min':
      initial = Infinity;
      reduce = blend ? (a, b) => smoothMin(a, b, blend) : (a, b) => Math.min(a, b);
      break;
    case 'strongest':
      // The largest magnitude with its sign; a tie keeps the earlier child.
      initial = 0;
      reduce = (a, b) => (Math.abs(b) > Math.abs(a) ? b : a);
      break;
    case 'saturate': {
      if (!(level > 0) || !Number.isFinite(level)) {
        throw new Error('Saturating sum requires a finite level above 0');
      }
      const add = createCombiner('sum');
      return (values) => level * Math.tanh(add(values) / level);
    }
    case 'product':
      initial = 1;
      reduce = (a, b) => a * b;
      break;
    case 'rss':
      initial = 0;
      reduce = (a, b) => Math.hypot(a, b);
      break;
    default:
      throw new Error(`Unknown combine method '${method}'`);
  }
  return (values) => {
    if (values.length === 0) {
      return 0;
    }
    let result = initial;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (!Number.isFinite(value)) {
        throw new Error('Combined inputs must be finite');
      }
      result = reduce(result, value, values.length);
      if (!Number.isFinite(result)) {
        throw new Error('Combined result is not finite');
      }
    }
    return result;
  };
}

export function createSources(): FieldSource[] {
  const blob = sourceFormulas.find((formula) => formula.id === 'blob')!;
  const colors = ['#ef6a8a', '#5ab7f4', '#f7c65c'];
  return [
    { id: 'source-1', name: 'Source 1', x: 0.3, y: 0.35, vx: 0.09, vy: 0.04 },
    { id: 'source-2', name: 'Source 2', x: 0.7, y: 0.4, vx: -0.06, vy: 0.08 },
    { id: 'source-3', name: 'Source 3', x: 0.5, y: 0.7, vx: 0.05, vy: -0.09 },
  ].map((source, index) => ({
    ...source,
    color: colors[index],
    radius: 0.15,
    strength: 1,
    softness: 0.12,
    shape: blob.id,
    code: blob.expression,
    evaluate: blob.evaluate,
  }));
}

export function isSourceEnabled(source: Pick<FieldSource, 'enabled'>): boolean {
  return source.enabled !== false;
}

// Call after evaluating the function: zero strength never suppresses evaluator errors or side effects.
export function scaleSourceValue(source: Pick<FieldSource, 'strength' | 'offset'>, value: number): number {
  if (!Number.isFinite(source.strength)) {
    throw new Error('Source strength must be finite');
  }
  const offset = source.offset === undefined ? 0 : source.offset;
  if (!Number.isFinite(offset)) {
    throw new Error('Source offset must be finite');
  }
  if (!Number.isFinite(value)) {
    throw new Error('Contribution must be finite');
  }
  const contribution = source.strength === 0 ? 0 : source.strength * (value + offset);
  if (!Number.isFinite(contribution)) {
    throw new Error('Contribution must be finite');
  }
  return contribution;
}

export type PreparedLeafKernel = {
  sample: (column: number, row: number) => number;
  readonly gaussianAxes?: { x: readonly number[]; y: readonly number[] };
};

export function validateLeafSource(source: FieldSource): void {
  const identity = `Source '${source.id}' (${source.name})`;
  if (
    ![source.x, source.y, source.radius, source.strength].every(Number.isFinite) ||
    source.radius <= 0 ||
    typeof source.evaluate !== 'function'
  ) {
    throw new Error(`${identity} requires finite coordinates, strength, a positive radius and an evaluator`);
  }
  if (source.rotation !== undefined && !Number.isFinite(source.rotation)) {
    throw new Error(`${identity} requires a finite rotation`);
  }
  if (source.offset !== undefined && !Number.isFinite(source.offset)) {
    throw new Error(`${identity} requires a finite offset`);
  }
  if (source.softness !== undefined && (!Number.isFinite(source.softness) || source.softness <= 0)) {
    throw new Error(`${identity} requires finite positive softness`);
  }
}
export function leafCoordinatesInto(
  source: FieldSource,
  x: number,
  y: number,
  out: { x: number; y: number },
): void {
  const dx = x - source.x,
    dy = y - source.y,
    rotation = source.rotation ?? 0;
  if (rotation === 0) {
    out.x = dx / source.radius;
    out.y = dy / source.radius;
    return;
  }
  const c = Math.cos(rotation),
    s = Math.sin(rotation);
  out.x = (dx * c + dy * s) / source.radius;
  out.y = (-dx * s + dy * c) / source.radius;
}
export function prepareLeafKernel(source: FieldSource, n: number, t = 0): PreparedLeafKernel {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new Error('Grid size n must be an integer of at least 2');
  }
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  validateLeafSource(source);
  const blob = sourceFormulas.find((p) => p.id === 'blob')!.evaluate;
  const cx = source.x,
    cy = source.y,
    radius = source.radius,
    evaluate = source.evaluate;
  let axes: { x: number[]; y: number[] } | null = null;
  if ((source.rotation ?? 0) === 0) {
    if (evaluate === blob) {
      // oxlint-disable-next-line unicorn/no-new-array -- filled by the loop below.
      const x = new Array<number>(n),
        // oxlint-disable-next-line unicorn/no-new-array -- filled by the loop below.
        y = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        const lx = (i / (n - 1) - cx) / radius,
          ly = (i / (n - 1) - cy) / radius;
        x[i] = Math.exp(-lx * lx);
        y[i] = Math.exp(-ly * ly);
      }
      axes = { x, y };
    }
  }
  const scaling: Pick<FieldSource, 'strength' | 'offset'> = { strength: 0, offset: 0 },
    local = { x: 0, y: 0 };
  const contextual = (error: unknown, column: number, row: number): never => {
    throw new Error(
      `Source '${source.id}' (${source.name}) at sample [${column}, ${row}]: ${error instanceof Error ? error.message : String(error)}`,
    );
  };
  const direct = (column: number, row: number): number => {
    leafCoordinatesInto(source, column / (n - 1), row / (n - 1), local);
    return source.evaluate(local.x, local.y, t, source.softness ?? 0.12);
  };
  return {
    gaussianAxes: axes ?? undefined,
    sample(column, row) {
      // As the GPU plan scales it (field-plan.ts): the mass well's value per world distance, its offset unchanged.
      const sizeGain = influenceSizeGain(source.shape, source.radius);
      scaling.strength = source.strength * sizeGain;
      scaling.offset = source.offset === undefined ? undefined : source.offset / sizeGain;
      if (
        axes &&
        (source.evaluate !== evaluate ||
          source.x !== cx ||
          source.y !== cy ||
          source.radius !== radius ||
          (source.rotation ?? 0) !== 0)
      ) {
        axes = null;
      }
      try {
        const raw = axes ? axes.x[column] * axes.y[row] : direct(column, row);
        return scaleSourceValue(scaling, raw);
      } catch (error) {
        return contextual(error, column, row);
      }
    },
  };
}

// n counts samples per axis (endpoints included), field[y][x]; t is simulation seconds.
export function sampleLivingField(
  sources: FieldSource[],
  n: number,
  method: CombineMethod,
  t = 0,
): number[][] {
  if (!Number.isSafeInteger(n) || n < 2) {
    throw new Error('Grid size n must be an integer of at least 2');
  }
  if (!Number.isFinite(t) || t < 0) {
    throw new Error('Simulation time t must be finite and nonnegative');
  }
  const combine = createCombiner(method);
  const offset = method === 'subtract' && sources.length > 0 && !isSourceEnabled(sources[0]) ? 1 : 0;
  sources = sources.filter(isSourceEnabled);
  const kernels = sources.map((source) => prepareLeafKernel(source, n, t));
  // A wholly native, plain-data Gaussian job has no evaluator side effects. Batch its prepared axes
  // without per-leaf closure dispatch; mixed/custom jobs retain live geometry guards in sample().
  const gaussian =
    kernels.every((kernel) => kernel.gaussianAxes !== undefined) &&
    sources.every((source) =>
      ['x', 'y', 'radius', 'strength', 'offset', 'rotation', 'evaluate'].every((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(source, key);
        return descriptor ? 'value' in descriptor : !(key in source);
      }),
    )
      ? kernels.map((kernel) => kernel.gaussianAxes!)
      : null;
  // oxlint-disable-next-line unicorn/no-new-array -- reused per sample on the hot path; every read follows its write.
  const contributions = new Array<number>(sources.length + offset);
  if (offset) {
    contributions[0] = 0;
  }
  // oxlint-disable-next-line unicorn/no-new-array -- filled row by row below.
  const field = new Array<number[]>(n);
  for (let row = 0; row < n; row++) {
    // oxlint-disable-next-line unicorn/no-new-array -- hot sampling path; filled column by column below.
    const output = (field[row] = new Array<number>(n));
    for (let column = 0; column < n; column++) {
      if (gaussian) {
        for (let i = 0; i < kernels.length; i++) {
          try {
            const raw = gaussian[i].x[column] * gaussian[i].y[row],
              source = sources[i];
            contributions[i + offset] = scaleSourceValue(source, raw);
          } catch (error) {
            throw new Error(
              `Source '${sources[i].id}' (${sources[i].name}) at sample [${column}, ${row}]: ${error instanceof Error ? error.message : String(error)}`,
              { cause: error },
            );
          }
        }
      } else {
        for (let i = 0; i < kernels.length; i++) {
          contributions[i + offset] = kernels[i].sample(column, row);
        }
      }
      try {
        output[column] = combine(contributions);
      } catch (error) {
        throw new Error(
          `Combined sample [${column}, ${row}] from sources [${sources.map((source) => source.id).join(', ')}]: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }
  }
  return field;
}

export function orbitalPosition(path: OrbitPath): { x: number; y: number } {
  if (
    !path ||
    ![path.cx, path.cy, path.rx, path.ry, path.angle, path.phase, path.speed].every(Number.isFinite) ||
    path.rx < 0 ||
    path.ry < 0
  ) {
    throw new Error(
      'Orbit path requires finite center, radii, angle, phase and speed, with nonnegative radii',
    );
  }
  const cosine = Math.cos(path.angle),
    sine = Math.sin(path.angle);
  // A circle's exact radius avoids rejecting tangent circles through sin/cos roundoff.
  const extentX = path.rx === path.ry ? path.rx : Math.hypot(path.rx * cosine, path.ry * sine);
  const extentY = path.rx === path.ry ? path.ry : Math.hypot(path.rx * sine, path.ry * cosine);
  if (path.cx - extentX < 0 || path.cx + extentX > 1 || path.cy - extentY < 0 || path.cy + extentY > 1) {
    throw new Error('Entire orbit ellipse must fit within [0, 1]');
  }
  const x = path.rx * Math.cos(path.phase),
    y = path.ry * Math.sin(path.phase);
  // The validated envelope fits; clamp only floating-point rounding at an exact boundary.
  return {
    x: Math.max(0, Math.min(1, path.cx + x * cosine - y * sine)),
    y: Math.max(0, Math.min(1, path.cy + x * sine + y * cosine)),
  };
}

export function validateWanderRegion(region: WanderRegion): void {
  if (
    !region ||
    ![region.cx, region.cy, region.inner, region.outer, region.rate].every(Number.isFinite) ||
    region.inner < 0 ||
    region.outer <= region.inner ||
    region.rate < 0
  ) {
    throw new Error('Wander region requires finite values, 0 <= inner < outer, and a nonnegative rate');
  }
  if (
    region.cx - region.outer < 0 ||
    region.cx + region.outer > 1 ||
    region.cy - region.outer < 0 ||
    region.cy + region.outer > 1
  ) {
    throw new Error('Entire wander region must fit within [0, 1]');
  }
}

// Preserve finite equivalent periodic time if a user-controlled clock multiplier overflows.
export function scaledMotionTime(time: number, scale: number, period: number): number {
  const result = time * scale;
  return Number.isFinite(result) ? result : (time % (period / scale)) * scale;
}

export function advanceSourceActors<T extends MotionActor>(
  sources: T[],
  dt: number,
  motion: MotionMode,
  target?: { x: number; y: number },
  time = 0,
  settings: MotionSettings = defaultMotionSettings,
  targets?: ReadonlySet<T>,
): void {
  if (!Number.isFinite(dt) || dt < 0) {
    throw new Error('Time dt must be finite and nonnegative');
  }
  if (!Number.isFinite(time) || time < 0) {
    throw new Error('Simulation time must be finite and nonnegative');
  }
  if (!settings || typeof settings !== 'object') {
    throw new Error('Motion settings must be a complete configuration');
  }
  for (const [key, min, max] of motionSettingBounds) {
    if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) {
      throw new Error(`Motion setting '${key}' must be finite in [${min}, ${max}]`);
    }
  }
  if (!isBz(settings.bz)) {
    throw new Error(`Motion setting 'bz' must be finite in [${bzRange.min}, ${bzRange.max}]`);
  }
  if (
    target !== undefined &&
    (!target ||
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      target.x < 0 ||
      target.x > 1 ||
      target.y < 0 ||
      target.y > 1)
  ) {
    throw new Error('Motion target must have finite coordinates in [0, 1]');
  }
  if (dt === 0) {
    return;
  }
  if (
    ![
      'drift',
      'attract',
      'repel',
      'orbit',
      'cursor',
      'still',
      'vortex',
      'flow',
      'wander',
      'turbulent',
    ].includes(motion)
  ) {
    throw new Error(
      isPairLaw(motion)
        ? `Motion '${motion}' steps all its masses together in advancePairBodies`
        : `Unknown motion mode '${motion}'`,
    );
  }
  const steps = Math.ceil(dt / (1 / 30));
  // Reject unbounded catch-up work rather than silently dropping elapsed time.
  if (steps > 100000) {
    throw new Error('Time dt exceeds the 100000-substep simulation limit');
  }
  const low = 0.02,
    high = 0.98,
    speedLimit = 0.3;
  sources = sources.filter(isSourceEnabled);
  const selected = sources.map((source) => targets === undefined || targets.has(source));
  const states = sources.map((source, index) => {
    if (
      ![source.x, source.y, source.vx, source.vy].every(Number.isFinite) ||
      (selected[index] && (source.x < 0 || source.x > 1 || source.y < 0 || source.y > 1))
    ) {
      throw new Error(
        `Source '${source.id}' (${source.name}) requires finite motion state and coordinates in [0, 1]`,
      );
    }
    if (motion === 'attract' && (!Number.isFinite(source.radius) || source.radius <= 0)) {
      throw new Error(
        `Source '${source.id}' (${source.name}) requires a finite positive radius for cluster motion`,
      );
    }
    return {
      x:
        !selected[index] || motion === 'orbit' || motion === 'wander'
          ? source.x
          : Math.max(low, Math.min(high, source.x)),
      y:
        !selected[index] || motion === 'orbit' || motion === 'wander'
          ? source.y
          : Math.max(low, Math.min(high, source.y)),
      vx: source.vx,
      vy: source.vy,
    };
  });
  if (motion === 'wander') {
    const fallback: WanderRegion = { cx: 0.5, cy: 0.5, inner: 0, outer: 0.4, rate: 1 };
    const data = sources.map((source, index) => {
      const original = !selected[index] || source.wander === undefined ? fallback : source.wander;
      try {
        validateWanderRegion(original);
      } catch (error) {
        throw new Error(
          `Source '${source.id}' (${source.name}): ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      const available = Math.min(original.cx, 1 - original.cx, original.cy, 1 - original.cy);
      const outer = Math.max(Number.MIN_VALUE, Math.min(original.outer * settings.wanderRadius, available));
      const innerLimit = Math.max(0, outer - Math.max(Number.MIN_VALUE, outer * Number.EPSILON));
      const inner =
        outer === original.outer
          ? original.inner
          : Math.min(original.inner * (outer / original.outer), innerLimit);
      const region = { ...original, inner, outer };
      let hash = 2166136261;
      const key = source.motionKey ?? String(source.id || index);
      for (let i = 0; i < key.length; i++) {
        hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
      }
      // Avalanche neighboring IDs before deriving headings and noise offsets.
      hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
      hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
      hash = (hash ^ (hash >>> 16)) >>> 0;
      return {
        region: { ...region },
        phase: (hash / 0x100000000) * 2 * Math.PI,
        offsetX: ((hash & 0xffff) / 65536) * 13.7 + 0.137,
        offsetY: ((hash >>> 16) / 65536) * 11.9 + 0.731,
        speed: Math.min(speedLimit, region.outer * region.rate * 0.5 * settings.wanderSpeed),
      };
    });
    const limit = (state: (typeof states)[number], speed: number): void => {
      if (speed === 0) {
        state.vx = 0;
        state.vy = 0;
        return;
      }
      const scale = Math.max(Math.abs(state.vx), Math.abs(state.vy));
      if (scale === 0) {
        return;
      }
      const norm = Math.hypot(state.vx / scale, state.vy / scale);
      if (scale > speed / norm) {
        state.vx = (state.vx / scale) * (speed / norm);
        state.vy = (state.vy / scale) * (speed / norm);
      }
    };
    // An object already outside the outer edge is not projected onto it: it returns under the restoring term
    // alone (fx-y49gg), so a motion edit that leaves it outside never moves it more than a step's velocity.
    const constrain = (
      state: (typeof states)[number],
      item: (typeof data)[number],
      returning = false,
    ): void => {
      const region = item.region,
        dx = state.x - region.cx,
        dy = state.y - region.cy,
        radius = Math.hypot(dx, dy);
      if (radius >= region.inner && radius <= region.outer) {
        return;
      }
      if (returning && radius > region.outer) {
        // The scene box still holds.
        state.x = Math.max(0, Math.min(1, state.x));
        state.y = Math.max(0, Math.min(1, state.y));
        return;
      }
      const ux = radius > 0 ? dx / radius : Math.cos(item.phase),
        uy = radius > 0 ? dy / radius : Math.sin(item.phase);
      const boundary = radius < region.inner ? region.inner : region.outer;
      state.x = Math.max(0, Math.min(1, region.cx + ux * boundary));
      state.y = Math.max(0, Math.min(1, region.cy + uy * boundary));
      const outward = state.vx * ux + state.vy * uy;
      if ((radius > region.outer && outward > 0) || (radius < region.inner && outward < 0)) {
        state.vx -= outward * ux;
        state.vy -= outward * uy;
      }
    };
    for (let i = 0; i < states.length; i++) {
      if (selected[i]) {
        limit(states[i], data[i].speed);
        constrain(states[i], data[i], true);
      }
    }
    const noise = sourceFormulas.find((preset) => preset.id === 'noise')!.evaluate;
    const step = dt / steps,
      steering = 1 - Math.exp(-4 * settings.wanderTurning * step);
    for (let tick = 0; tick < steps; tick++) {
      for (let i = 0; i < states.length; i++) {
        if (!selected[i]) {
          continue;
        }
        const state = states[i],
          item = data[i],
          region = item.region;
        if (item.speed === 0) {
          continue;
        }
        const currentTime = time + tick * step;
        const sampleTime = scaledMotionTime(currentTime, settings.wanderTurning, 0x100000000 / 0.2);
        const dx = state.x - region.cx,
          dy = state.y - region.cy,
          radius = Math.hypot(dx, dy);
        const ux = radius > 0 ? dx / radius : Math.cos(item.phase),
          uy = radius > 0 ? dy / radius : Math.sin(item.phase);
        const preferred =
          region.inner +
          (region.outer - region.inner) *
            (0.5 +
              0.2 *
                Math.sin(
                  scaledMotionTime(currentTime, settings.wanderTurning, (2 * Math.PI) / 0.45) * 0.45 +
                    item.phase,
                ));
        const restoring = (0.9 * (preferred - radius)) / region.outer;
        // Outside the region only the restoring term acts: noise could carry the object further out.
        const returning = radius > region.outer;
        const heading =
          scaledMotionTime(currentTime, settings.wanderTurning, (2 * Math.PI) / 0.7) * 0.7 + item.phase;
        // Per-ID noise and a moving heading keep cores alive without prescribing an orbit.
        const vx =
          item.speed *
          ((returning
            ? 0
            : 1.6 *
                (noise(dx / region.outer + item.offsetX, dy / region.outer + item.offsetY, sampleTime) -
                  0.5) +
              0.2 * Math.cos(heading)) +
            restoring * ux);
        const vy =
          item.speed *
          ((returning
            ? 0
            : 1.6 *
                (noise(
                  dx / region.outer + item.offsetY + 17.3,
                  dy / region.outer - item.offsetX - 11.7,
                  sampleTime,
                ) -
                  0.5) +
              0.2 * Math.sin(heading)) +
            restoring * uy);
        state.vx += (vx - state.vx) * steering;
        state.vy += (vy - state.vy) * steering;
        limit(state, item.speed);
        state.x += state.vx * step;
        state.y += state.vy * step;
        // Soft restoring acts first; projection only enforces the hard annular constraint on an object that
        // was inside the region at the start of this step.
        constrain(state, item, returning);
      }
    }
    for (let i = 0; i < sources.length; i++) {
      if (selected[i]) {
        Object.assign(sources[i], states[i]);
      }
    }
    return;
  }
  if (motion === 'still') {
    return;
  }
  if (motion === 'orbit') {
    // Exact rotation at 0.4 rad/s; shorten radius only when the rotated point leaves the square.
    const angle = dt * 0.4,
      cosine = Math.cos(angle),
      sine = Math.sin(angle);
    const paths = Array.from<OrbitPath | undefined>({ length: sources.length });
    for (let i = 0; i < states.length; i++) {
      if (!selected[i]) {
        continue;
      }
      const state = states[i],
        path = sources[i].orbit;
      if (path !== undefined) {
        try {
          orbitalPosition(path);
          const delta = path.speed * dt;
          let phase = path.phase + delta;
          if (!Number.isFinite(phase)) {
            const turn = 2 * Math.PI;
            const change = Number.isFinite(delta)
              ? delta % turn
              : (dt % (turn / Math.abs(path.speed))) * path.speed;
            phase = ((path.phase % turn) + change) % turn;
          }
          const next = { ...path, phase },
            position = orbitalPosition(next);
          const cosine = Math.cos(next.angle),
            sine = Math.sin(next.angle);
          const dx = -next.rx * Math.sin(phase),
            dy = next.ry * Math.cos(phase);
          const vx = (dx * cosine - dy * sine) * next.speed,
            vy = (dx * sine + dy * cosine) * next.speed;
          state.x = position.x;
          state.y = position.y;
          state.vx = vx === 0 ? 0 : vx;
          state.vy = vy === 0 ? 0 : vy;
          paths[i] = next;
        } catch (error) {
          throw new Error(
            `Source '${sources[i].id}' (${sources[i].name}): ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        continue;
      }
      const x = state.x - 0.5,
        y = state.y - 0.5;
      let dx = x * cosine - y * sine,
        dy = x * sine + y * cosine;
      const extent = Math.max(Math.abs(dx), Math.abs(dy));
      if (extent > 0.5) {
        const scale = 0.5 / extent;
        dx *= scale;
        dy *= scale;
      }
      state.x = Math.max(0, Math.min(1, 0.5 + dx));
      state.y = Math.max(0, Math.min(1, 0.5 + dy));
      state.vx = -0.4 * dy;
      state.vy = 0.4 * dx;
    }
    for (let i = 0; i < sources.length; i++) {
      if (!selected[i]) {
        continue;
      }
      Object.assign(sources[i], states[i]);
      if (paths[i]) {
        sources[i].orbit = paths[i];
      }
    }
    return;
  }
  const pace = motion === 'drift' ? driftPace(settings.activity) : 1;
  const velocityLimit = speedLimit / pace;
  const capSpeed = (state: { vx: number; vy: number }): void => {
    const scale = Math.max(Math.abs(state.vx), Math.abs(state.vy));
    if (scale === 0) {
      return;
    }
    const norm = Math.hypot(state.vx / scale, state.vy / scale);
    if (scale > velocityLimit / norm) {
      state.vx = (state.vx / scale) * (velocityLimit / norm);
      state.vy = (state.vy / scale) * (velocityLimit / norm);
    }
  };
  states.forEach((state, i) => {
    if (selected[i]) {
      capSpeed(state);
    }
  });
  const step = dt / steps;
  const travel = step * pace;
  const damping =
    motion === 'attract' ? Math.exp(-0.8 * step) : motion === 'vortex' ? Math.exp(-0.7 * step) : 1;
  const noise =
    motion === 'flow' || motion === 'turbulent' || (motion === 'attract' && settings.activity > 0)
      ? sourceFormulas.find((preset) => preset.id === 'noise')!.evaluate
      : null;
  for (let tick = 0; tick < steps; tick++) {
    const forces = states.map(() => ({ x: 0, y: 0 }));
    if (motion === 'attract') {
      for (let i = 0; i < states.length; i++) {
        for (let j = i + 1; j < states.length; j++) {
          const dx = states[j].x - states[i].x,
            dy = states[j].y - states[i].y;
          const squared = dx * dx + dy * dy,
            distance = Math.sqrt(squared);
          const spacing =
            Math.max(0.04, Math.min(0.35, 0.8 * (sources[i].radius + sources[j].radius))) * settings.spacing;
          // A zero at the desired spacing joins long-range cohesion to soft core repulsion.
          const force =
            settings.cohesion *
            (0.4 * distance - 0.4 * spacing * Math.E * Math.exp(-squared / (spacing * spacing)));
          // Opposed pair forces conserve the center and separate even exactly coincident sources.
          const angle = (i + 1) * 2.399963229728653 + (j + 1) * 1.618033988749895;
          const ux = distance > 0 ? dx / distance : Math.cos(angle),
            uy = distance > 0 ? dy / distance : Math.sin(angle);
          const fx = ux * force,
            fy = uy * force;
          forces[i].x += fx;
          forces[i].y += fy;
          forces[j].x -= fx;
          forces[j].y -= fy;
        }
      }
      if (settings.activity > 0 && states.length > 0) {
        let centerX = 0,
          centerY = 0;
        for (const state of states) {
          centerX += state.x / states.length;
          centerY += state.y / states.length;
        }
        for (let i = 0; i < states.length; i++) {
          const state = states[i],
            sampleTime = time + tick * step;
          // Coherent wandering transports the cluster; gentle circulation keeps its separated core alive.
          forces[i].x +=
            settings.activity *
            (0.12 * (noise!(state.x * 3 + 7.1, state.y * 3 - 2.3, sampleTime) - 0.5) -
              0.25 * (state.y - centerY));
          forces[i].y +=
            settings.activity *
            (0.12 * (noise!(state.x * 3 - 11.7, state.y * 3 + 17.3, sampleTime) - 0.5) +
              0.25 * (state.x - centerX));
        }
      }
    } else if (motion === 'vortex') {
      for (let i = 0; i < states.length; i++) {
        if (!selected[i]) {
          continue;
        }
        const dx = states[i].x - 0.5,
          dy = states[i].y - 0.5,
          radius = Math.hypot(dx, dy);
        const angle = (i + 1) * 2.399963229728653;
        const ux = radius > 0 ? dx / radius : Math.cos(angle),
          uy = radius > 0 ? dy / radius : Math.sin(angle);
        // Scale the breathing amplitude at small radii so the target stays positive.
        const desiredRadius =
          settings.vortexRadius +
          Math.min(0.06, settings.vortexRadius * 0.5) * Math.sin((time + tick * step) * 0.7 + angle);
        const radial = 0.8 * (desiredRadius - radius);
        forces[i].x = radial * ux - 0.1 * settings.swirl * uy;
        forces[i].y = radial * uy + 0.1 * settings.swirl * ux;
      }
    } else if (motion === 'flow' || motion === 'turbulent') {
      const steering = settings.flowInertia === 0 ? 1 : 1 - Math.exp(-step / (0.25 * settings.flowInertia));
      for (let i = 0; i < states.length; i++) {
        if (!selected[i]) {
          continue;
        }
        const state = states[i],
          sampleTime = scaledMotionTime(time + tick * step, settings.flowChange, 0x100000000 / 0.2);
        const x = state.x * settings.flowScale,
          y = state.y * settings.flowScale;
        let vx: number, vy: number;
        if (motion === 'turbulent') {
          // Curl of one evolving potential: opposite central differences give both vortex orientations.
          const h = 0.001,
            factor = (0.12 * settings.flowStrength * settings.flowScale) / (2 * h);
          vx = (noise!(x, y + h, sampleTime) - noise!(x, y - h, sampleTime)) * factor;
          vy = -(noise!(x + h, y, sampleTime) - noise!(x - h, y, sampleTime)) * factor;
        } else {
          vx = 0.8 * settings.flowStrength * (noise!(x, y, sampleTime) - 0.5);
          vy = 0.8 * settings.flowStrength * (noise!(x + 17.3, y - 11.7, sampleTime) - 0.5);
        }
        if (settings.flowInertia === 0) {
          state.vx = vx === 0 ? 0 : vx;
          state.vy = vy === 0 ? 0 : vy;
        } else {
          state.vx += (vx - state.vx) * steering;
          state.vy += (vy - state.vy) * steering;
        }
      }
    } else if (motion === 'cursor') {
      for (let i = 0; i < states.length; i++) {
        if (!selected[i]) {
          continue;
        }
        const dx = (target?.x ?? 0.5) - states[i].x,
          dy = (target?.y ?? 0.5) - states[i].y;
        const softened = dx * dx + dy * dy + 0.05 ** 2;
        const factor = 0.002 / (softened * Math.sqrt(softened));
        forces[i].x = dx * factor;
        forces[i].y = dy * factor;
      }
    } else if (motion === 'repel') {
      for (let i = 0; i < states.length; i++) {
        for (let j = i + 1; j < states.length; j++) {
          const dx = states[j].x - states[i].x,
            dy = states[j].y - states[i].y;
          const softened = dx * dx + dy * dy + 0.05 ** 2;
          const factor = -0.002 / (softened * Math.sqrt(softened));
          const fx = dx * factor,
            fy = dy * factor;
          forces[i].x += fx;
          forces[i].y += fy;
          forces[j].x -= fx;
          forces[j].y -= fy;
        }
      }
    }
    for (let i = 0; i < states.length; i++) {
      if (!selected[i]) {
        continue;
      }
      const state = states[i];
      state.vx = (state.vx + forces[i].x * step) * damping;
      state.vy = (state.vy + forces[i].y * step) * damping;
      capSpeed(state);
      state.x += state.vx * travel;
      state.y += state.vy * travel;
      if (state.x <= low) {
        state.x = 2 * low - state.x;
        state.vx = Math.abs(state.vx);
      }
      if (state.x >= high) {
        state.x = 2 * high - state.x;
        state.vx = -Math.abs(state.vx);
      }
      if (state.y <= low) {
        state.y = 2 * low - state.y;
        state.vy = Math.abs(state.vy);
      }
      if (state.y >= high) {
        state.y = 2 * high - state.y;
        state.vy = -Math.abs(state.vy);
      }
    }
  }
  for (let i = 0; i < sources.length; i++) {
    if (selected[i]) {
      Object.assign(sources[i], states[i]);
    }
  }
}

// Propose only selected actors. All forces read the same unadvanced neighbor snapshot.
export function advanceSourceTargets<T extends MotionActor>(
  actors: T[],
  indices: readonly number[],
  dt: number,
  motion: MotionMode,
  target?: { x: number; y: number },
  time = 0,
  settings: MotionSettings = defaultMotionSettings,
): T[] {
  if (indices.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= actors.length)) {
    throw new Error('Motion target index is invalid');
  }
  const snapshots = actors.map((actor) => ({ ...actor }));
  advanceSourceActors(
    snapshots,
    dt,
    motion,
    target,
    time,
    settings,
    new Set(indices.map((i) => snapshots[i])),
  );
  return snapshots;
}

/** G in world units: a strength-1 mass holds a circular orbit of radius 0.25 at about 5.5 s per turn. The mass
 * well's formula inlines it, so the drawn potential and the masses' pull are one law (fx-pj263). */
export const gravityConstant = 0.02;

/** Factor on a formula's value: the mass well's coordinates are in source sizes, its potential per world distance. */
export function influenceSizeGain(formula: string, size: number): number {
  return formula === 'well' ? 1 / size : 1;
}

/** Pull of a unit mass at distance r, as g in a = g·offset: 1/r³ beyond the core h, the Gadget-2 cubic spline
 * force inside it; the negative gradient of the mass well's potential. */
export function splineForceKernel(r: number, h: number): number {
  if (r >= h) {
    return 1 / (r * r * r);
  }
  const u = r / h,
    h3 = h * h * h;
  return u < 0.5
    ? (32 / 3 - (192 / 5) * u * u + 32 * u * u * u) / h3
    : (64 / 3 - 48 * u + (192 / 5) * u * u - (32 / 3) * u * u * u - 1 / (15 * u * u * u)) / h3;
}

export type PairBody = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Signed: the mass is its size (fx-hco7y) and the Coulomb charge its value (fx-8wnfv). */
  strength: number;
  /** Effective inertial mass, including any mass retained by a running merge. */
  mass?: number;
  /** Effective Coulomb charge, including the charge accumulated by a running merge. */
  charge?: number;
  /** Spline softening radius (the source's softness in world units), also the contact radius. */
  core: number;
  /** The law moving this body with its settings; absent for a body that only pulls (Still or another motion). */
  mover?: Readonly<{ law: PairLaw; settings: MotionSettings }>;
  /** Absorbed by a merge, or left with zero strength; removed bodies neither pull nor move until Reset. */
  removed?: boolean;
};

/** Substeps go down to 1/3840 s at slower rates, at most 16 a slice otherwise, and aim at a step of this share of the closest pair's time scale sqrt(r^3 / k). */
const substepsPerSecond = 3840;
const substepEta = 0.02;
/** Largest turn of a body's velocity by Bz in one substep, in radians (the Boris rotation is exact at any angle; this keeps the orbit's polygon within 0.2% of the circle). */
const substepTurn = 0.2;
/** Accelerations a call left at its end, with the inputs they were computed from: the next call reuses them when its
 * bodies still match (an edit, merge or drag changes one, so they are recomputed). */
export type PairCarry = Readonly<{
  constant: number;
  key: readonly number[];
  ax: readonly number[];
  ay: readonly number[];
}>;

/** Leapfrog (kick-drift-kick) over `slices` fixed slices of `slice` seconds; `constant` is G in the bodies' units.
 * Each slice splits into equal substeps where a pair passes close (fx-p70uk), its count read from the slice's start
 * state alone. `confine` keeps a mover in its box after each drift. Merges and bounces act between movers whose
 * collision settings agree. `carry` is the previous call's result for the same bodies. */
export function advancePairBodies(
  bodies: PairBody[],
  slices: number,
  slice: number,
  constant: number,
  confine?: (body: PairBody) => void,
  carry?: PairCarry,
): PairCarry {
  const ax = bodies.map(() => 0),
    ay = bodies.map(() => 0);
  const live = (body: PairBody): boolean => !body.removed;
  const massOf = (body: PairBody): number =>
    body.mass ??
    (body.mover?.law === 'coulomb'
      ? (body.mover.settings.mass ?? Math.abs(body.strength))
      : Math.abs(body.strength));
  const chargeOf = (body: PairBody): number =>
    body.mover?.law !== 'coulomb' ? 0 : (body.charge ?? body.strength * body.mover.settings.forceStrength);
  const sourceCharge = (body: PairBody): number =>
    body.mover?.law === 'coulomb' ? chargeOf(body) : body.charge !== undefined ? body.charge : body.strength;
  // Coulomb acceleration is qE/m: moving Coulomb sources contribute their effective charge, while Still sources
  // keep the authored fixed-charge Strength. Force strength therefore scales a moving Coulomb pair on both sides.
  const factor = (body: PairBody): number =>
    !body.mover
      ? 0
      : body.mover.law === 'gravity'
        ? body.mover.settings.forceStrength
        : massOf(body) > 0
          ? -chargeOf(body) / massOf(body)
          : 0;
  // Coulomb turns by q·Bz/m; Gravity bodies are neutral. The model validates explicit mass against actual q/m.
  const turnRate = (body: PairBody): number =>
    !body.mover || body.mover.law !== 'coulomb' || !live(body) || chargeOf(body) === 0 || massOf(body) <= 0
      ? 0
      : (chargeOf(body) * (body.mover.settings.bz ?? 0)) / massOf(body);
  for (const body of bodies) {
    if (Math.abs(turnRate(body)) > pairTurnRateLimit) {
      throw new Error('Coulomb mass is below the Bz turn-rate limit');
    }
  }
  // Rotate the velocity by `angle` as dv/dt = rate·(vy, -vx) does (clockwise for positive); skipped at Bz 0.
  const rotate = (body: PairBody, angle: number): void => {
    if (angle !== 0) {
      const c = Math.cos(angle),
        s = Math.sin(angle);
      [body.vx, body.vy] = [body.vx * c + body.vy * s, body.vy * c - body.vx * s];
    }
  };
  const accelerate = (): void => {
    for (let i = 0; i < bodies.length; i++) {
      ax[i] = 0;
      ay[i] = 0;
      const body = bodies[i];
      if (!body.mover || !live(body)) {
        continue;
      }
      const own = factor(body);
      for (let j = 0; j < bodies.length; j++) {
        const other = bodies[j];
        const source = body.mover.law === 'gravity' ? other.strength : sourceCharge(other);
        if (j === i || !live(other) || source === 0 || own === 0) {
          continue;
        }
        const dx = other.x - body.x,
          dy = other.y - body.y,
          r = Math.sqrt(dx * dx + dy * dy);
        if (r === 0) {
          continue;
        }
        // The larger core keeps the pair force symmetric; a massless ribbon sees the drawn well's own core.
        const g =
          constant *
          (body.mover.law === 'gravity' ? Math.abs(source) : source) *
          own *
          splineForceKernel(r, Math.max(body.core, other.core));
        ax[i] += g * dx;
        ay[i] += g * dy;
      }
    }
  };
  // Everything the accelerations read, flat: a body's pose, strength, core, removal and law with its factor.
  const keyOf = (): number[] =>
    bodies.flatMap((body) => [
      body.x,
      body.y,
      body.strength,
      body.core,
      body.removed ? 1 : 0,
      body.mover ? (body.mover.law === 'gravity' ? 1 : 2) : 0,
      factor(body),
      chargeOf(body),
      sourceCharge(body),
      massOf(body),
    ]);
  // The fastest pair rate sqrt(k / r^3) over the movers now: k = constant * |factor| * (|m_i| + |m_j|) is the
  // pair's effective constant, r the distance floored at the pair's core.
  const closestRate = (): number => {
    let fastest = 0;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i],
        own = Math.abs(factor(body));
      if (!live(body) || own === 0) {
        continue;
      }
      for (let j = 0; j < bodies.length; j++) {
        const other = bodies[j];
        const source = body.mover?.law === 'coulomb' ? sourceCharge(other) : other.strength;
        if (j === i || !live(other) || source === 0) {
          continue;
        }
        const dx = other.x - body.x,
          dy = other.y - body.y,
          r = Math.max(Math.sqrt(dx * dx + dy * dy), body.core, other.core);
        const fieldScale =
          body.mover?.law === 'coulomb'
            ? Math.abs(sourceCharge(body)) + Math.abs(source)
            : Math.abs(body.strength) + Math.abs(source);
        fastest = Math.max(fastest, (constant * own * fieldScale) / (r * r * r));
      }
    }
    return Math.sqrt(fastest);
  };
  // Substeps for the slice starting now: the mean of the start's and a trial end's pair rate (the trial a plain
  // leapfrog of the start's own first count, with no collisions or walls), so a slice entering a close pass and one
  // leaving it divide alike and the rule stays time-symmetric. At most 16 a slice, or down to 1/3840 s at
  // slower rates.
  const substeps = (): number => {
    const cap = Math.max(16, Math.round(substepsPerSecond * slice)),
      start = closestRate(),
      first = Math.min(cap, Math.max(1, Math.ceil((slice * start) / substepEta))),
      turns = Math.ceil(
        (slice * Math.max(0, ...bodies.map((body) => Math.abs(turnRate(body))))) / substepTurn,
      );
    if (start === 0) {
      return Math.min(cap, Math.max(1, turns));
    }
    const saved = bodies.map((body) => [body.x, body.y, body.vx, body.vy]),
      openingX = [...ax],
      openingY = [...ay],
      dt = slice / first;
    for (let k = 0; k < first; k++) {
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if (body.mover && live(body)) {
          body.vx += (ax[i] * dt) / 2;
          body.vy += (ay[i] * dt) / 2;
          body.x += body.vx * dt;
          body.y += body.vy * dt;
        }
      }
      accelerate();
      for (let i = 0; i < bodies.length; i++) {
        if (bodies[i].mover && live(bodies[i])) {
          bodies[i].vx += (ax[i] * dt) / 2;
          bodies[i].vy += (ay[i] * dt) / 2;
        }
      }
    }
    const end = closestRate();
    bodies.forEach((body, i) => {
      [body.x, body.y, body.vx, body.vy] = saved[i];
      ax[i] = openingX[i];
      ay[i] = openingY[i];
    });
    return Math.min(cap, Math.max(1, turns, Math.ceil((slice * (start + end)) / 2 / substepEta)));
  };
  // The collision rule a pair acts under, or undefined while it does not collide. Massless bodies (groups,
  // non-scalar sources) are test particles: they pass through rather than merge away.
  const ruleOf = (a: PairBody, b: PairBody): MotionCollision | undefined => {
    const rule = a.mover?.settings.collision;
    return !rule ||
      rule === 'off' ||
      rule !== b.mover?.settings.collision ||
      (rule === 'merge' && a.mover?.law !== b.mover?.law) ||
      !live(a) ||
      !live(b) ||
      massOf(a) <= 0 ||
      massOf(b) <= 0
      ? undefined
      : rule;
  };
  // Impulse along the normal with the pair's restitution; false when they are not approaching.
  const bounce = (a: PairBody, b: PairBody, nx: number, ny: number): boolean => {
    const approach = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (approach >= 0) {
      return false;
    }
    const ma = massOf(a),
      mb = massOf(b),
      mass = ma + mb,
      kick = (1 + (a.mover!.settings.restitution + b.mover!.settings.restitution) / 2) * approach;
    a.vx += ((kick * mb) / mass) * nx;
    a.vy += ((kick * mb) / mass) * ny;
    b.vx -= ((kick * ma) / mass) * nx;
    b.vy -= ((kick * ma) / mass) * ny;
    return true;
  };
  // The earliest time within `rest` that a bouncing pair's cores touch, moving as the next kick-drift-kick segment
  // moves them: d(s) = d0 + rv·s + arel·s²/2, so a pair at rest that gravity pulls together is found too. A pair
  // already inside the contact radius is the overlap fallback's. Eight samples bracket the first entry, bisection
  // pins it.
  const firstContact = (rest: number): { a: PairBody; b: PairBody; time: number } | undefined => {
    let found: { a: PairBody; b: PairBody; time: number } | undefined;
    for (let i = 0; i < bodies.length; i++) {
      if (bodies[i].mover?.settings.collision !== 'bounce') {
        continue;
      }
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i],
          b = bodies[j];
        if (ruleOf(a, b) !== 'bounce') {
          continue;
        }
        const dx = b.x - a.x,
          dy = b.y - a.y,
          rvx = b.vx - a.vx,
          rvy = b.vy - a.vy,
          arx = ax[j] - ax[i],
          ary = ay[j] - ay[i],
          contact = a.core + b.core,
          slack = 1e-9 * contact * contact,
          horizon = found?.time ?? rest;
        const reach =
          Math.sqrt(dx * dx + dy * dy) -
          horizon * (Math.sqrt(rvx * rvx + rvy * rvy) + (horizon * Math.sqrt(arx * arx + ary * ary)) / 2);
        if (reach >= contact) {
          continue;
        }
        const gap = (s: number): number => {
          const x = dx + (rvx + (arx * s) / 2) * s,
            y = dy + (rvy + (ary * s) / 2) * s;
          return x * x + y * y - contact * contact;
        };
        if (gap(0) < -slack) {
          continue;
        }
        // A pair that has just bounced is touching and moving apart: it must leave before it can touch again, else
        // it reads as a contact at time 0 and shadows the real next one.
        let before = gap(0) <= 0 && dx * rvx + dy * rvy > 0 ? -1 : 0;
        for (let k = 1; k <= 8; k++) {
          const s = (horizon * k) / 8;
          if (gap(s) > 0) {
            before = s;
            continue;
          }
          if (before < 0) {
            continue;
          }
          let outside = before,
            inside = s;
          for (let n = 0; n < 30; n++) {
            const mid = (outside + inside) / 2;
            if (gap(mid) > 0) {
              outside = mid;
            } else {
              inside = mid;
            }
          }
          found = { a, b, time: inside };
          break;
        }
      }
    }
    return found;
  };
  const collide = (): void => {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i],
          b = bodies[j];
        const rule = ruleOf(a, b);
        if (!rule) {
          continue;
        }
        const dx = b.x - a.x,
          dy = b.y - a.y,
          d = Math.sqrt(dx * dx + dy * dy),
          ma = massOf(a),
          mb = massOf(b),
          mass = ma + mb;
        const contact = a.core + b.core;
        if (d >= contact) {
          continue;
        }
        if (rule === 'merge') {
          // The larger survives at the centre of mass with the centre-of-mass velocity, strength and charge added
          // by sign (fx-2boih, fx-ab4g8, fx-79zny).
          const [survivor, absorbed] = mb > ma ? [b, a] : [a, b];
          survivor.x = (ma * a.x + mb * b.x) / mass;
          survivor.y = (ma * a.y + mb * b.y) / mass;
          survivor.vx = (ma * a.vx + mb * b.vx) / mass;
          survivor.vy = (ma * a.vy + mb * b.vy) / mass;
          survivor.mass = mass;
          const coulomb = a.mover?.law === 'coulomb' || b.mover?.law === 'coulomb';
          const charge = coulomb ? chargeOf(a) + chargeOf(b) : 0;
          const strength = a.strength + b.strength;
          survivor.strength = Math.abs(strength) <= 1e-12 * Math.max(ma, mb) ? 0 : strength;
          if (coulomb) {
            survivor.charge = charge;
          }
          absorbed.removed = true;
          if (!coulomb && survivor.strength === 0) {
            survivor.removed = true;
          }
          continue;
        }
        // Overlap that contact splitting did not catch (a wall or merge moved a body into another, or the event cap
        // ran out): bounce where they stand, then split the overlap by mass, slowing their sideways relative
        // motion by the same ratio so the pair keeps its angular momentum.
        const nx = d > 0 ? dx / d : 1,
          ny = d > 0 ? dy / d : 0;
        bounce(a, b, nx, ny);
        const sideways = 1 - d / contact,
          vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny,
          tx = b.vx - a.vx - vn * nx,
          ty = b.vy - a.vy - vn * ny;
        a.vx += ((sideways * mb) / mass) * tx;
        a.vy += ((sideways * mb) / mass) * ty;
        b.vx -= ((sideways * ma) / mass) * tx;
        b.vy -= ((sideways * ma) / mass) * ty;
        const overlap = contact - d;
        a.x -= ((overlap * mb) / mass) * nx;
        a.y -= ((overlap * mb) / mass) * ny;
        b.x += ((overlap * ma) / mass) * nx;
        b.y += ((overlap * ma) / mass) * ny;
      }
    }
  };
  const key = keyOf();
  if (
    carry?.constant === constant &&
    carry.key.length === key.length &&
    carry.key.every((v, i) => v === key[i])
  ) {
    carry.ax.forEach((value, i) => (ax[i] = value));
    carry.ay.forEach((value, i) => (ay[i] = value));
  } else {
    accelerate();
  }
  for (let step = 0; step < slices; step++) {
    // Kick-drift-kick per substep, split at each bounce contact: the segment closes with the acceleration at the
    // contact, the impulse flips the approach, and the next segment opens with that same acceleration. The slice's
    // merges and overlap fallback run at the end of each substep.
    const count = substeps(),
      dt = slice / count;
    for (let sub = 0; sub < count; sub++) {
      let rest = dt;
      for (let events = 0; ; events++) {
        const hit = events < 4 * bodies.length ? firstContact(rest) : undefined,
          span = hit ? hit.time : rest,
          half = span / 2;
        for (let i = 0; i < bodies.length; i++) {
          const body = bodies[i];
          if (body.mover && live(body)) {
            body.vx += ax[i] * half;
            body.vy += ay[i] * half;
            rotate(body, (turnRate(body) * span) / 2);
            body.x += body.vx * span;
            body.y += body.vy * span;
            confine?.(body);
          }
        }
        if (!hit) {
          collide();
        }
        accelerate();
        for (let i = 0; i < bodies.length; i++) {
          const body = bodies[i];
          if (body.mover && live(body)) {
            const decay =
              hit || body.mover.settings.damping === 0 ? 1 : Math.exp(-body.mover.settings.damping * dt);
            rotate(body, (turnRate(body) * span) / 2);
            body.vx = (body.vx + ax[i] * half) * decay;
            body.vy = (body.vy + ay[i] * half) * decay;
          }
        }
        if (!hit) {
          break;
        }
        const dx = hit.b.x - hit.a.x,
          dy = hit.b.y - hit.a.y,
          d = Math.sqrt(dx * dx + dy * dy);
        bounce(hit.a, hit.b, dx / d, dy / d);
        rest -= span;
      }
    }
  }
  return { constant, key: keyOf(), ax, ay };
}

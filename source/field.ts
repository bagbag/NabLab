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
export type CombineMethod = 'sum' | 'mean' | 'max' | 'min' | 'product' | 'rss' | 'subtract';
export type MotionMode =
  | 'drift'
  | 'attract'
  | 'repel'
  | 'orbit'
  | 'cursor'
  | 'still'
  | 'collapse'
  | 'vortex'
  | 'flow'
  | 'wander'
  | 'turbulent';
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
};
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
] as const;

export type NoiseGrid = (column: number, row: number) => number;
export type PreparedNoiseFormula = Formula & {
  prepareGrid: (cx: number, cy: number, radius: number, n: number, t: number) => NoiseGrid | null;
};

// One kernel owns scalar evaluation and regular-grid preparation; the factory itself is copyable.
export function createNoiseEvaluator(octaves: number): PreparedNoiseFormula {
  const period = 4294967296;
  const fade = (v: number): number => v * v * v * (10 + v * (6 * v - 15));
  const gradient = (ix: number, iy: number, iz: number): number => {
    let hash = Math.imul(ix, 0x1f123bb5) ^ Math.imul(iy, 0x5f356495) ^ Math.imul(iz, 0x6c8e9cf5);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    hash = (hash ^ (hash >>> 16)) >>> 0;
    // Two signs and the omitted axis encode the twelve gradient directions without allocations.
    return ((hash % 3) << 2) | (hash & 3);
  };
  const cell = (
    coefficients: Float64Array,
    offset: number,
    ix: number,
    iy: number,
    iz: number,
    fz: number,
    w: number,
  ): void => {
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const a = gradient(ix + x, iy + y, iz),
          b = gradient(ix + x, iy + y, iz + 1),
          at = offset + (y * 2 + x) * 3;
        const axisA = a >>> 2,
          axisB = b >>> 2,
          signA = a & 1 ? -1 : 1,
          signB = b & 1 ? -1 : 1;
        const otherA = a & 2 ? -1 : 1,
          otherB = b & 2 ? -1 : 1;
        coefficients[at] = (axisA === 0 ? 0 : signA) * (1 - w) + (axisB === 0 ? 0 : signB) * w;
        coefficients[at + 1] =
          (axisA === 0 ? signA : axisA === 2 ? otherA : 0) * (1 - w) +
          (axisB === 0 ? signB : axisB === 2 ? otherB : 0) * w;
        coefficients[at + 2] =
          (axisA === 2 ? 0 : otherA) * fz * (1 - w) + (axisB === 2 ? 0 : otherB) * (fz - 1) * w;
      }
    }
  };
  const interpolate = (c: Float64Array, at: number, fx: number, fy: number, u: number, v: number): number => {
    const a = (c[at] * fx + c[at + 1] * fy + c[at + 2]) * (1 - u) * (1 - v);
    const b = (c[at + 3] * (fx - 1) + c[at + 4] * fy + c[at + 5]) * u * (1 - v);
    const d = (c[at + 6] * fx + c[at + 7] * (fy - 1) + c[at + 8]) * (1 - u) * v;
    const e = (c[at + 9] * (fx - 1) + c[at + 10] * (fy - 1) + c[at + 11]) * u * v;
    return a + b + d + e;
  };
  let normalization = 0;
  for (let octave = 0, amplitude = 1; octave < octaves; octave++, amplitude *= 0.5) {
    normalization += amplitude;
  }
  const scalarCells = Array.from({ length: octaves }, () => ({
    x: NaN,
    y: NaN,
    z: NaN,
    coefficients: new Float64Array(12),
  }));
  const evaluate = function coherentNoise(x: number, y: number, t: number): number {
    let px = x % period,
      py = y % period,
      pz = (t * 0.2) % period,
      sum = 0,
      amplitude = 1;
    for (let octave = 0; octave < octaves; octave++) {
      const ix = Math.floor(px),
        iy = Math.floor(py),
        iz = Math.floor(pz);
      const fx = px - ix,
        fy = py - iy,
        fz = pz - iz;
      const cached = scalarCells[octave];
      if (cached.x !== ix || cached.y !== iy || cached.z !== pz) {
        cell(cached.coefficients, 0, ix, iy, iz, fz, fade(fz));
        cached.x = ix;
        cached.y = iy;
        cached.z = pz;
      }
      sum += amplitude * interpolate(cached.coefficients, 0, fx, fy, fade(fx), fade(fy));
      px *= 2;
      py *= 2;
      pz *= 2;
      amplitude *= 0.5;
    }
    return 0.5 + sum / (4 * normalization);
  } as PreparedNoiseFormula;
  evaluate.prepareGrid = (cx, cy, radius, n, t) => {
    if (n < 16 || !Number.isFinite(t)) {
      return null;
    }
    const px = new Float64Array(n),
      py = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - cx) / radius,
        y = (i / (n - 1) - cy) / radius;
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e6 || Math.abs(y) > 1e6) {
        return null;
      }
      px[i] = x % period;
      py[i] = y % period;
    }
    const grids: {
      fx: Float64Array;
      fy: Float64Array;
      u: Float64Array;
      v: Float64Array;
      x: Int32Array;
      y: Int32Array;
      coefficients: Float64Array;
    }[] = [];
    let pz = (t * 0.2) % period,
      totalCells = 0;
    for (let octave = 0; octave < octaves; octave++) {
      const minX = Math.floor(px[0]),
        minY = Math.floor(py[0]);
      const width = Math.floor(px[n - 1]) - minX + 1,
        height = Math.floor(py[n - 1]) - minY + 1;
      const count = width * height;
      totalCells += count;
      // Avoid preparing a huge sparse lattice for tiny radii or extreme coordinates.
      if (count <= 0 || count > (n * n) / 4 || totalCells > 16384) {
        return null;
      }
      const fx = new Float64Array(n),
        fy = new Float64Array(n),
        u = new Float64Array(n),
        v = new Float64Array(n);
      const x = new Int32Array(n),
        y = new Int32Array(n),
        coefficients = new Float64Array(count * 12);
      const iz = Math.floor(pz),
        fz = pz - iz,
        w = fade(fz);
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          cell(coefficients, (row * width + column) * 12, minX + column, minY + row, iz, fz, w);
        }
      }
      for (let i = 0; i < n; i++) {
        const ix = Math.floor(px[i]),
          iy = Math.floor(py[i]);
        fx[i] = px[i] - ix;
        fy[i] = py[i] - iy;
        u[i] = fade(fx[i]);
        v[i] = fade(fy[i]);
        x[i] = (ix - minX) * 12;
        y[i] = (iy - minY) * width * 12;
        px[i] *= 2;
        py[i] *= 2;
      }
      grids.push({ fx, fy, u, v, x, y, coefficients });
      pz *= 2;
    }
    return (column, row) => {
      let sum = 0,
        amplitude = 1;
      for (const grid of grids) {
        sum +=
          amplitude *
          interpolate(
            grid.coefficients,
            grid.x[column] + grid.y[row],
            grid.fx[column],
            grid.fy[row],
            grid.u[column],
            grid.v[row],
          );
        amplitude *= 0.5;
      }
      return 0.5 + sum / (4 * normalization);
    };
  };
  return evaluate;
}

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
      // Capsule around a horizontal segment of half-length 2.2 and width 0.35; the source rotation aims it.
      evaluate: (x, y) => {
        const along = Math.max(-2.2, Math.min(2.2, x));
        return Math.exp(-((x - along) ** 2 + y * y) / 0.1225);
      },
    },
    {
      id: 'noiseBlob',
      name: 'Noise blob',
      evaluate: ((noise) => (x: number, y: number, t: number) => {
        const envelope = Math.exp(-(x * x + y * y));
        return envelope === 0 ? 0 : envelope * (0.2 + 0.8 * noise(3 * x, 3 * y, t));
      })(createNoiseEvaluator(2)),
      expression: `((noise) => (x, y, t) => { const envelope = Math.exp(-(x * x + y * y)); return envelope === 0 ? 0 : envelope * (0.2 + 0.8 * noise(3 * x, 3 * y, t)); })((${createNoiseEvaluator.toString()})(2))`,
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

export function createCombiner(method: CombineMethod): (values: number[]) => number {
  let initial: number;
  let reduce: (result: number, value: number, count: number) => number;
  switch (method) {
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
      reduce = (a, b) => Math.max(a, b);
      break;
    case 'min':
      initial = Infinity;
      reduce = (a, b) => Math.min(a, b);
      break;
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

export function combineValues(values: number[], method: CombineMethod): number {
  return createCombiner(method)(values);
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
    throw new Error('Contribution must be finite with magnitude at most 1e6');
  }
  const contribution = source.strength === 0 ? 0 : source.strength * (value + offset);
  if (!Number.isFinite(contribution) || Math.abs(contribution) > 1e6) {
    throw new Error('Contribution must be finite with magnitude at most 1e6');
  }
  return contribution;
}

export type PreparedLeafKernel = {
  sample: (column: number, row: number) => number;
  scalar: (column: number, row: number) => number;
  boundary: (column: number, row: number) => number;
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
export function leafLocalCoordinates(source: FieldSource, x: number, y: number): { x: number; y: number } {
  validateLeafSource(source);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error('Leaf world coordinates must be finite');
  }
  const out = { x: 0, y: 0 };
  leafCoordinatesInto(source, x, y, out);
  return out;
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
  const noise = sourceFormulas.find((p) => p.id === 'noise')!.evaluate,
    fractal = sourceFormulas.find((p) => p.id === 'fractal')!.evaluate;
  const cx = source.x,
    cy = source.y,
    radius = source.radius,
    evaluate = source.evaluate;
  let axes: { x: number[]; y: number[] } | null = null,
    grid: NoiseGrid | null = null;
  if ((source.rotation ?? 0) === 0 && Math.abs(source.strength) <= 1e6) {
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
    } else if (evaluate === noise || evaluate === fractal) {
      grid = (evaluate as PreparedNoiseFormula).prepareGrid(cx, cy, radius, n, t);
    }
  }
  const scaling: Pick<FieldSource, 'strength' | 'offset'> = { strength: 0, offset: 0 },
    local = { x: 0, y: 0 };
  let last = 0,
    gaussianSample = false;
  const contextual = (error: unknown, column: number, row: number): never => {
    throw new Error(
      `Source '${source.id}' (${source.name}) at sample [${column}, ${row}]: ${error instanceof Error ? error.message : String(error)}`,
    );
  };
  const direct = (column: number, row: number): number => {
    leafCoordinatesInto(source, column / (n - 1), row / (n - 1), local);
    return source.evaluate(local.x, local.y, t, source.softness ?? 0.12);
  };
  const scalar = (column: number, row: number): number => {
    scaling.strength = source.strength;
    scaling.offset = source.offset;
    try {
      return scaleSourceValue(scaling, direct(column, row));
    } catch (error) {
      return contextual(error, column, row);
    }
  };
  return {
    gaussianAxes: axes ?? undefined,
    scalar,
    sample(column, row) {
      scaling.strength = source.strength;
      scaling.offset = source.offset;
      if (
        (axes || grid) &&
        (source.evaluate !== evaluate ||
          source.x !== cx ||
          source.y !== cy ||
          source.radius !== radius ||
          (source.rotation ?? 0) !== 0 ||
          Math.abs(source.strength) > 1e6)
      ) {
        axes = null;
        grid = null;
      }
      gaussianSample = axes !== null;
      try {
        let raw = axes ? axes.x[column] * axes.y[row] : grid ? grid(column, row) : direct(column, row);
        if (
          axes &&
          Math.abs(Math.abs(scaling.strength * (raw + (scaling.offset ?? 0))) - 1e6) <
            1e6 * Number.EPSILON * 64
        ) {
          raw = direct(column, row);
        }
        return (last = scaleSourceValue(scaling, raw));
      } catch (error) {
        return contextual(error, column, row);
      }
    },
    boundary(column, row) {
      if (!gaussianSample) {
        return last;
      }
      try {
        return scaleSourceValue(
          scaling,
          blob((column / (n - 1) - cx) / radius, (row / (n - 1) - cy) / radius, t),
        );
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
            contributions[i + offset] =
              Math.abs(Math.abs(source.strength * (raw + (source.offset ?? 0))) - 1e6) <
              1e6 * Number.EPSILON * 64
                ? kernels[i].scalar(column, row)
                : scaleSourceValue(source, raw);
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
        let value = combine(contributions);
        if (Math.abs(Math.abs(value) - 1e6) < 1e6 * Number.EPSILON * 64) {
          for (let i = 0; i < kernels.length; i++) {
            contributions[i + offset] = gaussian
              ? kernels[i].scalar(column, row)
              : kernels[i].boundary(column, row);
          }
          value = combine(contributions);
        }
        if (Math.abs(value) > 1e6) {
          throw new Error('Magnitude exceeds 1e6');
        }
        output[column] = value;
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
  target: { x: number; y: number } | undefined,
  time: number,
  settings: MotionSettings,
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
      'collapse',
      'vortex',
      'flow',
      'wander',
      'turbulent',
    ].includes(motion)
  ) {
    throw new Error(`Unknown motion mode '${motion}'`);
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
    const constrain = (state: (typeof states)[number], item: (typeof data)[number]): void => {
      const region = item.region,
        dx = state.x - region.cx,
        dy = state.y - region.cy,
        radius = Math.hypot(dx, dy);
      if (radius >= region.inner && radius <= region.outer) {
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
        constrain(states[i], data[i]);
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
        const heading =
          scaledMotionTime(currentTime, settings.wanderTurning, (2 * Math.PI) / 0.7) * 0.7 + item.phase;
        // Per-ID noise and a moving heading keep cores alive without prescribing an orbit.
        const vx =
          item.speed *
          (1.6 *
            (noise(dx / region.outer + item.offsetX, dy / region.outer + item.offsetY, sampleTime) - 0.5) +
            0.2 * Math.cos(heading) +
            restoring * ux);
        const vy =
          item.speed *
          (1.6 *
            (noise(
              dx / region.outer + item.offsetY + 17.3,
              dy / region.outer - item.offsetX - 11.7,
              sampleTime,
            ) -
              0.5) +
            0.2 * Math.sin(heading) +
            restoring * uy);
        state.vx += (vx - state.vx) * steering;
        state.vy += (vy - state.vy) * steering;
        limit(state, item.speed);
        state.x += state.vx * step;
        state.y += state.vy * step;
        // Soft restoring acts first; projection only enforces the hard annular constraint.
        constrain(state, item);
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
  const capSpeed = (state: { vx: number; vy: number }): void => {
    const scale = Math.max(Math.abs(state.vx), Math.abs(state.vy));
    if (scale === 0) {
      return;
    }
    const norm = Math.hypot(state.vx / scale, state.vy / scale);
    if (scale > speedLimit / norm) {
      state.vx = (state.vx / scale) * (speedLimit / norm);
      state.vy = (state.vy / scale) * (speedLimit / norm);
    }
  };
  states.forEach((state, i) => {
    if (selected[i]) {
      capSpeed(state);
    }
  });
  const step = dt / steps;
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
          const distance = Math.hypot(dx, dy);
          const spacing =
            Math.max(0.04, Math.min(0.35, 0.8 * (sources[i].radius + sources[j].radius))) * settings.spacing;
          // A zero at the desired spacing joins long-range cohesion to soft core repulsion.
          const force =
            settings.cohesion *
            (0.4 * distance - 0.4 * spacing * Math.E * Math.exp(-((distance / spacing) ** 2)));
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
    } else if (motion === 'collapse' || motion === 'repel') {
      for (let i = 0; i < states.length; i++) {
        for (let j = i + 1; j < states.length; j++) {
          const dx = states[j].x - states[i].x,
            dy = states[j].y - states[i].y;
          const softened = dx * dx + dy * dy + 0.05 ** 2;
          const factor = ((motion === 'collapse' ? 1 : -1) * 0.002) / (softened * Math.sqrt(softened));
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
      state.x += state.vx * step;
      state.y += state.vy * step;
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

export function advanceSources<T extends MotionActor>(
  sources: T[],
  dt: number,
  motion: MotionMode,
  target?: { x: number; y: number },
  time = 0,
  settings: MotionSettings = defaultMotionSettings,
): void {
  advanceSourceActors(sources, dt, motion, target, time, settings);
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

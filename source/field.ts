type Formula = (x: number, y: number, t: number, softness?: number) => number;
type PhaseEvaluator = Formula & { phase?: (x: number, y: number, t: number) => number };
type OrbitPath = { cx: number; cy: number; rx: number; ry: number; angle: number; phase: number; speed: number };
type WanderRegion = { cx: number; cy: number; inner: number; outer: number; rate: number };
type FieldSource = {
  id: string; name: string;
  x: number; y: number; vx: number; vy: number;
  radius: number; strength: number; softness?: number; color?: string; orbit?: OrbitPath; wander?: WanderRegion; shape: string; code: string; evaluate: Formula;
};
type CombineMethod = 'sum' | 'mean' | 'max' | 'min' | 'product' | 'rss';
type MotionMode = 'drift' | 'attract' | 'repel' | 'orbit' | 'cursor' | 'still' | 'collapse' | 'vortex' | 'flow' | 'wander';
type MotionSettings = {
  cohesion: number; spacing: number; activity: number; swirl: number;
  vortexRadius: number; flowScale: number; flowChange: number;
};
const defaultMotionSettings: MotionSettings = {
  cohesion: 1, spacing: 1, activity: 0.4, swirl: 1, vortexRadius: 0.26, flowScale: 3, flowChange: 1,
};
const motionSettingBounds = [
  ['cohesion', 0.1, 3], ['spacing', 0.3, 2], ['activity', 0, 1], ['swirl', 0, 3],
  ['vortexRadius', 0.05, 0.45], ['flowScale', 0.5, 8], ['flowChange', 0, 3],
] as const;


type NoiseGrid = (column: number, row: number) => number;
type PreparedNoiseFormula = Formula & { prepareGrid: (cx: number, cy: number, radius: number, n: number, t: number) => NoiseGrid | null };

// One kernel owns scalar evaluation and regular-grid preparation; the factory itself is copyable.
function createNoiseEvaluator(octaves: number): PreparedNoiseFormula {
  const period = 4294967296;
  const fade = (v: number): number => v*v*v*(10 + v*(6*v - 15));
  const gradient = (ix: number, iy: number, iz: number): number => {
    let hash = Math.imul(ix, 0x1f123bb5) ^ Math.imul(iy, 0x5f356495) ^ Math.imul(iz, 0x6c8e9cf5);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    hash = (hash ^ (hash >>> 16)) >>> 0;
    // Two signs and the omitted axis encode the twelve gradient directions without allocations.
    return ((hash % 3) << 2) | (hash & 3);
  };
  const cell = (coefficients: Float64Array, offset: number, ix: number, iy: number, iz: number, fz: number, w: number): void => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const a = gradient(ix+x, iy+y, iz), b = gradient(ix+x, iy+y, iz+1), at = offset + (y*2+x)*3;
      const axisA = a >>> 2, axisB = b >>> 2, signA = a & 1 ? -1 : 1, signB = b & 1 ? -1 : 1;
      const otherA = a & 2 ? -1 : 1, otherB = b & 2 ? -1 : 1;
      coefficients[at] = (axisA === 0 ? 0 : signA)*(1-w) + (axisB === 0 ? 0 : signB)*w;
      coefficients[at+1] = (axisA === 0 ? signA : axisA === 2 ? otherA : 0)*(1-w) + (axisB === 0 ? signB : axisB === 2 ? otherB : 0)*w;
      coefficients[at+2] = (axisA === 2 ? 0 : otherA)*fz*(1-w) + (axisB === 2 ? 0 : otherB)*(fz-1)*w;
    }
  };
  const interpolate = (c: Float64Array, at: number, fx: number, fy: number, u: number, v: number): number => {
    const a = (c[at]*fx + c[at+1]*fy + c[at+2])*(1-u)*(1-v);
    const b = (c[at+3]*(fx-1) + c[at+4]*fy + c[at+5])*u*(1-v);
    const d = (c[at+6]*fx + c[at+7]*(fy-1) + c[at+8])*(1-u)*v;
    const e = (c[at+9]*(fx-1) + c[at+10]*(fy-1) + c[at+11])*u*v;
    return ((a+b)+d)+e;
  };
  let normalization = 0;
  for (let octave = 0, amplitude = 1; octave < octaves; octave++, amplitude *= 0.5) normalization += amplitude;
  const scalarCells = Array.from({ length: octaves }, () => ({ x: NaN, y: NaN, z: NaN, coefficients: new Float64Array(12) }));
  const evaluate = function coherentNoise(x: number, y: number, t: number): number {
    let px = x % period, py = y % period, pz = (t*0.2) % period, sum = 0, amplitude = 1;
    for (let octave = 0; octave < octaves; octave++) {
      const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
      const fx = px-ix, fy = py-iy, fz = pz-iz;
      const cached = scalarCells[octave];
      if (cached.x !== ix || cached.y !== iy || cached.z !== pz) {
        cell(cached.coefficients, 0, ix, iy, iz, fz, fade(fz));
        cached.x = ix; cached.y = iy; cached.z = pz;
      }
      sum += amplitude*interpolate(cached.coefficients, 0, fx, fy, fade(fx), fade(fy));
      px *= 2; py *= 2; pz *= 2; amplitude *= 0.5;
    }
    return 0.5 + sum/(4*normalization);
  } as PreparedNoiseFormula;
  evaluate.prepareGrid = (cx, cy, radius, n, t) => {
    if (n < 16 || !Number.isFinite(t)) return null;
    const px = new Float64Array(n), py = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i/(n-1)-cx)/radius, y = (i/(n-1)-cy)/radius;
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e6 || Math.abs(y) > 1e6) return null;
      px[i] = x % period; py[i] = y % period;
    }
    const grids: { fx: Float64Array; fy: Float64Array; u: Float64Array; v: Float64Array; x: Int32Array; y: Int32Array; coefficients: Float64Array }[] = [];
    let pz = (t*0.2) % period, totalCells = 0;
    for (let octave = 0; octave < octaves; octave++) {
      const minX = Math.floor(px[0]), minY = Math.floor(py[0]);
      const width = Math.floor(px[n-1])-minX+1, height = Math.floor(py[n-1])-minY+1;
      const count = width*height;
      totalCells += count;
      // Avoid preparing a huge sparse lattice for tiny radii or extreme coordinates.
      if (count <= 0 || count > n*n/4 || totalCells > 16384) return null;
      const fx = new Float64Array(n), fy = new Float64Array(n), u = new Float64Array(n), v = new Float64Array(n);
      const x = new Int32Array(n), y = new Int32Array(n), coefficients = new Float64Array(count*12);
      const iz = Math.floor(pz), fz = pz-iz, w = fade(fz);
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) cell(coefficients, (row*width+column)*12, minX+column, minY+row, iz, fz, w);
      for (let i = 0; i < n; i++) {
        const ix = Math.floor(px[i]), iy = Math.floor(py[i]);
        fx[i] = px[i]-ix; fy[i] = py[i]-iy; u[i] = fade(fx[i]); v[i] = fade(fy[i]);
        x[i] = (ix-minX)*12; y[i] = (iy-minY)*width*12;
        px[i] *= 2; py[i] *= 2;
      }
      grids.push({ fx, fy, u, v, x, y, coefficients });
      pz *= 2;
    }
    return (column, row) => {
      let sum = 0, amplitude = 1;
      for (const grid of grids) {
        sum += amplitude*interpolate(grid.coefficients, grid.x[column]+grid.y[row], grid.fx[column], grid.fy[row], grid.u[column], grid.v[row]);
        amplitude *= 0.5;
      }
      return 0.5 + sum/(4*normalization);
    };
  };
  return evaluate;
}

const sourceFormulas: { id: string; name: string; expression: string; evaluate: Formula; readonly outputBounds: Readonly<{ min: number; max: number }>; supportsSoftness?: boolean; supportsPhase?: boolean }[] = ([
  {
    id: 'blob', name: 'Gaussian blob',
    evaluate: (x, y) => Math.exp(-(x*x + y*y)),
  },
  {
    id: 'ellipse', name: 'Ellipse',
    evaluate: (x, y) => Math.exp(-(4*x*x + y*y)),
  },
  {
    id: 'ring', name: 'Ring',
    evaluate: (x, y) => Math.exp(-8*(Math.hypot(x, y) - 1)**2),
  },
  {
    id: 'square', name: 'Soft square',
    evaluate: (x, y) => Math.exp(-(x**4 + y**4)),
  },
  {
    id: 'diamond', name: 'Diamond',
    evaluate: (x, y) => Math.exp(-((Math.abs(x) + Math.abs(y))**2)),
  },
  {
    id: 'ripple', name: 'Ripple',
    evaluate: (x, y) => {
      const envelope = Math.exp(-(x*x + y*y)/2);
      return envelope === 0 ? 0 : envelope*(1 + Math.cos(8*Math.hypot(x, y)))/2;
    },
  },
  {
    id: 'cone', name: 'Cone', supportsSoftness: true,
    evaluate: (x, y, _t, softness = 0.12) => 1 / (1 + Math.exp((Math.hypot(x, y) - 0.5) / softness)),
  },
  {
    id: 'heart', name: 'Heart', supportsSoftness: true,
    evaluate: (x, y, _t, softness = 0.12) => {
      // Cube-rooting the implicit equation preserves its sign and zero set.
      // Radial normalization approximates distance; it is not Euclidean near the cusps.
      const scale = Math.max(1, Math.abs(x), Math.abs(y));
      const nx = x / scale, up = -y / scale, inverse = 1 / scale;
      const cusp = Math.cbrt(Math.abs(x)) ** 2 / scale;
      const residual = nx*nx + up*up - inverse*inverse - cusp*up;
      const distance = residual / (Math.hypot(nx, up) + inverse) * scale;
      return 1 / (1 + Math.exp(distance / softness));
    },
  },
  {
    id: 'bat', name: 'Bat silhouette', supportsSoftness: true,
    evaluate: function bat(x, y, _t, softness = 0.12) {
      // Cache on the named function so its toString() remains a standalone expression.
      const cache = bat as Formula & { edges?: number[][] };
      const edges = cache.edges ??= [
        [0,-0.3], [0.16,-0.65], [0.24,-0.22], [0.45,-0.22],
        [0.75,-0.45], [1.1,-0.5], [1.5,-0.3], [1.2,0],
        [1.03,-0.05], [0.96,0.18], [0.75,0.03], [0.62,0.34],
        [0.4,0.16], [0.2,0.45], [0,0.72], [-0.2,0.45],
        [-0.4,0.16], [-0.62,0.34], [-0.75,0.03], [-0.96,0.18],
        [-1.03,-0.05], [-1.2,0], [-1.5,-0.3], [-1.1,-0.5],
        [-0.75,-0.45], [-0.45,-0.22], [-0.24,-0.22], [-0.16,-0.65],
      ].map(([bx, by], i, outline) => {
        const [ax, ay] = outline[(i + outline.length - 1) % outline.length];
        const dx = bx - ax, dy = by - ay;
        return [ax, ay, bx, by, dx, dy, 1 / (dx*dx + dy*dy)];
      });
      let inside = false, distanceSquared = Infinity;
      for (const [ax, ay, bx, by, dx, dy, inverseLength] of edges) {
        const projection = Math.max(0, Math.min(1, ((x - ax)*dx + (y - ay)*dy)*inverseLength));
        const px = x - ax - projection*dx, py = y - ay - projection*dy;
        distanceSquared = Math.min(distanceSquared, px*px + py*py);
        if ((ay > y) !== (by > y) && x < ax + (y - ay)*dx/dy) inside = !inside;
      }
      // At these magnitudes the bounded polygon is smaller than a floating-point ULP.
      const distance = distanceSquared === Infinity ? Math.hypot(x, y) : Math.sqrt(distanceSquared);
      return 1 / (1 + Math.exp((inside ? -distance : distance) / softness));
    },
  },
  {
    id: 'star', name: 'Five-point star', supportsSoftness: true,
    evaluate: (x, y, _t, softness = 0.12) => {
      const step = Math.PI/5;
      const angle = (Math.atan2(y, x) + Math.PI/2 + 2*Math.PI) % (2*Math.PI);
      const sector = Math.floor(angle/step), local = angle - sector*step;
      const from = sector % 2 === 0 ? 1.2 : 0.5, to = sector % 2 === 0 ? 0.5 : 1.2;
      const boundary = from*to*Math.sin(step)/(to*Math.sin(step - local) + from*Math.sin(local));
      // Signed radial distance preserves the outline; it is not nearest-edge distance.
      return 1 / (1 + Math.exp((Math.hypot(x, y) - boundary) / softness));
    },
  },
  {
    id: 'flower', name: 'Six-petal flower', supportsSoftness: true,
    evaluate: (x, y, _t, softness = 0.12) => {
      const boundary = 0.95 + 0.25*Math.cos(6*Math.atan2(y, x));
      // Signed radial distance preserves the outline; it is not nearest-edge distance.
      return 1 / (1 + Math.exp((Math.hypot(x, y) - boundary) / softness));
    },
  },
  {
    id: 'noise', name: 'Coherent noise', evaluate: createNoiseEvaluator(1),
    expression: `(${createNoiseEvaluator.toString()})(1)`,
  },
  {
    id: 'fractal', name: 'Fractal noise', evaluate: createNoiseEvaluator(3),
    expression: `(${createNoiseEvaluator.toString()})(3)`,
  },
  {
    id: 'wave', name: 'Plane wave', supportsPhase: true,
    evaluate: function wave(x, y, t) {
      const phase = (wave as PhaseEvaluator).phase ??= (x, y, t) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Wave coordinates must be finite');
        if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
        const radians = 6*x - t;
        if (Number.isFinite(radians)) return radians;
        // Preserve a finite equivalent phase when the unwrapped angle overflows.
        const turn = 2*Math.PI;
        return 6*(x % (turn/6)) - (t % turn);
      };
      return 0.5 + 0.5*Math.sin(phase(x, y, t));
    },
  },
  {
    id: 'radialWave', name: 'Radial wave', supportsPhase: true,
    evaluate: function radialWave(x, y, t) {
      const phase = (radialWave as PhaseEvaluator).phase ??= (x, y, t) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Wave coordinates must be finite');
        if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
        const radius = Math.hypot(x, y), radians = 6*radius - t;
        if (Number.isFinite(radians)) return radians;
        const turn = 2*Math.PI, period = turn/6;
        if (Number.isFinite(radius)) return 6*(radius % period) - (t % turn);
        // Scale before hypot when even the radius is outside the finite range.
        const scale = Math.max(Math.abs(x), Math.abs(y));
        const factor = Math.hypot(x/scale, y/scale);
        return 6*((scale % (period/factor))*factor) - (t % turn);
      };
      return 0.5 + 0.5*Math.sin(phase(x, y, t));
    },
  },
  {
    id: 'reverseWave', name: 'Reverse wave', supportsPhase: true,
    evaluate: function reverseWave(x, y, t) {
      const phase = (reverseWave as PhaseEvaluator).phase ??= (x, y, t) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Wave coordinates must be finite');
        if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
        const radians = -6*x - t;
        if (Number.isFinite(radians)) return radians;
        const turn = 2*Math.PI;
        return -6*(x % (turn/6)) - (t % turn);
      };
      return 0.5 + 0.5*Math.sin(phase(x, y, t));
    },
  },
  {
    id: 'verticalWave', name: 'Vertical wave', supportsPhase: true,
    evaluate: function verticalWave(x, y, t) {
      const phase = (verticalWave as PhaseEvaluator).phase ??= (x, y, t) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Wave coordinates must be finite');
        if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
        const radians = 6*y - t;
        if (Number.isFinite(radians)) return radians;
        const turn = 2*Math.PI;
        return 6*(y % (turn/6)) - (t % turn);
      };
      return 0.5 + 0.5*Math.sin(phase(x, y, t));
    },
  },
] satisfies { id: string; name: string; evaluate: Formula; expression?: string; supportsSoftness?: boolean; supportsPhase?: boolean }[]).map(shape => ({ ...shape, outputBounds: Object.freeze({ min: 0, max: 1 }), expression: ('expression' in shape ? shape.expression : undefined) ?? shape.evaluate.toString() }));

const phaseEvaluators = new Map<string, PhaseEvaluator>();
for (const preset of sourceFormulas) if (preset.supportsPhase) phaseEvaluators.set(preset.id, preset.evaluate);

// Coordinates are already local; strength and display metadata do not alter wave phase.
function sourcePhaseAt(source: FieldSource, localX: number, localY: number, t: number): number | null {
  const evaluate = phaseEvaluators.get(source.shape);
  if (!evaluate || source.evaluate !== evaluate) return null;
  if (!evaluate.phase) evaluate(0, 0, 0);
  return evaluate.phase!(localX, localY, t);
}

// Trusted JavaScript only. The caller must compile AND invoke inside its timed worker.
function compileJavaScript(code: string): Formula {
  if (typeof code !== 'string' || code.trim() === '') throw new Error('Custom JavaScript must be a function expression');
  let evaluate: unknown;
  try {
    evaluate = new Function(`"use strict"; return (\n${code}\n);`)();
  } catch (error) {
    throw new Error(`Cannot compile custom JavaScript: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof evaluate !== 'function') throw new Error('Custom JavaScript must return a function of (x, y, t, softness)');
  const formula = evaluate as Formula;
  return (x: number, y: number, t: number, softness = 0.12): number => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Custom JavaScript coordinates must be finite');
    if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
    if (!Number.isFinite(softness) || softness <= 0) throw new Error('Softness must be finite and positive');
    const value = formula(x, y, t, softness);
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Custom JavaScript must return a finite number');
    return value;
  };
}

function createCombiner(method: CombineMethod): (values: number[]) => number {
  let initial: number;
  let reduce: (result: number, value: number, count: number) => number;
  switch (method) {
    case 'sum': initial = 0; reduce = (a, b) => a + b; break;
    case 'mean': initial = 0; reduce = (a, b, count) => a + b / count; break;
    case 'max': initial = -Infinity; reduce = (a, b) => Math.max(a, b); break;
    case 'min': initial = Infinity; reduce = (a, b) => Math.min(a, b); break;
    case 'product': initial = 1; reduce = (a, b) => a * b; break;
    case 'rss': initial = 0; reduce = (a, b) => Math.hypot(a, b); break;
    default: throw new Error(`Unknown combine method '${method}'`);
  }
  return values => {
    if (values.length === 0) return 0;
    let result = initial;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (!Number.isFinite(value)) throw new Error('Combined inputs must be finite');
      result = reduce(result, value, values.length);
      if (!Number.isFinite(result)) throw new Error('Combined result is not finite');
    }
    return result;
  };
}

function combineValues(values: number[], method: CombineMethod): number {
  return createCombiner(method)(values);
}

function createSources(): FieldSource[] {
  const blob = sourceFormulas.find(formula => formula.id === 'blob')!;
  const colors = ['#ef6a8a', '#5ab7f4', '#f7c65c'];
  return [
    { id: 'source-1', name: 'Source 1', x: 0.3, y: 0.35, vx: 0.09, vy: 0.04 },
    { id: 'source-2', name: 'Source 2', x: 0.7, y: 0.4, vx: -0.06, vy: 0.08 },
    { id: 'source-3', name: 'Source 3', x: 0.5, y: 0.7, vx: 0.05, vy: -0.09 },
  ].map((source, index) => ({ ...source, color: colors[index], radius: 0.15, strength: 1, softness: 0.12, shape: blob.id, code: blob.expression, evaluate: blob.evaluate }));
}

// n counts samples per axis (endpoints included), field[y][x]; t is simulation seconds.
function sampleLivingField(sources: FieldSource[], n: number, method: CombineMethod, t = 0): number[][] {
  if (!Number.isSafeInteger(n) || n < 2) throw new Error('Grid size n must be an integer of at least 2');
  if (!Number.isFinite(t) || t < 0) throw new Error('Simulation time t must be finite and nonnegative');
  const combine = createCombiner(method);
  const identify = (source: FieldSource): string => `Source '${source.id}' (${source.name})`;
  for (const source of sources) {
    if (![source.x, source.y, source.radius, source.strength].every(Number.isFinite) || source.radius <= 0 || typeof source.evaluate !== 'function') {
      throw new Error(`${identify(source)} requires finite coordinates, strength, a positive radius and an evaluator`);
    }
    if (source.softness !== undefined && (!Number.isFinite(source.softness) || source.softness <= 0)) {
      throw new Error(`${identify(source)} requires finite positive softness`);
    }
  }
  const blob = sourceFormulas.find(formula => formula.id === 'blob')!.evaluate;
  // Only the catalog evaluator is separable; a blob label may carry custom JavaScript.
  // Large strengths can amplify underflow/rounding, so retain direct evaluation there.
  const axes = sources.map(source => {
    if (source.evaluate !== blob || Math.abs(source.strength) > 1e6) return null;
    const x = new Array<number>(n), y = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const localX = (i / (n - 1) - source.x) / source.radius;
      const localY = (i / (n - 1) - source.y) / source.radius;
      x[i] = Math.exp(-(localX * localX));
      y[i] = Math.exp(-(localY * localY));
    }
    return { x, y, centerX: source.x, centerY: source.y, radius: source.radius, sampleStrength: source.strength };
  });
  const noise = sourceFormulas.find(formula => formula.id === 'noise')!.evaluate;
  const fractal = sourceFormulas.find(formula => formula.id === 'fractal')!.evaluate;
  const noiseGrids = sources.map(source => {
    if ((source.evaluate !== noise && source.evaluate !== fractal) || Math.abs(source.strength) > 1e6) return null;
    const evaluate = source.evaluate as PreparedNoiseFormula;
    if (typeof evaluate.prepareGrid !== 'function') return null;
    const sample = evaluate.prepareGrid(source.x, source.y, source.radius, n, t);
    return sample ? { sample, evaluate, centerX: source.x, centerY: source.y, radius: source.radius } : null;
  });
  const boundaryTolerance = 1e6 * Number.EPSILON * 64;
  const contributions = new Array<number>(sources.length);
  const field = new Array<number[]>(n);
  for (let row = 0; row < n; row++) {
    const output = field[row] = new Array<number>(n);
    for (let column = 0; column < n; column++) {
      for (let i = 0; i < sources.length; i++) {
        const source = sources[i];
        let axis = axes[i];
        // Custom evaluators may edit another source between samples.
        if (axis && (source.evaluate !== blob || source.x !== axis.centerX || source.y !== axis.centerY || source.radius !== axis.radius || Math.abs(source.strength) > 1e6)) {
          axis = axes[i] = null;
        }
        if (axis) axis.sampleStrength = source.strength;
        let grid = noiseGrids[i];
        if (grid && (source.evaluate !== grid.evaluate || source.x !== grid.centerX || source.y !== grid.centerY || source.radius !== grid.radius || Math.abs(source.strength) > 1e6)) grid = noiseGrids[i] = null;
        try {
          let value = source.strength * (axis
            ? axis.x[column] * axis.y[row]
            : grid ? grid.sample(column, row)
            : source.evaluate((column / (n - 1) - source.x) / source.radius, (row / (n - 1) - source.y) / source.radius, t, source.softness ?? 0.12));
          // Preserve the hard safety boundary despite separable rounding near its limit.
          if (axis && Math.abs(Math.abs(value) - 1e6) < boundaryTolerance) {
            value = source.strength * source.evaluate((column / (n - 1) - source.x) / source.radius, (row / (n - 1) - source.y) / source.radius, t, source.softness ?? 0.12);
          }
          if (!Number.isFinite(value) || Math.abs(value) > 1e6) throw new Error('Contribution must be finite with magnitude at most 1e6');
          contributions[i] = value;
        } catch (error) {
          throw new Error(`${identify(source)} at sample [${column}, ${row}]: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      try {
        let value = combine(contributions);
        if (Math.abs(Math.abs(value) - 1e6) < boundaryTolerance) {
          for (let i = 0; i < sources.length; i++) {
            const axis = axes[i];
            if (axis) {
              contributions[i] = axis.sampleStrength * blob((column / (n - 1) - axis.centerX) / axis.radius, (row / (n - 1) - axis.centerY) / axis.radius, t);
            }
          }
          value = combine(contributions);
        }
        if (Math.abs(value) > 1e6) throw new Error('Magnitude exceeds 1e6');
        output[column] = value;
      } catch (error) {
        throw new Error(`Combined sample [${column}, ${row}] from sources [${sources.map(source => source.id).join(', ')}]: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return field;
}

function orbitalPosition(path: OrbitPath): { x: number; y: number } {
  if (!path || ![path.cx, path.cy, path.rx, path.ry, path.angle, path.phase, path.speed].every(Number.isFinite) || path.rx < 0 || path.ry < 0) {
    throw new Error('Orbit path requires finite center, radii, angle, phase and speed, with nonnegative radii');
  }
  const cosine = Math.cos(path.angle), sine = Math.sin(path.angle);
  // A circle's exact radius avoids rejecting tangent circles through sin/cos roundoff.
  const extentX = path.rx === path.ry ? path.rx : Math.hypot(path.rx*cosine, path.ry*sine);
  const extentY = path.rx === path.ry ? path.ry : Math.hypot(path.rx*sine, path.ry*cosine);
  if (path.cx - extentX < 0 || path.cx + extentX > 1 || path.cy - extentY < 0 || path.cy + extentY > 1) {
    throw new Error('Entire orbit ellipse must fit within [0, 1]');
  }
  const x = path.rx*Math.cos(path.phase), y = path.ry*Math.sin(path.phase);
  // The validated envelope fits; clamp only floating-point rounding at an exact boundary.
  return { x: Math.max(0, Math.min(1, path.cx + x*cosine - y*sine)), y: Math.max(0, Math.min(1, path.cy + x*sine + y*cosine)) };
}

function validateWanderRegion(region: WanderRegion): void {
  if (!region || ![region.cx, region.cy, region.inner, region.outer, region.rate].every(Number.isFinite) || region.inner < 0 || region.outer <= region.inner || region.rate < 0) {
    throw new Error('Wander region requires finite values, 0 <= inner < outer, and a nonnegative rate');
  }
  if (region.cx - region.outer < 0 || region.cx + region.outer > 1 || region.cy - region.outer < 0 || region.cy + region.outer > 1) {
    throw new Error('Entire wander region must fit within [0, 1]');
  }
}

function advanceSources(sources: FieldSource[], dt: number, motion: MotionMode, target?: { x: number; y: number }, time = 0, settings: MotionSettings = defaultMotionSettings): void {
  if (!Number.isFinite(dt) || dt < 0) throw new Error('Time dt must be finite and nonnegative');
  if (!Number.isFinite(time) || time < 0) throw new Error('Simulation time must be finite and nonnegative');
  if (!settings || typeof settings !== 'object') throw new Error('Motion settings must be a complete configuration');
  for (const [key, min, max] of motionSettingBounds) {
    if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) throw new Error(`Motion setting '${key}' must be finite in [${min}, ${max}]`);
  }
  if (target !== undefined && (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y) || target.x < 0 || target.x > 1 || target.y < 0 || target.y > 1)) throw new Error('Motion target must have finite coordinates in [0, 1]');
  if (dt === 0) return;
  if (!['drift', 'attract', 'repel', 'orbit', 'cursor', 'still', 'collapse', 'vortex', 'flow', 'wander'].includes(motion)) throw new Error(`Unknown motion mode '${motion}'`);
  const steps = Math.ceil(dt / (1 / 30));
  // Reject unbounded catch-up work rather than silently dropping elapsed time.
  if (steps > 100000) throw new Error('Time dt exceeds the 100000-substep simulation limit');
  const low = 0.02, high = 0.98, speedLimit = 0.3;
  const states = sources.map(source => {
    if (![source.x, source.y, source.vx, source.vy].every(Number.isFinite) || source.x < 0 || source.x > 1 || source.y < 0 || source.y > 1) {
      throw new Error(`Source '${source.id}' (${source.name}) requires finite motion state and coordinates in [0, 1]`);
    }
    if (motion === 'attract' && (!Number.isFinite(source.radius) || source.radius <= 0)) {
      throw new Error(`Source '${source.id}' (${source.name}) requires a finite positive radius for cluster motion`);
    }
    return { x: motion === 'orbit' || motion === 'wander' ? source.x : Math.max(low, Math.min(high, source.x)), y: motion === 'orbit' || motion === 'wander' ? source.y : Math.max(low, Math.min(high, source.y)), vx: source.vx, vy: source.vy };
  });
  if (motion === 'wander') {
    const fallback: WanderRegion = { cx: 0.5, cy: 0.5, inner: 0, outer: 0.4, rate: 1 };
    const data = sources.map((source, index) => {
      const region = source.wander === undefined ? fallback : source.wander;
      try { validateWanderRegion(region); }
      catch (error) { throw new Error(`Source '${source.id}' (${source.name}): ${error instanceof Error ? error.message : String(error)}`); }
      let hash = 2166136261;
      const key = String(source.id || index);
      for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
      // Avalanche neighboring IDs before deriving headings and noise offsets.
      hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
      hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
      hash = (hash ^ (hash >>> 16)) >>> 0;
      return { region: { ...region }, phase: hash/0x100000000*2*Math.PI,
        offsetX: (hash & 0xffff)/65536*13.7 + 0.137, offsetY: (hash >>> 16)/65536*11.9 + 0.731,
        speed: Math.min(speedLimit, region.outer*region.rate*0.5) };
    });
    const limit = (state: typeof states[number], speed: number): void => {
      if (speed === 0) { state.vx = 0; state.vy = 0; return; }
      const scale = Math.max(Math.abs(state.vx), Math.abs(state.vy));
      if (scale === 0) return;
      const norm = Math.hypot(state.vx/scale, state.vy/scale);
      if (scale > speed/norm) { state.vx = state.vx/scale*(speed/norm); state.vy = state.vy/scale*(speed/norm); }
    };
    const constrain = (state: typeof states[number], item: typeof data[number]): void => {
      const region = item.region, dx = state.x-region.cx, dy = state.y-region.cy, radius = Math.hypot(dx, dy);
      if (radius >= region.inner && radius <= region.outer) return;
      const ux = radius > 0 ? dx/radius : Math.cos(item.phase), uy = radius > 0 ? dy/radius : Math.sin(item.phase);
      const boundary = radius < region.inner ? region.inner : region.outer;
      state.x = Math.max(0, Math.min(1, region.cx + ux*boundary)); state.y = Math.max(0, Math.min(1, region.cy + uy*boundary));
      const outward = state.vx*ux + state.vy*uy;
      if ((radius > region.outer && outward > 0) || (radius < region.inner && outward < 0)) { state.vx -= outward*ux; state.vy -= outward*uy; }
    };
    for (let i = 0; i < states.length; i++) { limit(states[i], data[i].speed); constrain(states[i], data[i]); }
    const noise = sourceFormulas.find(preset => preset.id === 'noise')!.evaluate;
    const step = dt/steps, steering = 1-Math.exp(-4*step);
    for (let tick = 0; tick < steps; tick++) for (let i = 0; i < states.length; i++) {
      const state = states[i], item = data[i], region = item.region;
      if (region.rate === 0) continue;
      const sampleTime = time + tick*step, dx = state.x-region.cx, dy = state.y-region.cy, radius = Math.hypot(dx, dy);
      const ux = radius > 0 ? dx/radius : Math.cos(item.phase), uy = radius > 0 ? dy/radius : Math.sin(item.phase);
      const preferred = region.inner + (region.outer-region.inner)*(0.5 + 0.2*Math.sin(sampleTime*0.45 + item.phase));
      const restoring = 0.9*(preferred-radius)/region.outer, heading = sampleTime*0.7 + item.phase;
      // Per-ID noise and a moving heading keep cores alive without prescribing an orbit.
      const vx = item.speed*(1.6*(noise(dx/region.outer + item.offsetX, dy/region.outer + item.offsetY, sampleTime)-0.5) + 0.2*Math.cos(heading) + restoring*ux);
      const vy = item.speed*(1.6*(noise(dx/region.outer + item.offsetY + 17.3, dy/region.outer - item.offsetX - 11.7, sampleTime)-0.5) + 0.2*Math.sin(heading) + restoring*uy);
      state.vx += (vx-state.vx)*steering; state.vy += (vy-state.vy)*steering;
      limit(state, item.speed);
      state.x += state.vx*step; state.y += state.vy*step;
      // Soft restoring acts first; projection only enforces the hard annular constraint.
      constrain(state, item);
    }
    for (let i = 0; i < sources.length; i++) Object.assign(sources[i], states[i]);
    return;
  }
  if (motion === 'still') return;
  if (motion === 'orbit') {
    // Exact rotation at 0.4 rad/s; shorten radius only when the rotated point leaves the square.
    const angle = dt * 0.4, cosine = Math.cos(angle), sine = Math.sin(angle);
    const paths = new Array<OrbitPath | undefined>(sources.length);
    for (let i = 0; i < states.length; i++) {
      const state = states[i], path = sources[i].orbit;
      if (path !== undefined) {
        try {
          orbitalPosition(path);
          const delta = path.speed*dt;
          let phase = path.phase + delta;
          if (!Number.isFinite(phase)) {
            const turn = 2*Math.PI;
            const change = Number.isFinite(delta) ? delta % turn : (dt % (turn/Math.abs(path.speed)))*path.speed;
            phase = ((path.phase % turn) + change) % turn;
          }
          const next = { ...path, phase }, position = orbitalPosition(next);
          const cosine = Math.cos(next.angle), sine = Math.sin(next.angle);
          const dx = -next.rx*Math.sin(phase), dy = next.ry*Math.cos(phase);
          const vx = (dx*cosine - dy*sine)*next.speed, vy = (dx*sine + dy*cosine)*next.speed;
          state.x = position.x; state.y = position.y;
          state.vx = vx === 0 ? 0 : vx; state.vy = vy === 0 ? 0 : vy;
          paths[i] = next;
        } catch (error) {
          throw new Error(`Source '${sources[i].id}' (${sources[i].name}): ${error instanceof Error ? error.message : String(error)}`);
        }
        continue;
      }
      const x = state.x - 0.5, y = state.y - 0.5;
      let dx = x*cosine - y*sine, dy = x*sine + y*cosine;
      const extent = Math.max(Math.abs(dx), Math.abs(dy));
      if (extent > 0.5) { const scale = 0.5 / extent; dx *= scale; dy *= scale; }
      state.x = Math.max(0, Math.min(1, 0.5 + dx)); state.y = Math.max(0, Math.min(1, 0.5 + dy));
      state.vx = -0.4 * dy; state.vy = 0.4 * dx;
    }
    for (let i = 0; i < sources.length; i++) {
      Object.assign(sources[i], states[i]);
      if (paths[i]) sources[i].orbit = paths[i];
    }
    return;
  }
  const capSpeed = (state: { vx: number; vy: number }): void => {
    const scale = Math.max(Math.abs(state.vx), Math.abs(state.vy));
    if (scale === 0) return;
    const norm = Math.hypot(state.vx / scale, state.vy / scale);
    if (scale > speedLimit / norm) {
      state.vx = (state.vx / scale) * (speedLimit / norm);
      state.vy = (state.vy / scale) * (speedLimit / norm);
    }
  };
  states.forEach(capSpeed);
  const step = dt / steps;
  const damping = motion === 'attract' ? Math.exp(-0.8*step) : motion === 'vortex' ? Math.exp(-0.7*step) : 1;
  const noise = motion === 'flow' || (motion === 'attract' && settings.activity > 0) ? sourceFormulas.find(preset => preset.id === 'noise')!.evaluate : null;
  for (let tick = 0; tick < steps; tick++) {
    const forces = states.map(() => ({ x: 0, y: 0 }));
    if (motion === 'attract') {
      for (let i = 0; i < states.length; i++) for (let j = i + 1; j < states.length; j++) {
        const dx = states[j].x - states[i].x, dy = states[j].y - states[i].y;
        const distance = Math.hypot(dx, dy);
        const spacing = Math.max(0.04, Math.min(0.35, 0.8*(sources[i].radius + sources[j].radius)))*settings.spacing;
        // A zero at the desired spacing joins long-range cohesion to soft core repulsion.
        const force = settings.cohesion*(0.4*distance - 0.4*spacing*Math.E*Math.exp(-((distance/spacing)**2)));
        // Opposed pair forces conserve the center and separate even exactly coincident sources.
        const angle = (i + 1)*2.399963229728653 + (j + 1)*1.618033988749895;
        const ux = distance > 0 ? dx/distance : Math.cos(angle), uy = distance > 0 ? dy/distance : Math.sin(angle);
        const fx = ux*force, fy = uy*force;
        forces[i].x += fx; forces[i].y += fy;
        forces[j].x -= fx; forces[j].y -= fy;
      }
      if (settings.activity > 0 && states.length > 0) {
        let centerX = 0, centerY = 0;
        for (const state of states) { centerX += state.x / states.length; centerY += state.y / states.length; }
        for (let i = 0; i < states.length; i++) {
          const state = states[i], sampleTime = time + tick*step;
          // Coherent wandering transports the cluster; gentle circulation keeps its separated core alive.
          forces[i].x += settings.activity*(0.12*(noise!(state.x*3 + 7.1, state.y*3 - 2.3, sampleTime) - 0.5) - 0.25*(state.y - centerY));
          forces[i].y += settings.activity*(0.12*(noise!(state.x*3 - 11.7, state.y*3 + 17.3, sampleTime) - 0.5) + 0.25*(state.x - centerX));
        }
      }
    } else if (motion === 'vortex') {
      for (let i = 0; i < states.length; i++) {
        const dx = states[i].x - 0.5, dy = states[i].y - 0.5, radius = Math.hypot(dx, dy);
        const angle = (i + 1)*2.399963229728653;
        const ux = radius > 0 ? dx/radius : Math.cos(angle), uy = radius > 0 ? dy/radius : Math.sin(angle);
        // Scale the breathing amplitude at small radii so the target stays positive.
        const desiredRadius = settings.vortexRadius + Math.min(0.06, settings.vortexRadius*0.5)*Math.sin((time + tick*step)*0.7 + angle);
        const radial = 0.8*(desiredRadius - radius);
        forces[i].x = radial*ux - 0.1*settings.swirl*uy;
        forces[i].y = radial*uy + 0.1*settings.swirl*ux;
      }
    } else if (motion === 'flow') {
      for (let i = 0; i < states.length; i++) {
        const state = states[i], currentTime = time + tick*step;
        let sampleTime = currentTime*settings.flowChange;
        // Wrap the kernel's temporal period before scaling only if the product overflows.
        if (!Number.isFinite(sampleTime)) sampleTime = (currentTime % (0x100000000 / 0.2 / settings.flowChange))*settings.flowChange;
        // Two decorrelated channels reuse the native 3D kernel; no grid sampling is involved.
        const vx = 0.8*(noise!(state.x*settings.flowScale, state.y*settings.flowScale, sampleTime) - 0.5);
        const vy = 0.8*(noise!(state.x*settings.flowScale + 17.3, state.y*settings.flowScale - 11.7, sampleTime) - 0.5);
        forces[i].x = 4*(vx - state.vx); forces[i].y = 4*(vy - state.vy);
      }
    } else if (motion === 'cursor') {
      for (let i = 0; i < states.length; i++) {
        const dx = (target?.x ?? 0.5) - states[i].x, dy = (target?.y ?? 0.5) - states[i].y;
        const softened = dx*dx + dy*dy + 0.05 ** 2;
        const factor = 0.002 / (softened * Math.sqrt(softened));
        forces[i].x = dx*factor; forces[i].y = dy*factor;
      }
    } else if (motion === 'collapse' || motion === 'repel') {
      for (let i = 0; i < states.length; i++) for (let j = i + 1; j < states.length; j++) {
        const dx = states[j].x - states[i].x, dy = states[j].y - states[i].y;
        const softened = dx * dx + dy * dy + 0.05 ** 2;
        const factor = (motion === 'collapse' ? 1 : -1) * 0.002 / (softened * Math.sqrt(softened));
        const fx = dx * factor, fy = dy * factor;
        forces[i].x += fx; forces[i].y += fy;
        forces[j].x -= fx; forces[j].y -= fy;
      }
    }
    for (let i = 0; i < states.length; i++) {
      const state = states[i];
      state.vx = (state.vx + forces[i].x * step)*damping; state.vy = (state.vy + forces[i].y * step)*damping;
      capSpeed(state);
      state.x += state.vx * step; state.y += state.vy * step;
      if (state.x <= low) { state.x = 2 * low - state.x; state.vx = Math.abs(state.vx); }
      if (state.x >= high) { state.x = 2 * high - state.x; state.vx = -Math.abs(state.vx); }
      if (state.y <= low) { state.y = 2 * low - state.y; state.vy = Math.abs(state.vy); }
      if (state.y >= high) { state.y = 2 * high - state.y; state.vy = -Math.abs(state.vy); }
    }
  }
  for (let i = 0; i < sources.length; i++) Object.assign(sources[i], states[i]);
}

import type { OrbitalProducer, Vec3 } from './complex-field';
import type { ComplexFieldObject, FieldDocument, FieldObjectDefinition } from './field-document';

type OrbitalObject = ComplexFieldObject & Readonly<{ producer: OrbitalProducer }>;
/** The scene's switched-on orbitals, which make one electron cloud together, or why they make none. */
export function cloudOrbitals(
  { root, symmetry }: Pick<FieldDocument, 'root' | 'symmetry'>,
  poses: Readonly<Record<string, Readonly<{ removed?: boolean }> | undefined>> = {},
): readonly OrbitalObject[] | string {
  let together = true;
  const visit = (node: FieldObjectDefinition): readonly OrbitalObject[] => {
    if (!node.enabled || poses[node.id]?.removed) {
      return [];
    }
    if (node.kind !== 'group') {
      return node.kind === 'complex-field' && node.producer.kind === 'orbital' ? [node as OrbitalObject] : [];
    }
    const found = node.children.map(visit).filter((orbitals) => orbitals.length > 0);
    together &&= found.length < 2 || node.aggregate?.kind === 'coherent-amplitude';
    return found.flat();
  };
  const orbitals = visit(root);
  return !orbitals.length
    ? 'Switch an orbital on to see its cloud.'
    : !together
      ? 'The cloud needs all orbitals in one group that adds their waves.'
      : symmetry
        ? 'The cloud shows only without mirror lines.'
        : orbitals;
}

/** One hydrogen state of a scene, as its GPU record has it (`packComplexProducer`): a point w of the scene, its height
 * toward the viewer third, lies at origin + dx·w.x + dy·w.y + dz·w.z in the atom's own axes, in Bohr radii. */
export type CloudState = Readonly<{
  n: number;
  l: number;
  m: number;
  /** With its phase of now. */
  coefficient: readonly [number, number];
  origin: Vec3;
  dx: Vec3;
  dy: Vec3;
  dz: Vec3;
}>;

const factorial = (k: number): number => (k <= 1 ? 1 : k * factorial(k - 1));
const length = ([x, y, z]: Vec3) => Math.hypot(x, y, z);

/** The radial part R of a hydrogen state, r in Bohr radii. */
function radial(n: number, l: number, r: number): number {
  const x = (2 * r) / n,
    degree = n - l - 1;
  let sum = 0;
  for (let k = 0; k <= degree; k++) {
    sum += (factorial(n + l) * (-x) ** k) / (factorial(degree - k) * factorial(2 * l + 1 + k) * factorial(k));
  }
  return (
    Math.sqrt(((2 / n) ** 3 * factorial(degree)) / (2 * n * factorial(n + l))) *
    Math.exp(-x / 2) *
    x ** l *
    sum
  );
}
/** Y without its turning factor e^(imφ), Condon–Shortley signs included. */
function polar(l: number, m: number, cosine: number): number {
  const k = Math.abs(m);
  let previous = 0,
    value = 1;
  for (let i = 1; i <= k; i++) {
    value *= -(2 * i - 1) * Math.sqrt(Math.max(0, 1 - cosine * cosine));
  }
  for (let i = k + 1; i <= l; i++) {
    [previous, value] = [value, ((2 * i - 1) * cosine * value - (i + k - 1) * previous) / (i - k)];
  }
  const norm = Math.sqrt((((2 * l + 1) / (4 * Math.PI)) * factorial(l - k)) / factorial(l + k));
  return (m < 0 && k % 2 ? -1 : 1) * norm * value;
}

/** Where a density is found: for a share from 0 to 1 the place below which that much of it lies. */
function inverse(density: (at: number) => number, from: number, to: number, steps = 800) {
  const sums = new Float64Array(steps + 1),
    step = (to - from) / steps;
  for (let i = 0; i < steps; i++) {
    sums[i + 1] = sums[i] + density(from + (i + 0.5) * step);
  }
  return (share: number) => {
    const goal = share * sums[steps];
    let low = 0,
      high = steps;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (sums[middle] <= goal) {
        low = middle;
      } else {
        high = middle;
      }
    }
    return from + (low + (goal - sums[low]) / (sums[high] - sums[low] || 1)) * step;
  };
}
/** The i-th of points that fill 0 to 1 evenly, a different way for each prime base. */
function spread(i: number, base: number): number {
  let result = 0;
  for (let share = 1 / base; i > 0; share /= base) {
    result += (i % base) * share;
    i = Math.floor(i / base);
  }
  return result;
}

const sampleCount = 6000;
/** Halvings of the density a bin of the histogram spans, and the lowest density it holds, as a power of two. */
const binWidth = 0.05,
  lowest = -90,
  binCount = 2200;

export type OrbitalCloud = Readonly<{
  /** World point of the nucleus, or of the middle between several. */
  centre: Vec3;
  /** The line the picture is cut along: the atom's own axis, or the line through two nuclei. */
  axis: Vec3;
  /**
   * The density at the skin that has `share` of the electron inside, and the radius around `centre` past which it is
   * lower everywhere, in world units.
   */
  skin(
    coefficients: readonly (readonly [number, number])[],
    share: number,
  ): Readonly<{ level: number; reach: number }>;
}>;

/**
 * Measures the cloud |Σ c·ψ|² of states around one or more nuclei. Points are drawn where the single states are dense,
 * so that few are enough; only `skin` depends on the phases, which change all the time.
 */
export function measureCloud(states: readonly CloudState[]): OrbitalCloud {
  const atoms = states.map((state) => {
      const { n, l, m, dx, dy, dz, origin, coefficient } = state,
        scale = length(dx),
        /** A place in the atom's axes, in world units from its nucleus: the axes are a turn times `scale`. */
        back = (p: Vec3): Vec3 =>
          [dx, dy, dz].map((d) => (d[0] * p[0] + d[1] * p[1] + d[2] * p[2]) / scale ** 2) as unknown as Vec3,
        nucleus = back(origin).map((v) => -v) as unknown as Vec3;
      let steepest = 0;
      for (let i = 0; i <= 200; i++) {
        steepest = Math.max(steepest, Math.abs(polar(l, m, i / 100 - 1)));
      }
      return {
        n,
        l,
        m,
        scale,
        back,
        nucleus,
        steepest,
        weight: Math.hypot(...coefficient) ** 2 / scale ** 3,
        state,
      };
    }),
    whole = atoms.reduce((sum, { weight }) => sum + weight, 0);
  const nuclei = atoms.map(({ nucleus }) => nucleus),
    centre = [0, 1, 2].map(
      (axis) => nuclei.reduce((sum, nucleus) => sum + nucleus[axis], 0) / Math.max(1, nuclei.length),
    ) as unknown as Vec3,
    apart = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]) as unknown as Vec3,
    other = nuclei.find((nucleus) => length(apart(nucleus, nuclei[0])) > 1e-6),
    along = other ? apart(other, nuclei[0]) : atoms[0] ? atoms[0].back([0, 0, 1]) : ([0, 0, 1] as const),
    axis = along.map((v) => v / length(along)) as unknown as Vec3;

  // Per point and state its amplitude, and per point the world volume it stands for.
  const amplitudes = new Float32Array(2 * sampleCount * atoms.length),
    volumes = new Float32Array(sampleCount);
  let count = 0;
  for (const { n, l, m, back, nucleus, weight } of atoms) {
    const radius = inverse((r) => (r * radial(n, l, r)) ** 2, 0, 7 * n * n + 14),
      cosine = inverse((c) => polar(l, m, c) ** 2, -1, 1),
      own = Math.min(sampleCount - count, Math.round((sampleCount * weight) / (whole || 1)));
    for (let i = 1; i <= own; i++, count++) {
      const r = radius(spread(i, 2)),
        c = cosine(spread(i, 3)),
        turn = 2 * Math.PI * spread(i, 5),
        s = r * Math.sqrt(1 - c * c),
        place = back([s * Math.cos(turn), s * Math.sin(turn), r * c]).map(
          (v, k) => v + nucleus[k],
        ) as unknown as Vec3;
      let chance = 0;
      atoms.forEach((atom, k) => {
        const { origin, dx, dy, dz } = atom.state,
          [x, y, z] = [0, 1, 2].map(
            (at) => origin[at] + dx[at] * place[0] + dy[at] * place[1] + dz[at] * place[2],
          ),
          distance = Math.hypot(x, y, z),
          size = radial(atom.n, atom.l, distance) * polar(atom.l, atom.m, distance ? z / distance : 1),
          phase = atom.m * Math.atan2(y, x);
        amplitudes[2 * (count * atoms.length + k)] = size * Math.cos(phase);
        amplitudes[2 * (count * atoms.length + k) + 1] = size * Math.sin(phase);
        chance += (atom.weight / whole) * atom.scale ** 3 * size ** 2;
      });
      volumes[count] = 1 / chance;
    }
  }
  // The most each state can have at a distance from its nucleus, in steps out to where nothing is left.
  const rings = 400,
    far = Math.max(0, ...atoms.map(({ n, scale }) => (7 * n * n + 14) / scale)),
    most = atoms.map(({ n, l, scale, steepest }) =>
      Float64Array.from(
        { length: rings + 1 },
        (_, i) => steepest * Math.abs(radial(n, l, (i / rings) * far * scale)),
      ),
    ),
    apartMost = Math.max(0, ...nuclei.map((nucleus) => length(apart(nucleus, centre))));

  return {
    centre,
    axis,
    skin(coefficients, share) {
      const bins = new Float64Array(binCount),
        turned = Float64Array.from(coefficients.flat());
      let total = 0;
      for (let i = 0; i < count; i++) {
        let re = 0,
          im = 0;
        for (let k = 0; k < atoms.length; k++) {
          const a = turned[2 * k],
            b = turned[2 * k + 1],
            at = 2 * (i * atoms.length + k),
            x = amplitudes[at],
            y = amplitudes[at + 1];
          re += a * x - b * y;
          im += a * y + b * x;
        }
        const density = re * re + im * im,
          held = density * volumes[i],
          bin = Math.max(0, Math.min(binCount - 1, Math.floor((Math.log2(density) - lowest) / binWidth)));
        bins[bin] += held;
        total += held;
      }
      if (!(total > 0)) {
        return { level: 1, reach: 0 };
      }
      let left = share * total,
        bin = binCount - 1;
      while (bin > 0 && bins[bin] < left) {
        left -= bins[bin--];
      }
      const level = 2 ** (lowest + (bin + 1 - (bins[bin] ? left / bins[bin] : 0)) * binWidth);
      // No direction holds more than every state at its densest and all in step.
      let ring = rings;
      while (
        ring > 0 &&
        most.reduce((sum, own, k) => sum + Math.hypot(...coefficients[k]) * own[ring], 0) ** 2 < 0.5 * level
      ) {
        ring--;
      }
      return { level, reach: ((ring + 1) / rings) * far + apartMost };
    },
  };
}

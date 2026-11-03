import type { FieldGeneration } from './field-generation';

export type ProbePoint = readonly [number, number];
export type ScalarProbePlan = Readonly<{
  points: readonly ProbePoint[];
  reconstruction: readonly Readonly<{
    indices: readonly [number, number, number, number];
    u: number;
    v: number;
  }>[];
}>;
export type ScalarObservation = Readonly<{ time: number; value: number | null; generation: FieldGeneration }>;
export type ScalarProbeWorkspace = Readonly<{
  point: ProbePoint | null;
  line: readonly [ProbePoint, ProbePoint] | null;
  recording: boolean;
}>;

export function validateProbePoint(point: ProbePoint): void {
  if (
    !Array.isArray(point) ||
    point.length !== 2 ||
    !Array.from(point).every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
  ) {
    throw Error('Probe coordinates must be finite values in [0, 1]');
  }
}
export function validateScalarProbeWorkspace(probes: ScalarProbeWorkspace): void {
  if (!probes || typeof probes.recording !== 'boolean') {
    throw Error('Invalid probe workspace');
  }
  if (probes.point !== null) {
    validateProbePoint(probes.point);
  }
  if (probes.line !== null) {
    if (!Array.isArray(probes.line) || probes.line.length !== 2) {
      throw Error('Probe line requires two endpoints');
    }
    Array.from(probes.line).forEach(validateProbePoint);
  }
}

/** Query actual lattice values; reconstruction is a bounded observation, never a CPU field evaluator. */
export function planScalarProbe(positions: readonly ProbePoint[], samples: number): ScalarProbePlan {
  if (
    !Array.isArray(positions) ||
    positions.length > 64 ||
    !Number.isInteger(samples) ||
    samples < 2 ||
    samples > 1024
  ) {
    throw Error('Probe requires at most 64 positions and 2..1024 samples per axis');
  }
  const points: ProbePoint[] = [],
    index = new Map<string, number>();
  const lattice = (x: number, y: number): number => {
    const key = `${x},${y}`;
    let id = index.get(key);
    if (id === undefined) {
      id = points.length;
      index.set(key, id);
      points.push([x, y]);
    }
    return id;
  };
  const reconstruction = Array.from(positions, (point) => {
    validateProbePoint(point);
    const x = point[0] * (samples - 1),
      y = point[1] * (samples - 1),
      ix = Math.min(samples - 2, Math.floor(x)),
      iy = Math.min(samples - 2, Math.floor(y));
    return {
      indices: [lattice(ix, iy), lattice(ix + 1, iy), lattice(ix, iy + 1), lattice(ix + 1, iy + 1)] as const,
      u: x - ix,
      v: y - iy,
    };
  });
  return { points, reconstruction };
}
export function resolveScalarProbe(plan: ScalarProbePlan, values: Float32Array): number[] {
  if (values.length !== plan.points.length || !values.every(Number.isFinite)) {
    throw Error('Probe result must contain every requested finite lattice sample');
  }
  return plan.reconstruction.map(
    ({ indices: [a, b, c, d], u, v }) =>
      (values[a] * (1 - u) + values[b] * u) * (1 - v) + (values[c] * (1 - u) + values[d] * u) * v,
  );
}
export function scalarLinePoints(start: ProbePoint, end: ProbePoint): ProbePoint[] {
  validateProbePoint(start);
  validateProbePoint(end);
  if (start[0] === end[0] && start[1] === end[1]) {
    return [start];
  }
  return Array.from({ length: 64 }, (_, index) =>
    index === 0
      ? start
      : index === 63
        ? end
        : [start[0] + ((end[0] - start[0]) * index) / 63, start[1] + ((end[1] - start[1]) * index) / 63],
  );
}
export function appendScalarObservation(
  history: readonly ScalarObservation[],
  next: ScalarObservation,
): readonly ScalarObservation[] {
  const last = history.at(-1);
  if (last && next.time < last.time) {
    return [next];
  }
  return [...(last?.time === next.time ? history.slice(0, -1) : history).slice(-511), next];
}

import type { FieldGeneration } from './field-generation';

export type ProbePoint = readonly [number, number];
/** Where a point or line starts when first placed, in world units; the ribbon Point and Line start share them. */
export const defaultProbePoint: ProbePoint = [0.5, 0.5];
export const defaultProbeLine: readonly [ProbePoint, ProbePoint] = [
  [0, 0.5],
  [1, 0.5],
];
export type ScalarObservation = Readonly<{ time: number; value: number | null; generation: FieldGeneration }>;
export type ScalarProbeWorkspace = Readonly<{
  point: ProbePoint | null;
  line: readonly [ProbePoint, ProbePoint] | null;
  recording: boolean;
}>;

export function validateProbePoint(point: ProbePoint): void {
  if (!Array.isArray(point) || point.length !== 2 || !Array.from(point).every(Number.isFinite)) {
    throw Error('Probe coordinates must be finite');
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
/** `replaceLatest` says the sample replaces the latest point whatever its time; unset, only a same-time one does. */
export function appendScalarObservation(
  history: readonly ScalarObservation[],
  next: ScalarObservation,
  replaceLatest = history.at(-1)?.time === next.time,
): readonly ScalarObservation[] {
  const last = history.at(-1);
  if (last && next.time < last.time) {
    return [next];
  }
  return [...(replaceLatest ? history.slice(0, -1) : history).slice(-511), next];
}

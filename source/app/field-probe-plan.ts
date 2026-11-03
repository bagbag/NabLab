import { sameFieldGeneration, type FieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import type { MainWorkspace } from '../model/field-workspace';
import {
  appendScalarObservation,
  scalarLinePoints,
  validateProbePoint,
  type ProbePoint,
  type ScalarObservation,
} from '../model/scalar-probes';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from '../runtime/field-gpu-layout';
import type { FieldSessionObservation, FieldSessionOutput } from '../runtime/field-session-protocol';

export type FieldProbeRequest = Readonly<{
  id: string;
  output: FieldRef<ScalarSelection>;
  latticeId: number;
  generation: FieldGeneration;
  time: number;
  /** Normalized world positions passed to FieldSession.gather, never lattice-node coordinates. */
  points: readonly ProbePoint[];
  pointIndex: number | null;
  lineIndices: readonly number[] | null;
}>;
export type FieldProbeGather = Readonly<{
  request: FieldProbeRequest;
  result: FieldSessionObservation;
}>;
export type FieldProbePlanInput = Readonly<{
  probes: MainWorkspace['probes'];
  outputs: readonly FieldSessionOutput[];
  generation: FieldGeneration;
  time: number;
  pointHistory?: readonly ScalarObservation[];
  gathered?: FieldProbeGather;
}>;
export type FieldProbePlan = Readonly<{
  requests: readonly FieldProbeRequest[];
  unavailable: readonly Readonly<{
    probe: 'point' | 'line';
    reason: 'unsupported-output' | 'missing-output' | 'ambiguous-output';
  }>[];
  pointReading: ScalarObservation | null;
  lineReading: Readonly<{
    time: number;
    generation: FieldGeneration;
    values: readonly (number | null)[];
  }> | null;
  pointHistory: readonly ScalarObservation[];
  acceptedGather: boolean;
  rejectedGather?: 'request' | 'kind' | 'output' | 'lattice' | 'generation' | 'sample-count';
}>;

type ProbeRole = 'point' | 'line';
type MutableRequest = {
  output: FieldRef<ScalarSelection>;
  latticeId: number;
  generation: FieldGeneration;
  time: number;
  points: ProbePoint[];
  pointIndex: number | null;
  lineIndices: number[] | null;
};
type RoleIntent = Readonly<{
  role: ProbeRole;
  output: FieldRef;
  points: readonly ProbePoint[];
}>;

function scalarRef(ref: FieldRef): ref is FieldRef<ScalarSelection> {
  return ref.kind === 'scalar';
}

function generationKey(generation: FieldGeneration): readonly [number, number, number] {
  return [generation.session, generation.document, generation.tick];
}

function pointKey(point: ProbePoint): string {
  return `${point[0]},${point[1]}`;
}

function requestId(request: Omit<FieldProbeRequest, 'id'>): string {
  return JSON.stringify([
    fieldRefKey(request.output),
    request.latticeId,
    generationKey(request.generation),
    request.time,
    request.points,
    request.pointIndex,
    request.lineIndices,
  ]);
}

function sameRequest(a: FieldProbeRequest, b: FieldProbeRequest): boolean {
  return a.id === b.id && a.id === requestId(a) && b.id === requestId(b);
}

function valueOf(sample: FieldGpuSample): number | null {
  const value = sample.components[0];
  return sample.kind === FIELD_GPU_SAMPLE_ABI.scalarKind &&
    sample.nativeValid &&
    !sample.numericReject &&
    Number.isFinite(value)
    ? value
    : null;
}

/** Builds bounded world-coordinate gathers from committed output descriptors. */
export function planFieldProbes(input: FieldProbePlanInput): FieldProbePlan {
  const { probes, outputs, generation, time } = input;
  if (!Number.isFinite(time)) {
    throw Error('Probe capture time must be finite');
  }

  const intents: RoleIntent[] = [];
  if (probes.point) {
    validateProbePoint(probes.point.position);
    intents.push({ role: 'point', output: probes.point.output, points: [probes.point.position] });
  }
  if (probes.line) {
    validateProbePoint(probes.line.start);
    validateProbePoint(probes.line.end);
    intents.push({
      role: 'line',
      output: probes.line.output,
      points: scalarLinePoints(probes.line.start, probes.line.end),
    });
  }

  const unavailable: {
    probe: ProbeRole;
    reason: 'unsupported-output' | 'missing-output' | 'ambiguous-output';
  }[] = [];
  const groups = new Map<string, MutableRequest>();
  const issue = (intent: RoleIntent, reason: (typeof unavailable)[number]['reason']) => {
    unavailable.push({ probe: intent.role, reason });
  };

  for (const intent of intents) {
    if (!scalarRef(intent.output)) {
      issue(intent, 'unsupported-output');
      continue;
    }
    const key = fieldRefKey(intent.output);
    const matches = outputs.filter((item) => fieldRefKey(item.descriptor.ref) === key);
    if (!matches.length) {
      issue(intent, 'missing-output');
      continue;
    }
    if (matches.length !== 1) {
      issue(intent, 'ambiguous-output');
      continue;
    }
    const descriptor = matches[0].descriptor;
    const group = groups.get(key) ?? {
      output: intent.output,
      latticeId: descriptor.lattice.id,
      generation: { ...generation },
      time,
      points: [],
      pointIndex: null,
      lineIndices: null,
    };
    if (intent.role === 'point') {
      const position = intent.points[0];
      let index = group.points.findIndex((point) => pointKey(point) === pointKey(position));
      if (index < 0) {
        index = group.points.push(position) - 1;
      }
      group.pointIndex = index;
    } else {
      group.lineIndices = intent.points.map((position) => {
        let index = group.points.findIndex((point) => pointKey(point) === pointKey(position));
        if (index < 0) {
          index = group.points.push(position) - 1;
        }
        return index;
      });
    }
    groups.set(key, group);
  }

  const requests = [...groups.values()].map((group) => {
    const requestWithoutId = {
      ...group,
      points: group.points,
      lineIndices: group.lineIndices,
    };
    return { ...requestWithoutId, id: requestId(requestWithoutId) };
  });

  const gathered = input.gathered;
  let acceptedGather = false;
  let rejectedGather: FieldProbePlan['rejectedGather'];
  let pointReading: ScalarObservation | null = null;
  let lineReading: FieldProbePlan['lineReading'] = null;
  let pointHistory = input.pointHistory ?? [];
  let satisfiedId: string | undefined;

  if (gathered) {
    const current = requests.find((request) => sameRequest(request, gathered.request));
    if (!current) {
      rejectedGather = 'request';
    } else if (gathered.result.kind !== 'gather') {
      rejectedGather = 'kind';
    } else if (fieldRefKey(gathered.result.output) !== fieldRefKey(current.output)) {
      rejectedGather = 'output';
    } else if (gathered.result.latticeId !== current.latticeId) {
      rejectedGather = 'lattice';
    } else if (!sameFieldGeneration(gathered.result.generation, current.generation)) {
      rejectedGather = 'generation';
    } else if (gathered.result.samples.length !== current.points.length) {
      rejectedGather = 'sample-count';
    } else {
      acceptedGather = true;
      satisfiedId = current.id;
      if (current.pointIndex !== null) {
        const value = valueOf(gathered.result.samples[current.pointIndex]);
        pointReading = {
          time: current.time,
          generation: current.generation,
          value,
        };
        if (probes.recording) {
          pointHistory = appendScalarObservation(pointHistory, pointReading);
        }
      }
      if (current.lineIndices !== null) {
        lineReading = {
          time: current.time,
          generation: current.generation,
          values: current.lineIndices.map((index) => valueOf(gathered.result.samples[index])),
        };
      }
    }
  }

  return {
    requests: requests.filter((request) => request.id !== satisfiedId),
    unavailable,
    pointReading,
    lineReading,
    pointHistory,
    acceptedGather,
    ...(rejectedGather === undefined ? {} : { rejectedGather }),
  };
}

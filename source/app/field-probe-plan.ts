import { sameFieldGeneration, type FieldGeneration } from '../model/field-generation';
import { fieldRefKey, type FieldRef, type ScalarSelection } from '../model/field-output';
import { activeView, viewGridKey, viewThresholdQuantity, type MainWorkspace } from '../model/field-workspace';
import { kindOf } from '../model/quantity';
import {
  appendScalarObservation,
  scalarLinePoints,
  validateProbePoint,
  type ProbePoint,
  type ScalarObservation,
} from '../model/scalar-probes';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from '../runtime/field-gpu-layout';
import type { FieldSessionObservation, FieldSessionOutput } from '../runtime/field-session';

export type FieldProbeRequest = Readonly<{
  id: string;
  /** The view the probes were placed on; `output` is what it shows, read on its grid. */
  view: number;
  output: FieldRef<ScalarSelection>;
  latticeId: number;
  generation: FieldGeneration;
  time: number;
  /** Normalized world positions sampled through FieldSession.observe, never lattice-node coordinates. */
  points: readonly ProbePoint[];
  pointIndex: number | null;
  /** The other points a reading over a body takes its mean from, with `pointIndex`. */
  aroundIndices?: readonly number[];
  lineIndices: readonly number[] | null;
}>;
export type FieldProbeGather = Readonly<{
  request: FieldProbeRequest;
  result: FieldSessionObservation;
}>;
export type FieldProbePlanInput = Readonly<{
  probes: MainWorkspace['probes'];
  /** What each view shows and the grid it reads it on. */
  viewOutput: (view: number) => Readonly<{ output: FieldRef; grid: string }> | undefined;
  /** Optional drawn readings for the placed point and line; a one-shot sample uses its single supplied output. */
  readings?: (view: number, role: 'point' | 'line') => readonly FieldRef[];
  /** More points of the body that stands at the point probe, which then reads their mean. */
  body?: (view: number, position: ProbePoint) => readonly ProbePoint[] | undefined;
  outputs: readonly Pick<FieldSessionOutput, 'descriptor' | 'grid'>[];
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
  view: number;
  output: FieldRef<ScalarSelection>;
  latticeId: number;
  generation: FieldGeneration;
  time: number;
  points: ProbePoint[];
  pointIndex: number | null;
  aroundIndices?: number[];
  lineIndices: number[] | null;
};
type RoleIntent = Readonly<{
  role: ProbeRole;
  view: number;
  grid: string;
  output: FieldRef;
  points: readonly ProbePoint[];
}>;

function scalarRef(ref: FieldRef): ref is FieldRef<ScalarSelection> {
  return kindOf(ref) === 'scalar';
}

function generationKey(generation: FieldGeneration): readonly [number, number, number] {
  return [generation.session, generation.document, generation.update];
}

function pointKey(point: ProbePoint): string {
  return `${point[0]},${point[1]}`;
}

function requestId(request: Omit<FieldProbeRequest, 'id'>): string {
  return JSON.stringify([
    request.view,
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
  return sample.kind === FIELD_GPU_SAMPLE_ABI.scalarKind && sample.nativeValid && Number.isFinite(value)
    ? value
    : null;
}

/** What an active view shows, the grid it reads it on, and that output as committed there (if it is). */
export function publishedViewOutput(
  workspace: MainWorkspace,
  outputs: readonly Pick<FieldSessionOutput, 'descriptor' | 'grid'>[] | undefined,
  id: number,
  source?: 'threshold' | FieldRef,
) {
  const view = activeView(workspace, id);
  if (!view) {
    return undefined;
  }
  const output = source === 'threshold' ? viewThresholdQuantity(view) : (source ?? view.subject);
  if (!output) {
    return undefined;
  }
  const grid = viewGridKey(workspace, view),
    descriptor = outputs?.find(
      (item) => item.grid === grid && fieldRefKey(item.descriptor.ref) === fieldRefKey(output),
    )?.descriptor;
  return { view, output, grid, descriptor };
}

/** Builds bounded world-coordinate gathers from committed output descriptors. */
export function planFieldProbes(input: FieldProbePlanInput): FieldProbePlan {
  const { probes, outputs, generation, time, viewOutput } = input;
  if (!Number.isFinite(time)) {
    throw Error('Probe capture time must be finite');
  }

  const intents: RoleIntent[] = [];
  const unavailable: {
    probe: ProbeRole;
    reason: 'unsupported-output' | 'missing-output' | 'ambiguous-output';
  }[] = [];
  const add = (
    probe: NonNullable<(typeof probes)[ProbeRole]>,
    role: ProbeRole,
    points: readonly ProbePoint[],
  ) => {
    const shown = viewOutput(probe.view);
    const readings = shown ? (input.readings?.(probe.view, role) ?? [shown.output]) : [];
    if (!shown || !readings.length) {
      unavailable.push({ probe: role, reason: shown ? 'unsupported-output' : 'missing-output' });
      return;
    }
    for (const output of readings) {
      intents.push({ role, view: probe.view, output, grid: shown.grid, points });
    }
  };
  if (probes.point) {
    validateProbePoint(probes.point.position);
    const { view, position } = probes.point;
    add(probes.point, 'point', [position, ...(input.body?.(view, position) ?? [])]);
  }
  if (probes.line) {
    validateProbePoint(probes.line.start);
    validateProbePoint(probes.line.end);
    add(probes.line, 'line', scalarLinePoints(probes.line.start, probes.line.end));
  }

  const groups = new Map<string, MutableRequest>();
  const issue = (intent: RoleIntent, reason: (typeof unavailable)[number]['reason']) => {
    unavailable.push({ probe: intent.role, reason });
  };

  for (const intent of intents) {
    if (!scalarRef(intent.output)) {
      issue(intent, 'unsupported-output');
      continue;
    }
    const key = `${intent.view}|${fieldRefKey(intent.output)}`;
    const matches = outputs.filter(
      (item) => item.grid === intent.grid && fieldRefKey(item.descriptor.ref) === fieldRefKey(intent.output),
    );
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
      view: intent.view,
      output: intent.output,
      latticeId: descriptor.lattice.id,
      generation: { ...generation },
      time,
      points: [],
      pointIndex: null,
      lineIndices: null,
    };
    const indices = intent.points.map((position) => {
      let index = group.points.findIndex((point) => pointKey(point) === pointKey(position));
      if (index < 0) {
        index = group.points.push(position) - 1;
      }
      return index;
    });
    if (intent.role === 'line') {
      group.lineIndices = indices;
    } else {
      const [first, ...around] = indices;
      group.pointIndex = first;
      if (around.length) {
        group.aroundIndices = around;
      }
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
        const read = [current.pointIndex, ...(current.aroundIndices ?? [])]
          .map((index) => valueOf(gathered.result.samples[index]))
          .filter((sample) => sample !== null);
        const value = read.length ? read.reduce((sum, sample) => sum + sample, 0) / read.length : null;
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

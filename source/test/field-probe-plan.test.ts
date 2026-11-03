import { expect, test } from 'vite-plus/test';

import { planFieldProbes, type FieldProbeGather, type FieldProbePlanInput } from '../app/field-probe-plan';
import { identityCompositionFrame } from '../composition';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldRef } from '../model/field-output';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from '../runtime/field-gpu-layout';
import type { FieldSessionOutput } from '../runtime/field-session-protocol';

const generation: FieldGeneration = { session: 4, document: 2, tick: 7 };
const scalar: FieldRef = { object: 'field', kind: 'scalar', output: 'value' };
const otherScalar: FieldRef = { object: 'other', kind: 'scalar', output: 'value' };

function output(ref: FieldRef = scalar, latticeId = 11): FieldSessionOutput {
  return {
    descriptor: {
      ref,
      units: 'dimensionless',
      evaluation: 'analytic',
      lattice: { id: latticeId, samples: 128, frame: identityCompositionFrame },
      reconstruction: { kind: 'component-bilinear', components: 1 },
      outside: 'unavailable',
      validity: 'finite',
    },
  };
}

function pointProbe(
  ref: FieldRef = scalar,
  position: readonly [number, number] = [0.3, 0.5],
  recording = false,
) {
  return { point: { output: ref, position }, line: null, recording } as const;
}

function lineProbe(
  ref: FieldRef = scalar,
  start: readonly [number, number] = [0, 0.5],
  end: readonly [number, number] = [1, 0.5],
) {
  return { point: null, line: { output: ref, start, end }, recording: false } as const;
}

function input(overrides: Partial<FieldProbePlanInput> = {}): FieldProbePlanInput {
  return {
    probes: pointProbe(),
    outputs: [output()],
    generation,
    time: 3.125,
    pointHistory: [],
    ...overrides,
  };
}

function sample(
  value: number,
  flags: number = FIELD_GPU_SAMPLE_ABI.nativeValid,
  options: Partial<FieldGpuSample> = {},
): FieldGpuSample {
  return {
    components: [value, 0],
    flags,
    kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
    nativeValid: true,
    numericReject: false,
    ...options,
  };
}

function gathered(
  request: FieldProbeGather['request'],
  samples: readonly FieldGpuSample[],
  overrides: Partial<FieldProbeGather['result']> = {},
): FieldProbeGather {
  return {
    request,
    result: {
      kind: 'gather',
      generation: request.generation,
      output: request.output,
      latticeId: request.latticeId,
      samples,
      ...overrides,
    },
  };
}

test('plans bounded world positions against the exact committed output lattice', () => {
  const planned = planFieldProbes(input());
  expect(planned.requests).toHaveLength(1);
  expect(planned.requests[0]).toMatchObject({
    output: scalar,
    latticeId: 11,
    generation,
    time: 3.125,
    points: [[0.3, 0.5]],
    pointIndex: 0,
    lineIndices: null,
  });

  const absent = planFieldProbes(input({ probes: pointProbe(), outputs: [output(otherScalar)] }));
  expect(absent.requests).toHaveLength(0);
  expect(absent.unavailable).toEqual([{ probe: 'point', reason: 'missing-output' }]);
});

test('uses scalarLinePoints for a 64-world-point profile and deduplicates a shared output and position', () => {
  const probes = {
    point: { output: scalar, position: [0, 0.5] as const },
    line: { output: scalar, start: [0, 0.5] as const, end: [1, 0.5] as const },
    recording: false,
  };
  const planned = planFieldProbes(input({ probes }));
  expect(planned.requests).toHaveLength(1);
  const [request] = planned.requests;
  expect(request.points).toHaveLength(64);
  expect(request.points[0]).toEqual([0, 0.5]);
  expect(request.points.at(-1)).toEqual([1, 0.5]);
  expect(request.pointIndex).toBe(0);
  expect(request.lineIndices).toHaveLength(64);
  expect(request.lineIndices?.[0]).toBe(request.pointIndex);

  const separatePoint = planFieldProbes(
    input({
      probes: { ...probes, point: { output: scalar, position: [0.5, 0.2] as const } },
    }),
  );
  expect(separatePoint.requests[0].points).toHaveLength(65);
});

test('separates distinct scalar projections and explicitly rejects non-scalar workspace refs', () => {
  const projected: FieldRef = {
    object: 'field',
    kind: 'scalar',
    output: 'amplitude',
    projection: { kind: 'phase' },
  };
  const distinct = planFieldProbes(
    input({
      probes: {
        point: { output: scalar, position: [0.2, 0.2] },
        line: { output: projected, start: [0, 0.4], end: [1, 0.4] },
        recording: false,
      },
      outputs: [output(scalar, 11), output(projected, 12)],
    }),
  );
  expect(distinct.requests).toHaveLength(2);
  expect(distinct.requests.map(({ latticeId }) => latticeId)).toEqual([11, 12]);

  const vector: FieldRef = { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' };
  const unsupported = planFieldProbes(input({ probes: pointProbe(vector), outputs: [output(vector)] }));
  expect(unsupported.requests).toHaveLength(0);
  expect(unsupported.unavailable).toEqual([{ probe: 'point', reason: 'unsupported-output' }]);
});

test('publishes only a request-matched gather and preserves full precision and actual committed time', () => {
  const first = planFieldProbes(input({ probes: pointProbe(scalar, [0.3, 0.5], true) }));
  const request = first.requests[0];
  const prior = [{ time: 3.125, value: -1, generation }];
  const complete = planFieldProbes(
    input({
      probes: pointProbe(scalar, [0.3, 0.5], true),
      pointHistory: prior,
      gathered: gathered(request, [sample(Math.fround(-0.123456789))]),
    }),
  );
  expect(complete.acceptedGather).toBe(true);
  expect(complete.requests).toHaveLength(0);
  expect(complete.pointReading).toEqual({ time: 3.125, generation, value: Math.fround(-0.123456789) });
  expect(complete.pointHistory).toEqual([complete.pointReading]);
});

test('rejects changed requests and mismatched output, lattice, or generation without publishing', () => {
  const planned = planFieldProbes(input());
  const request = planned.requests[0];
  const variants: readonly [string, FieldProbeGather][] = [
    ['request', gathered({ ...request, points: [[0.9, 0.1]] }, [sample(1)])],
    ['output', gathered(request, [sample(1)], { output: otherScalar })],
    ['lattice', gathered(request, [sample(1)], { latticeId: 99 })],
    ['generation', gathered(request, [sample(1)], { generation: { ...generation, tick: 99 } })],
  ];
  for (const [reason, result] of variants) {
    const actual = planFieldProbes(input({ gathered: result }));
    expect(actual.acceptedGather).toBe(false);
    expect(actual.rejectedGather).toBe(reason);
    expect(actual.pointReading).toBeNull();
    expect(actual.requests).toHaveLength(1);
  }
});

test('publishes invalid and numeric-rejected profile samples as gaps and records unavailable points', () => {
  const linePlan = planFieldProbes(input({ probes: lineProbe() }));
  const profile = planFieldProbes(
    input({
      probes: lineProbe(),
      gathered: gathered(
        linePlan.requests[0],
        Array.from({ length: 64 }, (_, index) =>
          index === 1
            ? sample(99, 0, { nativeValid: false })
            : index === 2
              ? sample(3, FIELD_GPU_SAMPLE_ABI.nativeValid | FIELD_GPU_SAMPLE_ABI.numericReject, {
                  numericReject: true,
                })
              : sample(index === 0 ? 2 : index === 3 ? 4 : index),
        ),
      ),
    }),
  );
  expect(profile.acceptedGather).toBe(true);
  expect(profile.lineReading?.values.slice(0, 4)).toEqual([2, null, null, 4]);
  expect(profile.lineReading?.values).toHaveLength(64);

  const pointPlan = planFieldProbes(input({ probes: pointProbe(scalar, [0.3, 0.5], true) }));
  const invalidPoint = planFieldProbes(
    input({
      probes: pointProbe(scalar, [0.3, 0.5], true),
      gathered: gathered(pointPlan.requests[0], [
        sample(10, FIELD_GPU_SAMPLE_ABI.nativeValid | FIELD_GPU_SAMPLE_ABI.numericReject, {
          numericReject: true,
        }),
      ]),
    }),
  );
  expect(invalidPoint.acceptedGather).toBe(true);
  expect(invalidPoint.pointReading).toEqual({ time: 3.125, generation, value: null });
  expect(invalidPoint.pointHistory).toEqual([invalidPoint.pointReading]);
});

test('distinguishes absent point captures from captured gaps and retains gaps between valid values', () => {
  const probes = pointProbe(scalar, [0.3, 0.5], true),
    pending = planFieldProbes(input({ probes }));
  expect(pending.pointReading).toBeNull();
  expect(pending.pointHistory).toEqual([]);

  const first = planFieldProbes(input({ probes, gathered: gathered(pending.requests[0], [sample(2)]) }));
  expect(first.pointHistory).toEqual([{ time: 3.125, generation, value: 2 }]);

  const gapPlan = planFieldProbes(input({ probes, time: 3.2, pointHistory: first.pointHistory }));
  const gap = planFieldProbes(
    input({
      probes,
      time: 3.2,
      pointHistory: first.pointHistory,
      gathered: gathered(gapPlan.requests[0], [sample(0, 0, { nativeValid: false })]),
    }),
  );
  expect(gap.pointReading).toEqual({ time: 3.2, generation, value: null });
  expect(gap.pointHistory.map(({ value }) => value)).toEqual([2, null]);

  const lastPlan = planFieldProbes(input({ probes, time: 3.25, pointHistory: gap.pointHistory }));
  const last = planFieldProbes(
    input({
      probes,
      time: 3.25,
      pointHistory: gap.pointHistory,
      gathered: gathered(lastPlan.requests[0], [sample(4)]),
    }),
  );
  expect(last.pointHistory.map(({ value }) => value)).toEqual([2, null, 4]);
});

test('disabled probes issue nothing; malformed result kind and sample count cannot publish', () => {
  const disabled = planFieldProbes(input({ probes: { point: null, line: null, recording: true } }));
  expect(disabled.requests).toEqual([]);
  expect(disabled.unavailable).toEqual([]);

  const request = planFieldProbes(input()).requests[0];
  const short = planFieldProbes(input({ gathered: gathered(request, []) }));
  expect(short.rejectedGather).toBe('sample-count');
  const wrongKind = planFieldProbes(
    input({
      gathered: gathered(request, [sample(1)], { kind: 'cell' } as unknown as Partial<
        FieldProbeGather['result']
      >),
    }),
  );
  expect(wrongKind.rejectedGather).toBe('kind');
});

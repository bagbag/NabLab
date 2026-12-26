import { expect, test } from 'vite-plus/test';

import { planFieldProbes, type FieldProbeGather, type FieldProbePlanInput } from '../app/field-probe-plan';
import type { FieldGeneration } from '../model/field-generation';
import type { FieldRef } from '../model/field-output';
import { FIELD_GPU_SAMPLE_ABI, type FieldGpuSample } from '../runtime/field-gpu-layout';
import type { FieldSessionOutput } from '../runtime/field-session';

const generation: FieldGeneration = { session: 4, document: 2, update: 7 };
const scalar: FieldRef = { object: 'field', output: 'value' };
const otherScalar: FieldRef = { object: 'other', output: 'value' };

/** View `n` shows `refs[n]` on grid `grids[n]` (default one shared grid). */
function shows(refs: readonly FieldRef[], grids: readonly string[] = []): FieldProbePlanInput['viewOutput'] {
  return (view) => (refs[view] ? { output: refs[view], grid: grids[view] ?? '128' } : undefined);
}

function output(ref: FieldRef = scalar, latticeId = 11, grid = '128'): FieldSessionOutput {
  return {
    grid,
    descriptor: {
      ref,
      units: 'dimensionless',
      evaluation: 'analytic',
      lattice: { id: latticeId, h: 1 / (128 - 1) },
      reconstruction: { kind: 'component-bilinear', components: 1 },
      outside: 'unavailable',
      validity: 'finite',
    },
    appearanceAvailability: { sourceColors: null, wavePhase: null },
  };
}

function pointProbe(view = 0, position: readonly [number, number] = [0.3, 0.5], recording = false) {
  return { point: { view, position }, line: null, recording } as const;
}

function lineProbe(
  view = 0,
  start: readonly [number, number] = [0, 0.5],
  end: readonly [number, number] = [1, 0.5],
) {
  return { point: null, line: { view, start, end }, recording: false } as const;
}

function input(overrides: Partial<FieldProbePlanInput> = {}): FieldProbePlanInput {
  return {
    probes: pointProbe(),
    viewOutput: shows([scalar]),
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
    point: { view: 0, position: [0, 0.5] as const },
    line: { view: 0, start: [0, 0.5] as const, end: [1, 0.5] as const },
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
      probes: { ...probes, point: { view: 0, position: [0.5, 0.2] as const } },
    }),
  );
  expect(separatePoint.requests[0].points).toHaveLength(65);
});

test('separates distinct scalar projections and explicitly rejects non-scalar workspace refs', () => {
  const projected: FieldRef = {
    object: 'field',
    output: 'amplitude',
    derive: [{ op: 'phase' }],
  };
  const distinct = planFieldProbes(
    input({
      probes: {
        point: { view: 0, position: [0.2, 0.2] },
        line: { view: 1, start: [0, 0.4], end: [1, 0.4] },
        recording: false,
      },
      viewOutput: shows([scalar, projected]),
      outputs: [output(scalar, 11), output(projected, 12)],
    }),
  );
  expect(distinct.requests).toHaveLength(2);
  expect(distinct.requests.map(({ latticeId }) => latticeId)).toEqual([11, 12]);

  const vector: FieldRef = { object: 'flow', output: 'velocity', meaning: 'velocity' };
  const unsupported = planFieldProbes(
    input({ probes: pointProbe(), viewOutput: shows([vector]), outputs: [output(vector)] }),
  );
  expect(unsupported.requests).toHaveLength(0);
  expect(unsupported.unavailable).toEqual([{ probe: 'point', reason: 'unsupported-output' }]);
});

test('reads each probe from its own view grid, so one output on two grids has two lattices', () => {
  const planned = planFieldProbes(
    input({
      probes: {
        point: { view: 0, position: [0.2, 0.2] },
        line: { view: 1, start: [0, 0.4], end: [1, 0.4] },
        recording: false,
      },
      viewOutput: shows([scalar, scalar], ['64', '128']),
      outputs: [output(scalar, 21, '64'), output(scalar, 22, '128')],
    }),
  );
  expect(planned.requests.map(({ view, latticeId }) => [view, latticeId])).toEqual([
    [0, 21],
    [1, 22],
  ]);
});

test('publishes only a request-matched gather and preserves full precision and actual committed time', () => {
  const first = planFieldProbes(input({ probes: pointProbe(0, [0.3, 0.5], true) }));
  const request = first.requests[0];
  const prior = [{ time: 3.125, value: -1, generation }];
  const complete = planFieldProbes(
    input({
      probes: pointProbe(0, [0.3, 0.5], true),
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
    ['generation', gathered(request, [sample(1)], { generation: { ...generation, update: 99 } })],
  ];
  for (const [reason, result] of variants) {
    const actual = planFieldProbes(input({ gathered: result }));
    expect(actual.acceptedGather).toBe(false);
    expect(actual.rejectedGather).toBe(reason);
    expect(actual.pointReading).toBeNull();
    expect(actual.requests).toHaveLength(1);
  }
});

test('publishes invalid profile samples as gaps and records unavailable points', () => {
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
              ? sample(3, 0, { nativeValid: false })
              : sample(index === 0 ? 2 : index === 3 ? 4 : index),
        ),
      ),
    }),
  );
  expect(profile.acceptedGather).toBe(true);
  expect(profile.lineReading?.values.slice(0, 4)).toEqual([2, null, null, 4]);
  expect(profile.lineReading?.values).toHaveLength(64);

  const pointPlan = planFieldProbes(input({ probes: pointProbe(0, [0.3, 0.5], true) }));
  const invalidPoint = planFieldProbes(
    input({
      probes: pointProbe(0, [0.3, 0.5], true),
      gathered: gathered(pointPlan.requests[0], [sample(10, 0, { nativeValid: false })]),
    }),
  );
  expect(invalidPoint.acceptedGather).toBe(true);
  expect(invalidPoint.pointReading).toEqual({ time: 3.125, generation, value: null });
  expect(invalidPoint.pointHistory).toEqual([invalidPoint.pointReading]);
});

test('distinguishes absent point captures from captured gaps and retains gaps between valid values', () => {
  const probes = pointProbe(0, [0.3, 0.5], true),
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

test('a body at the point probe reads the mean over its points', () => {
  const body = () => [[0.3, 0.6] as const, [0.3, 0.7] as const];
  const [request] = planFieldProbes(input({ body })).requests;
  expect(request.points).toHaveLength(3);
  const read = planFieldProbes(
    input({ body, gathered: gathered(request, [sample(1), sample(2), sample(6)]) }),
  );
  expect(read.pointReading?.value).toBeCloseTo(3);
});

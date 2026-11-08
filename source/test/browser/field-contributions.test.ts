import { afterEach, expect, test } from 'vite-plus/test';

import { pointContributions } from '../../runtime/field-contributions';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuQueries, type FieldWebGpuQueries } from '../../runtime/field-webgpu-queries';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import {
  contributionsDocumentA,
  contributionsDocumentB,
  contributionsProgram,
  oracleValue,
} from '../fixtures/contributions';

const contexts: WebGpuContext[] = [],
  evaluators: FieldWebGpu[] = [],
  queries: FieldWebGpuQueries[] = [];
afterEach(() => {
  queries.splice(0).forEach((query) => query.dispose());
  evaluators.splice(0).forEach((evaluator) => evaluator.dispose());
  contexts.splice(0).forEach((context) => context.dispose());
});

/** Off the analysis grid, so the read is the display code's own evaluation. */
const points = [
  [0.47, 0.51],
  [0.56, 0.44],
  [0.43, 0.58],
] as const;

async function read(root: typeof contributionsDocumentA) {
  const context = await createWebGpuContext();
  contexts.push(context);
  const evaluator = createFieldWebGpu(context);
  evaluators.push(evaluator);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  const prepared = contributionsProgram(root);
  await evaluator.evaluate(prepareFieldWgsl(prepared));
  const split = prepareFieldDisplayWgsl(prepared, 0).contributions,
    input = { root: evaluator.output(0), selection: { kind: 'scalar', output: 'value' } as const };
  // One at a time: the context refuses concurrent calls.
  const results = [];
  for (const point of points) {
    const capture = await query.captureContributions(input, point, {
      code: prepareFieldDisplayWgsl(prepared, 0).code,
      parameters: evaluator.parameters(),
      contributions: split.code,
      count: split.objects.length,
    });
    results.push({ point, rows: pointContributions(split, await query.readSamplesCapture(capture)) });
  }
  return results;
}

const child = (group: typeof contributionsDocumentA, id: string) =>
  group.children.find((node) => node.id === id)!;

test('linear root: terms match ancestor-weighted CPU values and the rest is the group offsets', async () => {
  const A = contributionsDocumentA,
    f = Math.fround,
    M = child(A, 'M') as typeof A,
    S = child(A, 'S') as typeof A;
  for (const { point, rows } of await read(A)) {
    expect(rows).toMatchObject({ additive: true, method: 'sum', marked: null });
    expect(rows.terms.map((term) => term.object)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'X']);
    const own = (node: string, group = A) => oracleValue(child(group, node), point);
    const expected = [
      f(1.25) * own('A'),
      f(1.25) * own('B'),
      f(1.25) * f(0.5) * 0.5 * own('C', M),
      f(1.25) * f(0.5) * 0.5 * own('D', M),
      -f(1.25) * f(0.75) * own('E', S),
      -f(1.25) * f(0.75) * own('F', S),
      f(1.25) * own('X'),
    ];
    rows.terms.forEach((term, i) =>
      expect(Math.abs(term.value! - expected[i]), term.object).toBeLessThanOrEqual(3e-4),
    );
    expect(Math.abs(rows.value! - oracleValue(A, point))).toBeLessThanOrEqual(3e-4);
    const offsets = f(1.25) * f(0.1) + f(1.25) * f(0.5) * f(0.2) + f(1.25) * f(0.75) * f(0.15);
    expect(Math.abs(rows.groupOffsets! - offsets)).toBeLessThanOrEqual(3e-4);
  }
});

test('max root: each source own value through every group, the largest marked', async () => {
  const B = contributionsDocumentB,
    N = child(B, 'N') as typeof B;
  for (const { point, rows } of await read(B)) {
    expect(rows).toMatchObject({ additive: false, method: 'max', groupOffsets: null });
    const own = [
      oracleValue(child(B, 'A'), point),
      oracleValue(child(N, 'B'), point),
      oracleValue(child(N, 'C'), point),
    ];
    expect(rows.terms.map((term) => term.object)).toEqual(['A', 'B', 'C']);
    rows.terms.forEach((term, i) =>
      expect(Math.abs(term.value! - own[i]), term.object).toBeLessThanOrEqual(3e-4),
    );
    expect(rows.marked).toBe(['A', 'B', 'C'][own.indexOf(Math.max(...own))]);
    expect(Math.abs(rows.value! - oracleValue(B, point))).toBeLessThanOrEqual(3e-4);
  }
});

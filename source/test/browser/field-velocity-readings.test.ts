import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { descendants, outputChoices } from '../../app/output-choices';
import { validateFieldDocument, type FieldDocument } from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { activeViews, withSelectedOutput } from '../../model/field-workspace';
import { squareLattice } from '../../model/lattice';
import type { FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import type { FieldSession } from '../../runtime/field-session';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuInputs, describeFieldInputs } from '../../runtime/field-webgpu-inputs';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { referenceVelocity } from '../fixtures/flow-reference';
import { TrackedSession, observeSamples } from '../fixtures/observe';

let context: WebGpuContext | undefined, evaluator: FieldWebGpu | undefined, dispose: (() => void) | undefined;
const sessions: FieldSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  evaluator?.dispose();
  dispose?.();
  context?.dispose();
  context = evaluator = dispose = undefined;
});

const N = 129,
  step = 1 / (N - 1);
const reading = (object: string, kind: 'divergence' | 'curl'): FieldRef => ({
  object,
  kind: 'scalar',
  output: 'velocity',
  derive: [{ op: kind }],
});

/** Every lattice node of the Flow's divergence and curl, row-major, as the program computes them. */
async function readings(document: FieldDocument, roles: Parameters<typeof validateFieldDocument>[1]) {
  context = await createWebGpuContext();
  evaluator = createFieldWebGpu(context);
  const inputs = createFieldWebGpuInputs(context);
  dispose = () => inputs.dispose();
  const index = validateFieldDocument(document, roles);
  const program = createOrderedFieldProgram(document, index, roles, 'living', [
    { ref: reading('vortex-flow', 'divergence'), lattice: squareLattice(N) },
    { ref: reading('vortex-flow', 'curl'), lattice: squareLattice(N) },
  ]);
  const layout = describeFieldInputs(program, index, 2);
  inputs.upload(layout, []);
  const prepared = prepareFieldProgram(program, document, createSpatialState(document.root), layout.bindings);
  await evaluator.evaluate(prepareFieldWgsl(prepared), inputs.buffer());
  const read = async (root: number) => {
    const span: FieldGpuRootSpan = evaluator!.output(root);
    return context!.run(async () => {
      const bytes = N * N * 16,
        target = context!.device.createBuffer({ size: bytes, usage: ['copy_dst', 'copy_src'] });
      try {
        const encoder = context!.device.gpu.createCommandEncoder();
        encoder.copyBufferToBuffer(span.buffer, span.sampleOffset * 16, target.gpu, 0, bytes);
        context!.device.gpu.queue.submit([encoder.finish()]);
        const words = new Float32Array(await target.read(bytes));
        return Float32Array.from({ length: N * N }, (_, i) => words[4 * i]);
      } finally {
        target.destroy();
      }
    });
  };
  return {
    divergence: await read(program.requests[0].nativeRoot),
    curl: await read(program.requests[1].nativeRoot),
  };
}

// World is y-down in [0,1]; the velocity kernels run in a y-up [-1,1] chart.
const flow = (kernel: 'vortex' | 'dipole', u: number, v: number) => {
  const local = referenceVelocity((u - 0.5) * 2, (0.5 - v) * 2, {
    kernel,
    strength: 1.2,
    scale: 0.9,
    seed: 17,
  });
  return { x: local.x / 2, y: -local.y / 2 };
};

test('a vortex Flow is curl-only, and its curl peaks at the core at the rotation rate', async () => {
  const recipe = initialMainRecipe('field-vortex', 17);
  const { divergence, curl } = await readings(recipe.document, recipe.workspace.experiments);
  const core = (N - 1) / 2;
  let peak = 0;
  curl.forEach((value, i) => (peak = Math.abs(value) > Math.abs(curl[peak]) ? i : peak));
  expect(peak).toBe(core * N + core);
  // Near the centre the kernel is a solid rotation of rate 1.2 / (0.2 * 0.9) turning counterclockwise as drawn,
  // so its curl is twice that.
  expect(curl[peak]).toBeCloseTo((2 * 1.2) / (0.2 * 0.9), 0);
  // The same step by hand, away from the core: the program's difference is the velocity's.
  const h = step / 2;
  for (const [i, j] of [
    [40, 70],
    [90, 30],
    [100, 100],
  ]) {
    const u = i * step,
      v = j * step;
    const byHand =
      (flow('vortex', u, v + h).x - flow('vortex', u, v - h).x) / (2 * h) -
      (flow('vortex', u + h, v).y - flow('vortex', u - h, v).y) / (2 * h);
    expect(curl[j * N + i]).toBeCloseTo(byHand, 1);
    expect(Math.abs(divergence[j * N + i])).toBeLessThan(0.05);
  }
});

test('a source Flow diverges where its fluid leaves, and the divergence over a box is the flux out of it', async () => {
  const recipe = initialMainRecipe('field-vortex', 17);
  const document = JSON.parse(
    JSON.stringify(recipe.document).replace('"kernel":"vortex"', '"kernel":"dipole"'),
  ) as FieldDocument;
  const { divergence } = await readings(document, recipe.workspace.experiments);
  // The kernel's source sits at local (-0.6, 0) * scale, which is world (0.23, 0.5): a box about it.
  const x0 = Math.round(0.13 / step),
    x1 = Math.round(0.33 / step),
    y0 = Math.round(0.4 / step),
    y1 = Math.round(0.6 / step);
  let enclosed = 0;
  for (let j = y0; j <= y1; j++) {
    for (let i = x0; i <= x1; i++) {
      const weight = (i === x0 || i === x1 ? 0.5 : 1) * (j === y0 || j === y1 ? 0.5 : 1);
      enclosed += weight * divergence[j * N + i] * step * step;
    }
  }
  // The flux of the same velocity through the box's edges, by the midpoint rule.
  let flux = 0;
  const steps = 4000;
  for (let k = 0; k < steps; k++) {
    const t = (k + 0.5) / steps,
      x = x0 * step + t * (x1 - x0) * step,
      y = y0 * step + t * (y1 - y0) * step;
    flux += ((flow('dipole', x, y1 * step).y - flow('dipole', x, y0 * step).y) * ((x1 - x0) * step)) / steps;
    flux += ((flow('dipole', x1 * step, y).x - flow('dipole', x0 * step, y).x) * ((y1 - y0) * step)) / steps;
  }
  expect(flux).toBeGreaterThan(0.1);
  expect(enclosed / flux).toBeCloseTo(1, 1);
  // The box about the sink further right takes fluid in.
  expect(divergence[((N - 1) / 2) * N + Math.round(0.77 / step)]).toBeLessThan(0);
});

test('a view of the vortex Flow picked as curl reads its peak at the core through the probe path', async () => {
  const scene = createFieldScene('field-vortex');
  const curl = outputChoices(descendants(scene.document.root)).find((choice) =>
    choice.label.endsWith(' · curl'),
  )!.output;
  const workspace = withSelectedOutput(scene.workspace, [activeViews(scene.workspace)[0].id], curl);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const first = await session.replace(scene.document, workspace, false);
  const { lattice } = first.outputs.find(
    (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(curl),
  )!.descriptor;
  const points = [
    [0.5, 0.5],
    [0.6, 0.5],
    [0.5, 0.35],
    [0.85, 0.8],
  ] as const;
  const [core, ...away] = (await observeSamples(session, curl, lattice.id, points)).samples.map(
    (sample) => sample.components[0],
  );
  expect(core).toBeCloseTo((2 * 1.2) / (0.2 * 0.9), 0);
  for (const value of away) {
    expect(value).toBeLessThan(core);
    expect(value).toBeGreaterThan(0);
  }
});

test('under a mirror line the curl is the symmetrised flow, opposite at the vortex and its image', async () => {
  const scene = createFieldScene('field-vortex');
  const document_ = structuredClone(scene.document) as FieldDocument & { symmetry?: unknown };
  descendants(document_.root).find((node) => node.id === 'vortex-flow')!.frame.x = 0.3;
  document_.symmetry = { mirrors: 1, twins: 'same' };
  const curl = reading('vortex-flow', 'curl');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const session = new TrackedSession(canvas);
  sessions.push(session);
  await session.ready;
  const workspace = withSelectedOutput(scene.workspace, [activeViews(scene.workspace)[0].id], curl);
  const first = await session.replace(document_, workspace, false);
  const { lattice } = first.outputs.find(
    (entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(curl),
  )!.descriptor;
  const [at, image, between] = (
    await observeSamples(session, curl, lattice.id, [
      [0.3, 0.5],
      [0.7, 0.5],
      [0.5, 0.5],
    ])
  ).samples.map((sample) => sample.components[0]);
  // The vortex's own curl at its core less its image's tail, 0.4 away: the kernel's curl is
  // (1.2 / 0.9) * (r² + 0.08) / (r² + 0.04)^1.5 at r in kernel units.
  const kernel = (r: number) => (1.2 / 0.9) * ((r * r + 0.08) / (r * r + 0.04) ** 1.5);
  const tail = kernel((0.4 * 2) / 0.9);
  expect(at).toBeCloseTo(kernel(0) - tail, 0);
  expect(image).toBeCloseTo(tail - kernel(0), 0);
  expect(Math.abs(between)).toBeLessThan(1);
});

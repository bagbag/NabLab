// The Lenia grid on the real GPU: under the original rule a lone Orbium glides and keeps its mass, and Replay puts
// the Gliders scene back to its start.
import { afterEach, expect, test } from 'vite-plus/test';

import { createFieldScene } from '../../model/field-scenes';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { createGridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, session: FieldSession | undefined;
afterEach(() => {
  session?.dispose();
  context?.dispose();
  session = undefined;
  context = undefined;
});

const size = 512;
/** Total occupancy and its centre in cells on the wrapped grid. */
async function measure(source: GPUBuffer) {
  const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  const state = new Float32Array(await staging.read(source.size)),
    sums = [0, 0, 0, 0];
  let mass = 0;
  state.forEach((value, k) => {
    const x = (2 * Math.PI * (k % size)) / size,
      y = (2 * Math.PI * Math.floor(k / size)) / size;
    mass += value;
    [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y)].forEach((part, i) => (sums[i] += value * part));
  });
  staging.destroy();
  const cell = (c: number, s: number) => (Math.atan2(s, c) * size) / (2 * Math.PI);
  return { mass, x: cell(sums[0], sums[1]), y: cell(sums[2], sums[3]) };
}
const wrapped = (d: number) => d - size * Math.round(d / size);

test('a lone glider keeps its mass within 5% and glides over 500 steps', async () => {
  context = await createWebGpuContext();
  const pond = defaultGridDefinition('lenia'),
    node = {
      ...scalarObjectDefaults('pool'),
      motion: { mode: 'still' as const },
      kind: 'grid' as const,
      grid: { ...pond, size, params: { ...pond.params, creatures: 1 } },
    },
    pool = await createGridAdapter(context, node, 0),
    output = context.device.createBuffer({ size: size * size * 8, usage: ['storage', 'copy_src'] });
  // The catalogue's cells settle first, from a rotated and rescaled copy.
  pool.advance(100.5 * pool.slice, output.gpu, 0);
  const start = await measure(pool.inspect().current);
  expect(start.mass).toBeGreaterThan(100);
  let at = start,
    path = 0;
  for (let k = 0; k < 10; k++) {
    expect(pool.advance(50 * pool.slice, output.gpu, 0)).toBe(50);
    const next = await measure(pool.inspect().current);
    expect(Math.abs(next.mass / start.mass - 1)).toBeLessThan(0.05);
    path += Math.hypot(wrapped(next.x - at.x), wrapped(next.y - at.y));
    at = next;
  }
  // About 0.04 kernel radii a step.
  expect(path).toBeGreaterThan(300);
  expect(context.failure).toBeUndefined();
  pool.dispose();
  output.destroy();
}, 30_000);

test('Replay returns the Gliders scene to its start', async () => {
  const id = 'grid-lenia-gliders-grid',
    scene = createFieldScene('grid-lenia-gliders'),
    canvas = window.document.createElement('canvas');
  canvas.width = canvas.height = 64;
  window.document.body.append(canvas);
  session = new FieldSession(canvas, {});
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace);
  const points = Array.from({ length: 48 * 24 }, (_, k): [number, number] => [
    -0.48 + (k % 48) / 24,
    0.02 + Math.floor(k / 48) / 24,
  ]);
  const values = async () => {
    const { ref, lattice } = commit.outputs.find((item) => item.descriptor.ref.object === id)!.descriptor,
      observed = await session!.observe(
        {
          view: 0,
          kind: 'samples',
          output: ref,
          latticeId: lattice.id,
          policyRevision: 0,
          geometryRevision: 0,
          points,
        },
        commit.generation.document,
      );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples.map((sample) => sample.components[0]);
  };
  const change = (a: number[], b: number[]) => Math.max(...a.map((value, k) => Math.abs(value - b[k])));
  commit = await session.advance(1e-3);
  const start = await values();
  expect(Math.max(...start)).toBeGreaterThan(0.3);
  commit = await session.advance(0.5);
  commit = await session.advance(0.5);
  expect(change(await values(), start)).toBeGreaterThan(0.2);
  commit = await session.gridInput(id, { restart: true });
  commit = await session.advance(1e-3);
  expect(change(await values(), start)).toBeLessThan(1e-3);
}, 30_000);

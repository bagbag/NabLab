// The SmoothLife grid on the real GPU: one slice equals a CPU evaluation of the accepted rule (wrapped, rim-weighted
// disc and annulus, f + dt (2s − 1) clamped), the seed role is read at creation and Restart, a poke seeds a disc, and the
// scene's blobs stay alive without saturating.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createReactionScene } from '../../model/field-scenes';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { smoothLifeWeightSums } from '../../runtime/grid-solvers/smoothlife';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [],
  sessions: FieldSession[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  sessions.splice(0).forEach((session) => session.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

const size = 64,
  node = (): GridFieldObject => ({
    ...scalarObjectDefaults('life'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaultGridDefinition('smoothlife'), size },
  });
async function adapter() {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, node(), 0);
  created.push(result);
  return result;
}
async function read(source: GPUBuffer): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(source.size));
}
const outputs = new Map<GridAdapter, GPUBuffer>();
function run(plate: GridAdapter, seconds: number) {
  let target = outputs.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    outputs.set(plate, (target = buffer.gpu));
  }
  return plate.advance(seconds, target, 0);
}

/** The accepted rule on the CPU in doubles, wrapped at `n` cells a side. */
function reference(f: Float32Array, n: number, radius: number, dt: number, birth: number[], death: number[]) {
  const clamp = (x: number) => Math.min(1, Math.max(0, x)),
    sigmoid = (x: number, a: number, w: number) => 1 / (1 + Math.exp((-(x - a) * 4) / w)),
    [discSum, annulusSum] = smoothLifeWeightSums(radius),
    reach = Math.ceil(radius);
  return Float32Array.from(f, (value, k) => {
    let disc = 0,
      annulus = 0;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const d = Math.hypot(dx, dy),
          inner = clamp(radius / 3 + 0.5 - d),
          at = ((Math.floor(k / n) + dy + n) % n) * n + ((k + dx + n) % n);
        disc += f[at] * inner;
        annulus += f[at] * (clamp(radius + 0.5 - d) - inner);
      }
    }
    const alive = sigmoid(disc / discSum, 0.5, 0.147),
      low = birth[0] * (1 - alive) + death[0] * alive,
      high = birth[1] * (1 - alive) + death[1] * alive,
      s = sigmoid(annulus / annulusSum, low, 0.028) * (1 - sigmoid(annulus / annulusSum, high, 0.028));
    return clamp(value + dt * (2 * s - 1));
  });
}

test('a slice equals the accepted rule on the CPU, wrapped, and the empty field stays empty', async () => {
  const plate = await adapter(),
    { current, previous, third } = plate.inspect();
  run(plate, 0);
  let seed = 7;
  const start = Float32Array.from(
    { length: size * size },
    () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32,
  );
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, start));
  const slices = run(plate, plate.slice * 1.5);
  expect(slices).toBe(1);
  const { birthLow, birthHigh, deathLow, deathHigh, radius } = plate.definition.params,
    expected = reference(
      start,
      size,
      radius,
      plate.definition.timeStep,
      [birthLow, birthHigh],
      [deathLow, deathHigh],
    ),
    got = await read(plate.inspect().current);
  expect(Math.max(...got.map((value, k) => Math.abs(value - expected[k])))).toBeLessThan(1e-4);
  // The step changed something (a vacuous match would pass on an unchanged field).
  expect(Math.max(...got.map((value, k) => Math.abs(value - start[k])))).toBeGreaterThan(0.01);
  const empty = await adapter();
  run(empty, 1);
  expect(Math.max(...(await read(empty.inspect().current)))).toBe(0);
  expect(context!.failure).toBeUndefined();
});

test('a poke seeds a noise disc across the wrapped edge and leaves the rest empty', async () => {
  const plate = await adapter();
  run(plate, 0);
  plate.poke([{ x: 0, y: 0.5, amplitude: 1 }], node().frame);
  run(plate, 0);
  const state = await read(plate.inspect().current),
    at = (x: number, y: number) => state[y * size + x];
  expect(at(0, 32) + at(1, 32)).toBeGreaterThan(0);
  expect(at(size - 1, 32) + at(size - 2, 32)).toBeGreaterThan(0);
  expect(at(32, 32)).toBe(0);
  expect(state.filter((value) => value > 0).length).toBeLessThan(0.1 * size * size);
});

/** The blobs scene in a session, its occupancy at world points as of the last command. */
async function openScene() {
  const scene = createReactionScene('grid-smoothlife-blobs'),
    gridId = 'grid-smoothlife-blobs-grid',
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
  const values = async (points: readonly (readonly [number, number])[]) => {
    const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === gridId)!.descriptor,
      observed = await session.observe(
        {
          view: 0,
          kind: 'samples',
          output: descriptor.ref,
          latticeId: descriptor.lattice.id,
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
  return {
    values,
    advance: async (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.5) {
        commit = await session.advance(0.5);
      }
    },
    restart: async () => (commit = await session.gridInput(gridId, { restart: true })),
  };
}
const lattice = (count: number) =>
  Array.from({ length: count * count }, (_, k) => [
    0.02 + (0.96 * (k % count)) / (count - 1),
    0.02 + (0.96 * Math.floor(k / count)) / (count - 1),
  ]) as (readonly [number, number])[];

test('the blobs scene seeds noise where its blobs are, and the rule keeps them alive without filling the grid', async () => {
  const open = await openScene(),
    centre: [number, number] = [0.5, 0.5],
    away: [number, number] = [0.95, 0.05];
  await open.advance(0);
  const [seeded, empty] = await open.values([centre, away]);
  expect(seeded).toBeGreaterThan(0);
  expect(empty).toBe(0);
  await open.advance(10);
  const grid = await open.values(lattice(24)),
    occupied = grid.filter((value) => value > 0.05).length / grid.length;
  expect(occupied).toBeGreaterThan(0.01);
  expect(occupied).toBeLessThan(0.9);
  // Samples reconstruct by Catmull-Rom, which overshoots the nodes' 0..1 a little.
  expect(Math.max(...grid)).toBeLessThan(1.3);
  expect(Math.min(...grid)).toBeGreaterThan(-0.3);
  expect(context?.failure).toBeUndefined();
}, 30_000);

// Heat, Barkley and Gray-Scott grids on the real GPU: an insulator blocks heat (a harmonic face mean, conservation), a
// broken front curls into a spiral where an unbroken one passes once, seeds spread while the rest state stays, initial
// roles are read at creation and Restart, a wipe resets its disc, resampling carries both components, and random data
// stays bounded at the largest time step.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createReactionScene } from '../../model/field-scenes';
import { defaultGridDefinition, type GridDefinition, type GridSolver } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
const sessions: FieldSession[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  sessions.splice(0).forEach((session) => session.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

const node = (solver: GridSolver, definition: Partial<GridDefinition>): GridFieldObject => ({
  ...scalarObjectDefaults('plate'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition(solver), ...definition },
});
async function adapter(solver: GridSolver, definition: Partial<GridDefinition>) {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, node(solver, definition), 0);
  created.push(result);
  return result;
}
/** `words` f32 of `source` from word `from`, or all of it. */
async function read(source: GPUBuffer, from = 0, words = source.size / 4 - from): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: 4 * words, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 4 * from, staging.gpu, 0, 4 * words);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(4 * words));
}
const published = new Map<GridAdapter, GPUBuffer>();
function output(plate: GridAdapter): GPUBuffer {
  let target = published.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
const run = (plate: GridAdapter, seconds: number) => plate.advance(seconds, output(plate), 0);
/** Medium role `role`'s plane, written where the medium pass would, for the initial roles and conductivity. */
function writePlane(plate: GridAdapter, role: number, values: Float32Array) {
  const { medium, mediumStride } = plate.inspect();
  context!.device.gpu.queue.writeBuffer(medium, role * mediumStride, values);
}
/** All three state levels, as a restart leaves them. */
function writeState(plate: GridAdapter, values: Float32Array) {
  const { current, previous, third } = plate.inspect();
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, values));
}
/** A plane from a function of the node's (x, y). */
const plane = (plate: GridAdapter, f: (x: number, y: number) => number) => {
  const [nx, ny] = plate.nodes;
  return Float32Array.from({ length: nx * ny }, (_, k) => f(k % nx, Math.floor(k / nx)));
};
const sum = (values: ArrayLike<number>, from = 0, to = values.length) => {
  let total = 0;
  for (let k = from; k < to; k++) {
    total += values[k];
  }
  return total;
};
/** Component `c` of an interleaved state of `stride` components. */
const component = (state: Float32Array, stride: number, c: number) =>
  Float32Array.from({ length: state.length / stride }, (_, k) => state[k * stride + c]);
const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

const hot = (x: number) => (x < 32 ? 1 : 0);
const block = (x: number, y: number) => (Math.abs(x - 128) < 5 && Math.abs(y - 128) < 5 ? 1 : 0);

test('an insulator blocks heat: a one-cell wall of conductivity 0 keeps the far side at 0, and heat is conserved', async () => {
  const size = 64,
    base = { size, edges: 'reflect' as const, params: { diffusivity: 0.01, dropWidth: 0.03 } };
  // The initial roles are read at creation: a hot left half; the wall is the conductivity plane at -1 (k = 0).
  const walled = await adapter('heat', base),
    open = await adapter('heat', base);
  for (const [plate, wall] of [
    [walled, true],
    [open, false],
  ] as const) {
    writePlane(
      plate,
      0,
      plane(plate, (x) => (wall && x === 32 ? -1 : 0)),
    );
    writePlane(plate, 1, plane(plate, hot));
    run(plate, 0);
  }
  const start = sum(await read(walled.inspect().current));
  expect(start).toBe(32 * 64);
  for (const plate of [walled, open]) {
    run(plate, 10);
  }
  const [blocked, free] = await Promise.all([walled, open].map((plate) => read(plate.inspect().current))),
    right = (state: Float32Array) =>
      sum(plane(walled, (x) => (x > 32 ? 1 : 0)).map((weight, k) => weight * state[k]));
  expect(right(blocked)).toBe(0);
  expect(right(free)).toBeGreaterThan(100);
  // Reflecting edges lose nothing; the left side only spreads inside itself.
  expect(Math.abs(sum(blocked) - start)).toBeLessThan(1e-2);
  expect(Math.abs(sum(free) - start)).toBeLessThan(1e-2);
  expect(Math.max(...blocked)).toBeLessThanOrEqual(1);
  expect(context!.failure).toBeUndefined();
});

test('heat takes its slice from the conductivity clamp: a bound role at largest 4 steps 4 times finer than unbound', async () => {
  const unbound = await adapter('heat', {}),
    bound = await adapter('heat', {
      inputs: { conductivity: { object: 'k', mapping: { gain: 1, min: 0, max: 4 } } },
    });
  expect(unbound.slice / bound.slice).toBeCloseTo(4, 6);
  // 0.9 of h² / (4 k) at the largest k.
  expect(unbound.slice).toBeCloseTo((0.9 * (1 / 512) ** 2) / (4 * 0.002), 9);
});

/** Writes the excited and refractory planes and applies them. */
const planes = (
  plate: GridAdapter,
  u: (x: number, y: number) => boolean,
  v: (x: number, y: number) => boolean,
) => {
  writePlane(
    plate,
    0,
    plane(plate, (x, y) => Number(u(x, y))),
  );
  writePlane(
    plate,
    1,
    plane(plate, (x, y) => Number(v(x, y))),
  );
  run(plate, 0);
};

test('a broken front curls into a spiral that keeps turning, where an unbroken front passes once', async () => {
  const size = 256,
    config = { size, edges: 'reflect' as const },
    spiral = await adapter('barkley', config),
    plain = await adapter('barkley', config);
  // The broken front: u at columns 10-19 with the recovery beside it at 20-31, in the upper half only, so the free end
  // at the half curls round. The unbroken one: u at 40-49 with the recovery behind it, across the whole height.
  planes(
    spiral,
    (x, y) => x >= 10 && x < 20 && y >= size / 2,
    (x, y) => x >= 20 && x < 32 && y >= size / 2,
  );
  planes(
    plain,
    (x) => x >= 40 && x < 50,
    (x) => x >= 28 && x < 40,
  );
  const probe = (size / 2 + 30) * size + size / 2 + 30,
    crossings = [0, 0],
    before = [0, 0];
  for (let step = 0; step < 150; step++) {
    for (const [k, plate] of [spiral, plain].entries()) {
      run(plate, 0.1);
      const u = (await read(plate.inspect().current, 2 * probe, 1))[0];
      crossings[k] += Number(u > 0.5 && before[k] <= 0.5);
      before[k] = u;
    }
  }
  expect(crossings[1]).toBe(1);
  expect(crossings[0]).toBeGreaterThanOrEqual(6);
  const u = component(await read(spiral.inspect().current), 2, 0);
  expect(Math.min(...u)).toBeGreaterThan(-0.2);
  expect(Math.max(...u)).toBeLessThan(1.2);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a wipe resets its disc to rest and leaves the rest of the wave', async () => {
  const size = 128,
    plate = await adapter('barkley', { size, edges: 'reflect' }),
    world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
  writePlane(
    plate,
    0,
    plane(plate, (x) => (x >= 40 && x < 90 ? 1 : 0)),
  );
  run(plate, 0);
  // A disc of the default wipe radius (0.06 world, 7.7 cells) at node (64, 64), whose centre is at 64.5 / 128.
  plate.poke([{ x: 64.5 / 128, y: 64.5 / 128, amplitude: 1 }], world);
  run(plate, 0);
  const u = component(await read(plate.inspect().current), 2, 0);
  expect(u[64 * size + 64]).toBe(0);
  expect(u[64 * size + 60]).toBe(0);
  expect(u[64 * size + 50]).toBe(1);
  expect(u[30 * size + 64]).toBe(1);
  expect(u[100 * size + 80]).toBe(1);
});

test('seeds spread into a pattern while the rest state stays at rest, and Restart reads the seeds again', async () => {
  const size = 256,
    seeded = await adapter('gray-scott', { size, edges: 'wrap' }),
    bare = await adapter('gray-scott', { size, edges: 'wrap' });
  writePlane(seeded, 0, plane(seeded, block));
  run(seeded, 0);
  const initial = await read(seeded.inspect().current);
  expect(initial[2 * (128 * size + 128)]).toBeCloseTo(0.5, 1);
  expect(initial[2 * (128 * size + 128) + 1]).toBeCloseTo(0.25, 1);
  expect(initial[0]).toBe(0);
  const area = (state: Float32Array) => component(state, 2, 1).filter((value) => value > 0.1).length;
  const seeds = area(initial);
  for (const plate of [seeded, bare]) {
    run(plate, 20);
  }
  const [pattern, rest] = await Promise.all([seeded, bare].map((plate) => read(plate.inspect().current)));
  expect(area(pattern)).toBeGreaterThan(4 * seeds);
  const v = component(pattern, 2, 1),
    s = component(pattern, 2, 0);
  // U = 1 - s and V stay in 0..1.
  expect(Math.min(...v)).toBeGreaterThanOrEqual(-1e-3);
  expect(Math.max(...v)).toBeLessThan(1);
  expect(Math.min(...s)).toBeGreaterThanOrEqual(-1e-3);
  expect(Math.max(...s)).toBeLessThan(1);
  expect(rest.every((value) => value === 0)).toBe(true);
  // Restart returns to the seeds, from the planes still in the medium buffer.
  seeded.restart(0);
  run(seeded, 0);
  const again = await read(seeded.inspect().current);
  expect(area(again)).toBe(seeds);
  expect(again[2 * (128 * size + 128)]).toBeCloseTo(initial[2 * (128 * size + 128)], 2);
});

test('resampling carries every component: Refine keeps both Gray-Scott levels and the seed where it was', async () => {
  const plate = await adapter('gray-scott', { size: 128, edges: 'wrap' }),
    size = 128;
  writePlane(
    plate,
    0,
    plane(plate, (x, y) => (Math.abs(x - 64) < 6 && Math.abs(y - 64) < 6 ? 1 : 0)),
  );
  run(plate, 0);
  const next = node('gray-scott', { size: 256, edges: 'wrap' });
  await plate.reserve(next);
  plate.update(next);
  const state = await read(plate.inspect().current),
    s = component(state, 2, 0),
    v = component(state, 2, 1),
    fine = 256;
  // The seed's centre is at the same world place; both components are there and nothing leaks past the block.
  expect(v[128 * fine + 128]).toBeGreaterThan(0.2);
  expect(s[128 * fine + 128]).toBeGreaterThan(0.4);
  expect(v[10 * fine + 10]).toBe(0);
  expect(sum(v)).toBeGreaterThan(0.5 * 4 * 0.25 * 12 * 12);
  expect(size).toBe(128);
});

test('random data stays bounded at the largest time step in each solver', async () => {
  const size = 64,
    noise = random(7);
  const heat = await adapter('heat', {
      size,
      timeStep: 0.99,
      edges: 'wrap',
      inputs: { conductivity: { object: 'k', mapping: { gain: 1, min: 0, max: 4 } } },
    }),
    barkley = await adapter('barkley', { size, timeStep: 0.99, edges: 'reflect' }),
    pattern = await adapter('gray-scott', { size, timeStep: 0.99, edges: 'wrap' });
  const count = size * size;
  const T = Float32Array.from({ length: count }, () => noise() * 2 - 1);
  writeState(heat, T);
  writePlane(
    heat,
    0,
    Float32Array.from({ length: count }, () => 3 * noise() - 1),
  );
  writeState(
    barkley,
    Float32Array.from({ length: 2 * count }, () => noise()),
  );
  writeState(
    pattern,
    Float32Array.from({ length: 2 * count }, (_, k) => (k % 2 ? 0.3 : 0.6) * noise()),
  );
  for (const plate of [heat, barkley, pattern]) {
    for (let frame = 0; frame < 20; frame++) {
      run(plate, 0.5);
    }
  }
  const [h, b, g] = await Promise.all([heat, barkley, pattern].map((plate) => read(plate.inspect().current)));
  // Heat obeys the maximum principle.
  expect(Math.max(...h)).toBeLessThanOrEqual(Math.max(...T) + 1e-5);
  expect(Math.min(...h)).toBeGreaterThanOrEqual(Math.min(...T) - 1e-5);
  expect(Math.min(...b)).toBeGreaterThan(-0.3);
  expect(Math.max(...b)).toBeLessThan(1.3);
  expect(Math.min(...g)).toBeGreaterThan(-0.3);
  expect(Math.max(...g)).toBeLessThan(1.3);
  for (const plate of [heat, barkley, pattern]) {
    expect(plate.halted).toBe(false);
  }
  expect(context!.failure).toBeUndefined();
});

/** Opens a reaction-diffusion scene in a session, runs `seconds` of scene time and returns its value at world points. */
async function sceneValues(id: Parameters<typeof createReactionScene>[0], seconds: number) {
  const scene = createReactionScene(id),
    gridId = `${id}-grid`,
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
  for (let t = 0; t < seconds; t += 0.5) {
    commit = await session.advance(0.5);
  }
  return async (points: readonly (readonly [number, number])[]) => {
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
}
const lattice = (from: number, to: number, count: number) =>
  Array.from({ length: count * count }, (_, k) => [
    from + ((to - from) * (k % count)) / (count - 1),
    from + ((to - from) * Math.floor(k / count)) / (count - 1),
  ]) as (readonly [number, number])[];

test('the heat scene starts hot on the left of its wall: the insulator stays cold and shades the far side', async () => {
  const values = await sceneValues('grid-heat-insulator', 4);
  const [centre, near, behind, wall] = await values([
    [0.25, 0.5],
    [0.45, 0.2],
    [0.55, 0.2],
    [0.5, 0.2],
  ]);
  expect(centre).toBeGreaterThan(0.02);
  expect(near).toBeGreaterThan(2 * behind);
  expect(wall).toBeLessThan(1e-6);
});

test('the Barkley scene runs a wave round the free end of its front', async () => {
  const values = await sceneValues('grid-barkley-spiral', 6);
  const samples = await values(lattice(0.05, 0.95, 20));
  expect(Math.max(...samples)).toBeGreaterThan(0.5);
  expect(Math.min(...samples)).toBeGreaterThan(-0.2);
  expect(Math.max(...samples)).toBeLessThan(1.2);
});

test('the Gray-Scott scene grows its seeds', async () => {
  const values = await sceneValues('grid-gray-scott-coral', 20);
  const samples = await values(lattice(0.05, 0.95, 20));
  expect(Math.max(...samples)).toBeGreaterThan(0.05);
  expect(samples.filter((value) => value > 0.05).length).toBeGreaterThan(20);
}, 30_000);

/** A scene open in a session, with its edits and the grid's value at world points as of the last command. */
async function openScene(id: Parameters<typeof createReactionScene>[0]) {
  const scene = createReactionScene(id),
    gridId = `${id}-grid`,
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
  const grid = () => {
    const living = scene.document.root.children.find((child) => child.id === '$living');
    const found = living?.kind === 'group' ? living.children.find((child) => child.id === gridId) : undefined;
    return (found as GridFieldObject).grid;
  };
  return {
    session,
    grid,
    track: async (next: Promise<FieldSessionCommit>) => (commit = await next),
    edit: async (edits: Parameters<FieldSession['edit']>[0]) =>
      (commit = await session.edit(edits, false, scene.workspace)),
    values: async (points: readonly (readonly [number, number])[]) => {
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
    },
    id: gridId,
  };
}

test('Restart while the grid is disabled keeps the initial roles pending: enabling it shows the front', async () => {
  const open = await openScene('grid-barkley-spiral'),
    front: [number, number] = [0.06, 0.75];
  expect((await open.values([front]))[0]).toBeGreaterThan(0.5);
  await open.edit([{ kind: 'set-enabled', targets: [open.id], enabled: false }]);
  await open.session.gridInput(open.id, { restart: true });
  await open.edit([{ kind: 'set-enabled', targets: [open.id], enabled: true }]);
  expect((await open.values([front]))[0]).toBeGreaterThan(0.5);
});

test('Expand pads the new nodes at rest, not with the initial roles', async () => {
  const open = await openScene('grid-gray-scott-coral'),
    seedB: [number, number] = [0.3, 0.62],
    narrow = { ...open.grid(), extent: { width: 0.2, height: 0.2 } };
  await open.edit([{ kind: 'replace-grid', target: open.id, grid: narrow }]);
  await open.edit([{ kind: 'replace-grid', target: open.id, grid: open.grid() }]);
  // Seed B lay outside the narrow extent: its nodes start at rest (V = 0), not from the seed role (V = 0.25).
  expect(Math.abs((await open.values([seedB]))[0])).toBeLessThan(0.05);
});

test('two resamples while frozen leave no seam: each node is resampled or at rest, never a blend with the padding', async () => {
  const definition = { size: 64, edges: 'reflect' as const },
    plate = await adapter('gray-scott', definition);
  run(plate, 0);
  // Pearson's seed everywhere: s = 0.5, V = 0.25.
  writeState(
    plate,
    Float32Array.from({ length: 2 * plate.nodes[0] * plate.nodes[1] }, (_, k) => (k % 2 ? 0.25 : 0.5)),
  );
  const frozen = {
    roles: [undefined],
    params: new Uint32Array(0),
    inputs: undefined,
    world: node('gray-scott', definition).frame,
    compiled: false,
  };
  // Expand by whole cells, then Refine, with no compiled advance between: the fill stays pending across both.
  const expanded = node('gray-scott', { ...definition, extent: { width: 1.5, height: 1.5 } });
  await plate.reserve(expanded);
  plate.update(expanded);
  plate.advance(0, output(plate), 0, frozen);
  const refined = node('gray-scott', { ...definition, size: 128, extent: { width: 1.5, height: 1.5 } });
  await plate.reserve(refined);
  plate.update(refined);
  plate.advance(0, output(plate), 0, frozen);
  run(plate, 0);
  const v = component(await read(plate.inspect().current), 2, 1);
  // Outside, the fill's rest (V = 0); inside, the resampled 0.25. A node half on the first padding would read 0.125.
  expect(v.filter((value) => Math.abs(value) > 1e-5 && Math.abs(value - 0.25) > 1e-5)).toEqual(
    new Float32Array(),
  );
  expect(v.filter((value) => Math.abs(value - 0.25) <= 1e-5).length).toBeGreaterThan(0);
});

test('the fill after a resample allocates nothing in advance: it reads the held old levels', async () => {
  const plate = await adapter('gray-scott', { size: 64, edges: 'wrap' });
  writePlane(
    plate,
    0,
    plane(plate, (x, y) => (Math.abs(x - 32) < 4 && Math.abs(y - 32) < 4 ? 1 : 0)),
  );
  run(plate, 0);
  const expanded = node('gray-scott', { size: 64, edges: 'wrap', extent: { width: 2, height: 2 } });
  await plate.reserve(expanded);
  plate.update(expanded);
  const createBuffer = GPUDevice.prototype.createBuffer;
  let calls = 0;
  GPUDevice.prototype.createBuffer = function (...args) {
    calls++;
    return createBuffer.apply(this, args);
  };
  try {
    run(plate, 0.1);
  } finally {
    GPUDevice.prototype.createBuffer = createBuffer;
  }
  expect(calls).toBe(0);
  // The old seed survived the fill.
  const v = component(await read(plate.inspect().current), 2, 1);
  expect(Math.max(...v)).toBeGreaterThan(0.1);
});

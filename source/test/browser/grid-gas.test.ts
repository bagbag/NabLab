// Gas grids on the real GPU (fx-qbfee): particles fill the box and stay in it, a gas in a closed box keeps its energy,
// no particle crosses a one-cell wall or stays frozen in one, the speed bound holds, Restart and a count change reseed, a Refine keeps the
// particles where they were in the world, a poke gathers particles, and the scene draws its density.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { defaultGridDefinition, gridLattice, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession } from '../../runtime/field-session';
import { gasSlice, gasSpeedBound } from '../../runtime/grid-solvers/gas';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const sessions: FieldSession[] = [];
let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [],
  published = new Map<GridAdapter, GPUBuffer>();
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  published.clear();
  context?.dispose();
  context = undefined;
});

const node = (
  definition: Partial<GridDefinition> = {},
  params: Record<string, number> = {},
): GridFieldObject => {
  const base = defaultGridDefinition('gas');
  return {
    ...scalarObjectDefaults('box'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...base, size: 64, params: { ...base.params, count: 2000, ...params }, ...definition },
  };
};
async function adapter(
  definition: Partial<GridDefinition> = {},
  params: Record<string, number> = {},
  before?: (plate: GridAdapter) => void,
) {
  context ??= await createWebGpuContext();
  const object = node(definition, params),
    result = await createGridAdapter(context, object, 0);
  created.push(result);
  before?.(result);
  return Object.assign(result, { object });
}
async function read(source: GPUBuffer): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(source.size));
}
/** Published outputs: density (nodes words), then the velocity (two per node). */
function output(plate: GridAdapter): GPUBuffer {
  let target = published.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 3 * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
const run = (plate: GridAdapter, seconds: number) => plate.advance(seconds, output(plate), 0);
const particles = async (plate: GridAdapter) => read(plate.inspect().particles!);
/** Writes a medium plane (0 walls, 1 initial density) from a function of the node's (x, y). */
function writePlane(plate: GridAdapter, plane: number, value: (x: number, y: number) => number) {
  const [nx, ny] = plate.nodes;
  context!.device.gpu.queue.writeBuffer(
    plate.inspect().medium,
    plane * nx * ny * 4,
    Float32Array.from({ length: nx * ny }, (_, k) => value(k % nx, Math.floor(k / nx))),
  );
}

/** Kinetic plus soft-sphere energy per unit mass: the pair potential is k·d/2·(1 − r/d)². */
function energy(data: Float32Array, radius: number, stiffness: number) {
  const count = data.length / 8;
  let kinetic = 0,
    potential = 0;
  for (let i = 0; i < count; i++) {
    kinetic += 0.5 * (data[i * 8 + 2] ** 2 + data[i * 8 + 3] ** 2);
    for (let j = i + 1; j < count; j++) {
      const r = Math.hypot(data[i * 8] - data[j * 8], data[i * 8 + 1] - data[j * 8 + 1]);
      if (r < radius) {
        potential += 0.5 * stiffness * radius * (1 - r / radius) ** 2;
      }
    }
  }
  return kinetic + potential;
}

test('particles fill the box and stay in it, and the density sums to their count', async () => {
  const plate = await adapter();
  run(plate, 0);
  run(plate, 1);
  const data = await particles(plate),
    [nx, ny] = plate.nodes;
  expect(data.length).toBe(2000 * 8);
  for (let i = 0; i < 2000; i++) {
    expect(data[i * 8]).toBeGreaterThanOrEqual(0);
    expect(data[i * 8]).toBeLessThanOrEqual(nx - 1);
    expect(data[i * 8 + 1]).toBeGreaterThanOrEqual(0);
    expect(data[i * 8 + 1]).toBeLessThanOrEqual(ny - 1);
  }
  const mean = (axis: number, n: number) =>
    data.reduce((sum, v, k) => sum + (k % 8 === axis ? v : 0), 0) / 2000 / n;
  expect(mean(0, nx)).toBeGreaterThan(0.45);
  expect(mean(0, nx)).toBeLessThan(0.55);
  const density = (await read(output(plate))).slice(0, nx * ny);
  expect(Math.abs(density.reduce((sum, v) => sum + v, 0) - 2000)).toBeLessThan(2000 * 2 ** -10);
});

test('a gas in a closed box keeps its energy within 1% over 5000 slices', async () => {
  // A dilute gas (0.1 particles a cell) of radius 1 cell, the most the neighbour search covers, at the default time
  // step. Wall hits cost Verlet its second order: the drift is first order in the slice (1.6% at the full time step).
  const params = { count: 400, radius: 1, stiffness: 400, temperature: 5 },
    plate = await adapter({}, params);
  run(plate, 0);
  const before = energy(await particles(plate), 1, 400);
  let worst = 0,
    slices = 0;
  while (slices < 5000) {
    slices += run(plate, 0.5);
    worst = Math.max(worst, Math.abs(energy(await particles(plate), 1, 400) / before - 1));
  }
  expect(slices).toBeGreaterThanOrEqual(5000);
  expect(worst).toBeLessThan(0.01);
});

test('no particle crosses a one-cell wall in a hot gas, and none sits in it', async () => {
  // Stiffness 1e4 makes the slice 4e-4 and the bound 1250 cells per second (the speeds here reach about 3·150); the gas starts left of the wall column.
  const params = { count: 3000, stiffness: 1e4, temperature: 150, radius: 0.5 },
    plate = await adapter({}, params);
  const wall = 32;
  writePlane(plate, 0, (x) => (x === wall ? 1 : -0.5));
  writePlane(plate, 1, (x) => (x < wall - 1 ? 1 : -1));
  run(plate, 0);
  const start = await particles(plate);
  for (let i = 0; i < 3000; i++) {
    expect(start[i * 8]).toBeLessThan(wall - 1);
  }
  let slices = 0;
  while (slices < 5000) {
    slices += run(plate, 0.5);
  }
  const data = await particles(plate);
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    worst = Math.max(worst, data[i * 8]);
  }
  expect(worst).toBeLessThan(wall - 0.5);
});

test('the speed bound holds, and the deposit stays finite, for particles started far past it', async () => {
  const plate = await adapter({}, { count: 1000 });
  run(plate, 0);
  const bound = gasSpeedBound(plate.object.grid),
    fast = Float32Array.from({ length: 8000 }, (_, k) =>
      k % 8 < 2 ? 32 : k % 8 < 4 ? 1e6 * (k % 2 ? 1 : -1) : 0,
    );
  context!.device.gpu.queue.writeBuffer(plate.inspect().particles!, 0, fast);
  run(plate, 3 * gasSlice(plate.object.grid));
  const data = await particles(plate);
  for (let i = 0; i < 1000; i++) {
    expect(Math.hypot(data[i * 8 + 2], data[i * 8 + 3])).toBeLessThanOrEqual(bound * 1.0001);
    expect(data[i * 8]).toBeGreaterThanOrEqual(0);
    expect(data[i * 8]).toBeLessThanOrEqual(63);
  }
  // The 1000 particles pile at one place, so the published density stays the count (an i32 wrap would break it) and
  // the mean velocity is the clamped one, bound/sqrt2 per axis times the cell size (the /speed scaling).
  const out = await read(output(plate)),
    cells = 64 * 64,
    density = out.slice(0, cells);
  expect(out.every(Number.isFinite)).toBe(true);
  expect(Math.abs(density.reduce((sum, v) => sum + v, 0) - 1000)).toBeLessThan(1);
  let peak = 0;
  density.forEach((value, k) => (peak = value > density[peak] ? k : peak));
  expect(density[peak]).toBeGreaterThan(250);
  const expected = bound / Math.SQRT2 / 64;
  expect(Math.abs(out[cells + 2 * peak])).toBeCloseTo(expected, 0);
  expect(Math.abs(out[cells + 2 * peak + 1])).toBeCloseTo(expected, 0);
});

const inWall = (x: number) => x >= 29.5 && x < 33.5;
test('a particle inside a wall moves on and leaves it instead of freezing', async () => {
  const plate = await adapter({}, { count: 2000, temperature: 50 });
  run(plate, 0);
  // A wall appears over the gas, as when it is dragged or a Refine shifts its edges: columns 30..33 hold the particles
  // with x in [29.5, 33.5).
  writePlane(plate, 0, (x) => (x >= 30 && x <= 33 ? 1 : -0.5));
  const start = await particles(plate);
  const trapped: number[] = [];
  for (let i = 0; i < 2000; i++) {
    if (inWall(start[i * 8])) {
      trapped.push(i);
    }
  }
  expect(trapped.length).toBeGreaterThan(50);
  let slices = 0;
  while (slices < 2000) {
    slices += run(plate, 0.5);
  }
  const data = await particles(plate);
  // Frozen particles would all stay put; a few with almost no speed across the wall may still be in it.
  const moved = trapped.filter(
      (i) => Math.hypot(data[i * 8] - start[i * 8], data[i * 8 + 1] - start[i * 8 + 1]) > 1,
    ),
    inside = trapped.filter((i) => inWall(data[i * 8]));
  expect(moved.length).toBe(trapped.length);
  expect(inside.length).toBeLessThan(trapped.length / 10);
});

test('Restart reseeds the particles and a count change reallocates and reseeds them', async () => {
  const plate = await adapter();
  run(plate, 0);
  run(plate, 1);
  const moved = await particles(plate);
  plate.restart(0);
  run(plate, 0);
  const again = await particles(plate);
  // Restart returns the gas to its initial positions, which a second of motion has left.
  expect(again.slice(0, 2)).not.toEqual(moved.slice(0, 2));
  expect(again.every(Number.isFinite)).toBe(true);
  const more = node({}, { count: 3000 });
  await plate.reserve(more);
  plate.update(more);
  run(plate, 0);
  const grown = await particles(plate);
  expect(grown.length).toBe(3000 * 8);
  for (let i = 0; i < 3000; i++) {
    expect(grown[i * 8]).toBeGreaterThan(0);
  }
});

test('a Refine keeps each particle where it was in the world, and a stiffness edit keeps them', async () => {
  const plate = await adapter();
  run(plate, 0);
  run(plate, 0.25);
  const before = await particles(plate),
    first = gridLattice(plate.object.grid, plate.object.frame);
  const refined = { ...plate.object, grid: { ...plate.object.grid, size: 128 } };
  await plate.reserve(refined);
  plate.update(refined);
  const after = await particles(plate),
    second = gridLattice(refined.grid, refined.frame);
  for (let i = 0; i < 2000; i++) {
    for (const [axis, a, b] of [
      [0, first.i0, second.i0],
      [1, first.j0, second.j0],
    ] as const) {
      expect((b + after[i * 8 + axis]) / 128).toBeCloseTo((a + before[i * 8 + axis]) / 64, 4);
    }
  }
  const stiffer = {
    ...refined,
    grid: { ...refined.grid, params: { ...refined.grid.params, stiffness: 800 } },
  };
  await plate.reserve(stiffer);
  plate.update(stiffer);
  expect([...(await particles(plate))]).toEqual([...after]);
});

test('a poke gathers about 2% of the particles into its disc', async () => {
  const plate = await adapter({}, { count: 5000, temperature: 0 });
  run(plate, 0);
  const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    lattice = gridLattice(plate.object.grid, plate.object.frame);
  // The disc sits at the box corner nearest the origin, away from where the uniform fill puts most particles.
  plate.poke([{ x: (lattice.i0 + 8) / 64, y: (lattice.j0 + 8) / 64, amplitude: 1 }], world);
  run(plate, 0);
  const data = await particles(plate),
    radius = 0.04 * 64;
  let inside = 0;
  for (let i = 0; i < 5000; i++) {
    inside += Number(Math.hypot(data[i * 8] - 8, data[i * 8 + 1] - 8) <= radius + 1e-3);
  }
  const uniform = (Math.PI * radius ** 2) / 63 ** 2;
  expect(inside / 5000).toBeGreaterThan(0.02 * 0.6 + uniform);
});

test('the gas scene draws its density: dense left of the wall, empty inside it', async () => {
  const scene = createFieldScene('grid-gas-box'),
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace, false);
  for (let t = 0; t < 0.5; t += 0.25) {
    commit = await session.advance(0.25);
  }
  const descriptor = commit.outputs.find(
      (item) => item.descriptor.ref.object === 'grid-gas-box-grid',
    )!.descriptor,
    observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [
          [0.25, 0.5],
          [0.75, 0.5],
          [0.5, 0.1],
        ],
      },
      commit.generation.document,
    );
  if (observed.kind !== 'samples') {
    throw Error('Missing samples');
  }
  const [left, right, wall] = observed.samples;
  expect(left.components[0]).toBeGreaterThan(0.5);
  expect(left.components[0]).toBeGreaterThan(3 * right.components[0]);
  expect(wall.nativeValid).toBe(false);
});

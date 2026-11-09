// The quantum grid on the real GPU: Visscher's staggered norm is conserved (walls, a potential slab, reflecting edges),
// the kernel matches a 1D CPU twin of the scheme and the exact tunnelling of a rectangular barrier, a one-cell wall
// blocks, the open band absorbs, the free packet's phase speed is as accurate as the stencil promises, and random data
// stays bounded at the largest time step.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition, quantumHbarOverMass, type GridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

const potential = (min: number, max: number) => ({
  potential: { object: 'potential', mapping: { scale: 1, min, max } },
});
async function adapter(definition: Partial<GridDefinition>) {
  context ??= await createWebGpuContext();
  const node: GridFieldObject = {
    ...scalarObjectDefaults('plate'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaultGridDefinition('quantum'), ...definition },
  };
  const result = await createGridAdapter(context, node, 0);
  created.push(result);
  return result;
}
async function read(source: GPUBuffer, from = 0, words = source.size / 4 - from): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: 4 * words, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 4 * from, staging.gpu, 0, 4 * words);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(4 * words));
}
const published = new Map<GridAdapter, GPUBuffer>();
/** The extent's published ψ, interleaved. */
function output(plate: GridAdapter): GPUBuffer {
  let target = published.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: plate.nodes[0] * plate.nodes[1] * 8,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
const run = (plate: GridAdapter, seconds: number) => plate.advance(seconds, output(plate), 0);
/** Medium plane `role` (0 walls, 1 potential), written where the medium pass would. */
function writePlane(plate: GridAdapter, role: number, values: Float32Array) {
  const { medium, mediumStride } = plate.inspect();
  context!.device.gpu.queue.writeBuffer(medium, role * mediumStride, values);
}
function writeState(plate: GridAdapter, values: Float32Array) {
  const { current, previous, third } = plate.inspect();
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, values));
}
const plane = (plate: GridAdapter, f: (x: number, y: number) => number) => {
  const [nx, ny] = plate.nodes;
  return Float32Array.from({ length: nx * ny }, (_, k) => f(k % nx, Math.floor(k / nx)));
};
const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** Visscher's conserved sum over the latest two levels: R_n² + I_{n−1/2}·I_{n+1/2} of the older level and the latest I. */
async function staggeredNorm(plate: GridAdapter): Promise<number> {
  const { current, previous } = plate.inspect(),
    [now, before] = await Promise.all([read(current), read(previous)]);
  let total = 0;
  for (let k = 0; k < now.length; k += 2) {
    total += before[k] * before[k] + before[k + 1] * now[k + 1];
  }
  return total;
}
async function plainNorm(plate: GridAdapter): Promise<number> {
  const now = await read(plate.inspect().current);
  return now.reduce((total, value) => total + value * value, 0);
}

test('the staggered norm is conserved to rounding over thousands of slices with a one-cell wall and a potential slab', async () => {
  const plate = await adapter({
    size: 64,
    edges: 'reflect',
    params: { ...defaultGridDefinition('quantum').params, packetWidth: 0.08, momentumX: 40, momentumY: 20 },
    inputs: potential(-20, 30),
  });
  writePlane(
    plate,
    0,
    plane(plate, (x, y) => Number(x === 32 && (y < 20 || y > 30))),
  );
  writePlane(
    plate,
    1,
    plane(plate, (x) => (x >= 40 && x < 44 ? 30 : x < 10 ? -20 : 0)),
  );
  // The init sets all three levels alike, which is not yet the staggered pair: the norm is conserved from the first slices on.
  run(plate, 3 * plate.slice);
  const start = await staggeredNorm(plate);
  expect(start).toBeGreaterThan(10);
  for (let step = 0; step < 4; step++) {
    run(plate, 10);
    expect(Math.abs((await staggeredNorm(plate)) / start - 1)).toBeLessThan(1e-4);
  }
  expect(plate.halted).toBe(false);
  expect(context!.failure).toBeUndefined();
}, 60_000);

/** The same scheme on a 1D line of `n` nodes with mirrored ends, in f64: the kernel's twin. */
function twin(
  n: number,
  kinetic: number,
  dt: number,
  v: Float64Array,
  slices: number,
  r: Float64Array,
  i: Float64Array,
) {
  const at = (u: Float64Array, j: number) => u[j < 0 ? -1 - j : j >= n ? 2 * n - 1 - j : j];
  const lap = (u: Float64Array, j: number) =>
    (-at(u, j - 2) + 16 * at(u, j - 1) - 30 * u[j] + 16 * at(u, j + 1) - at(u, j + 2)) / 12;
  for (let s = 0; s < slices; s++) {
    const kick = i.map((value, j) => value - (-kinetic * lap(r, j) + dt * v[j] * r[j]));
    i.set(kick);
    const drift = r.map((value, j) => value + (-kinetic * lap(i, j) + dt * v[j] * i[j]));
    r.set(drift);
  }
}

/** A 1D Gaussian packet (density σ in cells) as the init writes it: R, and I half a slice back. */
function packet(n: number, centre: number, sigma: number, k: number, kinetic: number) {
  const r = new Float64Array(n),
    i = new Float64Array(n),
    turn = 0.5 * kinetic * k * k;
  for (let j = 0; j < n; j++) {
    const g = Math.exp(-((j - centre) ** 2) / (4 * sigma * sigma)),
      phase = k * (j - centre);
    r[j] = g * Math.cos(phase);
    i[j] = g * Math.sin(phase + turn);
  }
  return { r, i };
}

/** Transmission of a rectangular barrier of height v0 and width a for energy e (ħ = 1): the exact tunnelling. */
const transmission = (e: number, v0: number, width: number) => {
  const kappa = Math.sqrt((2 * (v0 - e)) / quantumHbarOverMass),
    sinh = Math.sinh(kappa * width);
  return 1 / (1 + (v0 * v0 * sinh * sinh) / (4 * e * (v0 - e)));
};

test('a packet tunnels through a barrier at 1.3 times its energy as the CPU twin and the exact transmission say', async () => {
  const size = 256,
    k = 100,
    sigma = 0.08 * size,
    energy = (quantumHbarOverMass * k * k) / 2,
    height = 1.3 * energy,
    first = 140,
    cells = 9,
    plate = await adapter({
      size,
      extent: { width: 1, height: 13 / size },
      edges: 'reflect',
      inputs: potential(0, height),
    }),
    [nx, ny] = plate.nodes,
    kinetic = (quantumHbarOverMass * plate.slice * size * size) / 2,
    v = Float64Array.from({ length: nx }, (_, j) => (j >= first && j < first + cells ? height : 0)),
    start = packet(nx, 0.2 * (nx - 1), sigma, k / size, kinetic),
    state = new Float32Array(2 * nx * ny);
  expect([nx, ny]).toEqual([256, 13]);
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      state[2 * (y * nx + x)] = start.r[x];
      state[2 * (y * nx + x) + 1] = start.i[x];
    }
  }
  writePlane(
    plate,
    1,
    plane(plate, (x) => v[x]),
  );
  // The first advance applies the params' packet; the written 1D packet replaces it.
  run(plate, 0);
  writeState(plate, state);
  const slices = run(plate, 2.8);
  twin(nx, kinetic, plate.slice, v, slices, start.r, start.i);
  const now = await read(plate.inspect().current),
    share = (r: ArrayLike<number>, i: ArrayLike<number>) => {
      let beyond = 0,
        all = 0;
      for (let j = 0; j < nx; j++) {
        const p = r[j] ** 2 + i[j] ** 2;
        all += p;
        beyond += j >= first + cells ? p : 0;
      }
      return beyond / all;
    },
    row = (component: number) =>
      Float64Array.from({ length: nx }, (_, j) => now[2 * (6 * nx + j) + component]),
    gpu = share(row(0), row(1)),
    cpu = share(start.r, start.i);
  // The exact transmission averaged over the packet's momenta, |φ(q)|² ∝ e^(−2σ²(q − k)²).
  let weighted = 0,
    weights = 0;
  for (let q = k - 60; q <= k + 60; q += 0.25) {
    const weight = Math.exp(-2 * (sigma / size) ** 2 * (q - k) ** 2),
      e = (quantumHbarOverMass * q * q) / 2;
    weighted += weight * (e < height ? transmission(e, height, cells / size) : 1);
    weights += weight;
  }
  const exact = weighted / weights;
  console.info(`tunnelling: gpu ${gpu.toFixed(4)}, cpu twin ${cpu.toFixed(4)}, exact ${exact.toFixed(4)}`);
  expect(Math.abs(gpu - cpu)).toBeLessThan(2e-4);
  expect(Math.abs(gpu / exact - 1)).toBeLessThan(0.15);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a one-cell wall blocks a packet: nothing reaches the far side, and the wall node stays at 0', async () => {
  const plate = await adapter({
    size: 128,
    edges: 'reflect',
    params: { ...defaultGridDefinition('quantum').params, packetX: 0.15, packetWidth: 0.04, momentumX: 120 },
  });
  writePlane(
    plate,
    0,
    plane(plate, (x) => Number(x === 64)),
  );
  run(plate, 0);
  run(plate, 3);
  const now = await read(plate.inspect().current),
    [nx, ny] = plate.nodes;
  let far = 0,
    near = 0,
    wall = 0;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const p = now[2 * (y * nx + x)] ** 2 + now[2 * (y * nx + x) + 1] ** 2;
      far += x > 64 ? p : 0;
      near += x < 64 ? p : 0;
      wall += x === 64 ? p : 0;
    }
  }
  expect(near).toBeGreaterThan(1);
  // The init packet's far tail (e^-77) is nonzero in f32; a leak would be orders larger.
  expect(far).toBeLessThan(1e-12);
  expect(wall).toBe(0);
});

test('the open band absorbs a packet that leaves: little norm is left and the grid stays finite', async () => {
  const plate = await adapter({ size: 128, edges: 'open' });
  run(plate, 0);
  const start = await plainNorm(plate);
  expect(plate.band).toBeGreaterThan(8);
  run(plate, 7);
  const left = (await plainNorm(plate)) / start;
  console.info(`open band: ${left.toExponential(2)} of the norm left after 7 s`);
  expect(left).toBeLessThan(0.01);
  expect(plate.halted).toBe(false);
});

test('a resample fills the open grid with rest, not the starting packet: after the packet left, a time step change leaves the norm at 0', async () => {
  const params = {
      ...defaultGridDefinition('quantum').params,
      packetX: 0.05,
      packetWidth: 0.06,
      momentumX: 100,
    },
    definition = { size: 128, edges: 'open' as const, params },
    plate = await adapter(definition);
  run(plate, 0);
  const start = await plainNorm(plate);
  run(plate, 7);
  expect((await plainNorm(plate)) / start).toBeLessThan(0.01);
  plate.update({
    ...scalarObjectDefaults('plate'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaultGridDefinition('quantum'), ...definition, timeStep: 0.5 },
  });
  run(plate, 0);
  run(plate, 4);
  // The starting packet would put its whole norm back from the band.
  expect((await plainNorm(plate)) / start).toBeLessThan(0.01);
  expect(plate.halted).toBe(false);
});

test('the free packet keeps its phase speed to the stencil: the published phase at 6.4 cells per wavelength', async () => {
  const size = 64,
    cycles = 10,
    k = (2 * Math.PI * cycles) / 64,
    plate = await adapter({
      size,
      extent: { width: 1, height: 16 / size },
      edges: 'wrap',
    }),
    [nx, ny] = plate.nodes,
    state = new Float32Array(2 * nx * ny),
    kinetic = (quantumHbarOverMass * plate.slice * size * size) / 2,
    turn = 0.5 * kinetic * k * k;
  // ψ = e^(ikx) over the whole wrapping grid: an exact mode, so only the time and space discretisations move it.
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      state[2 * (y * nx + x)] = Math.cos(k * x);
      state[2 * (y * nx + x) + 1] = Math.sin(k * x + turn);
    }
  }
  run(plate, 0);
  writeState(plate, state);
  const slices = run(plate, 1),
    [now, before] = await Promise.all([read(plate.inspect().current), read(plate.inspect().previous)]),
    exact = (quantumHbarOverMass * k * k * size * size) / 2,
    // The older level's ψ at its own time: R, and I as the mean of the two I levels around it.
    t = (slices - 1) * plate.slice,
    measured = Math.atan2((before[1] + now[1]) / 2, before[0]),
    wrapped = Math.atan2(Math.sin(measured + exact * t), Math.cos(measured + exact * t)),
    // The phase error as a share of the phase turned (E·t radians).
    error = wrapped / (exact * t);
  console.info(
    `phase error ${(100 * error).toFixed(3)}% of ${(exact * t).toFixed(1)} rad at ${slices} slices`,
  );
  expect(Math.abs(error)).toBeLessThan(0.01);
  expect(Math.hypot(before[0], (before[1] + now[1]) / 2)).toBeCloseTo(1, 2);
});

test('random data stays bounded at the largest time step around a one-cell wall, a corner and a potential well', async () => {
  const plate = await adapter({ size: 64, edges: 'reflect', timeStep: 0.99, inputs: potential(-40, 40) }),
    next = random(7),
    [nx, ny] = plate.nodes;
  writePlane(
    plate,
    0,
    plane(plate, (x, y) =>
      Number(x === 20 || (y === 40 && x > 30 && x < 50) || (x === 50 && y > 40 && y < 60)),
    ),
  );
  writePlane(
    plate,
    1,
    plane(plate, (x, y) => (Math.hypot(x - 32, y - 20) < 6 ? -40 : x > 54 ? 40 : 0)),
  );
  run(plate, 0);
  writeState(
    plate,
    Float32Array.from({ length: 2 * nx * ny }, () => next() - 0.5),
  );
  for (let step = 0; step < 5; step++) {
    run(plate, 20);
  }
  const now = await read(plate.inspect().current);
  expect(Math.max(...now.map(Math.abs))).toBeLessThan(10);
  expect(plate.halted).toBe(false);
}, 120_000);

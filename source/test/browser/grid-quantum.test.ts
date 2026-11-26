// The quantum grid on the real GPU: the complex leapfrog's norm Re<ψ_n|ψ_n+1> is conserved over 1e5 slices (walls, a
// potential slab, reflecting edges), the kernel matches a 1D CPU twin of the scheme and the exact tunnelling of a rectangular barrier, a one-cell wall
// blocks, the open band absorbs, the free packet's phase speed is as accurate as the stencil promises, random data
// stays bounded at the largest time step, and the detector screen makes one hit per packet that survives edits, clears on
// Restart and builds the arrival density's stripes. The average density is the EMA of the conserved density
// (the stadium scars scene is in grid-scenes.test.ts).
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
      // The nodes' ψ (2 words), hits (1) and average density (1), then the same again as B-spline coefficients.
      size: plate.nodes[0] * plate.nodes[1] * 32,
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
/** The state ψ_n in the current and third levels and ψ_n−1 in the previous one. */
function writeState(plate: GridAdapter, values: Float32Array, before: Float32Array) {
  const { current, previous, third } = plate.inspect(),
    { queue } = context!.device.gpu;
  queue.writeBuffer(current, 0, values);
  queue.writeBuffer(previous, 0, before);
  queue.writeBuffer(third, 0, values);
}
const plane = (plate: GridAdapter, f: (x: number, y: number) => number) => {
  const [nx, ny] = plate.nodes;
  return Float32Array.from({ length: nx * ny }, (_, k) => f(k % nx, Math.floor(k / nx)));
};
const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

/** The leapfrog's conserved sum over the latest two levels: Re<ψ_n−1|ψ_n>, the plain norm's rippling stand-in. */
async function leapfrogNorm(plate: GridAdapter): Promise<number> {
  const { current, previous } = plate.inspect(),
    [now, before] = await Promise.all([read(current), read(previous)]);
  let total = 0;
  for (let k = 0; k < now.length; k++) {
    total += before[k] * now[k];
  }
  return total;
}
async function plainNorm(plate: GridAdapter): Promise<number> {
  const now = await read(plate.inspect().current);
  return now.reduce((total, value) => total + value * value, 0);
}

test('the leapfrog norm holds within 1e-4 over 1e5 slices in f32 with a one-cell wall and a potential slab', async () => {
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
  run(plate, 3 * plate.slice);
  const start = await leapfrogNorm(plate);
  expect(start).toBeGreaterThan(10);
  let slices = 0,
    worst = 0;
  for (let step = 0; step < 10; step++) {
    slices += run(plate, 1e4 * plate.slice);
    worst = Math.max(worst, Math.abs((await leapfrogNorm(plate)) / start - 1));
  }
  console.info(`leapfrog norm: worst relative drift ${worst.toExponential(2)} over ${slices} slices`);
  expect(slices).toBeGreaterThanOrEqual(1e5 - 10);
  expect(worst).toBeLessThan(1e-4);
  expect(plate.halted).toBe(false);
  expect(context!.failure).toBeUndefined();
}, 300_000);

// The Aharonov-Bohm flux (fx-sdgox, ruling fx-01p4k): a solenoid (a pinned disc) with a branch cut to the +x edge, whose
// crossing taps carry e^(±2πi flux). A tap reading a node below the cut from above gets e^(+iθ).
/**
 * The solenoid disc at (32, 31.5) of a 64 grid (the cut runs below row 31 from column 32), and optionally walls on the
 * cut: a vertical wall with a gap across it, or short horizontal walls on rows 31, 32 and 33 along it (the taps of the
 * cut band that read a wall).
 */
const solenoidWalls = (plate: GridAdapter, onCut: 'none' | 'across' | 'along') =>
  plane(plate, (x, y) =>
    Number(
      Math.hypot(x - 32, y - 31.5) <= 3.3 ||
        (onCut === 'across' && x === 44 && y >= 20 && y <= 44 && (y < 36 || y > 38)) ||
        (onCut === 'along' &&
          ((y === 31 && x >= 40 && x <= 50) || (y === 32 && x >= 52 && x <= 56) || (y === 33 && x >= 58))),
    ),
  );
for (const onCut of ['none', 'across', 'along'] as const) {
  test(`the leapfrog norm holds within 1e-4 over 1e5 slices at flux 0.25 with a solenoid${onCut === 'none' ? '' : ` and walls ${onCut} the cut`}`, async () => {
    const plate = await adapter({
      size: 64,
      edges: 'reflect',
      params: {
        ...defaultGridDefinition('quantum').params,
        packetWidth: 0.08,
        momentumX: 40,
        momentumY: 20,
        flux: 0.25,
        solenoidX: 0.5,
        solenoidY: 0.5,
      },
      inputs: potential(-20, 30),
    });
    writePlane(plate, 0, solenoidWalls(plate, onCut));
    writePlane(
      plate,
      1,
      plane(plate, (x) => (x >= 50 && x < 54 ? 30 : x < 10 ? -20 : 0)),
    );
    run(plate, 3 * plate.slice);
    const start = await leapfrogNorm(plate);
    expect(start).toBeGreaterThan(10);
    let slices = 0,
      worst = 0;
    for (let step = 0; step < 10; step++) {
      slices += run(plate, 1e4 * plate.slice);
      worst = Math.max(worst, Math.abs((await leapfrogNorm(plate)) / start - 1));
    }
    console.info(
      `flux 0.25 norm, walls ${onCut} the cut: worst drift ${worst.toExponential(2)} over ${slices} slices`,
    );
    expect(slices).toBeGreaterThanOrEqual(1e5 - 10);
    expect(worst).toBeLessThan(1e-4);
    expect(plate.halted).toBe(false);
    expect(context!.failure).toBeUndefined();
  }, 300_000);
}

/** Max |ρ_n − (ρ_n−1 + ρ_n+1)/2| over the grid as a share of the peak ρ, from three consecutive slices. */
async function ripple(plate: GridAdapter): Promise<number> {
  const density: Float32Array[] = [];
  for (let k = 0; k < 3; k++) {
    let done = 0;
    while (!done) {
      done = run(plate, plate.slice);
    }
    const now = await read(plate.inspect().current);
    density.push(
      Float32Array.from({ length: now.length / 2 }, (_, j) => now[2 * j] ** 2 + now[2 * j + 1] ** 2),
    );
  }
  let worst = 0,
    peak = 0;
  for (let j = 0; j < density[1].length; j++) {
    worst = Math.max(worst, Math.abs(density[1][j] - (density[0][j] + density[2][j]) / 2));
    peak = Math.max(peak, density[1][j]);
  }
  return worst / peak;
}

test('a packet in a trap, from the init and from a poke, carries no odd-even ghost: consecutive slices differ smoothly', async () => {
  const plate = await adapter({
    size: 128,
    edges: 'reflect',
    params: {
      ...defaultGridDefinition('quantum').params,
      packetX: 0.3,
      packetWidth: 0.03,
      momentumX: 0,
      momentumY: 0,
    },
    inputs: potential(-40, 0),
  });
  writePlane(
    plate,
    1,
    plane(plate, (x, y) => -40 * Math.exp(-((x - 63.5) ** 2 + (y - 63.5) ** 2) / 32 ** 2)),
  );
  run(plate, 0);
  const results: number[] = [await ripple(plate)];
  run(plate, 1.5);
  results.push(await ripple(plate));
  // A poke into the running state rebuilds the previous level too.
  plate.poke([{ x: 0.7, y: 0.5, amplitude: 0.5 }], scalarObjectDefaults('plate').frame);
  run(plate, 0);
  results.push(await ripple(plate));
  run(plate, 1.5);
  results.push(await ripple(plate));
  console.info(`odd-even ripple of the trap: ${results.map((value) => value.toExponential(2)).join(' ')}`);
  // Measured in f32 on the GPU (both browsers alike): the second-order start 7e-5 to 5.6e-4, a first-order one with H
  // 7e-3 to 1e-2; the old free-packet phase turn 4e-2 (f64 twin).
  results.forEach((value) => expect(value).toBeLessThan(1e-3));
  expect(plate.halted).toBe(false);
}, 60_000);

/**
 * dt H ψ of a complex ψ (interleaved) on an n × n reflecting grid: the 4th-order Laplacian with the wall closure of
 * grid-common.wgsl (a wall tap is 0; behind a wall at distance 1 the distance-2 tap reads −ψ at the centre; wall nodes
 * stay 0), whose vertical taps that cross the cut (columns from `column`, between rows `row` and `row + 1`) carry
 * e^(iθ·(+1 reading downward, −1 upward)).
 */
function cutH(
  psi: Float64Array,
  n: number,
  kinetic: number,
  theta: number,
  column: number,
  row: number,
  wall: (x: number, y: number) => boolean,
) {
  const out = new Float64Array(psi.length),
    mirror = (j: number) => (j < 0 ? -1 - j : j >= n ? 2 * n - 1 - j : j),
    value = (x: number, y: number, c: number) => psi[2 * (mirror(y) * n + mirror(x)) + c];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (wall(x, y)) {
        continue;
      }
      let re = (-60 / 12) * value(x, y, 0),
        im = (-60 / 12) * value(x, y, 1);
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        if (wall(mirror(x + dx), mirror(y + dy))) {
          re += value(x, y, 0) / 12;
          im += value(x, y, 1) / 12;
          continue;
        }
        for (const k of [1, 2]) {
          const [tx, ty] = [x + k * dx, y + k * dy],
            weight = k === 1 ? 16 / 12 : -1 / 12,
            crosses = dy !== 0 && x >= column && Math.min(y, ty) <= row && row < Math.max(y, ty),
            [c, s] = crosses ? [Math.cos(theta), Math.sin(theta) * dy] : [1, 0];
          if (k === 2 && wall(mirror(tx), mirror(ty))) {
            continue;
          }
          const [r, i] = [value(tx, ty, 0), value(tx, ty, 1)];
          re += weight * (c * r - s * i);
          im += weight * (c * i + s * r);
        }
      }
      out[2 * (y * n + x)] = -kinetic * re;
      out[2 * (y * n + x) + 1] = -kinetic * im;
    }
  }
  return out;
}

// Walls on the cut band: rows 8, 7 and 9 along it and a node beside it.
const cutWalls = (x: number, y: number) =>
  (y === 8 && x >= 6 && x <= 9) ||
  (y === 7 && x >= 11 && x <= 13) ||
  (y === 9 && x === 14) ||
  (x === 5 && y === 6);
for (const walled of [false, true]) {
  test(`with flux the start passes and the step apply the cut H${walled ? ' with walls on the cut band' : ''}: previous level and one slice match a CPU H with the phases`, async () => {
    const size = 16,
      theta = 2 * Math.PI * 0.3,
      plate = await adapter({
        size,
        edges: 'reflect',
        params: {
          ...defaultGridDefinition('quantum').params,
          packetWidth: 0.1,
          momentumX: 30,
          momentumY: 40,
          flux: 0.3,
          solenoidX: 0.25,
          solenoidY: 0.5,
        },
      }),
      kinetic = (quantumHbarOverMass * plate.slice * size * size) / 2,
      // The cut from column round(0.25 · 15) = 4, between rows floor(0.5 · 15) = 7 and 8.
      h = (psi: Float64Array) => cutH(psi, size, kinetic, theta, 4, 7, (x, y) => walled && cutWalls(x, y)),
      peak = (values: ArrayLike<number>) => Math.max(...Array.from(values, Math.abs)),
      worst = (a: ArrayLike<number>, b: ArrayLike<number>) =>
        Math.max(...Array.from(a, (value, k) => Math.abs(value - b[k]))) / peak(b);
    if (walled) {
      writePlane(
        plate,
        0,
        plane(plate, (x, y) => Number(cutWalls(x, y))),
      );
    }
    run(plate, 0);
    const now = Float64Array.from(await read(plate.inspect().current)),
      before = await read(plate.inspect().previous),
      dh = h(now),
      ddh = h(dh),
      // ψ − 1 = ψ + i dt H ψ − (dt H)² ψ / 2
      expected = Float64Array.from(now, (value, k) =>
        k % 2 === 0 ? value - dh[k + 1] - ddh[k] / 2 : value + dh[k - 1] - ddh[k] / 2,
      );
    expect(worst(before, expected)).toBeLessThan(2e-5);
    while (!run(plate, plate.slice)) {
      // Less than a slice was owed: advance again.
    }
    // ψ + 1 = ψ − 1 − 2i dt H ψ, from the previous level the start made.
    const after = await read(plate.inspect().current),
      stepped = Float64Array.from(before, (value, k) => value + 2 * (k % 2 === 0 ? dh[k + 1] : -dh[k - 1]));
    expect(worst(after, stepped)).toBeLessThan(2e-5);
    expect(plate.halted).toBe(false);
  }, 60_000);
}

/** The same scheme on a 1D line of `n` nodes with mirrored ends, in f64: the kernel's twin. */
function twin(
  n: number,
  kinetic: number,
  dt: number,
  v: Float64Array,
  slices: number,
  r: Float64Array,
  i: Float64Array,
  pr: Float64Array,
  pi: Float64Array,
) {
  const at = (u: Float64Array, j: number) => u[j < 0 ? -1 - j : j >= n ? 2 * n - 1 - j : j];
  const lap = (u: Float64Array, j: number) =>
    (-at(u, j - 2) + 16 * at(u, j - 1) - 30 * u[j] + 16 * at(u, j + 1) - at(u, j + 2)) / 12;
  for (let s = 0; s < slices; s++) {
    const nr = pr.map((value, j) => value + 2 * (-kinetic * lap(i, j) + dt * v[j] * i[j])),
      ni = pi.map((value, j) => value - 2 * (-kinetic * lap(r, j) + dt * v[j] * r[j]));
    pr.set(r);
    pi.set(i);
    r.set(nr);
    i.set(ni);
  }
}

/** A 1D Gaussian packet (density σ in cells) as the init writes it: ψ, and ψ·e^(+iE dt) one slice back. */
function packet(n: number, centre: number, sigma: number, k: number, kinetic: number) {
  const r = new Float64Array(n),
    i = new Float64Array(n),
    pr = new Float64Array(n),
    pi = new Float64Array(n),
    turn = kinetic * k * k;
  for (let j = 0; j < n; j++) {
    const g = Math.exp(-((j - centre) ** 2) / (4 * sigma * sigma)),
      phase = k * (j - centre);
    r[j] = g * Math.cos(phase);
    i[j] = g * Math.sin(phase);
    pr[j] = g * Math.cos(phase + turn);
    pi[j] = g * Math.sin(phase + turn);
  }
  return { r, i, pr, pi };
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
    state = new Float32Array(2 * nx * ny),
    back = new Float32Array(2 * nx * ny);
  expect([nx, ny]).toEqual([256, 13]);
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      state.set([start.r[x], start.i[x]], 2 * (y * nx + x));
      back.set([start.pr[x], start.pi[x]], 2 * (y * nx + x));
    }
  }
  writePlane(
    plate,
    1,
    plane(plate, (x) => v[x]),
  );
  // The first advance applies the params' packet; the written 1D packet replaces it.
  run(plate, 0);
  writeState(plate, state, back);
  const slices = run(plate, 2.8);
  twin(nx, kinetic, plate.slice, v, slices, start.r, start.i, start.pr, start.pi);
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
  expect(left).toBeLessThan(1e-3);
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
  const adjusted: GridFieldObject = {
    ...scalarObjectDefaults('plate'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...defaultGridDefinition('quantum'), ...definition, timeStep: 0.5 },
  };
  await plate.reserve(adjusted);
  plate.update(adjusted);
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
    back = new Float32Array(2 * nx * ny),
    kinetic = (quantumHbarOverMass * plate.slice * size * size) / 2,
    turn = kinetic * k * k;
  // ψ = e^(ikx) over the whole wrapping grid: an exact mode, so only the time and space discretisations move it.
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      state.set([Math.cos(k * x), Math.sin(k * x)], 2 * (y * nx + x));
      back.set([Math.cos(k * x + turn), Math.sin(k * x + turn)], 2 * (y * nx + x));
    }
  }
  run(plate, 0);
  writeState(plate, state, back);
  const slices = run(plate, 1),
    before = await read(plate.inspect().previous),
    exact = (quantumHbarOverMass * k * k * size * size) / 2,
    // The older level's ψ at its own time.
    t = (slices - 1) * plate.slice,
    measured = Math.atan2(before[1], before[0]),
    wrapped = Math.atan2(Math.sin(measured + exact * t), Math.cos(measured + exact * t)),
    // The phase error as a share of the phase turned (E·t radians).
    error = wrapped / (exact * t);
  console.info(
    `phase error ${(100 * error).toFixed(3)}% of ${(exact * t).toFixed(1)} rad at ${slices} slices`,
  );
  expect(Math.abs(error)).toBeLessThan(0.01);
  expect(Math.hypot(before[0], before[1])).toBeCloseTo(1, 2);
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
  const noise = Float32Array.from({ length: 2 * nx * ny }, () => next() - 0.5);
  writeState(plate, noise, noise);
  for (let step = 0; step < 5; step++) {
    run(plate, 20);
  }
  const now = await read(plate.inspect().current);
  expect(Math.max(...now.map(Math.abs))).toBeLessThan(10);
  expect(plate.halted).toBe(false);
}, 120_000);

// The detector screen (fx-htpl1). The scene's double slit at 128: packet at 0.17, wall at 0.4, screen at 0.9.
const slitParams = {
  ...defaultGridDefinition('quantum').params,
  packetX: 0.17,
  packetWidth: 0.09,
  momentumX: (2 * Math.PI) / 0.08,
  screenX: 0.9,
};
async function slits(fireRepeatedly: number, size = 128, timeStep = 0.9, extra: Record<string, number> = {}) {
  const plate = await adapter({
      size,
      timeStep,
      edges: 'open',
      params: { ...slitParams, fireRepeatedly, ...extra },
    }),
    band = plate.band;
  // Wall columns 0.39 to 0.41 of the extent, slits at 0.3 to 0.38 and 0.62 to 0.7.
  writePlane(
    plate,
    0,
    plane(plate, (x, y) => {
      const u = (x - band) / (size - 1),
        v = (y - band) / (size - 1);
      return Number(u >= 0.39 && u <= 0.41 && !(v > 0.3 && v < 0.38) && !(v > 0.62 && v < 0.7));
    }),
  );
  run(plate, 0);
  return plate;
}
/** The hits plane of the published output, the extent's rows. */
async function hitRows(plate: GridAdapter): Promise<Float32Array> {
  const cells = (plate.nodes[0] - 2 * plate.band) * (plate.nodes[1] - 2 * plate.band);
  return read(output(plate), 2 * cells, cells);
}
/** Dots on the plate: a dot of σ one cell sums to 2π, and a refined one to 2π times the cells' ratio squared. */
const dots = (hits: Float32Array, ratio = 1) =>
  hits.reduce((sum, value) => sum + value, 0) / (2 * Math.PI * ratio * ratio);
/** Grid time of each dot `hitsUntil` saw. */
const hitTimes: number[] = [];
/**
 * Advances by half a scene second until `count` more dots have landed, and returns what each added to the plane's sum
 * (1, or less for a dot clipped by the extent's edge). Never two in one step: one dot per packet.
 */
async function hitsUntil(plate: GridAdapter, count: number, limit: number): Promise<number[]> {
  const added: number[] = [];
  hitTimes.length = 0;
  let before = dots(await hitRows(plate));
  for (let t = 0; t < limit && added.length < count; t += 0.5) {
    run(plate, 0.5);
    const now = dots(await hitRows(plate));
    if (now - before > 0.3) {
      added.push(now - before);
      hitTimes.push(plate.time);
    }
    before = now;
  }
  return added;
}
const refined = (size: number, fireRepeatedly: number) => ({
  ...scalarObjectDefaults('plate'),
  motion: { mode: 'still' as const },
  kind: 'grid' as const,
  grid: {
    ...defaultGridDefinition('quantum'),
    size,
    timeStep: 0.9,
    edges: 'open' as const,
    params: { ...slitParams, fireRepeatedly },
  },
});

test('each launch makes one dot, 10 launches in a row; the dots survive a refine and clear on Restart', async () => {
  const plate = await slits(1),
    added = await hitsUntil(plate, 10, 200);
  expect(added).toHaveLength(10);
  expect(Math.max(...added)).toBeLessThan(1.05);
  // A packet takes 3.7 s to reach the screen: a dot never comes sooner than that after the last (a hit that left the
  // arrival uncleared would fire the next at once).
  expect(Math.min(...hitTimes.slice(1).map((time, k) => time - hitTimes[k]))).toBeGreaterThan(5);
  expect(plate.halted).toBe(false);
  // Refine to 1.5 times the nodes: the dots carry over, 1.5 cells to their σ.
  const total = dots(await hitRows(plate));
  const next = refined(192, 0);
  await plate.reserve(next);
  plate.update(next);
  run(plate, 0);
  expect(dots(await hitRows(plate), 1.5)).toBeGreaterThan(0.9 * total);
  expect(dots(await hitRows(plate), 1.5)).toBeLessThan(1.1 * total);
  plate.restart(0);
  run(plate, 0);
  expect(Math.max(...(await hitRows(plate)))).toBe(0);
}, 600_000);

test('without Fire repeatedly one launch makes one dot and then none; a launch poke makes the next', async () => {
  const plate = await slits(0);
  expect(await hitsUntil(plate, 1, 60)).toHaveLength(1);
  // 20 scene seconds on: no second dot.
  expect(await hitsUntil(plate, 1, 20)).toHaveLength(0);
  plate.poke([{ x: 0.17, y: 0.5, amplitude: 1 }], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
  expect(await hitsUntil(plate, 1, 60)).toHaveLength(1);
}, 300_000);

test('300 dots build the stripes: their histogram correlates above 0.8 with the arrival density of one packet', async () => {
  // The arrival column of one packet, the largest it reaches before its hit clears it.
  const reference = await slits(0),
    band = reference.band,
    rows = reference.nodes[1] - 2 * band,
    column = async () => {
      const [nx, ny] = reference.nodes,
        accumulator = await read(reference.inspect().meanSquare, 2 * nx * ny),
        x = band + Math.round(0.9 * (nx - 2 * band - 1));
      return Float32Array.from({ length: rows }, (_, row) => accumulator[(row + band) * nx + x]);
    };
  let arrival = new Float32Array(rows),
    total = 0;
  for (let t = 0; t < 30; t += 0.5) {
    run(reference, 0.5);
    const next = await column(),
      sum = next.reduce((a, b) => a + b, 0);
    if (sum < total) {
      break;
    }
    [arrival, total] = [next, sum];
  }
  expect(total).toBeGreaterThan(0);
  const plate = await slits(1);
  // 2 s steps: each awaited read costs Firefox about 0.1 s, so half-second steps took 7.6 minutes there.
  while (dots(await hitRows(plate)) < 290 && plate.time < 6000) {
    run(plate, 2);
  }
  expect(dots(await hitRows(plate))).toBeGreaterThanOrEqual(290);
  const hits = await hitRows(plate),
    width = hits.length / rows,
    [bins, per] = [16, rows / 16],
    histogram = new Float64Array(bins),
    density = new Float64Array(bins);
  for (let row = 0; row < rows; row++) {
    density[Math.floor(row / per)] += Math.max(arrival[row], 0);
    for (let x = 0; x < width; x++) {
      histogram[Math.floor(row / per)] += hits[row * width + x];
    }
  }
  const mean = (values: Float64Array) => values.reduce((a, b) => a + b, 0) / bins,
    [mh, md] = [mean(histogram), mean(density)];
  let cov = 0,
    vh = 0,
    vd = 0;
  for (let k = 0; k < bins; k++) {
    cov += (histogram[k] - mh) * (density[k] - md);
    vh += (histogram[k] - mh) ** 2;
    vd += (density[k] - md) ** 2;
  }
  const correlation = cov / Math.sqrt(vh * vd);
  console.info(
    `300 dots against the arrival density: correlation ${correlation.toFixed(3)} at ${plate.time.toFixed(0)} s`,
  );
  expect(correlation).toBeGreaterThan(0.8);
}, 1_800_000);

/** One packet's arrival density down the screen at 0.8 (the largest it reaches before its hit clears it), flux `flux`. */
async function arrivalAt(flux: number): Promise<Float64Array> {
  const plate = await slits(0, 256, 0.9, { screenX: 0.8, flux, solenoidX: 0.4, solenoidY: 0.5 }),
    band = plate.band,
    [nx, ny] = plate.nodes,
    x = band + Math.round(0.8 * (nx - 2 * band - 1));
  let best = new Float64Array(ny - 2 * band),
    total = 0;
  for (let t = 0; t < 40; t += 0.5) {
    run(plate, 0.5);
    const accumulator = await read(plate.inspect().meanSquare, 2 * nx * ny),
      next = Float64Array.from({ length: ny - 2 * band }, (_, row) => accumulator[(row + band) * nx + x]),
      sum = next.reduce((a, b) => a + b, 0);
    if (sum < total) {
      break;
    }
    [best, total] = [next, sum];
  }
  return best;
}

/** The fringes' complex amplitude at `frequency` (cycles per row) over the central half of the rows, Hann-windowed. */
function demodulate(profile: Float64Array, frequency: number): [number, number] {
  const lo = Math.round(profile.length / 4),
    hi = Math.round((3 * profile.length) / 4);
  let re = 0,
    im = 0;
  for (let row = lo; row < hi; row++) {
    const weight = 0.5 - 0.5 * Math.cos((2 * Math.PI * (row - lo + 0.5)) / (hi - lo));
    re += weight * profile[row] * Math.cos(2 * Math.PI * frequency * row);
    im -= weight * profile[row] * Math.sin(2 * Math.PI * frequency * row);
  }
  return [re, im];
}

test('flux slides the double slit fringes by -flux periods and repeats every quantum, as the CPU twin says', async () => {
  const fluxes = [0, 0.25, -0.25, 0.5, 1],
    profiles = new Map<number, Float64Array>();
  for (const flux of fluxes) {
    profiles.set(flux, await arrivalAt(flux));
  }
  const base = profiles.get(0)!;
  // The fringe frequency: the strongest line of the flux 0 pattern around the geometric period (λL/d = 26 rows, 30 measured).
  let strongest = 0,
    frequency = 0;
  for (let f = 1 / 60; f <= 1 / 15; f += 1e-4) {
    const magnitude = Math.hypot(...demodulate(base, f));
    if (magnitude > strongest) {
      [strongest, frequency] = [magnitude, f];
    }
  }
  const [z0r, z0i] = demodulate(base, frequency),
    shift = (flux: number) => {
      const [zr, zi] = demodulate(profiles.get(flux)!, frequency);
      return Math.atan2(zi * z0r - zr * z0i, zr * z0r + zi * z0i) / (2 * Math.PI);
    },
    rms = (a: Float64Array, b: Float64Array) =>
      Math.sqrt(a.reduce((sum, value, k) => sum + (value - b[k]) ** 2, 0) / a.length) /
      Math.sqrt(a.reduce((sum, value) => sum + value ** 2, 0) / a.length);
  console.info(
    `fringe period ${(1 / frequency).toFixed(2)} rows; shifts ${fluxes.map((flux) => `${flux}: ${shift(flux).toFixed(4)}`).join(', ')}; flux 1 rms difference ${rms(profiles.get(1)!, base).toExponential(2)}`,
  );
  expect(1 / frequency).toBeGreaterThan(25);
  expect(1 / frequency).toBeLessThan(35);
  // The twin: -0.2510 at 0.25 and +0.2510 at -0.25 (the sign is the gauge: a hop up across the cut gets e^(+iθ)); half a
  // quantum is half a period either way.
  expect(Math.abs(shift(0.25) + 0.25)).toBeLessThan(0.025);
  expect(Math.abs(shift(-0.25) - 0.25)).toBeLessThan(0.025);
  expect(Math.abs(Math.abs(shift(0.5)) - 0.5)).toBeLessThan(0.05);
  // A flux quantum is a gauge transformation: the pattern returns (a hair of f32 rounding).
  expect(rms(profiles.get(1)!, base)).toBeLessThan(0.02);
  expect(rms(profiles.get(0.5)!, base)).toBeGreaterThan(0.3);
}, 600_000);

test('repeated launches keep the norm bounded at the default time step as at 0.5 (fx-p159h)', async () => {
  // Every launch used to rebuild the previous level of the whole state with the second-order start, whose gain
  // sqrt(1 + (dt E)^4/4) per launch compounded at 0.9 (7.7e2 after 50 launches, 1.5e6 after 75, 9e10 after 100) and
  // stayed flat at 0.5 (7.43e2).
  const norms: number[] = [];
  for (const timeStep of [0.5, 0.9]) {
    const plate = await slits(0, 128, timeStep);
    for (let launch = 0; launch < 75; launch++) {
      plate.poke([{ x: 0.17, y: 0.5, amplitude: 1 }], scalarObjectDefaults('plate').frame);
      run(plate, 3);
    }
    expect(plate.halted).toBe(false);
    norms.push(await plainNorm(plate));
    created.splice(0).forEach((item) => item.dispose());
  }
  console.info(`norm after 75 launches: 0.5 ${norms[0].toExponential(2)}, 0.9 ${norms[1].toExponential(2)}`);
  expect(norms[1] / norms[0]).toBeLessThan(1.1);
}, 600_000);

/** The mean of the average density (accumulator plane 0) over the nodes `inside` selects. */
async function averageOf(plate: GridAdapter, inside: (x: number, y: number) => boolean) {
  const [nx, ny] = plate.nodes,
    average = await read(plate.inspect().meanSquare, 0, nx * ny);
  let total = 0,
    nodes = 0;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      if (inside(x, y)) {
        total += average[y * nx + x];
        nodes++;
      }
    }
  }
  return total / nodes;
}

const everywhere = () => true;

test('the average density of a constant density is 1 − e^(−t/τ) of it and converges to it', async () => {
  const plate = await adapter({
    size: 64,
    edges: 'wrap',
    params: { ...defaultGridDefinition('quantum').params, averaging: 0.5 },
  });
  run(plate, 0);
  const uniform = Float32Array.from({ length: 2 * plate.nodes[0] * plate.nodes[1] }, (_, k) => 1 - (k % 2));
  writeState(plate, uniform, uniform);
  run(plate, 0.5);
  // The EMA starts at 0, so one time constant in it stands at 1 − 1/e, to the slice that has not yet run.
  expect(await averageOf(plate, everywhere)).toBeCloseTo(1 - Math.exp(-1), 2);
  run(plate, 10);
  expect(await averageOf(plate, everywhere)).toBeCloseTo(1, 4);
  expect(plate.halted).toBe(false);
});

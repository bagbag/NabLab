// The fluid grid's adapter on the real GPU: the projection's divergence, the capped stir, obstacles and the open channel,
// buoyancy and the dye source, resampling and the published outputs.
import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { defaultGridDefinition, gridOutputBlockWords, type GridDefinition } from '../../model/grid-field';
import { kindOf } from '../../model/quantity';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';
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

const frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
const node = (definition: Partial<GridDefinition>): GridFieldObject => ({
  ...scalarObjectDefaults('fluid'),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('fluid'), size: 64, ...definition },
});
async function adapter(definition: Partial<GridDefinition>) {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, node(definition), 0);
  created.push(result);
  return result;
}
const params = (patch: Record<string, number>) => ({ ...defaultGridDefinition('fluid').params, ...patch });
function write(target: GPUBuffer, values: Float32Array) {
  context!.device.gpu.queue.writeBuffer(target, 0, values);
}
async function read(source: GPUBuffer): Promise<Float32Array> {
  const staging = context!.device.createBuffer({ size: source.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(source, 0, staging.gpu, 0, source.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Float32Array(await staging.read(source.size));
}
const published = new Map<GridAdapter, GPUBuffer>();
function output(fluid: GridAdapter): GPUBuffer {
  let target = published.get(fluid);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: gridOutputBlockWords(fluid.definition, fluid.nodes[0] * fluid.nodes[1]) * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(fluid, target);
  }
  return target;
}
const run = (fluid: GridAdapter, seconds: number) => fluid.advance(seconds, output(fluid), 0);
/** Writes a role's plane of `fluid`'s nodes: 0 the obstacles (positive inside), 1 the dye source, 2 the vents, 3 the leaks' rate. */
function writePlane(fluid: GridAdapter, role: number, values: Float32Array) {
  const { medium, mediumStride } = fluid.inspect();
  context!.device.gpu.queue.writeBuffer(medium, role * mediumStride, values);
}
const plane = (fluid: GridAdapter, fill: (i: number, j: number) => number) => {
  const [nx, ny] = fluid.nodes,
    values = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      values[j * nx + i] = fill(i, j);
    }
  }
  return values;
};
/** The state's (u, v, dye) at node (i, j) of a read level. */
const at = (level: Float32Array, nx: number, i: number, j: number) =>
  level.subarray(4 * (j * nx + i), 4 * (j * nx + i) + 3);
/** The largest central-difference divergence over the interior nodes that are not solid. */
function divergence(level: Float32Array, nx: number, ny: number, solid?: Float32Array) {
  let worst = 0;
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      if (solid?.[j * nx + i]) {
        continue;
      }
      const d =
        0.5 *
        (at(level, nx, i + 1, j)[0] -
          at(level, nx, i - 1, j)[0] +
          at(level, nx, i, j + 1)[1] -
          at(level, nx, i, j - 1)[1]);
      worst = Math.max(worst, Math.abs(d));
    }
  }
  return worst;
}

test('the projection leaves less divergence with more sweeps', async () => {
  const results: Record<number, number> = {};
  let before = 0;
  for (const sweeps of [1, 4, 30]) {
    const fluid = await adapter({ params: params({ pressureSweeps: sweeps }) }),
      [nx, ny] = fluid.nodes,
      state = new Float32Array(nx * ny * 4);
    // A smooth field with divergence: a source at the middle of the box.
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = (i - nx / 2) / nx,
          y = (j - ny / 2) / ny,
          bump = Math.exp(-(x * x + y * y) * 40);
        state.set([20 * x * bump, 20 * y * bump, 0, 0], 4 * (j * nx + i));
      }
    }
    before = divergence(state, nx, ny);
    write(fluid.inspect().current, state);
    expect(run(fluid, 2 * fluid.slice)).toBe(2);
    results[sweeps] = divergence(await read(fluid.inspect().current), nx, ny);
  }
  expect(before).toBeGreaterThan(0.5);
  // Two slices from a field with divergence 0.62: 0.17 is left with one sweep, 0.03 with 4, 0.015 with 30.
  expect(results[4]).toBeLessThan(0.06 * before);
  expect(results[30]).toBeLessThanOrEqual(results[4]);
  expect(context!.failure).toBeUndefined();
});

test('the pressure stays level through two minutes of plumes in a closed box, and a wrapped swirl never grows', async () => {
  // A face that carries flow for the divergence but not for the pressure leaves a closed box without a solution, and its
  // pressure drifts further every slice. The odd sizes leave partial blocks.
  const box = await adapter({
    extent: { width: 1.55, height: 1.08 },
    params: params({ buoyancy: 4, dyeFade: 0.4 }),
  });
  writePlane(
    box,
    1,
    plane(box, (i, j) => (j >= 54 && j < 58 && i >= 20 && i < 40 ? 1 : 0)),
  );
  const wrapped = await adapter({ edges: 'wrap', extent: { width: 1.05, height: 1.08 } }),
    [nx, ny] = wrapped.nodes,
    swirl = new Float32Array(nx * ny * 4);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [x, y] = [(2 * Math.PI * i) / nx, (2 * Math.PI * j) / ny];
      swirl.set([Math.sin(y) + 0.3 * Math.sin(3 * y + x), Math.sin(2 * x), 0, 0], 4 * (j * nx + i));
    }
  }
  write(wrapped.inspect().current, swirl);
  for (let second = 0; second < 120; second++) {
    run(box, 1);
    run(wrapped, 1);
  }
  const pressure = await read(box.inspect().meanSquare);
  expect(Math.abs(pressure.reduce((sum, value) => sum + value, 0) / pressure.length)).toBeLessThan(0.1);
  expect(peakSpeed(await read(box.inspect().current))).toBeLessThan(6);
  expect(peakSpeed(await read(wrapped.inspect().current))).toBeLessThan(peakSpeed(swirl));
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a warm puff leaves open air at the top and nothing comes back, while a closed box keeps it', async () => {
  const left: Record<string, number> = {};
  for (const edges of ['open-air', 'reflect'] as const) {
    // Odd sizes leave partial blocks beside the edges.
    const fluid = await adapter({
        edges,
        extent: { width: 1.55, height: 1.08 },
        params: params({ buoyancy: 2 }),
      }),
      [nx, ny] = fluid.nodes,
      start = new Float32Array(nx * ny * 4);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        start[4 * (j * nx + i) + 2] = Math.exp(-((i - 50) ** 2 + (j - 30) ** 2) / 50);
      }
    }
    write(fluid.inspect().current, start);
    run(fluid, 12);
    const level = await read(fluid.inspect().current),
      heat = (values: Float32Array) => dyeSplit(values, nx, ny, ny, ny).up;
    left[edges] = heat(level) / heat(start);
    if (edges === 'open-air') {
      let down = 0;
      for (let k = 0; k < nx * ny; k++) {
        down = Math.max(down, level[4 * k + 1]);
      }
      expect(down).toBeLessThan(0.05);
    }
  }
  expect(left['open-air']).toBeLessThan(0.01);
  expect(left.reflect).toBeGreaterThan(0.5);
  expect(context!.failure).toBeUndefined();
}, 30_000);

test('open air stays still when nothing warms it, and feeds a fire from the sides for minutes', async () => {
  // Air of the surroundings' dye, which the fade and the leaks both keep: any weight left over would make it fall.
  const night = {
      edges: 'open-air',
      extent: { width: 1.55, height: 1.08 },
      params: params({ buoyancy: 4, dyeFade: 1, eddyBreakup: 0.3 }),
      inputs: { leaks: { object: 'night', mapping: { rate: 3, outside: -0.5 } } },
    } as const,
    still = await adapter(night),
    fire = await adapter(night),
    [nx, ny] = fire.nodes,
    start = new Float32Array(nx * ny * 4);
  for (let k = 0; k < nx * ny; k++) {
    start[4 * k + 2] = -0.5;
  }
  for (const fluid of [still, fire]) {
    write(fluid.inspect().current, start);
    writePlane(
      fluid,
      3,
      plane(fluid, () => 3),
    );
  }
  writePlane(
    fire,
    1,
    plane(fire, (i, j) => (j >= 62 && j < 66 && i >= 40 && i < 56 ? 1 : 0)),
  );
  run(still, 10);
  expect(peakSpeed(await read(still.inspect().current))).toBeLessThan(1e-3);
  const speeds: number[] = [],
    pressures: number[] = [];
  let sideFlow = 0;
  for (let second = 0; second < 120; second++) {
    run(fire, 1);
    if (second % 10 === 9) {
      const level = await read(fire.inspect().current),
        pressure = await read(fire.inspect().meanSquare);
      speeds.push(peakSpeed(level));
      pressures.push(pressure.reduce((sum, value) => sum + value, 0) / pressure.length);
      for (let j = 45; j < 65; j++) {
        sideFlow += (at(level, nx, 1, j)[0] - at(level, nx, nx - 2, j)[0]) / 480;
      }
      expect(at(level, nx, 1, 55)[2]).toBeCloseTo(-0.5, 2);
    }
  }
  expect(Math.max(...speeds)).toBeLessThan(4);
  expect(Math.max(...pressures.map(Math.abs))).toBeLessThan(0.1);
  // Low down, fresh air comes in from both sides.
  expect(sideFlow).toBeGreaterThan(0.05);
  expect(context!.failure).toBeUndefined();
}, 60_000);

/** The fastest speed over the nodes of a read level. */
const peakSpeed = (level: Float32Array) => {
  let peak = 0;
  for (let k = 0; k < level.length; k += 4) {
    peak = Math.max(peak, Math.hypot(level[k], level[k + 1]));
  }
  return peak;
};

test('a stir pushes at your drag speed and no faster than Stir speed, and the slice stays', async () => {
  const peaks: Record<string, number> = {};
  for (const [name, speed] of [
    ['slow', 0.1],
    ['flick', 6],
  ] as const) {
    const fluid = await adapter({ params: params({ stirSpeed: 1 }) }),
      slice = fluid.slice;
    for (let step = 0; step < 90; step++) {
      fluid.poke([{ x: 0.5, y: 0.5, amplitude: 0, velocity: { x: speed, y: 0 } }], frame);
      run(fluid, 1 / 60);
    }
    expect(fluid.slice).toBe(slice);
    peaks[name] = peakSpeed(await read(fluid.inspect().current));
  }
  // Gentle for a slow drag; a fast flick reaches the cap, never beyond it.
  expect(peaks.slow).toBeLessThanOrEqual(0.1 + 1e-4);
  expect(peaks.slow).toBeGreaterThan(0.02);
  // The projection answers the push with a flow that can overshoot it a little.
  expect(peaks.flick).toBeLessThanOrEqual(1.1);
  expect(peaks.flick).toBeGreaterThan(0.4);
  expect(context!.failure).toBeUndefined();
});

test('a dye poke publishes velocity and dye by the row, blended by the leftover slice', async () => {
  const fluid = await adapter({}),
    [nx, ny] = fluid.nodes,
    count = nx * ny;
  fluid.poke([{ x: 0.5, y: 0.5, amplitude: 1, velocity: { x: 0.5, y: 0 } }], frame);
  expect(run(fluid, 3.25 * fluid.slice)).toBe(3);
  const [current, previous, blended] = await Promise.all([
    read(fluid.inspect().current),
    read(fluid.inspect().previous),
    read(output(fluid)),
  ]);
  expect(blended.length).toBe(3 * count);
  let worst = 0,
    dye = 0,
    flow = 0;
  for (let k = 0; k < count; k++) {
    const mix = (c: number) => 0.75 * previous[4 * k + c] + 0.25 * current[4 * k + c];
    worst = Math.max(
      worst,
      Math.abs(blended[2 * k] - mix(0)),
      Math.abs(blended[2 * k + 1] - mix(1)),
      Math.abs(blended[2 * count + k] - mix(2)),
    );
    dye = Math.max(dye, blended[2 * count + k]);
    flow = Math.max(flow, Math.abs(blended[2 * k]));
  }
  expect(worst).toBeLessThan(1e-5);
  expect(dye).toBeGreaterThan(0.5);
  expect(flow).toBeGreaterThan(1e-3);
});

/** The dye above row `above` and below row `below` of a read level. */
function dyeSplit(level: Float32Array, nx: number, ny: number, above: number, below: number) {
  let up = 0,
    down = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      up += j < above ? at(level, nx, i, j)[2] : 0;
      down += j > below ? at(level, nx, i, j)[2] : 0;
    }
  }
  return { up, down };
}

test('heated dye rises with positive Buoyancy and sinks with negative, and a uniform one drives almost nothing', async () => {
  const split: Record<number, { up: number; down: number }> = {};
  for (const buoyancy of [4, -4, 0]) {
    const fluid = await adapter({ params: params({ buoyancy }) }),
      [nx, ny] = fluid.nodes;
    // A side-on heater in the middle of the box (y grows downward).
    writePlane(
      fluid,
      1,
      plane(fluid, (i, j) => (j >= 30 && j < 34 && i >= 24 && i < 40 ? 1 : 0)),
    );
    run(fluid, 1);
    const level = await read(fluid.inspect().current);
    split[buoyancy] = dyeSplit(level, nx, ny, 26, 38);
    if (buoyancy === 0) {
      expect(peakSpeed(level)).toBeLessThan(1e-3);
    }
  }
  expect(split[4].up).toBeGreaterThan(5 * split[4].down);
  expect(split[-4].down).toBeGreaterThan(5 * split[-4].up);
  expect(Math.max(split[0].up, split[0].down)).toBeLessThan(2 * Math.min(split[0].up, split[0].down) + 1);

  // Dye everywhere is a pure gradient under Boussinesq without an ambient term: the projection takes nearly all.
  const still = await adapter({ params: params({ buoyancy: 4 }) }),
    [nx, ny] = still.nodes,
    uniform = new Float32Array(nx * ny * 4);
  for (let k = 2; k < uniform.length; k += 4) {
    uniform[k] = 1;
  }
  write(still.inspect().current, uniform);
  run(still, 0.5);
  // The collocated stencil leaves a small bulk drift, 0.16 of the 2.4 a plume reaches (a probe, 40 or 200 iterations).
  expect(peakSpeed(await read(still.inspect().current))).toBeLessThan(0.25);
  expect(context!.failure).toBeUndefined();
});

const vents = (speed: number, supply: number) => ({
  object: 'vent',
  mapping: { speed, direction: 90, supply },
});
/** The mean dye over a box of nodes. */
function meanDye(level: Float32Array, nx: number, [x0, x1]: [number, number], [y0, y1]: [number, number]) {
  let sum = 0;
  for (let j = y0; j < y1; j++) {
    for (let i = x0; i < x1; i++) {
      sum += at(level, nx, i, j)[2];
    }
  }
  return sum / ((x1 - x0) * (y1 - y0));
}

test('cold air from a downward vent sinks and spreads along the floor, and stays bounded in a closed box', async () => {
  const fluid = await adapter({ params: params({ buoyancy: 1 }), inputs: { vents: vents(0.5, -1) } }),
    [nx, ny] = fluid.nodes;
  writePlane(
    fluid,
    2,
    plane(fluid, (i, j) => (i >= 26 && i < 38 && j >= 12 && j < 15 ? 1 : 0)),
  );
  run(fluid, 4.5);
  const early = await read(fluid.inspect().current);
  // Both floor corners are colder than the room at the vent's height.
  const aloft = meanDye(early, nx, [2, 14], [10, 18]);
  expect(meanDye(early, nx, [2, 14], [56, 62])).toBeLessThan(aloft - 0.1);
  expect(meanDye(early, nx, [50, 62], [56, 62])).toBeLessThan(aloft - 0.1);
  for (let second = 0; second < 120; second++) {
    run(fluid, 1);
  }
  const late = await read(fluid.inspect().current);
  let least = Infinity,
    most = -Infinity;
  for (let k = 0; k < nx * ny; k++) {
    least = Math.min(least, late[4 * k + 2]);
    most = Math.max(most, late[4 * k + 2]);
  }
  expect(least).toBeGreaterThanOrEqual(-1 - 1e-4);
  expect(most).toBeLessThanOrEqual(1e-4);
  expect(late.every(Number.isFinite)).toBe(true);
  expect(peakSpeed(late)).toBeLessThan(2);
  expect(fluid.halted).toBe(false);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a leak takes the air to the outside value at its rate, and a dye source leaves cold air outside it alone', async () => {
  const leaks = { object: 'window', mapping: { rate: 2, outside: -0.6 } },
    fluid = await adapter({ inputs: { leaks } }),
    [nx] = fluid.nodes;
  writePlane(
    fluid,
    3,
    plane(fluid, () => 2),
  );
  writePlane(
    fluid,
    1,
    plane(fluid, (i) => (i < 4 ? 1 : 0)),
  );
  const slices = run(fluid, 0.5),
    level = await read(fluid.inspect().current);
  expect(at(level, nx, 40, 32)[2]).toBeCloseTo(-0.6 * (1 - Math.exp(-2 * slices * fluid.slice)), 3);
  expect(at(level, nx, 2, 32)[2]).toBe(1);
  run(fluid, 4);
  expect(at(await read(fluid.inspect().current), nx, 40, 32)[2]).toBeCloseTo(-0.6, 3);
});

test('air beside an obstacle keeps its dye', async () => {
  const fluid = await adapter({ params: params({}), edges: 'open' }),
    [nx, ny] = fluid.nodes,
    start = new Float32Array(nx * ny * 4),
    solid = plane(fluid, (i, j) => ((i - 32) ** 2 + (j - 32) ** 2 < 100 ? 1 : -1));
  for (let k = 0; k < nx * ny; k++) {
    start.set(solid[k] > 0 ? [0, 0, 0, 0] : [0.5, 0, -0.8, 0], 4 * k);
  }
  write(fluid.inspect().current, start);
  writePlane(fluid, 0, solid);
  run(fluid, 1);
  const level = await read(fluid.inspect().current);
  let worst = 0;
  for (let k = 0; k < nx * ny; k++) {
    worst = Math.max(worst, solid[k] > 0 ? 0 : Math.abs(level[4 * k + 2] + 0.8));
  }
  expect(worst).toBeLessThan(1e-4);
});

test('a stir sent while no slice is due pushes the next slices once, and Restart drops it', async () => {
  const stir = [{ x: 0.5, y: 0.5, amplitude: 0, velocity: { x: 0.5, y: 0 } }];
  // Short steps, so a frame of 1/60 s takes slices.
  const fluid = await adapter({ timeStep: 0.5 });
  fluid.poke(stir, frame);
  expect(run(fluid, 0)).toBe(0);
  run(fluid, 1 / 60);
  const pushed = peakSpeed(await read(fluid.inspect().current));
  expect(pushed).toBeGreaterThan(0.05);
  run(fluid, 1 / 60);
  expect(peakSpeed(await read(fluid.inspect().current))).toBeLessThan(1.05 * pushed);

  const restarted = await adapter({ timeStep: 0.5 });
  restarted.poke(stir, frame);
  run(restarted, 0);
  restarted.restart(0);
  run(restarted, 1 / 60);
  expect(peakSpeed(await read(restarted.inspect().current))).toBe(0);
  expect(context!.failure).toBeUndefined();
});

test('a cylinder in the open channel sheds a vortex street, and a held dye source streaks downstream', async () => {
  // A probe of the same 128 × 64 channel at inflow 2 (3 cells a step at the bound would be too coarse; this is 0.4):
  // 29 sign changes of v behind a disc 12 cells wide in 7 s, a 2.1 Hz street where Strouhal 0.2 predicts 2.1.
  const fluid = await adapter({
      extent: { width: 2, height: 1 },
      edges: 'open',
      params: params({ inflow: 2 }),
    }),
    [nx, ny] = fluid.nodes,
    start = new Float32Array(nx * ny * 4);
  for (let k = 0; k < nx * ny; k++) {
    // A tiny asymmetry breaks the mirror symmetry of the wake.
    start.set([2, k === 34 * nx + 30 ? 0.2 : 0, 0, 0], 4 * k);
  }
  write(fluid.inspect().current, start);
  const solid = plane(fluid, (i, j) => ((i - 32) ** 2 + (j - 32) ** 2 < 36 ? 1 : -1));
  writePlane(fluid, 0, solid);
  // Dye held in a short bar upstream of the cylinder.
  writePlane(
    fluid,
    1,
    plane(fluid, (i, j) => (i === 8 && j >= 28 && j < 36 ? 1 : 0)),
  );
  const wake: number[] = [];
  let level: Float32Array = start;
  for (let step = 0; step < 600; step++) {
    run(fluid, 1 / 60);
    if (step % 2 === 0 && step >= 300) {
      level = await read(fluid.inspect().current);
      wake.push(at(level, nx, 70, 32)[1]);
    }
  }
  let flips = 0;
  for (let k = 1; k < wake.length; k++) {
    flips += Number(Math.sign(wake[k]) !== Math.sign(wake[k - 1]) && Math.abs(wake[k]) > 0.02);
  }
  expect(flips).toBeGreaterThanOrEqual(8);
  expect(Math.max(...wake.map(Math.abs))).toBeGreaterThan(0.5);
  // The solid is at rest, the left edge takes the inflow, the right edge lets it out.
  expect(Array.from(at(level, nx, 32, 32))).toEqual([0, 0, 0]);
  expect(at(level, nx, 0, 10)[0]).toBe(2);
  expect(at(level, nx, nx - 1, 10)[0]).toBeGreaterThan(1.5);
  // The bar's dye is carried to the cylinder and past it.
  expect(at(level, nx, 20, 32)[2]).toBeGreaterThan(0.3);
  expect(at(level, nx, 8, 30)[2]).toBeGreaterThan(0.99);
  expect(context!.failure).toBeUndefined();
}, 120_000);

test('Refine resamples every component and keeps the velocity in world units', async () => {
  const fluid = await adapter({ edges: 'wrap' }),
    slice = fluid.slice,
    [nx, ny] = fluid.nodes,
    state = new Float32Array(nx * ny * 4);
  for (let k = 0; k < nx * ny; k++) {
    state.set([0.3, -0.2, 0.7, 0], 4 * k);
  }
  write(fluid.inspect().current, state);
  const refinedNode = node({ size: 128, edges: 'wrap' });
  await fluid.reserve(refinedNode);
  fluid.update(refinedNode);
  expect(fluid.slice).toBeCloseTo(slice / 2, 9);
  const refined = await read(fluid.inspect().current);
  expect(fluid.nodes).toEqual([128, 128]);
  for (let k = 0; k < 128 * 128; k++) {
    expect(refined[4 * k]).toBeCloseTo(0.3, 5);
    expect(refined[4 * k + 1]).toBeCloseTo(-0.2, 5);
    expect(refined[4 * k + 2]).toBeCloseTo(0.7, 5);
  }
});

/**
 * Opens a fluid scene in a session, runs `seconds` of scene time and returns its shown output at world points. `turn`
 * wraps the scene's children in a group with that frame, and `then` goes on from there.
 */
async function sceneSamples(
  id: Parameters<typeof createFieldScene>[0],
  seconds: number,
  turn?: { size: number; rotation: number },
  then?: (session: FieldSession) => Promise<FieldSessionCommit>,
) {
  const flat = createFieldScene(id),
    scene = turn
      ? {
          ...flat,
          document: {
            ...flat.document,
            root: {
              ...flat.document.root,
              children: [
                {
                  ...flat.document.root,
                  id: 'turn',
                  name: 'Turn',
                  frame: { x: 0.5, y: 0.5, ...turn },
                },
              ],
            },
          },
        }
      : flat,
    canvas = window.document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace);
  for (let t = 0; t < seconds; t += 0.5) {
    commit = await session.advance(0.5);
  }
  commit = (await then?.(session)) ?? commit;
  const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === `${id}-grid`)!.descriptor;
  return async (points: readonly (readonly [number, number])[]) => {
    const observed = await session.observe(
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
    return { ref: descriptor.ref, samples: observed.samples.map((sample) => sample.components) };
  };
}

test('the cylinder scene shows the velocity as a Flow: the channel flows downstream and round the cylinder', async () => {
  const values = await sceneSamples('grid-fluid-cylinder', 3),
    { ref, samples } = await values([
      [0.6, 0.2],
      [0.6, 0.8],
      [0.9, 0.5],
      [0.1, 0.5],
    ]);
  expect(ref.output).toBe('velocity');
  expect(kindOf(ref)).toBe('vector');
  // The inflow is 2; beside the cylinder the flow runs faster than it, and downstream it follows the channel.
  expect(samples[0][0]).toBeGreaterThan(1.5);
  expect(samples[1][0]).toBeGreaterThan(1.5);
  expect(samples[3][0]).toBeGreaterThan(1.5);
  expect(Number.isFinite(samples[2][0]) && Number.isFinite(samples[2][1])).toBe(true);
}, 60_000);

test('a flame the hand moves far in one frame leaves an unbroken trail', async () => {
  const from = 0.5,
    to = 0.35,
    y = 0.67;
  const values = await sceneSamples('grid-fluid-schlieren', 0.5, undefined, async (session) => {
    await session.edit([
      { kind: 'patch-spatial-transform', target: 'candle-flame', patch: { frame: { x: to, y } } },
    ]);
    return session.advance(1 / 50);
  });
  const { samples } = await values(
    Array.from({ length: 25 }, (_, k) => [from + ((to - from) * k) / 24, y] as const),
  );
  expect(Math.min(...samples.map(([warmth]) => warmth))).toBeGreaterThan(0.3);
}, 10_000);

test('a rotated, scaled group turns the published velocity into the world with it', async () => {
  const points = Array.from({ length: 100 }, (_, k) => [
    0.2 + 0.06 * (k % 10),
    0.2 + 0.06 * Math.floor(k / 10),
  ]) as (readonly [number, number])[];
  const mean = async (turn?: { size: number; rotation: number }) => {
    const values = await sceneSamples('grid-fluid-cylinder', 2, turn),
      { samples } = await values(points),
      fast = samples.filter(([u, v]) => Number.isFinite(u) && Math.hypot(u, v) > 0.4);
    expect(fast.length).toBeGreaterThan(10);
    return {
      u: fast.reduce((sum, [u]) => sum + u, 0) / fast.length,
      v: fast.reduce((sum, [, v]) => sum + v, 0) / fast.length,
    };
  };
  const flat = await mean(),
    turned = await mean({ size: 0.5, rotation: Math.PI / 2 });
  expect(flat.u).toBeGreaterThan(1.2);
  // The flow runs along the group's turned x axis, and its speed scales with the group.
  expect(Math.abs(turned.u)).toBeLessThan(0.3 * Math.abs(turned.v));
  expect(Math.hypot(turned.u, turned.v)).toBeGreaterThan(0.3 * flat.u);
  expect(Math.hypot(turned.u, turned.v)).toBeLessThan(0.8 * flat.u);
}, 120_000);

test('the heater scene lifts dye in a plume above the heater and leaves the sides clear', async () => {
  const values = await sceneSamples('grid-fluid-heater', 7),
    { ref, samples } = await values([
      [0.5, 0.6],
      [0.5, 0.94],
      [0.1, 0.5],
    ]);
  expect(ref.output).toBe('value');
  expect(kindOf(ref)).toBe('scalar');
  expect(samples[1][0]).toBeGreaterThan(0.9);
  expect(samples[0][0]).toBeGreaterThan(0.1);
  expect(samples[2][0]).toBeLessThan(0.02);
}, 60_000);

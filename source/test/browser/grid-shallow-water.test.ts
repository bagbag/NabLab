// Shallow-water grids on the real GPU: a pulse runs at sqrt(g·h) whatever the depth (fx-no0gn), a lake over a slope and an
// island stays still, a wave runs up a beach with depth never negative and mass kept, drops raise water, and random
// data stays bounded at the largest time step.
import { bind, createBindGroupLayout } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import gridCommon from '../../fields/grid-common.wgsl?raw';
import { sceneGrids, type FieldObjectDefinition, type GridFieldObject } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { createWaterScene } from '../../model/field-scenes';
import { withViewLookChanges } from '../../model/field-workspace';
import {
  defaultGridDefinition,
  gridOutputBlockWords,
  waterGravity,
  type GridDefinition,
} from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { FieldSession } from '../../runtime/field-session';
import { shallowWaterSolver } from '../../runtime/grid-solvers/shallow-water';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const sessions: FieldSession[] = [];
let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  owned: { destroy(): void }[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  created.splice(0).forEach((item) => item.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  published.clear();
  context?.dispose();
  context = undefined;
});

const world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
/** A water grid whose ground is bound with the given clamp, so its plane is the one the test writes. */
const node = (definition: Partial<GridDefinition>, deepest = 0.1): GridFieldObject => {
  const base = defaultGridDefinition('shallow-water');
  return {
    ...scalarObjectDefaults('bay'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...base,
      edges: 'reflect',
      inputs: { ground: { object: 'ground', mapping: { level: 0, scale: 0.5, deepest } } },
      ...definition,
    },
  };
};
async function adapter(definition: Partial<GridDefinition>, deepest = 0.1) {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, node(definition, deepest), 0);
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
const published = new Map<GridAdapter, GPUBuffer>();
function output(plate: GridAdapter): GPUBuffer {
  let target = published.get(plate);
  if (!target) {
    const buffer = context!.device.createBuffer({
      size: gridOutputBlockWords(defaultGridDefinition('shallow-water'), plate.nodes[0] * plate.nodes[1]) * 4,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(plate, target);
  }
  return target;
}
const run = (plate: GridAdapter, seconds: number) => plate.advance(seconds, output(plate), 0);
/** The ground plane (bed height + deepest) from a function of the node's (x, y) in cells. */
function writeGround(plate: GridAdapter, deepest: number, bed: (x: number, y: number) => number) {
  const [nx, ny] = plate.nodes,
    values = Float32Array.from(
      { length: nx * ny },
      (_, k) => Math.max(bed(k % nx, Math.floor(k / nx)), -deepest) + deepest,
    );
  context!.device.gpu.queue.writeBuffer(plate.inspect().medium, 0, values);
}
/** Component `c` of the interleaved 4-component state. */
const component = (state: Float32Array, c: number) =>
  Float32Array.from({ length: state.length / 4 }, (_, k) => state[k * 4 + c]);
const sum = (values: ArrayLike<number>) => {
  let total = 0;
  for (let k = 0; k < values.length; k++) {
    total += values[k];
  }
  return total;
};
const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

test('held-depth Coriolis preserves GPU kinetic energy and the inertial period', async () => {
  context = await createWebGpuContext();
  const gpu = context.device.gpu;
  const n = 24;
  const definition = defaultGridDefinition('shallow-water');
  const rotating = { ...definition, params: { ...definition.params, f0: 5 } };
  const dt = 1 / 160; // The maximum allowed rotation angle for this frequency.
  const [uniform, first, second, medium, work, status] = [
    80,
    n * n * 16,
    n * n * 16,
    n * n * 4,
    n * n * 16,
    4,
  ].map((size, i) => {
    const resource = context!.device.createBuffer({
      size,
      usage: [i === 0 ? 'uniform' : 'storage', 'copy_dst', 'copy_src'],
    });
    owned.push(resource);
    return resource.gpu;
  });
  const words = new ArrayBuffer(80);
  new Uint32Array(words, 0, 4).set([n, n, 1, 0]);
  // Hold depth and remove pressure to measure the actual rotation substep in isolation.
  new Float32Array(words, 16).set([0, 0, 0.1, 0, rotating.params.f0 * dt]);
  gpu.queue.writeBuffer(uniform, 0, words);
  const bindings = [0, 1, 4, 5, 6, 7];
  const layout = createBindGroupLayout(context.device, {
    entries: [
      bind.uniform(0, 'compute'),
      bind.storage(1, 'compute'),
      bind.readonlyStorage(4, 'compute'),
      bind.storage(5, 'compute'),
      bind.storage(6, 'compute'),
      bind.storage(7, 'compute'),
    ],
  });
  const pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] });
  const module = gpu.createShaderModule({
    code: `${gridCommon}
${shallowWaterSolver.wgsl}`,
  });
  const pipelines = await Promise.all(
    shallowWaterSolver.sequence!(rotating).map((entryPoint) =>
      gpu.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }),
    ),
  );
  const groups = [
    [first, second],
    [second, first],
  ].map(([current, third]) =>
    gpu.createBindGroup({
      layout,
      entries: [uniform, current, medium, third, work, status].map((buffer, i) => ({
        binding: bindings[i],
        resource: { buffer },
      })),
    }),
  );
  const dispatch = (slices: number) => {
    // Both checkpoints are even counts, so each batch starts and ends at the same state buffer.
    const encoder = gpu.createCommandEncoder();
    const pass = encoder.beginComputePass();
    for (let step = 0; step < slices; step++) {
      pass.setBindGroup(0, groups[step % 2]);
      for (const pipeline of pipelines) {
        pass.setPipeline(pipeline);
        pass.dispatchWorkgroups(n / 8, n / 8);
      }
    }
    pass.end();
    gpu.queue.submit([encoder.finish()]);
  };
  for (const mixed of [false, true]) {
    const initial = new Float32Array(n * n * 4);
    for (let k = 0; k < n * n; k++) {
      const x = k % n;
      const y = Math.floor(k / n);
      initial.set(
        [
          0.1,
          mixed ? 1 + 0.25 * Math.sin((2 * Math.PI * (x + y)) / n) : 1,
          mixed ? 0.5 * Math.cos((6 * Math.PI * x) / n) : 0,
          -0.1,
        ],
        k * 4,
      );
    }
    gpu.queue.writeBuffer(first, 0, initial);
    dispatch(80);
    const early = await read(first);
    const phase = Math.atan2(sum(component(early, 2)), sum(component(early, 1)));
    const measuredPeriod = (2 * Math.PI * 80 * dt) / -phase;
    const expectedPeriod = (2 * Math.PI) / rotating.params.f0;
    const periodError = measuredPeriod / expectedPeriod - 1;
    expect(Math.abs(periodError)).toBeLessThan(0.01);
    dispatch(920);
    const final = await read(first);
    const energy = (state: Float32Array) =>
      component(state, 1).reduce((total, x, k) => total + x ** 2 + state[k * 4 + 2] ** 2, 0);
    const drift = energy(final) / energy(initial) - 1;
    console.info(
      `Coriolis ${mixed ? 'mixed' : 'uniform'} relative drift ${drift}; period error ${periodError}`,
    );
    expect(Math.abs(drift)).toBeLessThan(1e-6);
  }
  // A small Fourier surface slope on a flat floor, with its matching transverse geostrophic flux.
  const wave = (2 * Math.PI) / n;
  const rise = 1e-5;
  const density = 64;
  const balanced = new Float32Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    const phase = wave * (k % n);
    const qy = (-0.2 * rise * density * Math.tan(wave / 2) * Math.sin(phase)) / rotating.params.f0;
    balanced.set([0.1 + rise * Math.cos(phase), 0, qy, -0.1], k * 4);
  }
  gpu.queue.writeBuffer(uniform, 16, new Float32Array([dt * density]));
  gpu.queue.writeBuffer(first, 0, balanced);
  dispatch(2);
  expect(Math.max(...component(await read(first), 1).map(Math.abs))).toBeLessThan(1e-9);
  expect(context.failure).toBeUndefined();
});

test('a rotating wet/dry tank stays still over uneven ground', async () => {
  const plate = await adapter({
    size: 64,
    params: { ...defaultGridDefinition('shallow-water').params, f0: 5 },
  });
  writeGround(plate, 0.1, (x, y) => 0.5 * (0.2 - Math.hypot(x - 32, y - 32) / 64));
  run(plate, 0);
  const before = await read(plate.inspect().current);
  run(plate, 4);
  const end = await read(plate.inspect().current);
  expect(component(end, 0)).toEqual(component(before, 0));
  expect(component(end, 1).every((flux) => flux === 0)).toBe(true);
  expect(component(end, 2).every((flux) => flux === 0)).toBe(true);
  expect(plate.halted).toBe(false);
});

test('rotation leaves a central elevation and reverses the sampled ring flow with its sign', async () => {
  for (const f0 of [-5, 0, 5]) {
    const plate = await adapter({
      size: 64,
      extent: { width: 1.8, height: 1.8 },
      params: { ...defaultGridDefinition('shallow-water').params, depthMargin: 0.012, dropWidth: 0.09, f0 },
    });
    plate.poke([{ x: 0.5, y: 0.5, amplitude: 0.012 }], world);
    run(plate, 0);
    const before = await read(plate.inspect().current);
    run(plate, 4);
    const end = await read(plate.inspect().current);
    const outputs = await read(output(plate));
    const [nx, ny] = plate.nodes;
    const count = nx * ny;
    const center = Math.floor(ny / 2) * nx + Math.floor(nx / 2);
    const east = center + 6;
    const radial = outputs[2 * (count + east)];
    const tangent = outputs[2 * (count + east) + 1];
    expect(Math.abs(sum(component(end, 0)) / sum(component(before, 0)) - 1)).toBeLessThan(1e-6);
    if (f0 === 0) {
      expect(Math.abs(outputs[center])).toBeLessThan(0.001);
      expect(Math.abs(tangent)).toBeLessThan(1e-5);
    } else {
      expect(outputs[center]).toBeGreaterThan(0.004);
      expect(-Math.sign(f0) * tangent).toBeGreaterThan(0.004);
      expect(Math.abs(tangent)).toBeGreaterThan(6 * Math.abs(radial));
    }
    expect(plate.halted).toBe(false);
  }
});

test('a Kelvin wave follows the wall on one side only, pressed to it over the Rossby radius', async () => {
  // Beside the upper wall of a tank turning clockwise on screen the wave runs to the right, as fast as without rotation.
  const [size, depth, f0] = [128, 0.1, 6] as const,
    c = Math.sqrt(waterGravity * depth),
    radius = c / f0,
    middle = 0.6 * size;
  for (const side of [-1, 1]) {
    const plate = await adapter({
        size,
        extent: { width: 2, height: 0.6 },
        params: { ...defaultGridDefinition('shallow-water').params, f0 },
      }),
      [nx, ny] = plate.nodes;
    writeGround(plate, depth, () => -depth);
    run(plate, 0);
    const state = new Float32Array(nx * ny * 4);
    const rise = (x: number, y: number) =>
      1e-3 * Math.exp(-((x - middle) ** 2) / (2 * 12 ** 2) - (y + 0.5) / size / radius);
    for (let k = 0; k < nx * ny; k++) {
      const [x, y] = [k % nx, Math.floor(k / nx)];
      state.set([depth + rise(x, y), side * c * rise(x + 0.5, y), 0, -depth], k * 4);
    }
    const { current, previous, third } = plate.inspect();
    [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, state));
    const from = plate.time;
    run(plate, 0.6 / c);
    const surface = component(await read(plate.inspect().current), 0).map((value) => value - depth),
      wall = surface.slice(0, nx),
      peak = wall.indexOf(Math.max(...wall)),
      kept = wall[peak] / 1e-3;
    if (side > 0) {
      expect(Math.abs((peak - middle) / size / (plate.time - from) / c - 1)).toBeLessThan(0.04);
      expect(kept).toBeGreaterThan(0.85);
      const inwards = Math.round(radius * size);
      expect(surface[inwards * nx + peak] / wall[peak]).toBeCloseTo(Math.exp(-inwards / size / radius), 1);
    } else {
      expect(kept).toBeLessThan(0.6);
    }
  }
});

test('drops fall by themselves until the first one by hand, and carry dye that keeps its amount', async () => {
  const plate = await adapter({
    size: 96,
    params: {
      ...defaultGridDefinition('shallow-water').params,
      depthMargin: 0.03,
      dropWidth: 0.06,
      advection: 1,
      dye: 1,
      dropEvery: 0.5,
    },
  });
  writeGround(plate, 0.1, () => -0.1);
  run(plate, 0);
  const water = async () => sum(component(await read(plate.inspect().current), 0)) / 96 ** 2;
  expect(await water()).toBeCloseTo(0.1, 5);
  run(plate, 0.2);
  const one = await water();
  expect(one).toBeGreaterThan(0.1003);
  plate.poke([{ x: 0.5, y: 0.5, amplitude: 0.03 }], world);
  run(plate, 0);
  const two = await water();
  run(plate, 1.5);
  expect(await water()).toBeCloseTo(two, 4);
  // The dye thins out over a minute; until then the water only moves it about.
  const outputs = await read(output(plate)),
    count = 96 ** 2;
  const dye = outputs.slice(4 * count, 5 * count);
  expect(Math.max(...dye)).toBeGreaterThan(0.9);
  expect(Math.min(...dye)).toBeLessThan(-0.9);
  expect(Math.max(...dye.map(Math.abs))).toBeLessThanOrEqual(1);
});

test('the rotating tank stays calm after many large drops by hand and on its own', async () => {
  const [object] = createWaterScene('water-rotating-tank').document.root.children;
  if (object.kind !== 'grid') {
    throw Error('Missing water grid');
  }
  const { size, params } = object.grid;
  for (const dropWidth of [params.dropWidth, 0.14]) {
    const plate = await adapter({ ...object.grid, params: { ...params, dropWidth } }),
      [nx, ny] = plate.nodes;
    writeGround(plate, 0.1, (x, y) => 10 * (Math.hypot(x - (nx - 1) / 2, y - (ny - 1) / 2) / size - 0.52));
    run(plate, 0);
    if (dropWidth > params.dropWidth) {
      for (let drop = 0; drop < 40; drop++) {
        plate.poke(
          [{ x: 0.5 + 0.3 * Math.cos(drop), y: 0.5 + 0.3 * Math.sin(drop), amplitude: 0.04 }],
          world,
        );
        run(plate, 0.1);
      }
    }
    for (let second = 0; second < (dropWidth > params.dropWidth ? 4 : 16); second++) {
      run(plate, 1);
    }
    const state = await read(plate.inspect().current),
      depth = component(state, 0),
      speed = component(state, 1).reduce(
        (most, flux, k) => Math.max(most, Math.abs(flux) / Math.max(depth[k], 0.02)),
        0,
      );
    console.info(
      `tank with drops ${dropWidth} wide: deepest ${depth.reduce((most, h) => Math.max(most, h))}, fastest ${speed}`,
    );
    expect(plate.halted).toBe(false);
    expect(speed).toBeLessThan(0.4);
  }
});

test('a pulse runs at sqrt(g·h): the speed follows the depth, in absolute value and as a ratio', async () => {
  // A plane pulse of 1e-3 (linear) across a 2 × 0.25 strip in a closed box, set in all three levels; its right half runs
  // 0.55 from where it began.
  const speeds: number[] = [];
  for (const depth of [0.05, 0.2]) {
    const plate = await adapter({ size: 256, extent: { width: 2, height: 0.25 } }, depth),
      [nx, ny] = plate.nodes,
      start = Math.round(0.6 * nx);
    writeGround(plate, depth, () => -depth);
    run(plate, 0);
    const state = Float32Array.from({ length: nx * ny * 4 }, (_, k) => {
      const x = Math.floor(k / 4) % nx;
      return k % 4 === 0
        ? depth + 1e-3 * Math.exp(-((x - start) ** 2) / (2 * 6 ** 2))
        : k % 4 === 3
          ? -depth
          : 0;
    });
    const { current, previous, third } = plate.inspect();
    [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, state));
    const t0 = plate.time,
      c = Math.sqrt(waterGravity * depth);
    run(plate, 0.55 / c);
    const row = component(await read(plate.inspect().current), 0).slice((ny >> 1) * nx, (ny >> 1) * nx + nx);
    // The right-moving half: the highest node beyond the start, refined by a parabola.
    let peak = start + 20;
    for (let x = peak; x < nx - 4; x++) {
      if (row[x] > row[peak]) {
        peak = x;
      }
    }
    const [a, b, d] = [row[peak - 1], row[peak], row[peak + 1]],
      at = peak + (0.5 * (a - d)) / (a - 2 * b + d);
    const speed = (at - start) / 256 / (plate.time - t0);
    expect(Math.abs(speed / c - 1)).toBeLessThan(0.03);
    // Half the pulse, whole.
    expect(row[peak] - depth).toBeGreaterThan(4.7e-4);
    speeds.push(speed);
  }
  expect(speeds[1] / speeds[0]).toBeCloseTo(2, 1);
  expect(context!.failure).toBeUndefined();
});

test('a lake over a slope and an island stays still, with no flux', async () => {
  const size = 128,
    plate = await adapter({ size }, 0.1);
  // A cone island rising above the sea in the middle, shelving to the floor.
  writeGround(plate, 0.1, (x, y) => 0.5 * (0.2 - Math.hypot(x - 64, y - 64) / size));
  run(plate, 0);
  const before = await read(plate.inspect().current);
  run(plate, 6);
  const after = await read(plate.inspect().current),
    wet = (k: number) => after[k * 4] > 1e-4;
  let worst = 0,
    flux = 0,
    land = 0;
  for (let k = 0; k < after.length / 4; k++) {
    if (wet(k)) {
      worst = Math.max(worst, Math.abs(after[k * 4] + after[k * 4 + 3]));
    } else {
      land++;
    }
    flux = Math.max(flux, Math.abs(after[k * 4 + 1]), Math.abs(after[k * 4 + 2]));
  }
  expect(land).toBeGreaterThan(500);
  expect(worst).toBeLessThan(1e-5);
  expect(flux).toBeLessThan(1e-6);
  expect(Math.abs(sum(component(after, 0)) - sum(component(before, 0)))).toBeLessThan(1e-3);
  expect(context!.failure).toBeUndefined();
});

test('a wave runs up a beach: depth never goes negative, water keeps its mass, and it wets ground above the sea', async () => {
  const size = 128,
    plate = await adapter({ size, extent: { width: 1, height: 0.25 } }, 0.1),
    [nx, ny] = plate.nodes,
    row = (ny >> 1) * nx;
  // Flat floor to x = 0.5, then a slope of 0.4 that crosses the sea level at 0.75 and ends at 0.1 above it.
  const bed = (x: number) => (x < 0.5 * nx ? -0.1 : -0.1 + 0.4 * (x / nx - 0.5));
  writeGround(plate, 0.1, bed);
  run(plate, 0);
  plate.poke([{ x: 0.2, y: 0.5, amplitude: 0.04 }], world);
  run(plate, 0);
  const mass = sum(component(await read(plate.inspect().current), 0));
  let lowest = Infinity,
    highestWet = -Infinity;
  for (let k = 0; k < 24; k++) {
    run(plate, 0.25);
    const state = await read(plate.inspect().current);
    lowest = Math.min(lowest, ...component(state, 0));
    for (let x = 0; x < nx; x++) {
      if (state[(row + x) * 4] > 1e-3) {
        highestWet = Math.max(highestWet, bed(x));
      }
    }
  }
  const end = sum(component(await read(plate.inspect().current), 0));
  expect(lowest).toBeGreaterThanOrEqual(0);
  expect(Math.abs(end - mass) / mass).toBeLessThan(1e-4);
  // The still shoreline is at bed 0; the wave wets ground above it.
  expect(highestWet).toBeGreaterThan(0.01);
  expect(context!.failure).toBeUndefined();
});

test('a drop raises the water and a negative one drains it to the ground at most', async () => {
  const plate = await adapter({ size: 64 }, 0.1);
  writeGround(plate, 0.1, () => -0.1);
  run(plate, 0);
  plate.poke([{ x: 0.5, y: 0.5, amplitude: 0.05 }], world);
  run(plate, 0);
  const raised = component(await read(plate.inspect().current), 0);
  expect(Math.max(...raised)).toBeCloseTo(0.15, 3);
  plate.poke([{ x: 0.5, y: 0.5, amplitude: -1 }], world);
  run(plate, 0);
  expect(Math.min(...component(await read(plate.inspect().current), 0))).toBe(0);
});

test('random depths and fluxes stay bounded at the largest time step on wrapping edges', async () => {
  const plate = await adapter({ size: 64, timeStep: 0.99, edges: 'wrap' }, 0.1),
    next = random(7),
    [nx, ny] = plate.nodes;
  writeGround(plate, 0.1, (x, y) => -0.1 + 0.12 * Math.abs(Math.sin(0.3 * x + 0.2 * y)));
  run(plate, 0);
  const state = Float32Array.from({ length: nx * ny * 4 }, (_, k) =>
    k % 4 === 0 ? 0.01 + 0.1 * next() : k % 4 === 3 ? 0 : 0.003 * (next() - 0.5),
  );
  const { current, previous, third } = plate.inspect();
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, state));
  run(plate, 20);
  const after = await read(plate.inspect().current),
    depth = component(after, 0);
  expect(Math.min(...depth)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...depth)).toBeLessThan(0.5);
  expect(plate.halted).toBe(false);
  expect(context!.failure).toBeUndefined();
});

/** Sets depth and x flux of a flat-bed grid in all three levels. */
function writeFlat(
  plate: GridAdapter,
  bed: number,
  at: (x: number) => readonly [depth: number, flux: number],
) {
  const [nx, ny] = plate.nodes,
    state = new Float32Array(nx * ny * 4);
  for (let k = 0; k < nx * ny; k++) {
    state.set([...at(k % nx), 0, bed], k * 4);
  }
  const { current, previous, third } = plate.inspect();
  [current, previous, third].forEach((level) => context!.device.gpu.queue.writeBuffer(level, 0, state));
}
const sea = (params: Partial<GridDefinition['params']>, patch: Partial<GridDefinition> = {}) => ({
  edges: 'open' as const,
  params: { ...defaultGridDefinition('shallow-water').params, advection: 1, ...params },
  ...patch,
});

test('a bore keeps mass and momentum: its front runs at the speed of the hydraulic jump', async () => {
  // The front starts well ahead of the wave that the closed left end sends after it.
  const [low, high] = [0.05, 0.1],
    size = 256,
    start = 1.6 * size,
    plate = await adapter({ size, extent: { width: 3, height: 0.1 }, ...sea({}, { edges: 'reflect' }) }, low),
    speed = Math.sqrt((waterGravity * high * (high + low)) / (2 * low)),
    flux = (high - low) * speed;
  writeGround(plate, low, () => -low);
  run(plate, 0);
  writeFlat(plate, -low, (x) => (x < start ? [high, flux] : [low, 0]));
  const front = async () => {
    const depth = component(await read(plate.inspect().current), 0),
      row = 8 * plate.nodes[0];
    let x = Math.floor(start);
    while (depth[row + x] > (low + high) / 2) {
      x++;
    }
    return x - (0.075 - depth[row + x]) / (depth[row + x - 1] - depth[row + x]);
  };
  run(plate, 1);
  const from = { x: await front(), t: plate.time };
  run(plate, 1.3);
  const measured = ((await front()) - from.x) / size / (plate.time - from.t);
  console.info(`bore speed ${measured}, jump ${speed}`);
  expect(Math.abs(measured / speed - 1)).toBeLessThan(0.02);
});

test('open edges let a pulse out and keep a lake over a slope still', async () => {
  const plate = await adapter({ size: 128, ...sea({ drag: 0.01 }) }, 0.1);
  writeGround(plate, 0.1, (x, y) => 0.5 * (0.2 - Math.hypot(x - 64, y - 64) / 128));
  run(plate, 0);
  run(plate, 4);
  const still = await read(plate.inspect().current);
  expect(Math.max(...component(still, 1).map(Math.abs))).toBeLessThan(1e-6);

  const flat = await adapter({ size: 128, ...sea({}) }, 0.1);
  writeGround(flat, 0.1, () => -0.1);
  run(flat, 0);
  flat.poke([{ x: 0.5, y: 0.5, amplitude: 0.01 }], world);
  run(flat, 8);
  const depth = component(await read(flat.inspect().current), 0);
  expect(Math.max(...depth.map((h) => Math.abs(h - 0.1)))).toBeLessThan(1e-4);
});

test('swell turns towards shallow water by Snell and keeps the sea level', async () => {
  // A floor 0.08 deep, a slope, then a shelf 0.02 deep; swell arrives 30° off the slope's fall line.
  const size = 128,
    period = 0.8,
    plate = await adapter(
      {
        size,
        extent: { width: 2, height: 2 },
        ...sea({ swellHeight: 2e-4, swellPeriod: period, swellDirection: 30 }),
      },
      0.08,
    ),
    [nx] = plate.nodes;
  writeGround(plate, 0.08, (x) => -0.08 + 0.06 * Math.min(1, Math.max(0, (x / size - 0.5) / 0.4)));
  plate.restart(0);
  run(plate, 0);
  run(plate, 10);
  const before = sum(component(await read(plate.inspect().current), 0));
  // The main wave's phase around a point, from a windowed lock-in long enough to part it from the other four.
  const spots = { deep: [32, 128], shelf: [150, 128] } as const,
    still = { deep: 0.08, shelf: 0.02 },
    step = 3,
    samples = 160,
    found = Object.fromEntries(
      Object.keys(spots).map((name) => [name, Array.from({ length: 4 }, () => [0, 0])]),
    );
  for (let k = 0; k < samples; k++) {
    run(plate, period / 8);
    const depth = component(await read(plate.inspect().current), 0),
      window = 0.5 - 0.5 * Math.cos((2 * Math.PI * (k + 0.5)) / samples),
      angle = (2 * Math.PI * plate.time) / period;
    for (const [name, [x, y]] of Object.entries(spots)) {
      [
        [x - step, y],
        [x + step, y],
        [x, y - step],
        [x, y + step],
      ].forEach(([i, j], n) => {
        const h = window * (depth[j * nx + i] - still[name as keyof typeof still]);
        found[name][n][0] += h * Math.cos(angle);
        found[name][n][1] += h * Math.sin(angle);
      });
    }
  }
  const turn = (a: number[], b: number[]) =>
    Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) / ((2 * step) / size);
  for (const [name, depth] of [
    ['deep', 0.08],
    ['shelf', 0.02],
  ] as const) {
    const kx = turn(found[name][0], found[name][1]),
      ky = turn(found[name][2], found[name][3]),
      wave = Math.hypot(kx, ky),
      speed = (2 * Math.PI) / period / wave,
      sine = 0.5 * Math.sqrt(depth / 0.08);
    console.info(`${name}: speed ${speed} of ${Math.sqrt(depth)}, sine ${ky / wave} of ${sine}`);
    expect(Math.abs(speed / Math.sqrt(waterGravity * depth) - 1)).toBeLessThan(0.05);
    expect(Math.abs(ky / wave - sine)).toBeLessThan(0.05);
  }
  const after = sum(component(await read(plate.inspect().current), 0));
  expect(Math.abs(after / before - 1)).toBeLessThan(2e-3);
});

test('swell breaks into foam on a beach and leaves the ground it reached wet', async () => {
  const size = 256,
    plate = await adapter(
      {
        size,
        extent: { width: 2, height: 0.25 },
        ...sea({ swellHeight: 0.01, swellPeriod: 0.8, drag: 0.01 }),
      },
      0.075,
    ),
    [nx, ny] = plate.nodes;
  writeGround(plate, 0.075, (x) => Math.max(-0.075, 0.07 * (x / size - 1.6)));
  plate.restart(0);
  run(plate, 0);
  run(plate, 6);
  const outputs = await read(output(plate)),
    row = (ny >> 1) * nx,
    plane = (from: number) => outputs.slice(from * nx * ny + row, from * nx * ny + row + nx),
    [depth, foam, wet] = [plane(1), plane(4), plane(5)];
  const shore = Math.round(1.6 * size);
  console.info(
    `foam ${Math.max(...foam)}, offshore ${Math.max(...foam.slice(0, size))}, wet to ${wet.findLastIndex((value) => value > 0.3) - shore} cells past the waterline`,
  );
  expect(Math.max(...foam)).toBeGreaterThan(0.5);
  expect(Math.max(...foam.slice(0, size / 2))).toBeLessThan(0.05);
  expect([...foam, ...wet].every((value) => value >= 0 && value <= 1)).toBe(true);
  // Run-up went past the still waterline, and dry ground beyond it was never touched.
  expect(depth.slice(shore + 4).some((h, x) => h < 1e-3 && wet[shore + 4 + x] > 0.3)).toBe(true);
  expect(wet[nx - 2]).toBe(0);
});

/** Opens a water scene in a real session and returns a sampler of its surface at world points and the clock. */
async function openWater(id: Parameters<typeof createWaterScene>[0], pixels = 64, width = pixels) {
  const scene = createWaterScene(id),
    gridId = `${id}-grid`,
    canvas = window.document.createElement('canvas');
  canvas.style.width = `${width}px`;
  canvas.style.height = `${pixels}px`;
  canvas.width = width;
  canvas.height = pixels;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace);
  return {
    async advance(seconds: number) {
      for (let t = 0; t < seconds; t += 0.25) {
        commit = await session.advance(0.25);
      }
    },
    session,
    scene,
    gridId,
    get time() {
      return commit.time;
    },
    async edit(edits: Parameters<FieldSession['edit']>[0]) {
      commit = await session.edit(edits, scene.workspace);
    },
    async surface(points: readonly (readonly [number, number])[]) {
      return (await this.read(points)).map((sample) => sample.components[0]);
    },
    /** Whether each point has a value: dry land reads as no value. */
    async valid(points: readonly (readonly [number, number])[]) {
      return (await this.read(points)).map((sample) => sample.nativeValid);
    },
    async read(points: readonly (readonly [number, number])[]) {
      const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === gridId)!.descriptor;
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
      return observed.samples;
    },
  };
}

for (const id of ['water-island', 'water-beach'] as const) {
  test(`${id}: the swell breaks into foam and never halts the grid`, async () => {
    const water = await openWater(id),
      points = [
        [0.1, 0.5],
        [0.25, 0.8],
        [0.2, 0.4],
        [id === 'water-island' ? 0.52 : 1.3, 0.51],
      ] as const,
      history: number[][] = [];
    for (let k = 0; k < 24; k++) {
      await water.advance(0.25);
      history.push(await water.surface(points));
    }
    // Land is dry: no value there. The water moves about the sea level without running away.
    expect(await water.valid(points)).toEqual([true, true, true, false]);
    for (const column of [0, 1, 2]) {
      const series = history.map((row) => row[column]);
      expect(Math.max(...series) - Math.min(...series)).toBeGreaterThan(2e-3);
      expect(Math.max(...series.map(Math.abs))).toBeLessThan(0.03);
    }
  });
}

test('a stormy swell at high tide stays level over the deepest water', async () => {
  const water = await openWater('water-beach');
  const { grid } = sceneGrids(water.scene.document)[0].node;
  const params = { ...grid.params, swellHeight: 0.02, swellPeriod: 1.3, swellDirection: 29, seaLevel: 0.015 };
  await water.edit([
    { kind: 'replace-grid', target: water.gridId, grid: { ...grid, params }, restart: true },
  ]);
  for (let k = 0; k < 7; k++) {
    await water.advance(1);
    const surface = await water.surface([
      [0.1, 0.3],
      [0.3, 0.6],
      [0.5, 0.5],
      [0, 0.9],
      [-0.3, 0.2],
    ]);
    expect(Math.max(...surface.map((height) => Math.abs(height - params.seaLevel)))).toBeLessThan(0.02);
  }
});

test('a tide Setup and its inverse restore the authored sea surface at the same scene time', async () => {
  const water = await openWater('water-beach');
  const points = [[0.35, 0.5]] as const;
  // A flat sea, so the surface is the sea level itself.
  const grown = sceneGrids(water.scene.document)[0].node.grid;
  const calm = [
    {
      kind: 'replace-grid',
      target: water.gridId,
      grid: { ...grown, params: { ...grown.params, swellHeight: 0 } },
    },
  ] as const;
  await water.edit(calm);
  await water.advance(0.5);
  const time = water.time;
  const forward = [{ kind: 'apply-grid-setup', target: water.gridId, preset: 'water/high-tide' }] as const;
  const applied = applyFieldEdits(applyFieldEdits(water.scene.document, calm).document, forward);
  const grid = sceneGrids(applied.document)[0].node.grid;
  expect(grid.params.seaLevel).toBeGreaterThan(0);
  await water.edit(forward);
  expect(water.time).toBe(time);
  expect((await water.surface(points))[0]).toBeCloseTo(grid.params.seaLevel, 4);
  await water.edit(applied.inverse);
  expect(water.time).toBe(time);
  expect((await water.surface(points))[0]).toBeCloseTo(0, 4);
  await water.edit(applyFieldEdits(applied.document, applied.inverse).inverse);
  expect(water.time).toBe(time);
  expect((await water.surface(points))[0]).toBeCloseTo(grid.params.seaLevel, 4);
});

test('the wet threshold is fixed: the Depth margin setting moves no shore', async () => {
  const water = await openWater('water-beach'),
    points = [
      [0.4, 0.5],
      [0.5, 0.4],
      [1.2, 0.5],
    ] as const,
    before = await water.valid(points);
  const find = (entry: FieldObjectDefinition): GridFieldObject | undefined =>
      entry.kind === 'grid'
        ? entry
        : entry.kind === 'group'
          ? entry.children.map(find).find((found) => found !== undefined)
          : undefined,
    grid = find(water.scene.document.root)!;
  expect(before).toContain(true);
  expect(before).toContain(false);
  await water.edit([
    {
      kind: 'replace-grid',
      target: water.gridId,
      grid: { ...grid.grid, params: { ...grid.grid.params, depthMargin: 0.5 } },
    },
  ]);
  expect(await water.valid(points)).toEqual(before);
});

test('the coast is drawn from the measured bed, in every Look and only with skins outside Real water', async () => {
  const water = await openWater('water-beach', 360, 640);
  const { session, scene } = water;
  async function capture(draw: 'sea' | 'palette', objects: 'skins' | 'markers' | 'off' = 'skins') {
    await session.setWorkspace(
      withViewLookChanges(scene.workspace, [0], {
        frame: { objects: objects === 'off' ? undefined : objects },
        layers: { field: { draw } },
      }),
    );
    const overlay = document.createElement('canvas');
    let view: ReturnType<typeof createViewTransform> | undefined;
    expect(
      await session.captureNextDraw(overlay, {
        surface: 0,
        compose: (_context, { submitted }) => {
          view = createViewTransform(submitted.camera, submitted.raster);
        },
      }),
    ).toBe(true);
    const pixels = overlay.getContext('2d')!.getImageData(0, 0, overlay.width, overlay.height);
    return (x: number, y: number) => {
      const css = viewWorldToCss(view!, { x, y });
      const column = Math.floor((css.x * overlay.width) / view!.raster.cssWidth);
      const row = Math.floor((css.y * overlay.height) / view!.raster.cssHeight);
      const start = (row * overlay.width + column) * 4;
      return Array.from(pixels.data.subarray(start, start + 3));
    };
  }
  const sand = [1.2, 0.5] as const,
    headland = [0.38, 0.01] as const,
    open = [0.4, 0.8] as const;
  const isSand = ([red, , blue]: number[]) => red > blue + 35;
  const isGreen = ([red, green, blue]: number[]) => green > red + 8 && green > blue + 8;
  for (const draw of ['sea', 'palette'] as const) {
    const picture = await capture(draw);
    expect(isSand(picture(...sand)), draw).toBe(true);
    expect(isGreen(picture(...headland)), draw).toBe(true);
  }
  expect(isSand((await capture('sea'))(...open))).toBe(false);
  const off = await capture('palette', 'off');
  expect(isSand(off(...sand))).toBe(false);
  expect((await capture('palette', 'markers'))(...sand)).toEqual(off(...sand));

  // The solver publishes the bed its last step saw: a dragged rock shows, dry once the water over it ran off.
  const before = (await capture('sea'))(...open);
  await water.edit([
    { kind: 'patch-spatial-transform', target: 'rock-c', patch: { frame: { x: open[0], y: open[1] } } },
  ]);
  await water.advance(1);
  const rock = (await capture('sea'))(...open);
  expect(await water.valid([open])).toEqual([false]);
  expect(before[2]).toBeGreaterThan(before[0] + 30);
  expect(Math.max(...rock) - Math.min(...rock)).toBeLessThan(60);
});

test('a hand drags the water along, changes no depth itself, loses none and takes no hold of dry land', async () => {
  const n = 96;
  const plate = await adapter({
    size: n,
    params: { ...defaultGridDefinition('shallow-water').params, advection: 1, dropWidth: 0.05 },
  });
  // Deep water, and a dry strip along the right.
  writeGround(plate, 0.1, (x) => (x > 0.75 * n ? 0.05 : -0.1));
  run(plate, 0);
  const state = async () => await read(plate.inspect().current);
  const before = component(await state(), 0);
  const hand = (x: number, y: number) =>
    plate.poke([{ x, y, amplitude: 0, velocity: { x: 0, y: 0.12 } }], world);
  hand(0.4, 0.5);
  run(plate, 0);
  expect(component(await state(), 0)).toEqual(before);
  for (let k = 0; k < 30; k++) {
    hand(0.4, 0.4 + (0.12 * k) / 60);
    run(plate, 1 / 60);
  }
  const stirred = await state(),
    at = Math.round(0.46 * n) * n + Math.round(0.4 * n - 0.5),
    depth = component(stirred, 0),
    speed = component(stirred, 2)[at] / depth[at];
  expect(speed).toBeGreaterThan(0.04);
  expect(speed).toBeLessThan(0.2);
  // Over the dry strip the hand finds nothing to move.
  for (let k = 0; k < 30; k++) {
    hand(0.95, 0.5);
    run(plate, 1 / 60);
  }
  const after = await state();
  for (let y = 0; y < n; y++) {
    for (let x = Math.ceil(0.8 * n); x < n; x++) {
      expect(component(after, 0)[y * n + x]).toBe(0);
    }
  }
  expect(sum(component(after, 0)) / sum(before)).toBeCloseTo(1, 5);
  expect(plate.halted).toBe(false);
}, 60_000);

test('however fast the hand moves, a rotating tank stays bounded and keeps its water', async () => {
  const plate = await adapter({
    size: 96,
    timeStep: 0.99,
    params: { ...defaultGridDefinition('shallow-water').params, advection: 1, f0: 5, dropWidth: 0.08 },
  });
  writeGround(plate, 0.1, () => -0.1);
  run(plate, 0);
  const water = async () => sum(component(await read(plate.inspect().current), 0));
  const before = await water();
  for (let k = 0; k < 120; k++) {
    const x = 0.5 + 0.3 * Math.cos(k / 10),
      y = 0.5 + 0.3 * Math.sin(k / 10);
    plate.poke([{ x, y, amplitude: 0, velocity: { x: 1e4 * Math.sin(k), y: 1e4 * Math.cos(k / 3) } }], world);
    run(plate, 1 / 60);
  }
  const depth = component(await read(plate.inspect().current), 0);
  expect(plate.halted).toBe(false);
  expect(depth.every(Number.isFinite)).toBe(true);
  expect(sum(depth) / before).toBeCloseTo(1, 5);
}, 60_000);

test('a stir leaves the drops that fall by themselves running', async () => {
  const plate = await adapter({
    size: 96,
    params: { ...defaultGridDefinition('shallow-water').params, dropEvery: 0.5 },
  });
  writeGround(plate, 0.1, () => -0.1);
  run(plate, 0);
  const water = async () => sum(component(await read(plate.inspect().current), 0)) / 96 ** 2;
  const still = await water();
  plate.poke([{ x: 0.5, y: 0.5, amplitude: 0, velocity: { x: 0.1, y: 0 } }], world);
  run(plate, 0.2);
  // The first of them raises the water.
  expect(await water()).toBeGreaterThan(still + 1e-4);
});

// Shallow-water grids on the real GPU: a pulse runs at sqrt(g·h) whatever the depth (fx-no0gn), a lake over a slope and an
// island stays still, a wave runs up a beach with depth never negative and mass kept, drops raise water, and random
// data stays bounded at the largest time step.
import { bind, createBindGroupLayout } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import gridCommon from '../../fields/grid-common.wgsl?raw';
import { livingGrids, type FieldObjectDefinition, type GridFieldObject } from '../../model/field-document';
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
    48,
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
  const words = new ArrayBuffer(48);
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

/** Opens a water scene in a real session and returns a sampler of its surface at world points and the clock. */
async function openWater(id: Parameters<typeof createWaterScene>[0], pixels = 64) {
  const scene = createWaterScene(id),
    gridId = `${id}-grid`,
    canvas = window.document.createElement('canvas');
  canvas.style.width = canvas.style.height = `${pixels}px`;
  canvas.width = canvas.height = pixels;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace, false);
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
      commit = await session.edit(edits, false, scene.workspace);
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
  test(`${id}: the moving ground makes waves that stay bounded and never halt the grid`, async () => {
    const water = await openWater(id),
      points = [
        [0.4, 0.5],
        [0.5, 0.4],
        [0.3, 0.6],
        [id === 'water-island' ? 0.68 : 0.85, 0.5],
      ] as const,
      history: number[][] = [];
    for (let k = 0; k < 24; k++) {
      await water.advance(0.5);
      history.push(await water.surface(points));
    }
    // The ground is dry where it stands above the sea: no value there, wet water everywhere else, and the water
    // moves about the sea level without running away.
    expect(await water.valid(points)).toEqual([true, true, true, false]);
    for (const column of [0, 1, 2]) {
      const series = history.map((row) => row[column]);
      expect(Math.max(...series) - Math.min(...series)).toBeGreaterThan(2e-3);
      expect(Math.max(...series.map(Math.abs))).toBeLessThan(0.05);
    }
  });
}

test('a tide Setup and its inverse restore the authored sea surface at the same scene time', async () => {
  const water = await openWater('water-beach');
  const points = [[0.35, 0.5]] as const;
  await water.advance(0.5);
  const time = water.time;
  const forward = [{ kind: 'apply-grid-setup', target: water.gridId, preset: 'water/high-tide' }] as const;
  const applied = applyFieldEdits(water.scene.document, forward);
  const grid = livingGrids(applied.document, water.scene.workspace.experiments.living)[0].node.grid;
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
      [0.85, 0.5],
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

test('the beach skin follows the measured bed and adds foam only in moving shallows', async () => {
  const water = await openWater('water-beach', 360);
  const { session, scene, gridId } = water;
  async function capture(objects: 'skins' | 'markers' | 'off', shoreline = false) {
    await session.setWorkspace(
      withViewLookChanges(scene.workspace, [0], {
        frame: { objects: objects === 'off' ? undefined : objects },
        ...(shoreline
          ? {
              layers: {
                contours: {
                  quantity: { from: 'subject-object', output: 'named', name: 'depth', kind: 'scalar' },
                  at: '@grid.wet.threshold',
                  threshold: { color: '#ff00ff' },
                },
              },
            }
          : {}),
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
    const context = overlay.getContext('2d')!;
    const pixels = context.getImageData(0, 0, overlay.width, overlay.height);
    const accepted = view!;
    return (x: number, y = 0.5) => {
      const css = viewWorldToCss(accepted, { x, y });
      const column = Math.floor((css.x * overlay.width) / accepted.raster.cssWidth);
      const row = Math.floor((css.y * overlay.height) / accepted.raster.cssHeight);
      const start = (row * overlay.width + column) * 4;
      return Array.from(pixels.data.subarray(start, start + 3));
    };
  }
  const clear = await capture('off');
  const dry = await capture('skins');
  const sand = dry(0.64);
  const grass = dry(0.95);
  expect(sand[0]).toBeGreaterThan(sand[2] + 35);
  expect(grass[1]).toBeGreaterThan(grass[0] + 15);
  expect(dry(0.64)).not.toEqual(clear(0.64));
  expect(
    await water.valid([
      [0.58, 0.5],
      [0.64, 0.5],
    ]),
  ).toEqual([true, false]);
  expect((await capture('markers'))(0.64)).toEqual(clear(0.64));
  const wetLine = await capture('skins', true);
  const acrossShore = Array.from({ length: 37 }, (_, i) => 0.58 + i * 0.002);
  const magenta = ([red, green, blue]: number[]) => Math.min(red, blue) - green;
  expect(Math.max(...acrossShore.map((x) => magenta(wetLine(x))))).toBeGreaterThan(100);
  expect(Math.max(...acrossShore.map((x) => magenta(dry(x))))).toBeLessThan(80);

  // The still lake has a bed gradient, but zero free-surface gradient. A real poke supplies the latter.
  const near = Array.from({ length: 40 }, (_, i) => 0.48 + i * 0.003);
  const light = (rgb: number[]) => Math.min(...rgb);
  const brighten = (skin: typeof dry, raw: typeof clear) =>
    Math.max(...near.map((x) => light(skin(x)) - light(raw(x))));
  const still = brighten(dry, clear);
  await session.gridInput(gridId, { pokes: [{ x: 0.54, y: 0.5, amplitude: 0.027 }] });
  const moved = await capture('skins');
  const movedRaw = await capture('off');
  expect(brighten(moved, movedRaw)).toBeGreaterThan(still + 15);
  expect(light(moved(0.23)) - light(movedRaw(0.23))).toBeLessThan(30);

  const shore = [
    [0.601, 0.5],
    [0.606, 0.5],
    [0.611, 0.5],
  ] as const;
  expect(await water.valid(shore)).toEqual([false, false, false]);
  let wetAt = -1;
  for (let step = 0; step < 4 && wetAt < 0; step++) {
    await water.advance(0.25);
    wetAt = (await water.valid(shore)).indexOf(true);
  }
  expect(wetAt).toBeGreaterThanOrEqual(0);
  const crossed = shore[wetAt][0];
  const crest = (await capture('skins'))(crossed);
  const unwashed = dry(crossed);
  expect(crest[0] - crest[2]).toBeLessThan(unwashed[0] - unwashed[2] - 12);

  const atDune = dry(0.76);
  await water.edit([{ kind: 'patch-spatial-transform', target: 'beach', patch: { frame: { x: 0.91 } } }]);
  // The solver publishes the bed its last step saw. Dry land is enough to observe the new dune band.
  await water.advance(0.25);
  const shifted = (await capture('skins'))(0.76);
  expect(atDune[0]).toBeGreaterThan(atDune[1] + 12);
  expect(shifted[1]).toBeGreaterThan(shifted[0] + 15);

  const { grid } = livingGrids(scene.document, scene.workspace.experiments.living)[0].node;
  await water.edit([
    { kind: 'replace-grid', target: gridId, grid: { ...grid, params: { ...grid.params, seaLevel: 0.055 } } },
  ]);
  await session.gridInput(gridId, { restart: true });
  expect(await water.valid([[0.76, 0.5]])).toEqual([false]);
  const sandAboveSea = (await capture('skins'))(0.76);
  expect(sandAboveSea[0]).toBeGreaterThan(sandAboveSea[1] + 12);

  await water.edit([
    { kind: 'replace-grid', target: gridId, grid: { ...grid, params: { ...grid.params, seaLevel: 1e-50 } } },
  ]);
  await session.gridInput(gridId, { restart: true });
  const roundedDatum = (await capture('skins'))(0.76);
  expect(roundedDatum[1]).toBeGreaterThan(roundedDatum[0] + 15);
});

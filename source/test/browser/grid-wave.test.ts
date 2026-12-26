// The wave grid's adapter on the real GPU: the kernel's period against its exact discrete dispersion and c0, long
// runs at the largest time step, wrap, drops, owed slices, chunked submits, the blended output, Restart and the device
// limit, the runaway halt, resampling (Refine, Expand, frame moves) and the open band's reflection; and a session that
// publishes, steps, keeps, halts and disposes grids through edits and live input.
import { createElement, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { GridPanel } from '../../app/grid-panel';
import { createLook, type Look, patchLook } from '../../looks';
import type { EmitterProducer } from '../../model/complex-field';
import {
  emitterField,
  emitterSignal,
  emitterSteadyField,
  emitterTiming,
  steadyRampPeriods,
} from '../../model/emitter';
import {
  type ComplexFieldObject,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type GridFieldObject,
  type ScalarFieldObject,
} from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import {
  defaultMainWorkspace,
  viewQuantities,
  withAddedView,
  withSelectedOutput,
  withViewSamples,
  withViewLookChanges,
  type MainWorkspace,
} from '../../model/field-workspace';
import {
  defaultGridDefinition,
  gridCellTransform,
  gridLattice,
  waveDropWavelength,
  waveSpeed,
  type GridDefinition,
} from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { convertSceneDefinition } from '../../model/scene-document';
import { wrapWaveTime } from '../../runtime/complex-plan';
import { FIELD_GPU_SAMPLE_ABI } from '../../runtime/field-gpu-layout';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import {
  FieldSession,
  type FieldSessionCommit,
  type FieldSessionEvent,
  type FieldSessionRecordingBatchEvent,
} from '../../runtime/field-session';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { waveFootprintGain, waveStabilityLimit } from '../../runtime/grid-solvers/wave';
import { createGridAdapter, type GridAdapter, type GridEmitter } from '../../runtime/grid-webgpu';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { splineNodes } from '../fixtures/spline-nodes';
import { waveKick, waveOmegaDt } from '../fixtures/wave-dispersion';

let context: WebGpuContext | undefined;
const created: GridAdapter[] = [],
  sessions: FieldSession[] = [],
  owned: { destroy(): void }[] = [];
afterEach(() => {
  created.splice(0).forEach((item) => item.dispose());
  sessions.splice(0).forEach((session) => session.dispose());
  owned.splice(0).forEach((resource) => resource.destroy());
  context?.dispose();
  context = undefined;
});

const grid = (definition: Partial<GridDefinition>, id = 'pond'): GridFieldObject => ({
  ...scalarObjectDefaults(id),
  motion: { mode: 'still' },
  kind: 'grid',
  grid: { ...defaultGridDefinition('wave'), ...definition },
});
async function adapter(definition: Partial<GridDefinition>, sceneTime = 0) {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, grid(definition), sceneTime);
  created.push(result);
  return result;
}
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
/** Writes medium role `role`'s plane. */
function writePlane(wave: GridAdapter, role: number, values: Float32Array) {
  const { medium, mediumStride } = wave.inspect();
  context!.device.gpu.queue.writeBuffer(medium, role * mediumStride, values);
}
/** Medium role `role`'s plane. */
async function readPlane(wave: GridAdapter, role: number): Promise<Float32Array> {
  const { medium, mediumStride } = wave.inspect();
  return (await read(medium)).slice((role * mediumStride) / 4, ((role + 1) * mediumStride) / 4);
}
const published = new Map<GridAdapter, GPUBuffer>();
/** The adapter's published block, as the session's `gridOutputs` holds it at offset 0: the node planes, then their B-spline coefficient planes. */
function output(wave: GridAdapter): GPUBuffer {
  let target = published.get(wave);
  if (!target) {
    const buffer = context!.device.createBuffer({
      // Value, mean square and lock-in amplitude (two words) per node, twice: nodes, then coefficients.
      size: wave.nodes[0] * wave.nodes[1] * 32,
      usage: ['storage', 'copy_src'],
    });
    owned.push(buffer);
    target = buffer.gpu;
    published.set(wave, target);
  }
  return target;
}
function run(wave: GridAdapter, seconds: number): number {
  return wave.advance(seconds, output(wave), 0);
}
/** Cosine modes of `theta` per node along x, at node offset `shift`, with the previous level one slice back. */
function standing(wave: GridAdapter, theta: number, shift: number) {
  const [nx, ny] = wave.nodes,
    courant = wave.definition.timeStep * waveStabilityLimit,
    omegaDt = waveOmegaDt(courant, theta),
    mode = new Float32Array(nx * ny);
  for (let k = 0; k < mode.length; k++) {
    mode[k] = Math.cos(theta * ((k % nx) + shift));
  }
  write(wave.inspect().current, mode);
  write(
    wave.inspect().previous,
    mode.map((value) => value * Math.cos(omegaDt)),
  );
  /** The largest distance from the exact discrete mode after `slices`. */
  return async (slices: number) => {
    const after = await read(wave.inspect().current),
      expected = Math.cos(slices * omegaDt);
    return after.reduce((worst, value, k) => Math.max(worst, Math.abs(value - mode[k] * expected)), 0);
  };
}
test('a standing wave keeps the period of the exact discrete dispersion, within a fraction of a percent of c0', async () => {
  const size = 64;
  for (const { cells, diagonal } of [
    { cells: 6, diagonal: false },
    { cells: 16, diagonal: false },
    { cells: 6, diagonal: true },
  ]) {
    // Reflect edges mirror about the face beyond the last node, so cos(θ(i + ½)) with θ = πm/N is an exact mode.
    // m rounds to a whole mode, so the diagonal runs at 5.9 cells per wavelength.
    const nodes = 96,
      m = Math.round((2 * nodes) / (cells * (diagonal ? Math.SQRT2 : 1))),
      theta = (Math.PI * m) / nodes;
    const wave = await adapter({
      size,
      extent: { width: nodes / size, height: diagonal ? nodes / size : 3 / size },
    });
    const [nx, ny] = wave.nodes,
      courant = wave.definition.timeStep * waveStabilityLimit,
      omegaDt = waveOmegaDt(courant, theta, diagonal ? 2 : 1);
    const mode = new Float32Array(nx * ny),
      before = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const shape = Math.cos(theta * (i + 0.5)) * (diagonal ? Math.cos(theta * (j + 0.5)) : 1);
        mode[j * nx + i] = shape;
        before[j * nx + i] = shape * Math.cos(omegaDt);
      }
    }
    const { current, previous } = wave.inspect();
    write(current, mode);
    write(previous, before);
    const slices = 1200;
    expect(run(wave, slices * wave.slice)).toBe(slices);
    const after = await read(wave.inspect().current),
      expected = Math.cos(slices * omegaDt);
    // Every node follows the one mode; f32 rounding over 1200 slices stays near 1e-4.
    let worst = 0;
    for (let k = 0; k < mode.length; k++) {
      worst = Math.max(worst, Math.abs(after[k] - mode[k] * expected));
    }
    expect(worst).toBeLessThan(2e-3);
    // Phase speed against c0: ω / (c0 |k|) − 1, as dispersion.mjs gives for the default time step.
    const k = (diagonal ? Math.SQRT2 : 1) * theta * size,
      error = omegaDt / wave.slice / (waveSpeed * k) - 1;
    expect(Math.abs(error)).toBeLessThan(cells === 6 ? 0.005 : 0.001);
  }
  expect(context!.failure).toBeUndefined();
});

test('random data stays bounded over a long run at the largest time step, reflecting or wrapping', async () => {
  for (const edges of ['reflect', 'wrap'] as const) {
    const wave = await adapter({ size: 64, extent: { width: 1, height: 1 }, timeStep: 0.99, edges });
    const [nx, ny] = wave.nodes;
    let seed = 12345;
    const noise = new Float32Array(nx * ny).map(() => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    });
    write(wave.inspect().current, noise);
    write(wave.inspect().previous, noise);
    run(wave, 20000 * wave.slice);
    const after = await read(wave.inspect().current);
    const peak = after.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(peak).toBeLessThan(4);
  }
  expect(context!.failure).toBeUndefined();
});

test('a drop spreads evenly with zero mean, slices follow scene time, and Restart returns to rest one slice ahead', async () => {
  const wave = await adapter(
    { size: 64, extent: { width: 1, height: 1 }, params: { dropWidth: 0.05, bandWidth: 1.5, averaging: 2 } },
    2,
  );
  expect(wave.time).toBeCloseTo(2 + wave.slice, 12);
  wave.poke([{ x: 0.5, y: 0.5, amplitude: 1 }], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
  // A 60 Hz frame owes 1/60 s of slices; the remainder carries.
  const frames = 30;
  let slices = 0;
  for (let frame = 0; frame < frames; frame++) {
    slices += run(wave, 1 / 60);
  }
  expect(Math.abs(slices - frames / 60 / wave.slice)).toBeLessThanOrEqual(1);
  expect(wave.time).toBeCloseTo(2 + (slices + 1) * wave.slice, 9);
  const [n] = wave.nodes,
    after = await read(wave.inspect().current);
  let sum = 0,
    peak = 0,
    asymmetry = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      sum += after[j * n + i];
      peak = Math.max(peak, Math.abs(after[j * n + i]));
      asymmetry = Math.max(asymmetry, Math.abs(after[j * n + i] - after[i * n + j]));
    }
  }
  expect(peak).toBeGreaterThan(0.01);
  expect(Math.abs(sum)).toBeLessThan(1e-3 * n * n * peak);
  expect(asymmetry).toBeLessThan(1e-5);

  wave.restart(5);
  expect(run(wave, 0)).toBe(0);
  expect(wave.time).toBeCloseTo(5 + wave.slice, 12);
  expect((await read(wave.inspect().current)).every((value) => value === 0)).toBe(true);
  expect(context!.failure).toBeUndefined();
});

/** A 4×4 grid whose state, at 4 bytes a node, exceeds the adapter's storage limit (the device requests it in full). */
async function oversized(): Promise<Partial<GridDefinition>> {
  const { maxBufferSize, maxStorageBufferBindingSize } = (await navigator.gpu.requestAdapter())!.limits,
    side = Math.sqrt(Math.min(maxBufferSize, maxStorageBufferBindingSize) / 4);
  return { size: Math.ceil(side / 4) + 2, extent: { width: 4, height: 4 } };
}
test('a grid past the device storage limit is refused before it allocates', async () => {
  await expect(adapter(await oversized())).rejects.toThrow(/more than the device holds/);
});

test('wrap edges close the domain on itself: a periodic mode stays exact and a drop reaches across the seam', async () => {
  // cos(2πm·i/N) is an exact mode of the periodic operator only; the face mirror shifts its modes by half a node.
  const errors: Record<string, number> = {};
  for (const edges of ['wrap', 'reflect'] as const) {
    const wave = await adapter({ size: 64, extent: { width: 96 / 64, height: 3 / 64 }, edges }),
      check = standing(wave, (2 * Math.PI * 8) / wave.nodes[0], 0);
    run(wave, 300 * wave.slice);
    errors[edges] = await check(300);
  }
  expect(errors.wrap).toBeLessThan(2e-3);
  expect(errors.reflect).toBeGreaterThan(0.05);

  // Cell −0.5 lies on the seam: wrap sees node 0 and node N−1 at the same distance, reflect does not.
  for (const edges of ['wrap', 'reflect'] as const) {
    const wave = await adapter({
        size: 64,
        extent: { width: 1, height: 1 },
        edges,
        params: { dropWidth: 0.03, bandWidth: 1.5, averaging: 2 },
      }),
      [a, , c] = gridCellTransform(grid({ size: 64, extent: { width: 1, height: 1 } }), {
        x: 0.5,
        y: 0.5,
        size: 1,
        rotation: 0,
      });
    wave.poke([{ x: (-0.5 - c) / a, y: 0.5, amplitude: 1 }], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
    run(wave, 0);
    const [n] = wave.nodes,
      after = await read(wave.inspect().current),
      row = 32 * n;
    expect(after[row]).toBeGreaterThan(0.5);
    if (edges === 'wrap') {
      expect(Math.abs(after[row + n - 1] - after[row])).toBeLessThan(1e-6);
      expect(Math.abs(after[row + n - 2] - after[row + 1])).toBeLessThan(1e-6);
    } else {
      expect(Math.abs(after[row + n - 1])).toBeLessThan(1e-6);
    }
  }
  expect(context!.failure).toBeUndefined();
});

test('slices beyond one submit keep the two levels in order, and the output blends them by the leftover slice', async () => {
  // 2048² nodes take 238 slices a submit, so 600 slices go out in three submits.
  const wave = await adapter({ size: 2048, extent: { width: 1, height: 1 } }),
    check = standing(wave, (Math.PI * 2 * 64) / wave.nodes[0], 0.5),
    submits = vi.spyOn(context!, 'submit');
  expect(run(wave, 600 * wave.slice)).toBe(600);
  expect(submits).toHaveBeenCalledTimes(3);
  submits.mockRestore();
  expect(await check(600)).toBeLessThan(2e-3);

  const small = await adapter({ size: 64, extent: { width: 1, height: 1 } });
  small.poke([{ x: 0.5, y: 0.5, amplitude: 1 }], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
  expect(run(small, 3.25 * small.slice)).toBe(3);
  const [current, previous, blended] = await Promise.all([
    read(small.inspect().current),
    read(small.inspect().previous),
    read(output(small)),
  ]);
  let worst = 0,
    moved = 0;
  for (let k = 0; k < current.length; k++) {
    worst = Math.max(worst, Math.abs(blended[k] - (0.75 * previous[k] + 0.25 * current[k])));
    moved = Math.max(moved, Math.abs(current[k] - previous[k]));
  }
  expect(moved).toBeGreaterThan(1e-3);
  expect(worst).toBeLessThan(1e-5);
  expect(context!.failure).toBeUndefined();
});

/** Writes the walls role's medium (input minus level, positive inside) as 1 at the given nodes and 0 elsewhere. */
function wallNodes(wave: GridAdapter, nodes: readonly (readonly [number, number])[]) {
  const [nx, ny] = wave.nodes,
    walls = new Float32Array(nx * ny);
  nodes.forEach(([i, j]) => (walls[j * nx + i] = 1));
  writePlane(wave, 0, walls);
  return walls;
}

test('a one-cell wall blocks, and its odd image keeps a sine between two walls an exact mode', async () => {
  // One-cell walls at columns 0 and 50: sin(θi) with θ = πm/50 vanishes on both, and the odd image through each
  // wall is the sine itself, so the closed operator holds it exactly. Columns 51 on start at rest and must stay so.
  const wave = await adapter({ size: 64, extent: { width: 96 / 64, height: 3 / 64 } }),
    [nx, ny] = wave.nodes,
    theta = (Math.PI * 8) / 50;
  wallNodes(
    wave,
    Array.from({ length: ny }, (_, j) => [
      [0, j],
      [50, j],
    ]).flat() as [number, number][],
  );
  const courant = wave.definition.timeStep * waveStabilityLimit,
    omegaDt = waveOmegaDt(courant, theta),
    mode = new Float32Array(nx * ny);
  for (let k = 0; k < mode.length; k++) {
    mode[k] = k % nx < 50 ? Math.sin(theta * (k % nx)) : 0;
  }
  write(wave.inspect().current, mode);
  write(
    wave.inspect().previous,
    mode.map((value) => value * Math.cos(omegaDt)),
  );
  const slices = 600;
  expect(run(wave, slices * wave.slice)).toBe(slices);
  const after = await read(wave.inspect().current),
    expected = Math.cos(slices * omegaDt);
  let worst = 0,
    beyond = 0;
  for (let k = 0; k < mode.length; k++) {
    worst = Math.max(worst, Math.abs(after[k] - mode[k] * expected));
    beyond = Math.max(beyond, k % nx >= 50 ? Math.abs(after[k]) : 0);
  }
  expect(worst).toBeLessThan(2e-3);
  expect(beyond).toBe(0);
  expect(context!.failure).toBeUndefined();
});

test('random data around a one-cell wall, an L corner and a diagonal staircase shows no growth over a long run', async () => {
  for (const timeStep of [0.9, 0.99]) {
    const wave = await adapter({ size: 64, extent: { width: 1, height: 1 }, timeStep }),
      [nx, ny] = wave.nodes;
    const line = Array.from({ length: 36 }, (_, j) => [20, 5 + j] as const),
      corner = [
        ...Array.from({ length: 26 }, (_, i) => [30 + i, 45] as const),
        ...Array.from({ length: 15 }, (_, j) => [55, 46 + j] as const),
      ],
      // 4-connected steps, one cell each way.
      stairs = Array.from({ length: 20 }, (_, k) => [
        [25 + k, 10 + k] as const,
        [26 + k, 10 + k] as const,
      ]).flat();
    const walls = wallNodes(wave, [...line, ...corner, ...stairs]);
    let seed = 2024;
    const noise = new Float32Array(nx * ny).map((_, k) => {
      seed = (seed * 16807) % 2147483647;
      return walls[k] ? 0 : seed / 2147483647 - 0.5;
    });
    write(wave.inspect().current, noise);
    write(wave.inspect().previous, noise);
    const peaks: number[] = [];
    for (let checkpoint = 0; checkpoint < 5; checkpoint++) {
      run(wave, 4000 * wave.slice);
      const after = await read(wave.inspect().current);
      peaks.push(after.reduce((max, value) => Math.max(max, Math.abs(value)), 0));
      expect(after.every((value, k) => !walls[k] || value === 0)).toBe(true);
    }
    expect(Math.max(...peaks), `time step ${timeStep}: ${peaks}`).toBeLessThan(4);
  }
  expect(context!.failure).toBeUndefined();
});

test('an index input slows a mode by its index, and a loss input damps it at its rate', async () => {
  // u'' + γu' = (c0/n)²∇²u per mode: kick-drift with a = exp(−γ·dt) on the velocity and √a on the kick, iterated
  // exactly on the CPU.
  for (const { index, rate } of [
    { index: 2, rate: 0 },
    { index: 1, rate: 0.2 },
  ]) {
    const wave = await adapter({ size: 64, extent: { width: 96 / 64, height: 3 / 64 } }),
      [nx, ny] = wave.nodes,
      theta = (Math.PI * 8) / nx;
    writePlane(wave, 1, new Float32Array(nx * ny).fill(index - 1));
    writePlane(wave, 2, new Float32Array(nx * ny).fill(rate));
    const mode = new Float32Array(nx * ny).map((_, k) => Math.cos(theta * ((k % nx) + 0.5)));
    write(wave.inspect().current, mode);
    write(wave.inspect().previous, mode);
    const slices = 400,
      kick = waveKick(wave.definition.timeStep * waveStabilityLimit, theta, 1, index),
      keep = Math.exp(-rate * wave.slice);
    let [a, before] = [1, 1];
    for (let k = 0; k < slices; k++) {
      [a, before] = [a + keep * (a - before) - Math.sqrt(keep) * kick * a, a];
    }
    expect(run(wave, slices * wave.slice)).toBe(slices);
    const after = await read(wave.inspect().current);
    expect(after.reduce((worst, value, k) => Math.max(worst, Math.abs(value - mode[k] * a)), 0)).toBeLessThan(
      2e-3,
    );
  }
  expect(context!.failure).toBeUndefined();
});

test('a lossy patch stays bounded at the largest time step, whatever its rate', async () => {
  // An unweighted kick diverges here from γ·slice ≈ 0.04 (stable only while e^(−γ·slice) > 2f² − 1); √a keeps it stable.
  for (const decay of [0.06, 0.5, 5, 100]) {
    const wave = await adapter({ size: 64, extent: { width: 1, height: 1 }, timeStep: 0.99 }),
      [nx, ny] = wave.nodes;
    writePlane(
      wave,
      2,
      new Float32Array(nx * ny).map((_, k) =>
        k % nx >= 16 && k % nx < 48 && k >= 16 * nx && k < 48 * nx ? decay / wave.slice : 0,
      ),
    );
    let seed = 7;
    const noise = new Float32Array(nx * ny).map(() => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    });
    write(wave.inspect().current, noise);
    write(wave.inspect().previous, noise);
    run(wave, 4000 * wave.slice);
    const peak = (await read(wave.inspect().current)).reduce(
      (max, value) => Math.max(max, Math.abs(value)),
      0,
    );
    expect(peak, `γ·slice ${decay}`).toBeLessThan(4);
  }
  expect(context!.failure).toBeUndefined();
});

test('the medium pass places a bound input on the nodes, maps each role and clears an unbound one; drops skip walls', async () => {
  // An off-centre circle exactly on node (20, 40) of a 64² pond whose node i sits at (1 + i)/64.
  const circle: ScalarFieldObject = {
      ...scalarObjectDefaults('circle'),
      frame: { x: 21 / 64, y: 41 / 64, size: 0.1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'field',
      gain: 10,
      offset: 0,
      producer: { kind: 'shape', shape: 'circle' },
    },
    pond = grid({
      size: 64,
      extent: { width: 1, height: 1 },
      inputs: {
        walls: { object: circle.id, mapping: { level: 0.5 } },
        index: { object: circle.id, mapping: {} },
      },
    });
  const source: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('$doc', [circle, pond]),
  };
  const program = createOrderedFieldProgram(source, validateFieldDocument(source), []),
    prepared = prepareFieldWgsl(prepareFieldProgram(program, source, createSpatialState(source.root), [])),
    library = prepared.bound.get(circle.id)!;
  const wave = await adapter(pond.grid),
    [nx] = wave.nodes,
    world = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    medium = (roles: (string | undefined)[]) => ({
      roles,
      params: prepared.params,
      inputs: undefined,
      world,
    });
  await wave.prepareMedium([library, library, undefined]);
  wave.advance(wave.slice, output(wave), 0, medium([library, library, undefined]));
  const [walls, index] = await Promise.all([readPlane(wave, 0), readPlane(wave, 1)]);
  expect(walls.indexOf(Math.max(...walls))).toBe(40 * nx + 20);
  // Walls hold input − level, index holds max(0, input): one input read through both mappings.
  expect(walls.every((value, k) => Math.abs(index[k] - Math.max(0, value + 0.5)) < 1e-6)).toBe(true);
  expect(Math.max(...index)).toBeGreaterThan(0.99);
  expect(walls.some((value) => value > 0)).toBe(true);
  wave.advance(wave.slice, output(wave), 0, {
    ...medium([library, library, undefined]),
    waveIndexIncrement: 0.5,
  });
  const uniformIndex = await readPlane(wave, 1);
  expect(uniformIndex.every((value, k) => value === (index[k] > 0 ? 0.5 : 0))).toBe(true);
  expect(await readPlane(wave, 0)).toEqual(walls);
  // A drop on the wall leaves its nodes at rest.
  wave.poke([{ x: 21 / 64, y: 41 / 64, amplitude: 1 }], world);
  wave.advance(wave.slice, output(wave), 0, medium([library, library, undefined]));
  expect(await readPlane(wave, 1)).toEqual(index);
  expect((await read(wave.inspect().current))[40 * nx + 20]).toBe(0);
  // Unbound, the walls role reads zero again.
  await wave.prepareMedium([undefined, library, undefined]);
  wave.advance(wave.slice, output(wave), 0, medium([undefined, library, undefined]));
  expect((await readPlane(wave, 0)).every((value) => value === 0)).toBe(true);
  // Open edges put the band around the extent: the circle's node moves in by the band along each axis.
  const open = await adapter({ ...pond.grid, edges: 'open' }),
    band = open.band;
  expect(band).toBeGreaterThan(0);
  await open.prepareMedium([library, library, undefined]);
  open.advance(open.slice, output(open), 0, medium([library, library, undefined]));
  const openWalls = await readPlane(open, 0);
  expect(openWalls.indexOf(Math.max(...openWalls))).toBe((40 + band) * open.nodes[0] + 20 + band);
  expect(context!.failure).toBeUndefined();
});

const group = (id: string, children: FieldGroupDefinition['children']): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  aggregate: null,
  children,
});
/** The scene root holds droplets and a basin group around the pond; view 0 shows the pond, or the droplets. */
function scene(pond: GridFieldObject) {
  const scalar = convertSceneDefinition(createScene('droplets', 17)).root;
  const source: FieldDocument = {
    format: 'nablab',
    version: 3,
    root: group('$document', [scalar, group('basin', [pond])]),
  };
  const look = createLook('color-field'),
    showing = (object: string) =>
      defaultMainWorkspace(null, look, viewQuantities({ object, output: 'value' }));
  return { source, pond: showing(pond.id), droplets: showing(scalar.id) };
}
function capacityScene(): FieldDocument {
  const emitter: ComplexFieldObject = {
      ...scalarObjectDefaults('capacity-emitter'),
      kind: 'complex-field',
      motion: { mode: 'drift' },
      initialVelocity: { x: 0.15, y: 0.055 },
      frame: { x: 0.37, y: 0.48, size: 1, rotation: 0 },
      producer: {
        kind: 'emitter',
        waveform: { kind: 'steady' },
        frequency: 2.5,
        amplitude: [0.9, 0.3],
        phaseRate: 0.1,
        start: 0,
        detail: 16,
      },
    },
    wall: ScalarFieldObject = {
      ...scalarObjectDefaults('capacity-wall'),
      kind: 'field' as const,
      motion: { mode: 'drift' as const },
      initialVelocity: { x: -0.05, y: 0.05 },
      frame: { x: 0.72, y: 0.62, size: 0.13, rotation: 0 },
      gain: 1.1,
      offset: 0,
      producer: { kind: 'shape' as const, shape: 'circle' as const },
    },
    wave: GridFieldObject = {
      ...grid({ size: 64, edges: 'open' }),
      grid: {
        ...defaultGridDefinition('wave'),
        size: 64,
        edges: 'open',
        inputs: {
          emitters: { object: 'capacity-antennas', mapping: {} },
          walls: { object: 'capacity-wall', mapping: { level: 0.02 } },
          index: { object: 'capacity-wall', mapping: {} },
        },
      },
    };
  return {
    format: 'nablab',
    version: 3,
    root: group('$document', [
      wave,
      {
        ...group('capacity-antennas', [emitter]),
        aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
      },
      wall,
    ]),
  };
}
async function openSession(
  source: FieldDocument,
  workspace: MainWorkspace,
  onEvent?: (event: FieldSessionEvent) => void,
) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  document.body.append(canvas);
  const session = new FieldSession(canvas, { onEvent });
  sessions.push(session);
  await session.ready;
  let commit = await session.replace(source, workspace);
  /** The pond's published value as a probe reads it, by default at the centre and one drop width off it. */
  const samples = async (
    points: readonly (readonly [number, number])[] = [
      [0.5, 0.5],
      [0.55, 0.5],
    ],
    requestedOutput?: FieldRef,
  ) => {
    const descriptor = commit.outputs.find((item) =>
      requestedOutput
        ? fieldRefKey(item.descriptor.ref) === fieldRefKey(requestedOutput)
        : item.descriptor.ref.object === 'pond',
    )!.descriptor;
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        output: requestedOutput ?? descriptor.ref,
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
  };
  const observe = async (output: FieldRef, point: readonly [number, number] = [0.5, 0.5]) => {
    const descriptor = commit.outputs.find(
      (item) => fieldRefKey(item.descriptor.ref) === fieldRefKey(output),
    )?.descriptor;
    if (!descriptor) {
      throw Error(`Missing published output ${fieldRefKey(output)}`);
    }
    const observed = await session.observe(
      {
        view: 0,
        kind: 'samples',
        source: 'drawn',
        output,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [point],
      },
      commit.generation.document,
    );
    if (observed.kind !== 'samples') {
      throw Error('Missing samples');
    }
    return observed.samples[0]!;
  };
  /** The published lattice cell holding a world point, as contours and Auto read it. */
  const cell = async (x: number, y: number) => {
    const descriptor = commit.outputs.find((item) => item.descriptor.ref.object === 'pond')!.descriptor,
      { h } = descriptor.lattice;
    const observed = await session.observe(
      {
        view: 0,
        kind: 'cell',
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        cell: [Math.floor(x / h), Math.floor(y / h)],
        ambiguity: 'center',
        thresholdPolicy: { kind: 'explicit', threshold: 0 },
      },
      commit.generation.document,
    );
    if (observed.kind !== 'cell') {
      throw Error('Missing cell');
    }
    return observed.observation;
  };
  const probe = async () => (await samples()).map((sample) => sample.components[0]);
  const track = async (next: Promise<FieldSessionCommit>) => {
    commit = await next;
    return commit;
  };
  return { session, canvas, samples, observe, cell, probe, track };
}
const drop = [{ x: 0.5, y: 0.5, amplitude: 1 }];

test('a refused Wave advance keeps accepted grid samples and retries from the same state', async () => {
  const cap = 1_048_576,
    originalRequestDevice = GPUAdapter.prototype.requestDevice,
    square = { cssWidth: 64, cssHeight: 64, width: 64, height: 64 },
    wide = { ...square, cssWidth: 448, width: 448 },
    value = { object: 'pond', output: 'value' } as const,
    amplitude = { object: 'pond', output: 'amplitude' } as const,
    density = { object: 'pond', output: 'density' } as const;
  const document = capacityScene(),
    look = patchLook(createLook('color-field'), {
      layers: { contours: { quantity: density, threshold: undefined, levels: {} } },
    }),
    initial = defaultMainWorkspace(null, look, viewQuantities(value)),
    split = withAddedView(initial, 0)!,
    workspace = withViewSamples(
      withSelectedOutput(split.workspace, [split.id], amplitude),
      [0, split.id],
      64,
    );
  const surfaces: HTMLCanvasElement[] = [];

  async function open() {
    const createCanvas = () => {
        const target = globalThis.document.createElement('canvas');
        target.width = target.height = 64;
        globalThis.document.body.append(target);
        surfaces.push(target);
        return target;
      },
      session = new FieldSession(createCanvas());
    sessions.push(session);
    await session.ready;
    await session.attachView(split.id, createCanvas());
    await session.replace(document, workspace);
    await session.gridInput('pond', { pokes: [{ x: 0.5, y: 0.5, amplitude: 0.85 }] });
    return { session, commit: await session.advance(0.11) };
  }
  async function read(session: FieldSession, commit: FieldSessionCommit) {
    const descriptor = commit.outputs.find(
      ({ descriptor }) => descriptor.ref.object === value.object && descriptor.ref.output === value.output,
    )!.descriptor;
    const observation = await session.observe(
      {
        kind: 'samples',
        view: 0,
        output: descriptor.ref,
        latticeId: descriptor.lattice.id,
        policyRevision: 0,
        geometryRevision: 0,
        points: [
          [0.5, 0.5],
          [0.42, 0.61],
          [0.46, 0.48],
        ],
      },
      commit.generation.document,
    );
    if (observation.kind !== 'samples') {
      throw Error('Missing Wave samples');
    }
    return {
      time: observation.time,
      generation: observation.generation,
      values: observation.samples.map(({ components }) => components[0]),
    };
  }

  try {
    // Limit only the host admission check; allocation and submission still use the real device limits.
    GPUAdapter.prototype.requestDevice = async function (descriptor) {
      const device = await originalRequestDevice.call(this, descriptor);
      Object.defineProperty(device, 'limits', {
        value: new Proxy(device.limits, {
          get: (target, key) =>
            key === 'maxStorageBufferBindingSize' ? cap : Reflect.get(target, key, target),
        }),
      });
      return device;
    };
    const candidate = await open(),
      control = await open();
    GPUAdapter.prototype.requestDevice = originalRequestDevice;

    const accepted = await read(candidate.session, candidate.commit);
    expect(accepted.values).toEqual((await read(control.session, control.commit)).values);
    for (const view of [0, split.id]) {
      candidate.session.resizeView(view, wide);
    }
    await expect(candidate.session.advance(0.19)).rejects.toThrow(
      /actual buffer\/storage-binding cap is 1048576/,
    );
    for (const view of [0, split.id]) {
      candidate.session.resizeView(view, square);
    }

    expect(await read(candidate.session, candidate.commit)).toEqual(accepted);
    const actual = await candidate.session.advance(0.073),
      expected = await control.session.advance(0.073),
      retry = await read(candidate.session, actual),
      baseline = await read(control.session, expected);
    expect(retry).toEqual({
      ...baseline,
      generation: { ...baseline.generation, session: accepted.generation.session },
    });
  } finally {
    GPUAdapter.prototype.requestDevice = originalRequestDevice;
    surfaces.forEach((surface) => surface.remove());
  }
}, 60_000);

test('a session publishes its grid: drops show while paused, it steps only while enabled, an edit that fits keeps the waves and removal disposes them', async () => {
  const pond = grid({ size: 128 }),
    { source, pond: showPond, droplets } = scene(pond),
    { session, samples, probe, track } = await openSession(source, showPond);
  expect(await probe()).toEqual([0, 0]);
  await track(session.gridInput('pond', { pokes: drop }));
  const dropped = await probe();
  // The Mexican hat's peak, read exactly at a node.
  expect(dropped[0]).toBeCloseTo(1, 5);
  // The B-spline passes through the nodes: the 4×4 around the drop read the Mexican hat (1 − s)·e^(−s) at the node,
  // s = r²/2σ² with σ the drop width in cells; between them the value is the spline's (the slope test below).
  const taps = [-1, 0, 1, 2],
    nodes = (
      await samples(taps.flatMap((j) => taps.map((i) => [(64 + i) / 128, (64 + j) / 128] as const)))
    ).map((sample) => sample.components[0]),
    sigma = pond.grid.params.dropWidth * 128;
  nodes.forEach((got, k) => {
    const s = (((k % 4) - 1) ** 2 + (Math.floor(k / 4) - 1) ** 2) / (2 * sigma * sigma);
    expect(Math.abs(got - (1 - s) * Math.exp(-s))).toBeLessThan(1e-5);
  });
  const [between] = await samples([[64.25 / 128, 64.625 / 128]]);
  expect(between.components[0]).toBeGreaterThan(0.5);
  expect(between.components[0]).toBeLessThan(1);

  await track(session.advance(0.2));
  const stepped = await probe();
  expect(stepped[0]).not.toBeCloseTo(dropped[0], 3);

  // A disabled ancestor freezes the grid: it reads as no field meanwhile, and resumes where it stopped.
  await track(session.edit([{ kind: 'set-enabled', targets: ['basin'], enabled: false }], showPond));
  await track(session.advance(0.2));
  expect(await probe()).toEqual([0, 0]);
  await track(session.edit([{ kind: 'set-enabled', targets: ['basin'], enabled: true }], showPond));
  expect(await probe()).toEqual(stepped);

  // A time-step edit and a size edit (Refine) keep the waves (the resample itself is checked on the adapter below).
  await track(
    session.edit([{ kind: 'replace-grid', target: 'pond', grid: { ...pond.grid, timeStep: 0.3 } }], showPond),
  );
  await track(session.advance(1 / 60));
  const kept = await probe();
  expect(Math.max(...kept.map(Math.abs))).toBeGreaterThan(1e-3);
  await track(
    session.edit([{ kind: 'replace-grid', target: 'pond', grid: grid({ size: 256 }).grid }], showPond),
  );
  expect(Math.max(...(await probe()).map(Math.abs))).toBeGreaterThan(0.5 * Math.max(...kept.map(Math.abs)));

  // Restart starts at rest, and removal disposes the adapter: Undo's insert starts at rest.
  await track(session.gridInput('pond', { restart: true, pokes: drop }));
  expect((await probe())[0]).toBeCloseTo(1, 5);
  const resized = grid({ size: 256 });
  await track(session.edit([{ kind: 'remove-object', target: 'pond' }], droplets));
  await track(
    session.edit([{ kind: 'insert-object', parent: 'basin', index: 0, object: resized }], showPond),
  );
  expect(await probe()).toEqual([0, 0]);
  await expect(session.gridInput('missing', { pokes: drop })).rejects.toThrow();
});

test('the publish pass writes B-spline coefficient planes whose splines pass through every published plane at every node, edges and corners included', async () => {
  for (const edges of ['reflect', 'wrap'] as const) {
    const wave = await adapter({ size: 32, edges }),
      [nx, ny] = wave.nodes,
      count = nx * ny;
    let seed = 12345;
    const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
    const pattern = Float32Array.from({ length: count }, random),
      strength = Float32Array.from({ length: count }, () => Math.abs(random()));
    // The first advance clears the state; the pattern goes in after it.
    run(wave, 0);
    write(wave.inspect().current, pattern);
    write(wave.inspect().previous, pattern);
    write(wave.inspect().meanSquare, strength);
    wave.advance(0, output(wave), 0);
    const raw = await read(output(wave)),
      wrap = edges === 'wrap',
      // Value and strength are one component, the lock-in amplitude (without a steady reference: sqrt of the strength, zero phase) two.
      // The coefficient planes follow the four node planes' words.
      coefficients = 4 * count,
      planes = [
        { at: (k: number) => k, expected: pattern },
        { at: (k: number) => count + k, expected: strength },
        { at: (k: number) => 2 * count + 2 * k, expected: strength.map(Math.sqrt) },
        { at: (k: number) => 2 * count + 2 * k + 1, expected: new Float32Array(count) },
      ];
    for (const { at, expected } of planes) {
      // The node planes stay node values, and the coefficient planes' splines pass through them.
      expect(expected.every((value, k) => Math.abs(raw[at(k)] - value) < 1e-6)).toBe(true);
      const nodes = splineNodes(raw, (k) => coefficients + at(k), nx, ny, wrap);
      let worst = 0;
      nodes.forEach((value, k) => (worst = Math.max(worst, Math.abs(value - expected[k]))));
      expect(worst).toBeLessThan(1e-5);
    }
  }
});

test('a wave picture reconstructs its drop with a smaller slope error than Catmull-Rom of the same nodes', async () => {
  const size = 128,
    sigma = 2,
    pond = grid({ size, params: { ...defaultGridDefinition('wave').params, dropWidth: sigma / size } }),
    { source, pond: showPond } = scene(pond),
    { samples, track, session } = await openSession(source, showPond);
  await track(session.gridInput('pond', { pokes: drop }));
  const hat = (dx: number, dy: number) => {
    const s = (dx * dx + dy * dy) / (2 * sigma * sigma);
    return (1 - s) * Math.exp(-s);
  };
  const value = async (points: readonly (readonly [number, number])[]) =>
    (await samples(points.map(([x, y]) => [x / size, y / size] as const))).map(
      (sample) => sample.components[0],
    );
  // Nodes by the spline, which passes through them, then both interpolants at points between them.
  const span = Array.from({ length: 17 }, (_, k) => k - 8),
    nodeValues = await value(span.flatMap((j) => span.map((i) => [64 + i, 64 + j] as const)));
  nodeValues.forEach((got, k) =>
    expect(Math.abs(got - hat((k % 17) - 8, Math.floor(k / 17) - 8))).toBeLessThan(1e-5),
  );
  const node = (i: number, j: number) => nodeValues[(j + 8) * 17 + i + 8];
  const catmullRom = (t: number) => [
    t * (-0.5 + t * (1 - 0.5 * t)),
    1 + t * t * (-2.5 + 1.5 * t),
    t * (0.5 + t * (2 - 1.5 * t)),
    t * t * (-0.5 + 0.5 * t),
  ];
  const faceted = (x: number, y: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)],
      wx = catmullRom(x - i),
      wy = catmullRom(y - j);
    let sum = 0;
    for (let b = 0; b < 4; b++) {
      for (let a = 0; a < 4; a++) {
        sum += wx[a] * wy[b] * node(i - 1 + a, j - 1 + b);
      }
    }
    return sum;
  };
  // Central differences over an eighth of a cell, in x and y, at dyadic points of the open water.
  const h = 0.125,
    points = span
      .slice(2, 14)
      .flatMap((j) => span.slice(2, 14).map((i) => [i + 0.3125, j + 0.6875] as const)),
    probed = await value(
      points.flatMap(
        ([x, y]) =>
          [
            [64 + x + h, 64 + y],
            [64 + x - h, 64 + y],
            [64 + x, 64 + y + h],
            [64 + x, 64 + y - h],
          ] as const,
      ),
    );
  let smooth = 0,
    facets = 0;
  points.forEach(([x, y], k) => {
    const exact = [hat(x + h, y) - hat(x - h, y), hat(x, y + h) - hat(x, y - h)],
      spline = [probed[4 * k] - probed[4 * k + 1], probed[4 * k + 2] - probed[4 * k + 3]],
      cubic = [faceted(x + h, y) - faceted(x - h, y), faceted(x, y + h) - faceted(x, y - h)];
    smooth += (spline[0] - exact[0]) ** 2 + (spline[1] - exact[1]) ** 2;
    facets += (cubic[0] - exact[0]) ** 2 + (cubic[1] - exact[1]) ** 2;
  });
  expect(smooth).toBeLessThan(0.5 * facets);
});

async function canvasPixels(source: HTMLCanvasElement): Promise<Uint8ClampedArray> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const image = new Image();
  image.src = source.toDataURL();
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, source.width, source.height).data;
}

test('the Look picks the grid upscale: absent and b-spline draw the same smooth picture, catmull-rom the faceted one', async () => {
  const pond = grid({ size: 64, params: { ...defaultGridDefinition('wave').params, dropWidth: 1.5 / 64 } }),
    { source, pond: showPond } = scene(pond),
    { session, canvas, track } = await openSession(source, showPond);
  await track(session.gridInput('pond', { pokes: drop }));
  const withUpscale = (gridUpscale?: 'b-spline' | 'catmull-rom') =>
    // Zoomed in so a node spans 8 pixels and the two reconstructions part by more than a colour step.
    ({
      ...withViewLookChanges(showPond, [0], { frame: { gridUpscale } }),
      camera: { x: 0.5, y: 0.5, zoom: 8 },
    });
  // The frame reaches the page canvas through the compositor later than the draw resolves: take it once two reads agree.
  const drawn = async (workspace: MainWorkspace) => {
    await session.setWorkspace(workspace);
    expect((await session.draw())?.drawErrors).toEqual([]);
    let latest = await canvasPixels(canvas);
    await expect
      .poll(async () => {
        const before = latest;
        latest = await canvasPixels(canvas);
        return before.every((value, k) => value === latest[k]);
      })
      .toBe(true);
    return latest;
  };
  const smooth = await drawn(withUpscale()),
    explicit = await drawn(withUpscale('b-spline')),
    faceted = await drawn(withUpscale('catmull-rom'));
  const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
    a.reduce((sum, v, k) => sum + Math.abs(v - b[k]), 0);
  expect(new Set(smooth).size).toBeGreaterThan(8);
  expect(apart(smooth, explicit)).toBe(0);
  expect(apart(smooth, faceted)).toBeGreaterThan(0);
});

test('a walls input masks the published value: art draws the wall as a solid and probes read no value there', async () => {
  // A disc wall of radius 0.083 (exp(−r²/0.01) above the level 0.5) in the middle of a half-unit pond.
  const wall: ScalarFieldObject = {
    ...scalarObjectDefaults('wall'),
    frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
  };
  const walled = grid({
      size: 256,
      extent: { width: 0.5, height: 0.5 },
      inputs: { walls: { object: 'wall', mapping: { level: 0.5 } } },
    }),
    { source, pond: showPond } = scene(walled);
  const living = source.root.children[1] as FieldGroupDefinition,
    withWall = {
      ...source,
      root: {
        ...source.root,
        children: [source.root.children[0], { ...living, children: [...living.children, wall] }],
      },
    };
  const { session, canvas, samples, cell, track } = await openSession(withWall, showPond);
  const valid = async () =>
    (
      await samples([
        [0.5, 0.5],
        [0.65, 0.5],
      ])
    ).map((sample) => sample.nativeValid);
  expect(await valid()).toEqual([false, true]);
  // The published lattice, which contours and Auto read, holds no value inside the wall either.
  expect((await cell(0.5, 0.5)).available).toBe(false);
  expect((await cell(0.65, 0.5)).available).toBe(true);
  // Centre (the wall, in the solid's slate), a node of open water and a corner outside the pond.
  const pixel = (pixels: Uint8ClampedArray, x: number, y: number) =>
    pixels.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 3);
  const near = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
    a.every((value, k) => Math.abs(value - b[k]) <= 3);
  // The frame reaches the page canvas through the compositor later than the draw resolves, so poll for it.
  const presented = async (accept: (pixels: Uint8ClampedArray) => boolean) => {
    let latest: Uint8ClampedArray = new Uint8ClampedArray(0);
    await expect
      .poll(async () => {
        latest = await canvasPixels(canvas);
        return accept(latest);
      })
      .toBe(true);
    return latest;
  };
  expect((await session.draw())?.drawErrors).toEqual([]);
  const walledPixels = await presented((pixels) => !near(pixel(pixels, 42, 32), pixel(pixels, 2, 2)));
  expect(near(pixel(walledPixels, 32, 32), Uint8ClampedArray.of(66, 75, 92))).toBe(true);

  // Unbound, the wall's pixels show the water again.
  await track(
    session.edit([{ kind: 'replace-grid', target: 'pond', grid: { ...walled.grid, inputs: {} } }], showPond),
  );
  expect(await valid()).toEqual([true, true]);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await presented((pixels) => near(pixel(pixels, 32, 32), pixel(pixels, 42, 32)));
});

/** A native shape of `formula` at a world position and size, as a medium object in Living. */
const shape = (id: string, formula: 'ring' | 'blob', x: number, size: number): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  frame: { x, y: 0.5, size, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula, softness: 0.12 },
});
function withLiving(source: FieldDocument, ...objects: ScalarFieldObject[]): FieldDocument {
  const living = source.root.children[1] as FieldGroupDefinition;
  return {
    ...source,
    root: {
      ...source.root,
      children: [source.root.children[0], { ...living, children: [...living.children, ...objects] }],
    },
  };
}

test('in a running session a ring wall holds a drop inside, and a loss input damps it', async () => {
  // The ring input exceeds 0.5 from radius 0.14 to 0.26 around the drop; a wave reaches 0.4 in 1.6 s.
  const outside: (readonly [number, number])[] = [
    [0.9, 0.5],
    [0.5, 0.88],
    [0.15, 0.2],
  ];
  const inside: (readonly [number, number])[] = [
    [0.5, 0.5],
    [0.55, 0.5],
    [0.5, 0.43],
  ];
  const reads = async (inputs: GridDefinition['inputs']) => {
    const pond = grid({ size: 128, inputs }),
      { source, pond: showPond } = scene(pond),
      { session, samples, track } = await openSession(
        withLiving(source, shape('ring', 'ring', 0.5, 0.2), shape('fog', 'blob', 0.5, 10)),
        showPond,
      );
    await track(session.gridInput('pond', { pokes: drop }));
    for (let k = 0; k < 6; k++) {
      await track(session.advance(0.4));
    }
    const values = async (points: (readonly [number, number])[]) =>
      (await samples(points)).map((sample) => sample.components[0]);
    return { outside: await values(outside), inside: await values(inside) };
  };
  const open = await reads({}),
    walled = await reads({ walls: { object: 'ring', mapping: { level: 0.5 } } }),
    damped = await reads({ loss: { object: 'fog', mapping: { scale: 2 } } });
  const peak = (values: number[]) => Math.max(...values.map(Math.abs));
  expect(peak(open.outside)).toBeGreaterThan(1e-3);
  // The spline's tail leaks the ring's wall nodes to the far side by z^(distance) at most: nothing visible.
  walled.outside.forEach((value) => expect(Math.abs(value)).toBeLessThan(1e-12));
  expect(peak(walled.inside)).toBeGreaterThan(1e-3);
  // About e^(−2·2.4/2) ≈ 0.09 of the open amplitude: γ ≈ 2 across the pond (the blob is about 1 there).
  expect(peak(damped.outside)).toBeLessThan(0.2 * peak(open.outside));
  expect(peak(damped.outside)).toBeGreaterThan(0.02 * peak(open.outside));
});

test('an update that fails after creating a grid disposes it, and the running grid keeps going', async () => {
  // At the WebGPU default storage limits (128 MiB a binding), a 2048 grid of extent 4 does not fit.
  const requestDevice = GPUAdapter.prototype.requestDevice,
    destroy = GPUBuffer.prototype.destroy,
    destroyed: number[] = [];
  GPUAdapter.prototype.requestDevice = function (descriptor) {
    return requestDevice.call(this, { ...descriptor, requiredLimits: {} });
  };
  GPUBuffer.prototype.destroy = function () {
    destroyed.push(this.size);
    destroy.call(this);
  };
  try {
    const { source, pond: showPond } = scene(grid({ size: 128 })),
      { session, probe, track } = await openSession(source, showPond);
    await track(session.gridInput('pond', { pokes: drop }));
    const lake = grid({ size: 512 }, 'lake'),
      ocean = grid({ size: 2048, extent: { width: 4, height: 4 } }, 'ocean');
    await expect(
      session.edit(
        [
          { kind: 'insert-object', parent: source.root.id, object: lake },
          { kind: 'insert-object', parent: source.root.id, object: ocean },
        ],
        showPond,
      ),
    ).rejects.toThrow(/more than the device holds/);
    // The lake's three state levels and mean square, 512² floats each, and its three-plane medium went back to the
    // device.
    await vi.waitFor(() => expect(destroyed.filter((size) => size === 512 * 512 * 4).length).toBe(4));
    expect(destroyed.filter((size) => size === 3 * 512 * 512 * 4).length).toBe(1);
    const before = await probe();
    await track(session.advance(0.1));
    expect(await probe()).not.toEqual(before);
  } finally {
    GPUAdapter.prototype.requestDevice = requestDevice;
    GPUBuffer.prototype.destroy = destroy;
  }
});

test('a size change the device has no memory for is refused, frees its buffers and leaves the grid and the device running', async () => {
  // A real out-of-memory scope result is injected: the browsers' own failure needs more memory than a test may take.
  const popErrorScope = GPUDevice.prototype.popErrorScope,
    destroy = GPUBuffer.prototype.destroy,
    destroyed: number[] = [];
  GPUBuffer.prototype.destroy = function () {
    destroyed.push(this.size);
    destroy.call(this);
  };
  try {
    const { source, pond: showPond } = scene(grid({ size: 128 })),
      { session, probe, track } = await openSession(source, showPond);
    await track(session.gridInput('pond', { pokes: drop }));
    const resize = (size: number) =>
      session.edit([{ kind: 'replace-grid', target: 'pond', grid: grid({ size }).grid }], showPond);
    GPUDevice.prototype.popErrorScope = async function () {
      GPUDevice.prototype.popErrorScope = popErrorScope;
      await popErrorScope.call(this);
      return new GPUOutOfMemoryError('injected');
    };
    await expect(resize(256)).rejects.toThrow(/more GPU memory than is free/);
    GPUDevice.prototype.popErrorScope = popErrorScope;
    // The refused state's three levels, mean square and medium (at least 256² floats each, more with an open band)
    // went back to the device.
    await vi.waitFor(() =>
      expect(destroyed.filter((size) => size >= 256 * 256 * 4).length).toBeGreaterThanOrEqual(5),
    );
    const before = await probe();
    await track(session.advance(0.1));
    expect(await probe()).not.toEqual(before);
    // The same change goes through once memory is there.
    await track(resize(256));
  } finally {
    GPUDevice.prototype.popErrorScope = popErrorScope;
    GPUBuffer.prototype.destroy = destroy;
  }
});

test('a real 10 x 6 m flat at 6 GHz allocates and runs, and where the device has no memory for it the change is refused and the grid keeps running', async () => {
  // 6 GHz is 5 scene Hz, a 0.05 m wavelength; 285 nodes per metre is 14 cells per wavelength. With the open band the
  // grid is about 2900 x 1750 nodes.
  const wifi = tone(5),
    flatDefinition = { size: 285, edges: 'open', extent: { width: 10, height: 6 } } as const,
    flat = await emitting(flatDefinition, [placed(wifi, 0.5, 0.5)]);
  expect(flat.nodes[0] * flat.nodes[1]).toBeGreaterThan(4.9e6);
  expect(run(flat, flat.slice * 4)).toBeGreaterThan(0);
  expect((await read(flat.inspect().current)).every(Number.isFinite)).toBe(true);
  // The same flat reserved from a small grid, with the out-of-memory result injected (as in the size-change test).
  const small = await emitting({ size: 64 }, []),
    popErrorScope = GPUDevice.prototype.popErrorScope;
  try {
    GPUDevice.prototype.popErrorScope = async function () {
      GPUDevice.prototype.popErrorScope = popErrorScope;
      await popErrorScope.call(this);
      return new GPUOutOfMemoryError('injected');
    };
    await expect(small.reserve(grid(flatDefinition), [placed(wifi, 0.5, 0.5)])).rejects.toThrow(
      /more GPU memory than is free/,
    );
  } finally {
    GPUDevice.prototype.popErrorScope = popErrorScope;
  }
  const before = (await read(small.inspect().current)).slice();
  small.poke([{ x: 0.5, y: 0.5, strength: 1 } as never], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
  expect(run(small, small.slice * 4)).toBeGreaterThan(0);
  expect(await read(small.inspect().current)).not.toEqual(before);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a runaway value halts the grid until Restart, which starts it again at rest one slice ahead', async () => {
  context ??= await createWebGpuContext();
  let halts = 0;
  const wave = await createGridAdapter(context, grid({ size: 64 }), 0, () => halts++);
  created.push(wave);
  const [nx, ny] = wave.nodes,
    blown = new Float32Array(nx * ny);
  // Past the 2^64 bound after a slice and still finite, so only the exponent test catches it.
  blown[32 * nx + 32] = 2 ** 70;
  write(wave.inspect().current, blown);
  write(wave.inspect().previous, blown);
  expect(run(wave, wave.slice)).toBe(1);
  await vi.waitFor(() => expect(wave.halted).toBe(true));
  expect(halts).toBe(1);
  const frozen = wave.time,
    held = await read(wave.inspect().current);
  expect(run(wave, 20 * wave.slice)).toBe(0);
  expect(wave.time).toBe(frozen);
  expect(await read(wave.inspect().current)).toEqual(held);

  wave.restart(3);
  expect(wave.halted).toBe(false);
  wave.poke([{ x: 0.5, y: 0.5, amplitude: 1 }], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
  expect(run(wave, 20 * wave.slice)).toBe(20);
  expect(wave.time).toBeCloseTo(3 + 21 * wave.slice, 9);
  // Several status reads land on the cleared word: no second halt.
  for (let frame = 0; frame < 4; frame++) {
    run(wave, wave.slice);
    const after = await read(wave.inspect().current);
    expect(after.every(Number.isFinite)).toBe(true);
    expect(Math.max(...after.map(Math.abs))).toBeGreaterThan(1e-3);
  }
  expect(wave.halted).toBe(false);
  expect(halts).toBe(1);
  expect(context.failure).toBeUndefined();
});

test('in a session a blow-up halts the grid with an event and reads as no value, and Restart recovers it', async () => {
  const events: string[] = [];
  const { source, pond: showPond } = scene(grid({ size: 128 })),
    { session, samples, track } = await openSession(source, showPond, (event) => {
      if (event.kind === 'grid-halted') {
        events.push(event.id);
      }
    });
  const values = async () =>
    (
      await samples([
        [0.5, 0.5],
        [0.7, 0.5],
      ])
    ).map((sample) => (sample.nativeValid ? sample.components[0] : 'none'));
  // A drop of 1e30 runs away at once, and the sampler shows no value past the bound.
  await track(session.gridInput('pond', { pokes: [{ x: 0.5, y: 0.5, amplitude: 1e30 }] }));
  await vi.waitFor(() => expect(events).toEqual(['pond']));
  // The spline's recursive filter carries the runaway along its row: z^(25 cells) of 1e30, still far below the bound.
  const atRunaway = async () => {
    const [blown, far] = await values();
    expect(blown).toBe('none');
    expect(Math.abs(far as number)).toBeLessThan(1e16);
  };
  await atRunaway();
  // Halted, it no longer steps: the drop's ring never reaches 0.7.
  await track(session.advance(1));
  await atRunaway();

  await track(session.gridInput('pond', { restart: true, pokes: drop }));
  const restarted = await values();
  expect(restarted[0]).toBeCloseTo(1, 5);
  await track(session.advance(1));
  expect(await values()).not.toEqual(restarted);
  expect(events).toEqual(['pond']);
});

/** World position of state node (i, j), the open band included. */
function nodeWorld(node: GridFieldObject, band: number) {
  const { i0, j0 } = gridLattice(node.grid, node.frame),
    n = node.grid.size;
  return (i: number, j: number) => [(i0 - band + i) / n, (j0 - band + j) / n] as const;
}

test('a frame move keeps the running state in the world: it shifts by whole cells and the new strip starts at rest', async () => {
  const pond = grid({ size: 64, extent: { width: 1, height: 1 } }),
    wave = await adapter(pond.grid),
    [nx, ny] = wave.nodes;
  let seed = 99;
  const noise = () =>
    new Float32Array(nx * ny).map(() => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    });
  const [current, previous] = [noise(), noise()];
  write(wave.inspect().current, current);
  write(wave.inspect().previous, previous);
  // 10.4 cells right and 3 down: the lattice moves by 10 and −3 whole cells.
  const moved = { ...pond, frame: { ...pond.frame, x: pond.frame.x + 10.4 / 64, y: pond.frame.y - 3 / 64 } };
  const beforeFailedUpdate = await read(wave.inspect().current);
  expect(() => wave.update(moved)).toThrow(/reserved storage/);
  expect(wave.definition).toEqual(pond.grid);
  expect(wave.nodes).toEqual([nx, ny]);
  expect(await read(wave.inspect().current)).toEqual(beforeFailedUpdate);
  const wrongShape = { ...pond, grid: { ...pond.grid, size: 128 } };
  await wave.reserve(wrongShape);
  expect(() => wave.update(moved)).toThrow(/reserved storage/);
  expect(wave.definition).toEqual(pond.grid);
  expect(wave.nodes).toEqual([nx, ny]);
  await wave.reserve(moved);
  wave.update(moved);
  const di = gridLattice(moved.grid, moved.frame).i0 - gridLattice(pond.grid, pond.frame).i0,
    dj = gridLattice(moved.grid, moved.frame).j0 - gridLattice(pond.grid, pond.frame).j0;
  expect([di, dj]).toEqual([10, -3]);
  const [now, before] = await Promise.all([read(wave.inspect().current), read(wave.inspect().previous)]);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [oi, oj] = [i + di, j + dj],
        inside = oi < nx && oj >= 0;
      expect(now[j * nx + i]).toBe(inside ? current[oj * nx + oi] : 0);
      expect(before[j * nx + i]).toBe(inside ? previous[oj * nx + oi] : 0);
    }
  }
  expect(context!.failure).toBeUndefined();
});

/** h²Σ v² + c0²|∇u|² over the nodes inside `region` (central differences, so one node in from its ends). */
function energy(
  [current, previous]: readonly Float32Array[],
  [nx, ny]: readonly number[],
  slice: number,
  size: number,
  region = { i: 1, j: 1, width: nx - 2, height: ny - 2 },
) {
  let sum = 0;
  for (let j = region.j; j < region.j + region.height; j++) {
    for (let i = region.i; i < region.i + region.width; i++) {
      const k = j * nx + i,
        v = (current[k] - previous[k]) / slice,
        ux = ((current[k + 1] - current[k - 1]) * size) / 2,
        uy = ((current[k + nx] - current[k - nx]) * size) / 2;
      sum += v * v + waveSpeed ** 2 * (ux * ux + uy * uy);
    }
  }
  return sum / size ** 2;
}
const levels = (wave: GridAdapter) =>
  Promise.all([read(wave.inspect().current), read(wave.inspect().previous)]);

test('Expand and Refine resample a running packet in place: it keeps its shape, energy and course', async () => {
  // A packet of 16 cells per wavelength heads right at c0 from the middle of a unit pond. The reference starts on the
  // expanded extent; the pond is expanded to it (exact: the nodes coincide), then refined to 128, and both run on.
  const small = grid({ size: 64, extent: { width: 1, height: 1 } }),
    wide = grid({ size: 64, extent: { width: 2, height: 1 } }),
    fine = grid({ size: 128, extent: { width: 2, height: 1 } });
  const wavenumber = (2 * Math.PI * 64) / 16,
    packet = (x: number, y: number, t: number) => {
      const s = x - 0.5 - waveSpeed * t;
      return Math.exp(-(s * s + (y - 0.5) ** 2) / (2 * 0.06 ** 2)) * Math.cos(wavenumber * s);
    };
  const start = async (node: GridFieldObject) => {
    const wave = await adapter(node.grid),
      [nx, ny] = wave.nodes,
      at = nodeWorld(node, 0);
    const level = (t: number) =>
      new Float32Array(nx * ny).map((_, index) => packet(...at(index % nx, Math.floor(index / nx)), t));
    write(wave.inspect().current, level(0));
    write(wave.inspect().previous, level(-wave.slice));
    return wave;
  };
  const reference = await start(wide),
    pond = await start(small);
  await pond.reserve(wide);
  pond.update(wide);
  const [expanded, started] = [await levels(pond), await levels(reference)];
  // The packet's tail beyond the old extent is below 1e-15, where the expanded pond starts at rest.
  expect(
    expanded.every((level, l) => level.every((value, k) => Math.abs(value - started[l][k]) < 1e-12)),
  ).toBe(true);

  const coarse = energy(await levels(reference), reference.nodes, reference.slice, 64);
  await pond.reserve(fine);
  pond.update(fine);
  expect(pond.nodes).toEqual([256, 128]);
  const refined = await levels(pond);
  // Halfway nodes are bilinear: at 16 cells per wavelength they miss the packet by up to 3.4% of its peak and keep
  // its energy to 0.5% (measured alike in both browsers), so the tolerances are 2% of the energy and 4% of the peak.
  expect(Math.abs(energy(refined, pond.nodes, pond.slice, 128) / coarse - 1)).toBeLessThan(0.02);
  const shapeAt = nodeWorld(fine, 0);
  let worst = 0;
  refined[0].forEach((value, index) => {
    worst = Math.max(worst, Math.abs(value - packet(...shapeAt(index % 256, Math.floor(index / 256)), 0)));
  });
  expect(worst).toBeLessThan(0.04);

  // One second on: the refined packet lands where the reference's does, at the reference's nodes.
  run(reference, 1);
  run(pond, 1);
  // Refine leaves a slice owed (owed −1), so the pond's second takes one fine slice fewer and its levels sit half a
  // coarse slice behind the reference's: step the pond to the reference's grid time before comparing.
  for (let guard = 0; pond.time < reference.time - pond.slice / 2 && guard < 4; guard++) {
    run(pond, pond.slice);
  }
  expect(pond.time).toBeCloseTo(reference.time, 9);
  const [after, expected] = [(await levels(pond))[0], (await levels(reference))[0]],
    [rx, ry] = reference.nodes,
    offset = gridLattice(wide.grid, wide.frame).i0 * 2 - gridLattice(fine.grid, fine.frame).i0,
    rowOffset = gridLattice(wide.grid, wide.frame).j0 * 2 - gridLattice(fine.grid, fine.frame).j0;
  let difference = 0;
  for (let j = 0; j < ry; j++) {
    for (let i = 0; i < rx; i++) {
      difference = Math.max(
        difference,
        Math.abs(after[(2 * j + rowOffset) * 256 + 2 * i + offset] - expected[j * rx + i]),
      );
    }
  }
  expect(Math.max(...expected.map(Math.abs))).toBeGreaterThan(0.5);
  // Measured 2.2% of the peak in both browsers at equal grid time, from the interpolated halfway nodes and the
  // first-order velocity rescale (r(1−r)(ω dt)²/2 on u_{n−1}); their split is not measured. Without the matching
  // above the pond reads 10%: it sits half a coarse slice behind.
  expect(difference).toBeLessThan(0.025);
  expect(context!.failure).toBeUndefined();
});

test('Refine keeps a still level whole to the edges: new nodes within half a cell past the old end nodes take the edge rule', async () => {
  const pond = grid({ size: 64, extent: { width: 1, height: 1 } }),
    wave = await adapter(pond.grid),
    level = new Float32Array(wave.nodes[0] * wave.nodes[1]).fill(1);
  write(wave.inspect().current, level);
  write(wave.inspect().previous, level);
  const refined = { ...pond, grid: { ...pond.grid, size: 128 } };
  await wave.reserve(refined);
  wave.update(refined);
  for (const after of await levels(wave)) {
    expect(after.every((value) => Math.abs(value - 1) < 1e-6)).toBe(true);
  }
  expect(context!.failure).toBeUndefined();
});

test('a wider open band keeps the wave that crosses the edge, so the edit leaves no step in it', async () => {
  const open = (bandWidth: number) =>
      grid({
        size: 64,
        extent: { width: 1, height: 1 },
        edges: 'open',
        params: { dropWidth: 0.05, bandWidth, averaging: 2 },
      }),
    before = open(1),
    after = open(2),
    wave = await adapter(before.grid),
    old = { band: wave.band, nodes: wave.nodes },
    level = new Float32Array(old.nodes[0] * old.nodes[1]).fill(1);
  write(wave.inspect().current, level);
  write(wave.inspect().previous, level);
  await wave.reserve(after);
  wave.update(after);
  const pad = wave.band - old.band,
    [nx] = wave.nodes;
  expect(pad).toBeGreaterThan(0);
  for (const values of (await levels(wave)).slice(0, 2)) {
    const row = values.slice((wave.band + 5) * nx, (wave.band + 6) * nx);
    // Rest in the new nodes only.
    expect(row.every((value, i) => value === (i < pad || i >= nx - pad ? 0 : 1))).toBe(true);
  }
  expect(context!.failure).toBeUndefined();
});

/**
 * The most energy an open grid's band sends back into its extent at any checkpoint up to `seconds`, over the energy that
 * started there: the open grid against a reflecting one wide enough that nothing returns in time, node by node inside
 * the extent.
 */
async function reflection(
  definition: Partial<GridDefinition>,
  seconds: number,
  start: (wave: GridAdapter, node: GridFieldObject) => void,
) {
  const open = grid({ edges: 'open', ...definition }),
    reach = 2 * (waveSpeed * seconds + 0.1),
    wide = grid({
      ...definition,
      edges: 'reflect',
      extent: { width: open.grid.extent.width + reach, height: open.grid.extent.height + reach },
    });
  const [band, far] = [await adapter(open.grid), await adapter(wide.grid)];
  start(band, open);
  start(far, wide);
  const lattice = gridLattice(open.grid, open.frame),
    farLattice = gridLattice(wide.grid, wide.frame);
  const extentLevels = async (wave: GridAdapter, i: number, j: number) =>
    (await levels(wave)).map((level) =>
      new Float32Array(lattice.nx * lattice.ny).map(
        (_, k) => level[(j + Math.floor(k / lattice.nx)) * wave.nodes[0] + i + (k % lattice.nx)],
      ),
    );
  const extentEnergy = (pair: readonly Float32Array[]) =>
    energy(pair, [lattice.nx, lattice.ny], band.slice, open.grid.size);
  const initial = extentEnergy(await extentLevels(band, band.band, band.band));
  let worst = 0;
  for (let t = 0; t < seconds; t += 0.5) {
    run(band, 0.5);
    run(far, 0.5);
    const [a, b] = [
      await extentLevels(band, band.band, band.band),
      await extentLevels(far, lattice.i0 - farLattice.i0, lattice.j0 - farLattice.j0),
    ];
    worst = Math.max(worst, extentEnergy(a.map((level, l) => level.map((value, k) => value - b[l][k]))));
  }
  return { ratio: worst / initial, band: band.band };
}
const dropAt = (x: number, y: number) => (wave: GridAdapter, node: GridFieldObject) => {
  wave.poke([{ x, y, amplitude: 1 }], { ...node.frame });
  run(wave, 0);
};
/** A carrier packet of `cells` per wavelength from the centre, heading at `angle` from the x axis. */
const carrierAt = (cells: number, angle: number) => (wave: GridAdapter, node: GridFieldObject) => {
  const [nx, ny] = wave.nodes,
    at = nodeWorld(node, wave.band),
    lambda = cells / node.grid.size,
    [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  const level = (t: number) =>
    new Float32Array(nx * ny).map((_, index) => {
      const [x, y] = at(index % nx, Math.floor(index / nx)),
        along = (x - 0.5) * dx + (y - 0.5) * dy - waveSpeed * t,
        r2 = along ** 2 + ((x - 0.5) * dy - (y - 0.5) * dx) ** 2;
      return Math.exp(-r2 / (2 * (1.5 * lambda) ** 2)) * Math.cos((2 * Math.PI * along) / lambda);
    });
  write(wave.inspect().current, level(0));
  write(wave.inspect().previous, level(-wave.slice));
};

test('open edges absorb: a drop and an oblique carrier send back a small measured part of their energy', async () => {
  // A drop of σ = 2 cells at the default band, 1.5 × 8σ = 24 cells; a carrier of 12 cells per wavelength at 30°
  // with the band at 1.5 of its wavelength (drop width λ/8). Over 8 s the echo of the band's far end crosses the
  // drop's extent; the carrier's packet takes 14 s. Measured alike in both browsers: 2.2e-6 and 1.6e-4 of the energy.
  const settings = {
    size: 64,
    extent: { width: 1, height: 1 },
    params: { dropWidth: 2 / 64, bandWidth: 1.5, averaging: 2 },
  };
  const dropped = await reflection(settings, 8, dropAt(0.5, 0.5));
  expect(dropped.band).toBe(Math.ceil(1.5 * waveDropWavelength * 2));
  expect(dropped.ratio).toBeLessThan(1e-5);
  // The carrier's extent keeps its envelope (σ = 18 cells) clear of the band at the start.
  const carrier = await reflection(
    {
      ...settings,
      extent: { width: 3, height: 3 },
      params: { dropWidth: 12 / 64 / waveDropWavelength, bandWidth: 1.5, averaging: 2 },
    },
    14,
    carrierAt(12, Math.PI / 6),
  );
  expect(carrier.band).toBe(18);
  expect(carrier.ratio).toBeLessThan(5e-4);
  // Reflect edges send the drop back whole.
  expect((await reflection({ ...settings, edges: 'reflect' }, 8, dropAt(0.5, 0.5))).ratio).toBeGreaterThan(
    0.1,
  );
  expect(context!.failure).toBeUndefined();
});

test('an open pond publishes its extent around the band: drops and walls land where they are in the world', async () => {
  // At size 128 the default drop width bands 16 cells a side, which the published value, drops and the medium skip.
  const ring = shape('ring', 'ring', 0.5, 0.2),
    reads = async (edges: GridDefinition['edges'], inputs: GridDefinition['inputs'] = {}) => {
      const { source, pond: showPond } = scene(grid({ size: 128, edges, inputs })),
        { session, samples, track } = await openSession(withLiving(source, ring), showPond);
      await track(session.gridInput('pond', { pokes: drop }));
      const dropped = (await samples()).map((sample) => sample.components[0]);
      for (let k = 0; k < 6; k++) {
        await track(session.advance(0.4));
      }
      const outside = (
        await samples([
          [0.9, 0.5],
          [0.5, 0.88],
        ])
      ).map((sample) => sample.components[0]);
      return { dropped, outside };
    };
  const [open, reflecting] = [await reads('open'), await reads('reflect')];
  expect(open.dropped).toEqual(reflecting.dropped);
  expect(open.dropped[0]).toBeCloseTo(1, 5);
  expect(Math.max(...open.outside.map(Math.abs))).toBeGreaterThan(1e-3);
  // The ring stays where it is drawn: open water at the drop (a medium off by the band would put the drop on the
  // wall) and a wall all round it.
  const walled = await reads('open', { walls: { object: 'ring', mapping: { level: 0.5 } } });
  expect(walled.dropped[0]).toBeCloseTo(1, 5);
  walled.outside.forEach((value) => expect(Math.abs(value)).toBeLessThan(1e-12));
});

test('typing a Size in the grid panel commits once, so the running grid resamples once and Undo has one step', async () => {
  const pond = grid({ size: 512, extent: { width: 0.25, height: 0.25 } }),
    wave = await adapter(pond.grid);
  const edits: unknown[] = [],
    host = document.createElement('div');
  let applied: Promise<void> | undefined;
  document.body.append(host);
  render(
    createElement(GridPanel, {
      grid: pond,
      root: pond,
      nodes: [pond],
      onEdit: (operation) => {
        // One edit is one history step; each update that moves the nodes is one resample submit.
        edits.push(operation);
        if (operation.kind === 'replace-grid') {
          const next = { ...pond, grid: operation.grid };
          applied = wave.reserve(next).then(() => wave.update(next));
        }
      },
      onRestart: () => undefined,
    }),
    host,
  );
  const submits = vi.spyOn(context!, 'submit');
  try {
    const size = host.querySelector('input')!;
    // 102 lies in range on the way to 1024; committing on input would Refine to it and back.
    for (const text of ['1', '10', '102', '1024']) {
      size.value = text;
      size.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expect(edits).toEqual([]);
    size.dispatchEvent(new Event('change', { bubbles: true }));
    expect(edits).toHaveLength(1);
    await applied;
    expect(submits).toHaveBeenCalledTimes(1);
    expect(wave.nodes).toEqual([256, 256]);
  } finally {
    submits.mockRestore();
    render(null, host);
    host.remove();
  }
});

test("a time-step edit keeps a travelling packet's energy: the velocity follows the new slice", async () => {
  // The same rescale as Refine, without moving a node; without it the energy scales by (dt/dt')².
  const pond = grid({ size: 64, extent: { width: 2, height: 1 } }),
    wave = await adapter(pond.grid),
    [nx, ny] = wave.nodes,
    at = nodeWorld(pond, 0),
    wavenumber = (2 * Math.PI * 64) / 16;
  const level = (t: number) =>
    new Float32Array(nx * ny).map((_, index) => {
      const [x, y] = at(index % nx, Math.floor(index / nx)),
        s = x - 0.5 - waveSpeed * t;
      return Math.exp(-(s * s + (y - 0.5) ** 2) / (2 * 0.06 ** 2)) * Math.cos(wavenumber * s);
    });
  write(wave.inspect().current, level(0));
  write(wave.inspect().previous, level(-wave.slice));
  const before = energy(await levels(wave), wave.nodes, wave.slice, 64);
  const slower = { ...pond, grid: { ...pond.grid, timeStep: 0.2 } };
  await wave.reserve(slower);
  wave.update(slower);
  const after = energy(await levels(wave), wave.nodes, wave.slice, 64);
  // A travelling packet keeps it within 0.5% in the CPU probe (a standing mode moves more, rescale-energy.mjs); unscaled,
  // its kinetic part grows (0.9/0.2)².
  expect(Math.abs(after / before - 1)).toBeLessThan(0.03);
  expect(context!.failure).toBeUndefined();
});

test('after a slice change grid time stays one slice ahead of scene time', async () => {
  // Each edit comes at a different leftover slice, the first at none; a lead kept from the old slice would show as
  // grid time running ahead of (smaller slice) or behind (larger slice) scene time from then on.
  const pond = grid({ size: 64, timeStep: 0.99 }),
    wave = await adapter(pond.grid, 0);
  let sceneTime = 0;
  for (const timeStep of [0.1, 0.99, 0.9, 0.2]) {
    const next = { ...pond, grid: { ...pond.grid, timeStep } };
    await wave.reserve(next);
    wave.update(next);
    for (let frame = 0; frame < 30; frame++) {
      const before = wave.time;
      sceneTime += 1 / 60;
      // While the lead is more than one new slice, the grid waits: no slices, and its time never runs back.
      expect(run(wave, 1 / 60)).toBeGreaterThanOrEqual(0);
      expect(wave.time).toBeGreaterThanOrEqual(before);
    }
    const lead = wave.time - sceneTime;
    expect(lead).toBeGreaterThan(0);
    // The step counter takes a slice within 0.05 of a whole one, so the lead may reach 1.05 slices.
    expect(lead).toBeLessThanOrEqual(wave.slice * 1.05);
  }
  expect(context!.failure).toBeUndefined();
});

const tone = (frequency: number, patch: Partial<EmitterProducer> = {}): EmitterProducer => ({
  kind: 'emitter',
  waveform: { kind: 'steady' },
  frequency,
  amplitude: [1, 0],
  phaseRate: 0,
  start: 0,
  detail: 16,
  ...patch,
});
const placed = (producer: EmitterProducer, x: number, y: number, id = 'antenna'): GridEmitter => ({
  id,
  producer,
  world: { x, y, size: 1, rotation: 0 },
});
async function emitting(
  definition: Partial<GridDefinition>,
  emitters: readonly GridEmitter[],
  sceneTime = 0,
) {
  context ??= await createWebGpuContext();
  const result = await createGridAdapter(context, grid(definition), sceneTime, undefined, emitters);
  created.push(result);
  return result;
}
/** ∫u over the whole state, Σ u·h²: with reflect edges and no loss the operator sums to 0, so only sources move it. */
async function integral(source: GPUBuffer, size: number): Promise<number> {
  return (await read(source)).reduce((sum, value) => sum + value, 0) / size ** 2;
}

test("an emitter's net drive is its signal at each slice's grid time over the footprint gain, through its switch-on and the fade-in after Restart", async () => {
  // 8 cells per wavelength on a 64 grid, off a node: ∫u's second difference over a slice is dt²·Re s(t_n)/ĝ, the
  // footprint summing to 1 within its 0.2% alias ripple.
  const size = 64,
    producer = tone(waveSpeed / (8 / size), { amplitude: [0.6, 0.8] }),
    emitter = placed(producer, 0.5 + 0.3 / size, 0.5 + 0.45 / size),
    wave = await emitting({ size, extent: { width: 1, height: 1 } }, [emitter]),
    gain = waveFootprintGain(wave.definition, 2 * Math.PI * producer.frequency),
    period = 1 / producer.frequency;
  /** ∫u's second differences slice by slice against `drive(t)` at each slice's grid time. */
  const follow = async (slices: number, drive: (t: number) => number) => {
    let [before, now] = [0, await integral(wave.inspect().current, size)],
      worst = 0,
      largest = 0;
    for (let k = 0; k < slices; k++) {
      const t = wave.time,
        expected = (wave.slice ** 2 * drive(t)) / gain;
      expect(run(wave, wave.slice)).toBe(1);
      const next = await integral(wave.inspect().current, size);
      worst = Math.max(worst, Math.abs(next - 2 * now + before - expected));
      largest = Math.max(largest, Math.abs(expected));
      [before, now] = [now, next];
    }
    return worst / largest;
  };
  // A fresh start ramps over 2.5 periods: 70 slices take it past the ramp.
  expect(await follow(70, (t) => emitterSignal(producer, t)[0])).toBeLessThan(5e-3);
  // Restart at scene time 10.3: the running carrier fades in from its next whole period, 10.5, keeping its phase.
  wave.restart(10.3);
  // The clear lands at the next advance.
  expect(run(wave, 0)).toBe(0);
  const fadeFrom = Math.ceil(10.3 / period) * period,
    ramp = steadyRampPeriods * period;
  expect(
    await follow(80, (t) => {
      const since = t - fadeFrom,
        fade = since <= 0 ? 0 : since >= ramp ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * since) / ramp);
      return fade * emitterSignal(producer, t)[0];
    }),
  ).toBeLessThan(5e-3);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a repeating pulse drives the grid with the same signal as the exact view at every repeat, and its net impulse stays zero', async () => {
  const size = 64,
    f = waveSpeed / (8 / size),
    window = 3 / f,
    producer = tone(f, {
      waveform: { kind: 'pulse', repeat: 2 * window },
      amplitude: [0.6, 0.8],
      start: 0.1,
    }),
    wave = await emitting({ size, extent: { width: 1, height: 1 } }, [
      placed(producer, 0.5 + 0.3 / size, 0.5 + 0.45 / size),
    ]),
    gain = waveFootprintGain(wave.definition, 2 * Math.PI * f);
  let [before, now] = [0, await integral(wave.inspect().current, size)],
    worst = 0,
    largest = 0,
    pulses = 0;
  for (let t = wave.time; t < producer.start + 5.2 * window; t = wave.time) {
    const expected = (wave.slice ** 2 * emitterSignal(producer, t - producer.start)[0]) / gain;
    pulses += Number(Math.abs(expected) > 0 && t > producer.start + 2 * window);
    expect(run(wave, wave.slice)).toBe(1);
    const next = await integral(wave.inspect().current, size);
    worst = Math.max(worst, Math.abs(next - 2 * now + before - expected));
    largest = Math.max(largest, Math.abs(expected));
    [before, now] = [now, next];
  }
  expect(pulses).toBeGreaterThan(10);
  expect(worst / largest).toBeLessThan(5e-3);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('every transient waveform drives with zero mean, so a closed lossless grid does not drift after it plays', async () => {
  const size = 64,
    f = waveSpeed / (8 / size);
  for (const producer of [
    tone(f, { waveform: { kind: 'pulse' } }),
    tone(f, { waveform: { kind: 'burst', cycles: 4 } }),
    tone(f, { waveform: { kind: 'chirp', endFrequency: 1.5 * f, duration: 2 } }),
  ]) {
    const wave = await emitting({ size, extent: { width: 1, height: 1 } }, [placed(producer, 0.52, 0.47)]),
      end = emitterTiming(producer).window + 0.2;
    // ∫v·dt peaks near A/ω while it plays and returns to 0 after a zero-mean signal.
    let peak = 0,
      velocity = 0;
    for (let t = wave.time; t < end; t += wave.slice) {
      velocity +=
        (wave.slice * emitterSignal(producer, t)[0]) / waveFootprintGain(wave.definition, 2 * Math.PI * f);
      peak = Math.max(peak, Math.abs(velocity));
    }
    run(wave, end);
    const drift =
      ((await integral(wave.inspect().current, size)) - (await integral(wave.inspect().previous, size))) /
      wave.slice;
    expect(Math.abs(drift)).toBeLessThan(2e-3 * peak);
    // Without a steady emitter the lock-in holds sqrt(mean square) at zero phase.
    const published = await read(output(wave)),
      count = size * size;
    for (const k of [0, 1000, 2080, count - 1]) {
      expect(published[2 * count + 2 * k]).toBeCloseTo(Math.sqrt(published[count + k]), 6);
      expect(published[2 * count + 2 * k + 1]).toBe(0);
    }
  }
  expect(context!.failure).toBeUndefined();
});

test('emitter edits, a drag and a removal cross-fade, so a closed lossless grid does not drift', async () => {
  const size = 64,
    f = waveSpeed / (8 / size),
    node = grid({ size, extent: { width: 1, height: 1 } });
  let emitters = [placed(tone(f, { amplitude: [0.6, 0.8] }), 0.52 + 0.3 / size, 0.47 + 0.45 / size)];
  context ??= await createWebGpuContext();
  const wave = await createGridAdapter(context, node, 0, undefined, emitters);
  created.push(wave);
  const edit = async (patch: Partial<EmitterProducer>) => {
    emitters = [{ ...emitters[0], producer: { ...emitters[0].producer, ...patch } }];
    await wave.reserve(node, emitters);
    wave.update(node, emitters);
  };
  // Past the switch-on, then edits spaced past both fades: each would leave up to |A|/ω abruptly. A change may
  // wait one ramp for a running fade, then cross-fades over another; f is the lowest carrier here.
  const settle = () => run(wave, 3 * steadyRampPeriods * (1 / f));
  settle();
  for (const patch of [
    { amplitude: [1, -0.4] },
    { frequency: 1.3 * f },
    { phaseRate: 3 },
    { start: -0.123 },
    { waveform: { kind: 'burst', cycles: 4 } },
    { waveform: { kind: 'steady' } },
  ] satisfies Partial<EmitterProducer>[]) {
    await edit(patch);
    settle();
  }
  // Nudges 0.2 s apart, inside one fade (1.25 s): cutting a version half faded in would leave half the impulse.
  for (const amplitude of [
    [0.9, -0.3],
    [0.8, -0.2],
    [0.7, -0.1],
  ] as const) {
    await edit({ amplitude });
    run(wave, 0.2);
  }
  settle();
  // Enabled, then disabled 0.15 s into its fade-in: fading it out from there would leave 3% of the impulse.
  await wave.reserve(node, []);
  wave.update(node, []);
  settle();
  await wave.reserve(node, emitters);
  wave.update(node, emitters);
  run(wave, 0.15);
  await wave.reserve(node, []);
  wave.update(node, []);
  settle();
  await wave.reserve(node, emitters);
  wave.update(node, emitters);
  settle();
  // A frequency drag at 60 frames a second, and a pose drag, which is no signal change.
  for (let frame = 0; frame < 30; frame++) {
    await edit({ frequency: (1.3 + 0.01 * frame) * f });
    emitters = [{ ...emitters[0], world: { ...emitters[0].world, x: 0.52 + frame / size / 10 } }];
    await wave.reserve(node, emitters);
    wave.update(node, emitters);
    run(wave, 1 / 60);
  }
  // A downward drag right after it: each promoted version ramps longer than the one it replaces.
  for (let frame = 0; frame < 30; frame++) {
    await edit({ frequency: (1.59 - 0.015 * frame) * f });
    run(wave, 1 / 60);
  }
  settle();
  await wave.reserve(node, []);
  wave.update(node, []);
  settle();
  // ∫v after the last fade-out is the net impulse; a full carrier swings ∫v by |A|/(ωĝ).
  const swing = 1 / (2 * Math.PI * f * waveFootprintGain(wave.definition, 2 * Math.PI * f)),
    drift =
      ((await integral(wave.inspect().current, size)) - (await integral(wave.inspect().previous, size))) /
      wave.slice;
  expect(Math.abs(drift)).toBeLessThan(2e-3 * swing);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('an emitter enabled within one ramp of its start fades in after its switch-on, so a closed lossless grid does not drift', async () => {
  const size = 64,
    f = waveSpeed / (8 / size),
    node = grid({ size, extent: { width: 1, height: 1 } }),
    emitters = [placed(tone(f, { amplitude: [0.6, 0.8] }), 0.52 + 0.3 / size, 0.47 + 0.45 / size)];
  context ??= await createWebGpuContext();
  const wave = await createGridAdapter(context, node, 0, undefined, []);
  created.push(wave);
  // Joining 0.2 s (0.16 of a ramp at f = 2 Hz) after the emitter's start would multiply two ramps, leaving ~3.6e-2 of
  // the abrupt impulse; the fade-in waits for the end of its own switch-on.
  run(wave, 0.2);
  await wave.reserve(node, emitters);
  wave.update(node, emitters);
  run(wave, 3 * steadyRampPeriods * (1 / f));
  await wave.reserve(node, []);
  wave.update(node, []);
  run(wave, 3 * steadyRampPeriods * (1 / f));
  const swing = 1 / (2 * Math.PI * f * waveFootprintGain(wave.definition, 2 * Math.PI * f)),
    drift =
      ((await integral(wave.inspect().current, size)) - (await integral(wave.inspect().previous, size))) /
      wave.slice;
  expect(Math.abs(drift)).toBeLessThan(2e-3 * swing);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('an emitter disabled during the silent wait before its fade-in never sounds', async () => {
  const size = 64,
    f = waveSpeed / (8 / size),
    node = grid({ size, extent: { width: 1, height: 1 } }),
    emitters = [placed(tone(f, { amplitude: [0.6, 0.8] }), 0.52 + 0.3 / size, 0.47 + 0.45 / size)];
  context ??= await createWebGpuContext();
  const wave = await createGridAdapter(context, node, 0, undefined, []);
  created.push(wave);
  // Enabled 0.2 s in, its fade-in waits until 2.5 periods (1.25 s); disabled at 0.4 s it has not sounded, so the
  // change must not wait for a ramp that has not begun.
  run(wave, 0.2);
  await wave.reserve(node, emitters);
  wave.update(node, emitters);
  run(wave, 0.2);
  await wave.reserve(node, []);
  wave.update(node, []);
  run(wave, 3 * steadyRampPeriods * (1 / f));
  const peak = Math.max(...(await read(wave.inspect().current)).map(Math.abs)),
    drift =
      ((await integral(wave.inspect().current, size)) - (await integral(wave.inspect().previous, size))) /
      wave.slice;
  expect(peak).toBe(0);
  expect(drift).toBe(0);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('a transient that started before Restart or before it joined stays silent; a later one plays', async () => {
  const size = 64,
    f = waveSpeed / (8 / size),
    burst = (start: number, id: string) =>
      placed(tone(f, { waveform: { kind: 'burst', cycles: 4 }, start }), 0.52, 0.47, id),
    node = grid({ size, extent: { width: 1, height: 1 } });
  context ??= await createWebGpuContext();
  const wave = await createGridAdapter(context, node, 0, undefined, [burst(0, 'early')]);
  created.push(wave);
  const loudest = async () => Math.max(...(await read(wave.inspect().current)).map(Math.abs));
  run(wave, 1);
  expect(await loudest()).toBeGreaterThan(0);
  // Mid-play: Restart, then a second burst joins after its own start.
  wave.restart(wave.time);
  run(wave, 0);
  const late = [burst(0, 'early'), burst(wave.time - 0.2, 'late')];
  await wave.reserve(node, late);
  wave.update(node, late);
  run(wave, 3);
  expect(await loudest()).toBe(0);
  const next = [burst(0, 'early'), burst(wave.time + 0.2, 'next')];
  await wave.reserve(node, next);
  wave.update(node, next);
  run(wave, 1);
  expect(await loudest()).toBeGreaterThan(0);
  expect(context!.failure).toBeUndefined();
}, 60_000);

test('the lock-in demodulates each held level at its own slice time and blends them by the leftover slice', async () => {
  // Unrelated random levels, so latest-only and the blend differ by the levels' own size.
  const size = 32,
    f = waveSpeed / (8 / size),
    wave = await emitting({ size, extent: { width: 1, height: 1 } }, [placed(tone(f), 0.5, 0.5)]),
    { current, previous, third } = wave.inspect(),
    count = wave.nodes[0] * wave.nodes[1],
    random = [current, previous, third].map(() =>
      Float32Array.from({ length: count }, () => Math.random() - 0.5),
    );
  [current, previous, third].forEach((target, k) => write(target, random[k]));
  const blend = 0.4,
    omega = Math.fround(2 * Math.PI * f),
    clock = wrapWaveTime(wave.time, omega);
  expect(run(wave, blend * wave.slice)).toBe(0);
  const amplitudes = await read(output(wave)),
    [u, before, older] = random;
  /** wave_lock_in on the CPU: the phasor of (u, before) at `t`. */
  const lockIn = (now: number, prior: number, t: number) => {
    const w = omega * wave.slice,
      [re, im] = [now, (now * (1 - Math.cos(w)) - (now - prior)) / -Math.sin(w)],
      [c, s] = [Math.cos(omega * t), Math.sin(omega * t)];
    return [re * c - im * s, re * s + im * c];
  };
  let worst = 0,
    apart = 0;
  for (let k = 0; k < count; k++) {
    const latest = lockIn(u[k], before[k], clock),
      held = lockIn(before[k], older[k], clock - wave.slice);
    for (const part of [0, 1]) {
      const expected = held[part] + blend * (latest[part] - held[part]),
        got = amplitudes[2 * count + 2 * k + part];
      worst = Math.max(worst, Math.abs(got - expected));
      apart = Math.max(apart, Math.abs(got - latest[part]));
    }
  }
  expect(worst).toBeLessThan(1e-3);
  expect(apart).toBeGreaterThan(0.1);
  expect(context!.failure).toBeUndefined();
});

/** An open 128 grid at the default time step with one steady emitter at 12 cells per wavelength, just off its centre. */
async function openRoom(sceneTime: number, patch: Partial<EmitterProducer> = {}, averaging = 2, cells = 12) {
  const size = 128,
    wavelength = cells / size,
    producer = tone(waveSpeed / wavelength, patch),
    at = [0.5 + 0.3 / size, 0.5 - 0.2 / size] as const,
    wave = await emitting(
      {
        size,
        extent: { width: 1, height: 1 },
        edges: 'open',
        params: { ...defaultGridDefinition('wave').params, averaging },
      },
      [placed(producer, ...at)],
      sceneTime,
    );
  const lattice = gridLattice(wave.definition, { x: 0.5, y: 0.5 }),
    [nx] = wave.nodes;
  /** Extent nodes with their state index, published index and distance from the emitter, within `range`. */
  const nodes = (range: readonly [number, number]) => {
    const found: { state: number; published: number; r: number }[] = [];
    for (let j = 0; j < lattice.ny; j++) {
      for (let i = 0; i < lattice.nx; i++) {
        const r = Math.hypot((lattice.i0 + i) / size - at[0], (lattice.j0 + j) / size - at[1]);
        if (r >= range[0] && r <= range[1]) {
          found.push({ state: (j + wave.band) * nx + i + wave.band, published: j * lattice.nx + i, r });
        }
      }
    }
    return found;
  };
  return {
    wave,
    producer,
    wavelength,
    size,
    nodes,
    count: lattice.nx * lattice.ny,
  };
}
/**
 * Grid against the exact view at one node, as a fraction of the exact field there: the band's reflection (about 2% in
 * amplitude at 45°, band-measurements.md), the phase lag at 12 cells per wavelength (under 0.13%, so 2π·0.0013 rad per
 * wavelength travelled; the 4-4 step has 0.02%) and 1% for near-field stencil, Hankel and f32 error.
 */
const oracleTolerance = (r: number, wavelength: number) =>
  0.02 + 0.01 + 2 * Math.PI * 0.0013 * (r / wavelength);

test('in open space a steady emitter matches the exact view at the default time step outside its footprint', async () => {
  const { wave, producer, wavelength, size, nodes } = await openRoom(0);
  // Past the ramp, two periods and the farthest compared node's travel time: 3 wavelengths.
  run(wave, emitterTiming(producer).window + (3 * wavelength) / waveSpeed + 0.5);
  const [now, before] = await Promise.all([read(wave.inspect().current), read(wave.inspect().previous)]);
  let worst = 0,
    dot = 0,
    norm = 0;
  for (const { state, r } of nodes([4 / size, 3 * wavelength])) {
    // Each level at its own grid time.
    for (const [level, t] of [
      [now, wave.time],
      [before, wave.time - wave.slice],
    ] as const) {
      const exact = emitterSteadyField(producer, r, t - producer.start),
        scale = Math.hypot(...exact);
      worst = Math.max(worst, Math.abs(level[state] - exact[0]) / scale / oracleTolerance(r, wavelength));
      dot += level[state] * exact[0];
      norm += exact[0] * exact[0];
    }
  }
  expect(worst).toBeLessThan(1);
  // The phase lag and the band's reflection average out of the best-fit amplitude, which a missing gain moves by 7%.
  expect(Math.abs(dot / norm - 1)).toBeLessThan(0.02);
  expect(context!.failure).toBeUndefined();
});

test('in open space the third pulse of a repeating emitter matches the exact view, which sums the pulses and skips their wake', async () => {
  // 24 cells per peak wavelength keeps the pulse's band (to 2.5 f) resolved. 6 s repeat, a 2.25 s pulse.
  const { wave, producer, size, nodes } = await openRoom(
    0,
    { waveform: { kind: 'pulse', repeat: 6 }, amplitude: [1, 0] },
    2,
    24,
  );
  run(wave, 13.5);
  const level = await read(wave.inspect().current),
    exact = nodes([4 / size, 0.45]).map(({ state, r }) => ({
      state,
      value: emitterField(producer, r, wave.time - producer.start)[0],
    })),
    peak = Math.max(...exact.map(({ value }) => Math.abs(value)));
  expect(peak).toBeGreaterThan(0);
  const worst = Math.max(...exact.map(({ state, value }) => Math.abs(level[state] - value)));
  expect(worst / peak).toBeLessThan(0.06);
  expect(context!.failure).toBeUndefined();
}, 120_000);

test('the lock-in amplitude is the exact phasor after a Restart fade-in, and the mean square shimmers under 2% at a 5-period window', async () => {
  // The emitter started at 0.37 s and the grid at 7.3 s, so it fades in mid-run; the lock-in demodulates on the
  // emitter's own clock, so its phasor is the static (i/4c0²)·H0(kr)·A.
  const period = 12 / 128 / waveSpeed,
    { wave, producer, wavelength, size, nodes, count } = await openRoom(7.3, { start: 0.37 }, 5 * period);
  run(wave, 3 * period + emitterTiming(producer).window + (3 * wavelength) / waveSpeed + 0.5);
  const lockIn = await read(output(wave));
  let worstPhase = 0,
    worstSize = 0;
  for (const { published, r } of nodes([4 / size, 3 * wavelength])) {
    const exact = emitterSteadyField(producer, r, 0),
      re = lockIn[2 * count + 2 * published],
      im = lockIn[2 * count + 2 * published + 1],
      tolerance = oracleTolerance(r, wavelength);
    const turn = Math.atan2(im * exact[0] - re * exact[1], re * exact[0] + im * exact[1]);
    worstPhase = Math.max(worstPhase, Math.abs(turn) / tolerance);
    worstSize = Math.max(worstSize, Math.abs(Math.hypot(re, im) / Math.hypot(...exact) - 1) / tolerance);
  }
  expect(worstPhase).toBeLessThan(1);
  expect(worstSize).toBeLessThan(1);
  // The mean square needs about five windows to settle; then over one period its shimmer is about 1/(2ωτ) = 1.6%.
  run(wave, 25 * period);
  const ring = nodes([wavelength, 2.5 * wavelength]),
    low = ring.map(() => Infinity),
    high = ring.map(() => -Infinity);
  for (let frame = 0; frame < 12; frame++) {
    run(wave, period / 12);
    const published = await read(output(wave));
    ring.forEach(({ published: k }, i) => {
      low[i] = Math.min(low[i], published[count + k]);
      high[i] = Math.max(high[i], published[count + k]);
    });
  }
  // Shimmer as half the peak-to-peak over the mean; the strength itself is |A|² of the exact field.
  const shimmer = Math.max(...ring.map((_, i) => (high[i] - low[i]) / (high[i] + low[i])));
  expect(shimmer).toBeLessThan(0.02);
  expect(shimmer).toBeGreaterThan(0.005);
  ring.forEach(({ r }, i) => {
    const strength = (high[i] + low[i]) / 2,
      exact = Math.hypot(...emitterSteadyField(producer, r, 0)) ** 2;
    expect(Math.abs(strength / exact - 1)).toBeLessThan(2 * oracleTolerance(r, wavelength) + 0.02);
  });
  expect(context!.failure).toBeUndefined();
});

test('a session drives a grid from its bound coherent group and publishes the strength through grid-sample', async () => {
  const wavelength = 12 / 128,
    producer = tone(waveSpeed / wavelength),
    antennas: FieldGroupDefinition = {
      ...group('antennas', [
        {
          ...scalarObjectDefaults('router'),
          frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
          motion: { mode: 'still' },
          kind: 'complex-field',
          producer,
        },
      ]),
      aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
    },
    pond = grid({
      size: 128,
      edges: 'open',
      params: { ...defaultGridDefinition('wave').params, averaging: 1 },
      inputs: { emitters: { object: 'antennas', mapping: {} } },
    }),
    { source } = scene(pond),
    look = createLook('color-field');
  const living = source.root.children[1] as FieldGroupDefinition,
    withAntennas: FieldDocument = {
      ...source,
      root: {
        ...source.root,
        children: [source.root.children[0], { ...living, children: [...living.children, antennas] }],
      },
    };
  const strength = defaultMainWorkspace(null, look, viewQuantities({ object: 'pond', output: 'density' }));
  const { session, samples, track } = await openSession(withAntennas, strength);
  const point = [0.5 + 1.5 * wavelength, 0.5] as const;
  for (let t = 0; t < 6; t += 0.5) {
    await track(session.advance(0.5));
  }
  const [{ components }] = await samples([point]),
    exact = Math.hypot(...emitterSteadyField(producer, 1.5 * wavelength, 0)) ** 2;
  // The mean square of 2u² is |A|² of the exact field; six 1 s windows have not quite settled it.
  expect(Math.abs(components[0] / exact - 1)).toBeLessThan(0.1);
  // Disabling the group stops the drive: after Restart the grid stays at rest.
  await track(session.edit([{ kind: 'set-enabled', targets: ['antennas'], enabled: false }], strength));
  await track(session.gridInput('pond', { restart: true }));
  await track(session.advance(0.5));
  expect((await samples([point]))[0].components[0]).toBe(0);
  expect(context?.failure).toBeUndefined();
}, 60_000);

test('a phase view of a grid with no steady emitter says so and draws no phase, and a steady emitter brings it back', async () => {
  const router = (id: string, producer: EmitterProducer, enabled: boolean) => ({
      ...scalarObjectDefaults(id),
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' as const },
      kind: 'complex-field' as const,
      enabled,
      producer,
    }),
    wavelength = 12 / 128;
  const antennas: FieldGroupDefinition = {
      ...group('antennas', [
        router('drop', tone(waveSpeed / wavelength, { waveform: { kind: 'pulse' } }), true),
        router('hum', tone(waveSpeed / wavelength), false),
      ]),
      aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
    },
    pond = grid({ size: 128, edges: 'open', inputs: { emitters: { object: 'antennas', mapping: {} } } }),
    { source } = scene(pond),
    living = source.root.children[1] as FieldGroupDefinition,
    document: FieldDocument = {
      ...source,
      root: {
        ...source.root,
        children: [source.root.children[0], { ...living, children: [...living.children, antennas] }],
      },
    },
    amplitudeRef: FieldRef = { object: 'pond', output: 'amplitude' },
    phaseRef: FieldRef = { ...amplitudeRef, derive: [{ op: 'phase' }] },
    densityRef: FieldRef = { ...amplitudeRef, derive: [{ op: 'density' }] },
    look: Look = {
      ...createLook('color-field'),
      layers: [
        { kind: 'field', quantity: phaseRef, draw: 'cyclic' },
        { kind: 'contours', quantity: densityRef, at: 1e30, threshold: {} },
      ],
    },
    phase = defaultMainWorkspace(null, look, viewQuantities({ object: 'pond', output: 'amplitude' }));
  const recordingEvents: FieldSessionEvent[] = [],
    recordingWorkspace: MainWorkspace = {
      ...phase,
      probes: { point: { view: 0, position: [0.5, 0.5] }, line: null, recording: true },
    },
    { session, canvas, observe, samples, track } = await openSession(document, recordingWorkspace, (event) =>
      recordingEvents.push(event),
    );
  const phaseless = (commit: FieldSessionCommit) =>
    commit.outputs.find((item) => item.descriptor.ref.object === 'pond')!.phaseless;
  // One uniform colour over the whole canvas means no phase is drawn.
  const blank = async (target = session, targetCanvas = canvas) => {
    expect((await target.draw())?.drawErrors).toEqual([]);
    // The frame reaches the page canvas later than the draw resolves: take it once two reads agree.
    let latest = await canvasPixels(targetCanvas);
    await expect
      .poll(async () => {
        const before = latest;
        latest = await canvasPixels(targetCanvas);
        return before.every((value, k) => value === latest[k]);
      })
      .toBe(true);
    return latest.every((value, k) => Math.abs(value - latest[k % 4]) <= 3);
  };
  const pulses = await track(session.advance(0.25));
  expect(phaseless(pulses)).toBe(true);
  expect(pulses.outputs.find((item) => item.phaseless)!.note).toContain('No steady emitter to lock onto');
  expect(await blank()).toBe(true);
  const capturedPhase = await observe(phaseRef),
    capturedDensity = await observe(densityRef),
    capturedAmplitude = (await samples([[0.5, 0.5]], amplitudeRef))[0]!;
  expect(capturedPhase.nativeValid).toBe(false);
  expect(capturedPhase.flags & FIELD_GPU_SAMPLE_ABI.nativeValid).toBe(0);
  expect(capturedDensity.nativeValid).toBe(true);
  expect(capturedAmplitude.kind).toBe(FIELD_GPU_SAMPLE_ABI.complexKind);
  expect(capturedAmplitude.nativeValid).toBe(true);
  expect(capturedAmplitude.flags & FIELD_GPU_SAMPLE_ABI.nativeValid).toBe(FIELD_GPU_SAMPLE_ABI.nativeValid);
  expect(Number.isFinite(capturedAmplitude.components[0])).toBe(true);
  expect(capturedAmplitude.components[0]).toBeGreaterThan(0);
  await track(session.advance(0.25));
  const beforeEmitterBatches = recordingEvents.filter(
      (event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch',
    ),
    beforeEmitter = beforeEmitterBatches.flatMap((event) => event.observations);
  expect(beforeEmitter.length).toBeGreaterThan(0);
  expect(
    beforeEmitterBatches.every((event) => fieldRefKey(event.stream.output) === fieldRefKey(phaseRef)),
  ).toBe(true);
  const recordingStreamId = beforeEmitterBatches[0]!.stream.streamId;
  expect(beforeEmitterBatches.every((event) => event.stream.streamId === recordingStreamId)).toBe(true);
  expect(beforeEmitter.every((entry) => entry.value === null)).toBe(true);
  // A steady emitter brings the phase back.
  await track(session.edit([{ kind: 'set-enabled', targets: ['hum'], enabled: true }], recordingWorkspace));
  for (let t = 0; t < 2; t += 0.5) {
    await track(session.advance(0.5));
  }
  expect(phaseless(await track(session.advance(0.25)))).toBeUndefined();
  expect((await observe(phaseRef)).nativeValid).toBe(true);
  await track(session.advance(0.25));
  const withEmitterBatches = recordingEvents.filter(
      (event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch',
    ),
    withEmitter = withEmitterBatches.flatMap((event) => event.observations);
  expect(withEmitterBatches.every((event) => event.stream.streamId === recordingStreamId)).toBe(true);
  expect(withEmitter.some((entry) => entry.value !== null)).toBe(true);
  for (const entry of withEmitter) {
    if (entry.value !== null) {
      expect(entry.value).toBeGreaterThanOrEqual(-Math.PI);
      expect(entry.value).toBeLessThanOrEqual(Math.PI);
    }
  }
  expect(await blank()).toBe(false);
  // Removing it again keeps the view and its reason.
  const quiet = await track(
    session.edit([{ kind: 'set-enabled', targets: ['hum'], enabled: false }], recordingWorkspace),
  );
  expect(phaseless(quiet)).toBe(true);
  expect((await observe(phaseRef)).nativeValid).toBe(false);
  expect(await blank()).toBe(true);
  await track(session.advance(0.25));
  await session.setWorkspace({
    ...recordingWorkspace,
    probes: { ...recordingWorkspace.probes, recording: false },
  });
  await expect
    .poll(
      () =>
        recordingEvents
          .filter((event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch')
          .flatMap((event) => event.observations)
          .at(-1)?.value,
    )
    .toBeNull();
  expect(
    recordingEvents
      .filter((event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch')
      .every((event) => event.stream.streamId === recordingStreamId),
  ).toBe(true);

  // The same phaseless complex output still has drawable density; only phase-reading layers should disappear.
  const densityLook: Look = {
      ...createLook('color-field'),
      layers: [{ kind: 'field', quantity: { from: 'view', derive: [{ op: 'density' }] }, draw: 'palette' }],
    },
    densityWorkspace = defaultMainWorkspace(
      null,
      densityLook,
      viewQuantities({ object: 'pond', output: 'amplitude' }),
    ),
    {
      session: densitySession,
      canvas: densityCanvas,
      track: trackDensity,
    } = await openSession(document, densityWorkspace);
  await trackDensity(densitySession.advance(0.25));
  expect(await blank(densitySession, densityCanvas)).toBe(false);

  const signedLook: Look = {
      ...createLook('color-field'),
      layers: [
        {
          kind: 'field',
          quantity: { from: 'view', derive: [{ op: 'signed-amplitude', referencePhase: 0 }] },
          draw: 'threshold-fill',
        },
      ],
    },
    signedWorkspace = defaultMainWorkspace(
      null,
      signedLook,
      viewQuantities({ object: 'pond', output: 'amplitude' }),
    ),
    {
      session: signedSession,
      canvas: signedCanvas,
      track: trackSigned,
    } = await openSession(document, signedWorkspace);
  await trackSigned(signedSession.advance(0.25));
  expect(await blank(signedSession, signedCanvas)).toBe(true);
  expect(context?.failure).toBeUndefined();
}, 60_000);

test('a grid drives 80 emitters, created with them or growing to them, and every one sounds', async () => {
  const size = 128,
    f = waveSpeed / (8 / 64),
    node = grid({ size, extent: { width: 1, height: 1 } }),
    emitters = Array.from({ length: 80 }, (_, k) =>
      placed(tone(f), ((k % 10) + 0.5) / 10, (Math.floor(k / 10) + 0.5) / 8, `antenna-${k}`),
    );
  context ??= await createWebGpuContext();
  const grown = await createGridAdapter(context, node, 0, undefined, emitters.slice(0, 1));
  created.push(grown);
  await grown.reserve(node, emitters);
  grown.update(node, emitters);
  const direct = await emitting({ size, extent: { width: 1, height: 1 } }, emitters);
  for (const wave of [grown, direct]) {
    // A joining steady emitter waits out its own switch-on (1.25 s at 2 Hz) before it fades in.
    run(wave, 3);
    const [nx] = wave.nodes,
      field = await read(wave.inspect().current);
    for (const { world } of emitters) {
      const cell = Math.round(world.y * size + wave.band) * nx + Math.round(world.x * size + wave.band);
      expect(Math.abs(field[cell])).toBeGreaterThan(0);
    }
  }
  expect(context!.failure).toBeUndefined();
}, 60_000);

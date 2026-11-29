import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import type { GridFieldObject } from '../../model/field-document';
import { createFieldScene } from '../../model/field-scenes';
import { FieldSession } from '../../runtime/field-session';
import { createFft } from '../../runtime/gpu-fft';
import { createGridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { browserScreenshotPath } from './browser-artifact-path';

const id = 'grid-oil-and-water';
const gridId = `${id}-grid`;
const authoredGrid = () =>
  createFieldScene(id).document.root.children.find((node): node is GridFieldObject => node.kind === 'grid')!;

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups
    .splice(0)
    .toReversed()
    .forEach((cleanup) => cleanup());
});

const mean = (values: ArrayLike<number>) =>
  Array.from(values).reduce((sum, value) => sum + value, 0) / values.length;
const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

function seed17(count: number) {
  let seed = 17;
  const noise = Array.from({ length: count }, () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return 0.15 * ((2 * (seed >>> 0)) / 2 ** 32 - 1);
  });
  const centre = mean(noise);
  return Float32Array.from(noise, (value) => 0.12 + value - centre);
}

function spectralLength(values: Float32Array, width: number, height: number) {
  let sum = 0;
  let weighted = 0;
  for (let at = 1; at < width * height; at++) {
    const x = at % width,
      y = Math.floor(at / width),
      k = 2 * Math.PI * Math.hypot(Math.min(x, width - x) / width, Math.min(y, height - y) / height),
      power = values[at * 2] ** 2 + values[at * 2 + 1] ** 2;
    sum += power;
    weighted += k * power;
  }
  return (2 * Math.PI * sum) / weighted;
}

test('the periodic grid separates and coarsens while conserving its composition for 10,000 slices', async () => {
  const context = await createWebGpuContext(),
    device = context.device.gpu,
    grid = authoredGrid();
  cleanups.push(() => context.dispose());
  const adapter = await createGridAdapter(context, { ...grid, grid: { ...grid.grid, size: 128 } }, 0),
    [width, height] = adapter.nodes,
    count = width * height;
  const allocate = (size: number) => {
    const buffer = context.device.createBuffer({ size, usage: ['storage', 'copy_src', 'copy_dst'] });
    cleanups.push(() => buffer.destroy());
    return buffer;
  };
  cleanups.push(() => adapter.dispose());
  const output = allocate(count * 4),
    observations = allocate(count * 4),
    spectrum = allocate(count * 8),
    fft = createFft(device, { width, height });
  cleanups.push(() => fft.dispose());
  const readState = async () => {
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(adapter.inspect().current, 0, observations.gpu, 0, count * 4);
    device.queue.submit([encoder.finish()]);
    return new Float32Array(await observations.read(count * 4));
  };
  const advance = (slices: number) => adapter.advance(slices * adapter.slice, output.gpu, 0);
  expect([width, height]).toEqual([128, 64]);
  advance(0);
  const initial = seed17(count),
    initialMean = mean(initial);
  const { current, previous, third } = adapter.inspect();
  for (const level of [current, previous, third]) {
    device.queue.writeBuffer(level, 0, initial);
  }

  const times = [128, 192, 256, 384, 512, 640, 768, 896, 1000, 2500];
  const lengths: number[] = [];
  let slices = 0;
  let sampledDrift = 0;
  for (const time of times) {
    const target = time / adapter.definition.timeStep;
    while (slices < target) {
      const batch = Math.min(target - slices, 64);
      const advanced = advance(batch);
      expect(advanced).toBe(batch);
      slices += advanced;
      await device.queue.onSubmittedWorkDone();
    }
    const values = await readState();
    expect(values.every(Number.isFinite)).toBe(true);
    sampledDrift = Math.max(sampledDrift, Math.abs(mean(values) - initialMean));
    if (time === 128) {
      expect(values.some((value) => value >= 0.8)).toBe(true);
      expect(values.some((value) => value <= -0.8)).toBe(true);
    }
    if (time <= 1000) {
      const complex = new Float32Array(count * 2);
      values.forEach((value, at) => (complex[at * 2] = value));
      device.queue.writeBuffer(spectrum.gpu, 0, complex);
      const encoder = device.createCommandEncoder();
      fft.forward(encoder, spectrum.gpu);
      device.queue.submit([encoder.finish()]);
      lengths.push(spectralLength(new Float32Array(await spectrum.read(count * 8)), width, height));
    }
  }
  expect(slices).toBe(10_000);
  const xs = times.slice(0, lengths.length).map(Math.log),
    ys = lengths.map(Math.log),
    centreX = mean(xs),
    centreY = mean(ys),
    slope =
      xs.reduce((sum, x, i) => sum + (x - centreX) * (ys[i] - centreY), 0) /
      xs.reduce((sum, x) => sum + (x - centreX) ** 2, 0);
  expect(slope).toBeGreaterThanOrEqual(0.25);
  expect(slope).toBeLessThanOrEqual(0.4);

  const before = await readState();
  expect(sampledDrift).toBeLessThan(1e-5);
  console.log('CAHN_HILLIARD_CONSERVATION', {
    sampledDrift,
    endpointDrift: Math.abs(mean(before) - initialMean),
    slope,
  });
  adapter.poke([{ x: 0, y: 0.5, amplitude: 1 }], grid.frame);
  advance(0);
  const poked = await readState();
  expect(Math.abs(mean(poked) - mean(before))).toBeLessThan(1e-6);
  expect(poked.some((value, at) => Math.abs(value - before[at]) > 0.01)).toBe(true);
  expect(context.failure).toBeUndefined();
}, 90_000);

test('Oil and water separates at authored quality and keeps evolving after Refine', async () => {
  await page.viewport(1100, 700);
  const scene = createFieldScene(id);
  const canvas = window.document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  window.document.body.append(canvas);
  const session = new FieldSession(canvas, {});
  cleanups.push(
    () => canvas.remove(),
    () => session.dispose(),
  );
  await session.ready;
  let commit = await session.replace(scene.document, scene.workspace, false);
  const descriptor = () => commit.outputs.find((item) => item.descriptor.ref.object === gridId)!.descriptor;
  const points = Array.from(
    { length: 36 * 18 },
    (_, k) => [0.02 + (0.96 * (k % 36)) / 35, 0.27 + (0.46 * Math.floor(k / 36)) / 17] as const,
  );
  const observe = async () => {
    const { ref, lattice } = descriptor();
    const observation = await session.observe(
      {
        kind: 'samples',
        view: 0,
        output: ref,
        latticeId: lattice.id,
        points,
        policyRevision: 0,
        geometryRevision: 0,
      },
      commit.generation.document,
    );
    if (observation.kind !== 'samples') {
      throw Error('Missing composition samples');
    }
    return observation.samples.map(({ components }) => components[0]);
  };
  const mixed = await observe();
  expect(Math.max(...mixed.map(Math.abs))).toBeLessThan(0.4);
  const update: number[] = [],
    render: number[] = [];
  for (let frame = 0; frame < 60; frame++) {
    commit = await session.advance(1 / 60);
    const draw = await session.draw();
    update.push(commit.diagnostics.updateMs);
    if (draw) {
      render.push(draw.drawMs);
      expect(draw.drawErrors).toEqual([]);
    }
  }
  for (let t = 0; t < 6; t++) {
    commit = await session.advance(1);
  }
  const separated = await observe();
  expect(separated.filter((value) => value >= 0.8).length).toBeGreaterThan(points.length / 10);
  expect(separated.filter((value) => value <= -0.8).length).toBeGreaterThan(points.length / 10);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await page.screenshot({ element: canvas, path: browserScreenshotPath('oil-and-water.png') });
  const grid = authoredGrid().grid;
  const refined = await session.edit([
    {
      kind: 'replace-grid',
      target: gridId,
      grid: { ...grid, size: grid.size * 2, timeStep: 0.5 },
    },
  ]);
  if (refined.kind !== 'commit') {
    throw Error('Refine did not commit');
  }
  commit = refined;
  const stirAt = points.find((_, at) => separated[at] > 0.9)!;
  for (let click = 0; click < 8; click++) {
    commit = await session.gridInput(gridId, { pokes: [{ x: stirAt[0], y: stirAt[1], amplitude: 1 }] });
  }
  const paused = await observe();
  for (let t = 0; t < 3; t++) {
    commit = await session.advance(1);
  }
  const afterRefine = await observe();
  expect(afterRefine.every(Number.isFinite)).toBe(true);
  expect(Math.max(...afterRefine)).toBeGreaterThan(0.8);
  expect(Math.min(...afterRefine)).toBeLessThan(-0.8);
  expect(afterRefine.some((value, at) => Math.abs(value - paused[at]) > 0.15)).toBe(true);
  console.log('OIL_AND_WATER_FRAME_COST', {
    updateMs: median(update),
    drawMs: median(render),
    frames: render.length,
    pausedPeak: Math.max(...paused.map(Math.abs)),
    resumedPeak: Math.max(...afterRefine.map(Math.abs)),
  });
  expect(render.length).toBeGreaterThan(0);
}, 60_000);

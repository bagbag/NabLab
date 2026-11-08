import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { squareLattice } from '../../model/lattice';
import type { FieldGpuRootSpan } from '../../runtime/field-gpu-layout';
import {
  createFieldWebGpuQueries,
  type FieldGpuQueryInput,
  type FieldGpuScalarFrame,
  type FieldGpuScalarFrameConfig,
  type FieldWebGpuQueries,
} from '../../runtime/field-webgpu-queries';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

// The symptoms (fx-ziiy): Droplets looked the same whether drops touched or not, and Standing waves on Color
// heatmap jumped with no transition, because Auto and Fit field fitted each moment. Memory 0 is that fit.

const contexts: WebGpuContext[] = [],
  queries: FieldWebGpuQueries[] = [],
  buffers: Buffer[] = [];
afterEach(() => {
  for (const query of queries.splice(0)) {
    query.dispose();
  }
  for (const buffer of buffers.splice(0)) {
    buffer.destroy();
  }
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});

const side = 9;
type Times = Pick<FieldGpuScalarFrameConfig, 'attackSeconds' | 'holdSeconds' | 'memorySeconds'>;
const remembering: Times = { attackSeconds: 0, holdSeconds: 3, memorySeconds: 10 };
const perMoment: Times = { attackSeconds: 0, holdSeconds: 0, memorySeconds: 0 };

async function setup() {
  const context = await createWebGpuContext();
  contexts.push(context);
  const query = await createFieldWebGpuQueries(context);
  queries.push(query);
  /** A field spanning exactly [low, high], spread evenly over the lattice. */
  function field(low: number, high: number): FieldGpuQueryInput {
    const count = side * side,
      offset = 9,
      data = new ArrayBuffer((offset + count) * 16),
      view = new DataView(data);
    for (let i = 0; i < count; i++) {
      const at = (offset + i) * 16;
      view.setFloat32(at, low + ((high - low) * i) / (count - 1), true);
      view.setUint32(at + 8, 1, true);
      view.setUint32(at + 12, 1, true);
    }
    const buffer = context.device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] });
    buffers.push(buffer);
    buffer.write(data);
    const root: FieldGpuRootSpan = Object.freeze({
      buffer: buffer.gpu,
      sampleOffset: offset,
      lattice: squareLattice(side),
      kind: 1,
    });
    return { root, selection: { kind: 'scalar', output: 'value' } };
  }
  let tick = 0,
    frame: FieldGpuScalarFrame | undefined;
  const config = (times: Times, patch: Partial<FieldGpuScalarFrameConfig>): FieldGpuScalarFrameConfig => ({
    rule: 'relative',
    fraction: 0.5,
    autoRange: true,
    autoLevel: true,
    sceneSeconds: 0,
    ...times,
    threshold: 0.5,
    bounds: { min: -2, max: 3 },
    ...patch,
  });
  /** One scene step over `seconds`, without reading the result back. */
  async function advance(
    low: number,
    high: number,
    seconds: number,
    times: Times,
    patch: Partial<FieldGpuScalarFrameConfig> = {},
  ) {
    frame = await query.updateScalarFrame(
      field(low, high),
      config(times, { sceneSeconds: seconds, ...patch }),
      {
        channel: 'living/0/scalar',
        generation: { session: 1, document: 1, update: tick },
        time: tick++ / 60,
        output: { object: 'scalar', kind: 'scalar' as const, output: 'value' as const },
        latticeId: 1,
        policyRevision: 0,
      },
      frame,
    );
  }
  /** A step, then what Fit field colors and Follow threshold would use. */
  async function step(...args: Parameters<typeof advance>) {
    await advance(...args);
    const { effective } = await query.readCapture(await query.captureScalarFrame(frame!));
    return { fit: effective.fieldRange!, bounds: effective.bounds, threshold: effective.threshold };
  }
  return { step, advance };
}

test('an oscillating field keeps a steady remembered range; per moment it follows every half-cycle (Standing waves)', async () => {
  const swings = async (times: Times) => {
    const { step } = await setup(),
      highs: number[] = [];
    // Amplitude swings 0.5..1.5 with a 2 s period, sampled at 4 Hz for 6 s.
    for (let n = 0; n <= 24; n++) {
      const t = n / 4;
      highs.push((await step(0, 1 + 0.5 * Math.sin(Math.PI * t), n === 0 ? 0 : 0.25, times)).fit.max);
    }
    return highs.slice(4);
  };
  const remembered = await swings(remembering);
  expect(Math.max(...remembered) - Math.min(...remembered)).toBeLessThan(0.02);
  expect(remembered[0]).toBeCloseTo(1.5, 2);
  const followed = await swings(perMoment);
  expect(Math.max(...followed) - Math.min(...followed)).toBeGreaterThan(0.9);
});

test('after touching drops, apart drops are colored against the touching peak while it is held (Droplets)', async () => {
  const run = async (times: Times) => {
    const { step } = await setup();
    await step(0, 1, 0, times); // apart: each drop peaks at 1
    await step(0, 2, 0.1, times); // touching: the sum peaks at 2
    let apart = await step(0, 1, 0.1, times);
    for (let n = 0; n < 10; n++) {
      apart = await step(0, 1, 0.1, times); // apart again, one scene second later
    }
    return apart;
  };
  const remembered = await run(remembering);
  expect(remembered.fit.max).toBeCloseTo(2, 3);
  expect(remembered.bounds.max).toBeCloseTo(2.2, 3); // Follow threshold keeps its padding on the remembered range
  const perMomentRange = await run(perMoment);
  expect(perMomentRange.fit.max).toBeCloseTo(1, 3); // today: apart and touching drops fill the palette alike
  expect(perMomentRange.bounds.max).toBeCloseTo(1.1, 3);
});

test('a new higher peak widens the range within about Attack; with Attack 0 at once', async () => {
  const eased: Times = { attackSeconds: 0.5, holdSeconds: 3, memorySeconds: 10 };
  const { step } = await setup();
  await step(0, 1, 0, eased);
  let widened = await step(0, 2, 0.5, eased);
  // One attack time covers 1 - 1/e of the way from 1 to 2.
  expect(widened.fit.max).toBeCloseTo(1 + (1 - Math.exp(-1)), 2);
  for (let n = 0; n < 10; n++) {
    widened = await step(0, 2, 0.1, eased);
  }
  expect(widened.fit.max).toBeCloseTo(1 + (1 - Math.exp(-3)), 2);
  const instant = await setup();
  await instant.step(0, 1, 0, remembering);
  expect((await instant.step(0, 2, 0.01, remembering)).fit.max).toBe(2);
});

test('after Hold the range lets go over Memory', async () => {
  const { step, advance } = await setup();
  await step(0, 2, 0, remembering);
  let now = 0;
  const until = async (seconds: number) => {
    while (now < seconds - 1e-9) {
      await advance(0, 1, 0.5, remembering);
      now += 0.5;
    }
    return step(0, 1, 0, remembering);
  };
  expect((await until(2.5)).fit.max).toBeCloseTo(2, 3); // held
  // Past Hold, the gap to the current field closes with the Memory time constant: Memory seconds on, 1/e is left.
  expect((await until(13)).fit.max).toBeCloseTo(1 + Math.exp(-(13 - 3) / 10), 1);
  expect((await until(60)).fit.max).toBeLessThan(1.01);
});

test('without scene time nothing lets go: a pause or an edit between steps leaves the remembered range', async () => {
  const { step } = await setup();
  const before = await step(0, 2, 0, remembering);
  const paused = await step(0, 1, 0, remembering);
  expect(paused.fit).toEqual(before.fit);
  expect(paused.threshold).toBeCloseTo(before.threshold, 6);
  expect(paused.bounds).toEqual(before.bounds);
});

test('a snap re-fits to the field as it is now', async () => {
  const { step } = await setup();
  await step(0, 2, 0, remembering);
  expect((await step(0, 1, 0.1, remembering)).fit.max).toBeCloseTo(2, 3);
  const snapped = await step(0, 1, 0, remembering, { reset: true });
  expect(snapped.fit).toEqual({ min: 0, max: 1 });
  expect(snapped.threshold).toBeCloseTo(0.5, 6);
});

test('Memory 0 reproduces the moment-by-moment fit', async () => {
  const { step } = await setup();
  for (const [low, high] of [
    [0, 1],
    [-1, 3],
    [0.25, 0.5],
  ]) {
    const result = await step(low, high, 0.1, perMoment);
    expect(result.fit.min).toBeCloseTo(low, 6);
    expect(result.fit.max).toBeCloseTo(high, 6);
    expect(result.threshold).toBeCloseTo((low + high) / 2, 5);
    expect(result.bounds.min).toBeCloseTo(low - (high - low) * 0.1, 5);
    expect(result.bounds.max).toBeCloseTo(high + (high - low) * 0.1, 5);
  }
});

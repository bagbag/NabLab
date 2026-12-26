import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { blastScene } from '../../model/gas-blast-scene';
import { defaultGridDefinition, gasGamma } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { stemRows } from '../../runtime/mach-stem';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, air: GridAdapter;
afterEach(() => {
  air?.dispose();
  context?.dispose();
});

/** The pressures, row by row, `seconds` after the first charge, and after `pokes` set off behind it. */
async function pressures(
  grid: GridFieldObject,
  seconds: number,
  pokes: readonly (readonly [number, number])[] = [],
) {
  context = await createWebGpuContext();
  air = await createGridAdapter(context, grid, 0);
  const [nx, ny] = air.nodes,
    cells = nx * ny,
    outputs = context.device.createBuffer({ size: 24 * cells, usage: ['storage', 'copy_src'] });
  // The first charge goes off at the start of the frame that reaches 0.4 s, so a frame starts right there.
  air.advance(0.4, outputs.gpu, 0);
  for (const [x, y] of pokes) {
    air.poke([{ x, y, amplitude: 1 }], { x: 0.5, y: 0.5, size: 1, rotation: 0 });
    air.advance(0.1, outputs.gpu, 0);
  }
  for (let time = 0; time < seconds - 1e-9; time += seconds / 40) {
    air.advance(seconds / 40, outputs.gpu, 0);
  }
  const staging = context.device.createBuffer({ size: 4 * cells, usage: ['copy_dst', 'copy_src'] }),
    encoder = context.device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(outputs.gpu, 12 * cells, staging.gpu, 0, 4 * cells);
  context.device.gpu.queue.submit([encoder.finish()]);
  const values = new Float32Array(await staging.read(4 * cells));
  outputs.destroy();
  staging.destroy();
  return Array.from({ length: ny }, (_, row) => [...values.subarray(row * nx, (row + 1) * nx)]);
}

/** The scene's air and charge over bare ground, which is the grid's lower edge here. */
function open(): GridFieldObject {
  const { grid } = blastScene(),
    { size, extent } = grid.grid,
    height = Math.round((extent.height - 0.02) * size) / size;
  return {
    ...grid,
    grid: {
      ...grid.grid,
      edges: 'reflect',
      extent: { ...extent, height },
      params: { ...grid.grid.params, burstY: height / 2 - 0.2 },
      inputs: {},
    },
  };
}

test('the front and its echo from the ground join into one upright front that grows as it runs', async () => {
  const grid = open(),
    { size, params, extent } = grid.grid,
    start = Math.round((params.burstX + extent.width / 2 + 0.1) * size),
    heights: number[] = [];
  for (const seconds of [0.45, 0.8, 1.2]) {
    const rows = (await pressures(grid, seconds)).toReversed().slice(0, 0.3 * size),
      stem = stemRows(
        rows.map((row) => row.slice(start)),
        params.pressure,
        0.2 * size,
      );
    expect(air.halted).toBe(false);
    heights.push((stem?.rows ?? 0) / size);
    air.dispose();
    context.dispose();
  }
  expect(heights[0]).toBeLessThan(0.01);
  expect(heights[1]).toBeGreaterThan(0.02);
  expect(heights[2]).toBeGreaterThan(2 * heights[1]);
});

test('a strong charge drives its front out as the point explosion solution says', async () => {
  const base = defaultGridDefinition('gas-dynamics'),
    params = {
      ...base.params,
      pressure: 1e-3,
      burstPressure: 100,
      burstDensity: 1,
      burstRadius: 0.02,
    },
    size = 400,
    grid: GridFieldObject = {
      ...scalarObjectDefaults('air'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: { ...base, size, edges: 'open', params },
    },
    energy = (params.burstPressure * Math.PI * params.burstRadius ** 2) / (gasGamma - 1),
    seconds = 0.12,
    rows = await pressures(grid, seconds),
    row = rows[size / 2],
    front = row.findLastIndex((pressure) => pressure > 10 * params.pressure),
    // Sedov's radius in two dimensions, (E t^2 / (0.984 rho))^(1/4) at gamma 1.4.
    exact = ((energy * seconds ** 2) / 0.984) ** 0.25;
  expect((front - size / 2) / size / exact).toBeGreaterThan(0.95);
  expect((front - size / 2) / size / exact).toBeLessThan(1.05);
});

test('charges set off through each other, by the wall and in the hot gas do not halt the air', async () => {
  const { grid } = blastScene(),
    { params } = grid.grid;
  await pressures(
    { ...grid, grid: { ...grid.grid, inputs: {}, params: { ...params, burstRadius: 0.08 } } },
    2,
    [
      [0.5, 0.5],
      [0.52, 0.5],
      [0.6, 0.45],
      [0.5, 0.5],
      [0.9, 0.7],
      [0.88, 0.68],
    ],
  );
  expect(air.halted).toBe(false);
});

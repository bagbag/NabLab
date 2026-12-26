import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { createFieldScene } from '../../model/field-scenes';
import { blastScene, blastSceneId } from '../../model/gas-blast-scene';
import { defaultGridDefinition, gasGamma } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FieldSession } from '../../runtime/field-session';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { stemRows } from '../../runtime/mach-stem';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, air: GridAdapter, session: FieldSession | undefined;
afterEach(() => {
  session?.dispose();
  air?.dispose();
  context?.dispose();
});

/** The pressures, row by row, `seconds` after the first charge. */
async function pressures(grid: GridFieldObject, seconds: number) {
  context = await createWebGpuContext();
  air = await createGridAdapter(context, grid, 0);
  const [nx, ny] = air.nodes,
    cells = nx * ny,
    outputs = context.device.createBuffer({ size: 24 * cells, usage: ['storage', 'copy_src'] });
  // The first charge goes off at the start of the frame that reaches 0.4 s, so a frame starts right there.
  air.advance(0.4, outputs.gpu, 0);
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

test('ten quick clicks with the largest charge, in the air and in the corner of wall and ground, never stop the air', async () => {
  const { document, workspace } = createFieldScene(blastSceneId),
    object = `${blastSceneId}-grid`,
    halted: string[] = [];
  session = new FieldSession(window.document.createElement('canvas'), {
    onEvent: (event) => event.kind === 'grid-halted' && halted.push(event.id),
  });
  await session.ready;
  for (const [x, y] of [
    [0.5, 0.5],
    [0.86, 0.76],
  ]) {
    await session.replace(
      applyFieldEdits(document, [
        { kind: 'patch-grid-parameter', target: object, parameter: 'burstRadius', value: 0.08 },
      ]).document,
      workspace,
    );
    // From after the scene's own charge, about seven clicks a second, at the frames of a screen.
    for (let frame = 0; frame < 150; frame++) {
      if (frame >= 36 && frame < 126 && frame % 9 === 0) {
        await session.gridInput(object, { pokes: [{ x, y, amplitude: 1 }] });
      }
      await session.advance(1 / 60);
      // A stop is read back from the graphics chip between frames.
      await new Promise(requestAnimationFrame);
    }
    expect(halted).toEqual([]);
  }
});

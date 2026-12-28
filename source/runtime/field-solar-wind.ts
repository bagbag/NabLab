import windWgsl from '../fields/field-solar-wind.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import lightsWgsl from '../fields/northern-lights.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import type { SkinView } from '../looks';
import { ballRadius } from '../model/solar-wind';
import { groundWindow, windSpace } from '../model/solar-wind-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { SolarWindPicture } from './solar-wind-grid';
import type { WebGpuContext } from './webgpu-context';

/** The Earth in the wind to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldSolarWind = SolarWindPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** The field or the currents in place of all of it. */
    shown: SkinView | undefined;
  }>;

/** Built on first use. */
export async function createFieldSolarWind(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(
      `const EARTH = ${ballRadius};\n${lightsWgsl}\n${hashWgsl}\n${noiseWgsl}\n${sheetWgsl}\n${windWgsl}`,
    ),
    [sheet, streak] = await Promise.all([
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'sheet_vertex' },
        fragment: { module, entryPoint: 'sheet_fragment', targets: [{ format: composeSceneFormat }] },
      }),
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'mote_vertex' },
        fragment: {
          module,
          entryPoint: 'mote_fragment',
          targets: [
            {
              format: composeSceneFormat,
              blend: {
                color: { srcFactor: 'one', dstFactor: 'one' },
                alpha: { srcFactor: 'one', dstFactor: 'one' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-strip' },
      }),
    ]),
    // GPUBufferUsage as numbers: uniform and copy target.
    params = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 }),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  let bound: Readonly<{ knots: GPUBuffer; sheet: GPUBindGroup; streak: GPUBindGroup }> | undefined,
    streaks = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(wind: FieldSolarWind, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        { cells, column, row, nodes } = wind,
        first = viewWorldToCss(view, wind.origin),
        // The Earth's middle from the first node, whose rows run down.
        across = -windSpace.left * cells - 0.5,
        down = windSpace.side * cells - 0.5,
        unit = [scale * cells * column.x, scale * cells * column.y],
        ground = groundWindow(view.raster);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...unit,
          -scale * cells * row.x,
          -scale * cells * row.y,
          dense * first.x + scale * (across * column.x + down * row.x),
          dense * first.y + scale * (across * column.y + down * row.y),
          width,
          height,
          windSpace.left,
          -windSpace.side,
          1 / cells,
          1 / Math.hypot(...unit),
          ...nodes,
          wind.shown === 'field' ? 1 : wind.shown === 'currents' ? 2 : 0,
          wind.since,
          ...wind.moment,
          0,
          0,
          dense * (ground.x + ground.width / 2),
          dense * (ground.y + ground.height / 2),
          (dense * ground.width) / 2,
          (dense * ground.height) / 2,
        ]),
      );
      ({ streaks } = wind);
      if (bound?.knots !== wind.knots) {
        const { knots, light, fall, north, pace, motes } = wind;
        bound = {
          knots,
          sheet: gpu.createBindGroup({
            layout: sheet.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: params } },
              { binding: 1, resource: { buffer: knots } },
              { binding: 2, resource: light.createView() },
              { binding: 3, resource: sampler },
              { binding: 4, resource: { buffer: fall } },
              { binding: 5, resource: { buffer: north } },
              { binding: 6, resource: { buffer: pace } },
            ],
          }),
          streak: gpu.createBindGroup({
            layout: streak.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: params } },
              { binding: 7, resource: { buffer: motes } },
            ],
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.sheet);
      pass.setPipeline(sheet);
      pass.draw(3);
      if (streaks) {
        pass.setBindGroup(0, bound!.streak);
        pass.setPipeline(streak);
        pass.draw(4, streaks);
      }
    },
    dispose() {
      params.destroy();
    },
  };
}

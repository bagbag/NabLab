import stirlingWgsl from '../fields/field-stirling.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import { crankAt, gasCells, places, stirling } from '../model/stirling';
import { stirlingView } from '../model/stirling-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { StirlingPicture } from './stirling-grid';
import type { WebGpuContext } from './webgpu-context';

/** An engine to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldStirling = StirlingPicture &
  Readonly<{ origin: ViewPoint; column: ViewPoint; row: ViewPoint; nodes: readonly [number, number] }>;

/** Dots that show the air: each is as much of it as any other. */
const dots = 2200,
  real = (value: number) => value.toFixed(4),
  mm = (metres: number) => real(1000 * metres);
/** Metres from the displacer's far end to the pin at the end of its rod. */
const headAt =
  crankAt -
  Math.sqrt(stirling.displacerRod ** 2 - stirling.displacerThrow ** 2) -
  stirling.displacer -
  places(0, stirling.longestThrow).displacer;
/** The engine's sizes in millimetres, so that the drawn engine is the one that is worked out. */
export const stirlingShader = `
const BORE = ${mm(stirling.bore / 2)};
const GAP = ${mm(stirling.gap)};
const LONG = ${mm(stirling.displacer)};
const ENDS = ${real(stirling.ends)};
const THROW = ${mm(stirling.displacerThrow)};
const PIN = ${mm(stirling.pinToFace)};
const CRANK = ${mm(crankAt)};
const CRANK_HEAD = ${mm(headAt)};
const OPEN_END = ${mm(places(0, stirling.longestThrow).piston + 0.006)};
const CELLS = ${gasCells};
const DOTS = ${real(dots)};
${hashWgsl}
${noiseWgsl}
${stirlingWgsl}`;

/** Built on first use. What stands still is drawn once for a view and kept; what moves is drawn over it. */
export async function createFieldStirling(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(stirlingShader),
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    scene = gpu.createBindGroupLayout({
      entries: [{ binding: 0, visibility: 3, buffer: { type: 'uniform' } }],
    }),
    kept = gpu.createBindGroupLayout({ entries: [{ binding: 0, visibility: 2, texture: {} }] }),
    stillFormat = 'rgb10a2unorm' as const,
    pipeline = (name: string, target: GPUColorTargetState, dotted = false) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: name === 'engine' ? [scene, kept] : [scene] }),
        vertex: { module, entryPoint: dotted ? 'dot_vertex' : 'view_vertex' },
        fragment: { module, entryPoint: `${name}_fragment`, targets: [target] },
        primitive: { topology: dotted ? 'triangle-strip' : 'triangle-list' },
      }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    [still, engine, air] = await Promise.all([
      pipeline('still', { format: stillFormat }),
      pipeline('engine', { format: composeSceneFormat }),
      pipeline('dot', { format: composeSceneFormat, blend: { color: over, alpha: over } }, true),
    ]),
    params = gpu.createBuffer({ size: 96 + 16 * gasCells, usage: 0x40 | 0x08 }),
    group = gpu.createBindGroup({ layout: scene, entries: [{ binding: 0, resource: { buffer: params } }] });
  shared.assertAlive();
  let picture: Readonly<{ texture: GPUTexture; group: GPUBindGroup }> | undefined,
    /** What the still picture was drawn for. */
    drawn = '';
  return {
    /** Writes what `draw` reads, and draws the still picture where the view has changed. */
    prepare(encoder: GPUCommandEncoder, engineNow: FieldStirling, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = (dense * view.pixelsPerWorld) / stirlingView.cell,
        { column, row, gas, mass, reading } = engineNow,
        [midX, midY] = engineNow.nodes.map((n) => (n - 1) / 2),
        middle = viewWorldToCss(view, {
          x: engineNow.origin.x + midX * column.x + midY * row.x,
          y: engineNow.origin.y + midX * column.y + midY * row.y,
        }),
        across = [scale * column.x, scale * column.y],
        down = [scale * row.x, scale * row.y],
        window = [
          ...across,
          ...down,
          // Where the inside of the hot end lies on the cylinder's axis.
          dense * middle.x - stirlingView.x * across[0] - stirlingView.y * down[0],
          dense * middle.y - stirlingView.x * across[1] - stirlingView.y * down[1],
          width,
          height,
        ],
        at = places(engineNow.angle, engineNow.swing),
        all = mass.reduce((sum, m) => sum + m, 0);
      let before = 0;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...window,
          1 / Math.hypot(...across),
          engineNow.angle % (2 * Math.PI),
          1000 * engineNow.swing,
          engineNow.time % 3600,
          engineNow.under,
          engineNow.brake / 0.15,
          Number(engineNow.mesh),
          engineNow.frost,
          reading.hot,
          reading.cold,
          1000 * at.displacer,
          1000 * at.piston,
          0,
          0,
          0,
          0,
          ...Array.from(gas, (kelvin, i) => {
            const from = before;
            before += mass[i] / all;
            return [kelvin, from, before, 0];
          }).flat(),
        ]),
      );
      if (picture?.texture.width !== width || picture.texture.height !== height) {
        const old = picture;
        shared.deferCleanup(() => old?.texture.destroy());
        const texture = gpu.createTexture({ size: [width, height], format: stillFormat, usage: 0x10 | 0x04 });
        picture = {
          texture,
          group: gpu.createBindGroup({
            layout: kept,
            entries: [{ binding: 0, resource: texture.createView() }],
          }),
        };
        drawn = '';
      }
      if (drawn !== window.join()) {
        drawn = window.join();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: picture.texture.createView(), loadOp: 'clear', storeOp: 'store' }],
        });
        pass.setBindGroup(0, group);
        pass.setPipeline(still);
        pass.draw(3);
        pass.end();
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group);
      pass.setBindGroup(1, picture!.group);
      pass.setPipeline(engine);
      pass.draw(3);
      pass.setPipeline(air);
      pass.draw(4, dots);
    },
    dispose() {
      params.destroy();
      picture?.texture.destroy();
    },
  };
}

import roomWgsl from '../fields/field-plastic-room.wgsl?raw';
import plasticWgsl from '../fields/field-plastic.wgsl?raw';
import segmentDistanceWgsl from '../fields/segment-distance.wgsl?raw';
import { plasticSheet, plasticView } from '../model/plastic';
import { hangingWeights } from '../model/plastic-load';
import { lightTable, whiteLight } from '../model/polarised-light';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { PlasticPicture } from './plastic-grid';
import type { WebGpuContext } from './webgpu-context';

/** A shape to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldPlastic = PlasticPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** Between crossed filters, where stress shows as colours. */
    filters: boolean;
    /** In its workshop, not alone. */
    room: boolean;
  }>;

const float = (value: number) => value.toFixed(4),
  { hanger, bench, high, waits } = hangingWeights,
  { x, y } = plasticSheet('hook').start,
  /** Shared with the shaders, and read by the tests that compile them. */
  constants = `
const SIZE = vec2u(${plasticView.nx}u, ${plasticView.ny}u);
const PI = 3.14159265;
const LIGHT_STEP = ${lightTable.step}.0;
const LIGHT_COUNT = ${lightTable.count}u;
const MILLIMETRE = ${float(plasticView.nx / plasticView.width)};
const STAND = ${float(bench)};
const WAITS = ${float(waits)};
const HIGH = ${float(high)};
const DISC = ${float(hanger.disc)};
const DISCS = ${float(hanger.discs)};
const FOOT = ${float(hanger.foot)};
const RING = ${float(hanger.ring)};
/** Where the ring lies on the hook. */
const HANGS = vec2f(${float(x * plasticView.nx)}, ${float(y * plasticView.nx)});
/** How far in the slanted edge of the plastic reaches. */
const EDGE = 15.0;
`;

/** Built on first use. */
export async function createFieldPlastic(shared: WebGpuContext) {
  const { gpu } = shared.device,
    { nx, ny } = plasticView,
    { gpu: module } = shared.device.createShader(constants + plasticWgsl + segmentDistanceWgsl + roomWgsl),
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4, 5, 6].map((binding) => ({
          binding,
          visibility: 3,
          buffer: { type: 'read-only-storage' as const },
        })),
        { binding: 7, visibility: 3, buffer: { type: 'uniform' } },
      ],
    }),
    keptLayout = gpu.createBindGroupLayout({
      entries: [{ binding: 0, visibility: 2, texture: { sampleType: 'unfilterable-float' } }],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (vertex: string, fragment: string, onRoom = true) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: onRoom ? [layout, keptLayout] : [layout] }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: over, alpha: over } }],
        },
        primitive: { topology: 'triangle-list' },
      }),
    [sheet, cell, room, still, piece, prop] = await Promise.all([
      pipeline('sheet', 'sheet', false),
      pipeline('cell', 'cell', false),
      pipeline('sheet', 'room', false),
      pipeline('sheet', 'kept'),
      pipeline('cell', 'piece'),
      pipeline('prop', 'prop'),
    ]),
    params = gpu.createBuffer({ size: 80, usage: 0x40 | 0x08 }),
    props = gpu.createBuffer({ size: 48, usage: 0x40 | 0x08 }),
    white = gpu.createBuffer({ size: 16 * lightTable.count, usage: 0x80 | 0x08 });
  gpu.queue.writeBuffer(white, 0, whiteLight());
  let bound: Readonly<{ shift: GPUBuffer; group: GPUBindGroup }> | undefined,
    /** The room, the view it was drawn for, and how the passes over it read it. */
    kept: Readonly<{ texture: GPUTexture; group: GPUBindGroup }> | undefined,
    keptFor = '',
    inRoom = false,
    count = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads, and draws the room anew where the view changed. */
    prepare(encoder: GPUCommandEncoder, plastic: FieldPlastic, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        { column, row, nodes } = plastic,
        // Nodes a cell, and the picture's middle in nodes.
        per = nodes[0] / nx,
        [midX, midY] = nodes.map((n) => (n - 1) / 2),
        first = viewWorldToCss(view, plastic.origin),
        across = [scale * per * column.x, scale * per * column.y],
        up = [-scale * per * row.x, -scale * per * row.y],
        middle = [
          dense * first.x + scale * (midX * column.x + midY * row.x),
          dense * first.y + scale * (midX * column.y + midY * row.y),
        ],
        { weights, piece: fell, time } = plastic,
        turn = fell?.turn ?? 0,
        frame = [
          ...across,
          ...up,
          middle[0] - (nx * across[0] + ny * up[0]) / 2,
          middle[1] - (nx * across[1] + ny * up[1]) / 2,
          width,
          height,
        ];
      ({ count, room: inRoom } = plastic);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...frame,
          plastic.delay,
          plastic.single ? 1 : 0,
          plastic.filters ? 1 : 0,
          1 / Math.hypot(...across),
          fell?.from.x ?? 0,
          fell?.from.y ?? 0,
          fell?.x ?? 0,
          fell?.y ?? 0,
          Math.cos(turn),
          Math.sin(turn),
          fell ? 1 : 0,
          inRoom ? 1 : 0,
        ]),
      );
      gpu.queue.writeBuffer(
        props,
        0,
        new Float32Array([
          weights?.x ?? 0,
          weights?.y ?? 0,
          Math.cos(weights?.turn ?? 0),
          Math.sin(weights?.turn ?? 0),
          weights?.count ?? 0,
          weights?.hangs ? 1 : 0,
          weights ? hangingWeights.most - weights.count : 0,
          weights ? 1 : 0,
          time,
          // Long ago is as good as never.
          Math.min(100, time - (weights?.blow.at ?? -100)),
          weights?.blow.hard ?? 0,
          plastic.shape,
        ]),
      );
      if (bound?.shift !== plastic.shift) {
        const { filled, shift, sums, stress, depths } = plastic;
        bound = {
          shift,
          group: gpu.createBindGroup({
            layout,
            entries: [params, filled, shift, sums, stress, depths, white, props].map((buffer, binding) => ({
              binding,
              resource: { buffer },
            })),
          }),
        };
      }
      const wanted = [...frame, plastic.filters, plastic.shape].join();
      if (!inRoom || wanted === keptFor) {
        return;
      }
      keptFor = wanted;
      if (kept?.texture.width !== width || kept.texture.height !== height) {
        const old = kept?.texture;
        shared.deferCleanup(() => old?.destroy());
        // GPUTextureUsage.RENDER_ATTACHMENT | TEXTURE_BINDING.
        const texture = gpu.createTexture({
          size: [width, height],
          format: composeSceneFormat,
          usage: 0x10 | 0x04,
        });
        kept = {
          texture,
          group: gpu.createBindGroup({
            layout: keptLayout,
            entries: [{ binding: 0, resource: texture.createView() }],
          }),
        };
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: kept.texture.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(room);
      pass.setBindGroup(0, bound.group);
      pass.draw(3);
      pass.end();
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      if (!inRoom) {
        pass.setPipeline(sheet);
        pass.draw(3);
        pass.setPipeline(cell);
        pass.draw(6, count);
        return;
      }
      pass.setBindGroup(1, kept!.group);
      pass.setPipeline(still);
      pass.draw(3);
      // The screw and the shades lie behind the plastic, the rest before it (`Prop` in field-plastic-room.wgsl).
      pass.setPipeline(prop);
      pass.draw(6, 2);
      pass.setPipeline(piece);
      pass.draw(6, count);
      pass.setPipeline(prop);
      pass.draw(6, 4, 0, 2);
    },
    dispose() {
      kept?.texture.destroy();
      params.destroy();
      props.destroy();
      white.destroy();
    },
  };
}

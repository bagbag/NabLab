import bridgeWgsl from '../fields/field-bridge.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import placedWgsl from '../fields/placed.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import type { SkinView } from '../looks';
import { beamKinds, bridgeGround, bridgeSite, truckLoads } from '../model/bridge';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import type { BridgePicture } from './bridge-grid';
import { dropFloats, mostDrops, riverColumns, riverReach } from './bridge-river';
import { pieceLoad, truckShape, type BridgeFrame } from './bridge-solver';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** A bridge to draw: its first node in the world and the steps to the next one along x and y. */
export type FieldBridge = BridgePicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** What it shows in place of its own colours. */
    shown: SkinView | undefined;
  }>;

const pieceFloats = 16,
  jointFloats = 4;
const constants = [
  `const GROUND = array<vec2f, ${bridgeGround.length}>(${bridgeGround.map(([x, y]) => `vec2f(${x.toFixed(2)}, ${y.toFixed(2)})`).join(', ')});`,
  `const GROUND_COUNT = ${bridgeGround.length};`,
  `const SPAN = ${bridgeSite.span}.0;`,
  `const WATER = ${bridgeSite.water}.0;`,
  `const BEAM_HALF = ${beamKinds.steel.half};`,
  `const ROAD_HALF = ${beamKinds.road.half};`,
  `const RIVER = vec2f(${riverReach.map((x) => x.toFixed(2)).join(', ')});`,
  `const RIVER_COLUMNS = ${riverColumns};`,
  `const WHEEL = ${truckShape.wheel};`,
].join('\n');

/** The pieces as curved strips: ends, directions there, load, bend at both ends, kind, place along the beam. */
function packPieces(frame: BridgeFrame, words: Float32Array) {
  const { x, y, from, to, beam, first, moment, bendLimit, bendStiff, rest } = frame;
  const way = (s: number): readonly [number, number] => {
    const dx = x[to[s]] - x[from[s]],
      dy = y[to[s]] - y[from[s]],
      length = Math.hypot(dx, dy) || 1;
    return [dx / length, dy / length];
  };
  const between = (a: readonly [number, number], b: readonly [number, number]) => {
    const size = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    return [(a[0] + b[0]) / size, (a[1] + b[1]) / size];
  };
  let along = 0;
  for (let s = 0; s < frame.pieces; s++) {
    const b = beam[s],
      starts = s === first[b],
      ends = s + 1 === first[b + 1],
      own = way(s),
      joinedBefore = !starts && bendStiff[s - 1] > 0,
      joinedAfter = bendStiff[s] > 0;
    along = starts ? 0 : along;
    words.set(
      [
        x[from[s]],
        y[from[s]],
        x[to[s]],
        y[to[s]],
        ...(joinedBefore ? between(way(s - 1), own) : own),
        ...(joinedAfter ? between(own, way(s + 1)) : own),
        pieceLoad(frame, s),
        joinedBefore ? moment[s - 1] / bendLimit[s - 1] : 0,
        joinedAfter ? moment[s] / bendLimit[s] : 0,
        frame.road[b],
        along,
        rest[s],
        rest[s] * (first[b + 1] - first[b]),
        // Which ends are torn off.
        Number(!starts && !joinedBefore) + 2 * Number(!ends && !joinedAfter),
      ],
      pieceFloats * s,
    );
    along += rest[s];
  }
}

/** The plates where beams meet: place, whether the rock holds it, and how many beams. */
function packJoints(frame: BridgeFrame, words: Float32Array) {
  let count = 0;
  const seen = new Set<number>();
  for (let b = 0; b + 1 < frame.first.length; b++) {
    for (const i of [frame.from[frame.first[b]], frame.to[frame.first[b + 1] - 1]]) {
      if (!seen.has(i)) {
        seen.add(i);
        words.set([frame.x[i], frame.y[i], frame.fixed[i], frame.ends[i]], jointFloats * count++);
      }
    }
  }
  return count;
}

/** Built on first use. */
export async function createFieldBridge(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(
      `${constants}\n${fringesWgsl}\n${hashWgsl}\n${noiseWgsl}\n${sheetWgsl}\n${placedWgsl}\n${bridgeWgsl}`,
    ).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3, 4].map((binding) => ({
          binding,
          visibility: binding === 4 ? 2 : 1,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    keptLayout = gpu.createBindGroupLayout({
      entries: [{ binding: 0, visibility: 2, texture: {} }],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (
      vertex: string,
      fragment = vertex,
      topology: GPUPrimitiveTopology = 'triangle-strip',
      layouts = [layout],
    ) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: layouts }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: over, alpha: over } }],
        },
        primitive: { topology },
      });
  const [sheet, land, water, back, beam, joint, truck, farJoint, deck, drop] = await Promise.all([
    pipeline('sheet', 'sheet', 'triangle-list', [layout, keptLayout]),
    gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'sheet_vertex' },
      fragment: { module, entryPoint: 'land_fragment', targets: [{ format: composeSceneFormat }] },
    }),
    pipeline('water'),
    pipeline('back', 'beam'),
    pipeline('beam'),
    pipeline('joint'),
    pipeline('truck'),
    pipeline('far_joint', 'joint'),
    pipeline('deck'),
    pipeline('drop'),
  ]);
  const params = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 }),
    drops = gpu.createBuffer({ size: 4 * dropFloats * mostDrops, usage: 0x80 | 0x08 }),
    surface = gpu.createBuffer({ size: 4 * riverColumns, usage: 0x80 | 0x08 });
  let bound:
      | Readonly<{
          pieces: GPUBuffer;
          joints: GPUBuffer;
          words: Float32Array<ArrayBuffer>;
          group: GPUBindGroup;
        }>
      | undefined,
    count = 0,
    jointCount = 0,
    dropCount = 0,
    // The land behind the bridge, the view it was drawn for and how the sheet reads it.
    kept: Readonly<{ texture: GPUTexture; group: GPUBindGroup }> | undefined,
    drawn = '';
  const free = (old: typeof bound) => {
    old?.pieces.destroy();
    old?.joints.destroy();
  };
  shared.assertAlive();
  return {
    /** Writes what `draw` reads, and draws the land anew where the view changed. */
    prepare(
      encoder: GPUCommandEncoder,
      { frame, truck: rolling, crossing, river, time, nodes, column, row, origin, shown }: FieldBridge,
      view: ViewTransform,
    ) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        site = bridgeSite.view,
        scale = dense * view.pixelsPerWorld,
        perMetre = nodes[0] / site.width,
        // Where the road's left end lies, in nodes.
        left = -0.5 - site.left * perMetre,
        level = nodes[1] - 0.5 + site.bottom * perMetre,
        start = viewWorldToCss(view, origin),
        values = new Float32Array([
          scale * perMetre * column.x,
          scale * perMetre * column.y,
          -scale * perMetre * row.x,
          -scale * perMetre * row.y,
          dense * start.x + scale * (left * column.x + level * row.x),
          dense * start.y + scale * (left * column.y + level * row.y),
          width,
          height,
          time,
          rolling.angle,
          rolling.rolled,
          truckLoads.findIndex((tonnes) => tonnes === crossing.tonnes),
          rolling.x,
          rolling.y,
          ...rolling.wheels.flatMap(({ x, y }) => [x, y]),
          Number(shown === 'forces'),
        ]);
      gpu.queue.writeBuffer(params, 0, values);
      const bytes = 4 * pieceFloats * Math.max(1, frame.pieces);
      if (bound?.pieces.size !== bytes) {
        const old = bound;
        shared.deferCleanup(() => free(old));
        const buffer = () => gpu.createBuffer({ size: bytes, usage: 0x80 | 0x08 }),
          pieces = buffer(),
          joints = buffer();
        bound = {
          pieces,
          joints,
          words: new Float32Array(bytes / 4),
          group: gpu.createBindGroup({
            layout,
            entries: [params, pieces, joints, drops, surface].map((item, binding) => ({
              binding,
              resource: { buffer: item },
            })),
          }),
        };
      }
      packPieces(frame, bound.words);
      gpu.queue.writeBuffer(bound.pieces, 0, bound.words);
      jointCount = packJoints(frame, bound.words);
      gpu.queue.writeBuffer(bound.joints, 0, bound.words, 0, jointFloats * jointCount);
      gpu.queue.writeBuffer(surface, 0, river.height);
      dropCount = river.count;
      gpu.queue.writeBuffer(drops, 0, river.drops, 0, dropFloats * dropCount);
      count = frame.pieces;
      // Of all that is written, the land reads the first eight: a metre right, a metre up, the road's end, the pixels.
      const at = values.subarray(0, 8).join();
      if (at === drawn) {
        return;
      }
      drawn = at;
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
      pass.setPipeline(land);
      pass.setBindGroup(0, bound.group);
      pass.draw(3);
      pass.end();
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setBindGroup(1, kept!.group);
      for (const [what, vertices, instances] of [
        [sheet, 3, 1],
        [back, 18, count],
        [farJoint, 4, jointCount],
        [deck, 18, count],
        [truck, 4, 1],
        [beam, 18, count],
        [joint, 4, jointCount],
        [water, 4, 1],
        [drop, 4, dropCount],
      ] as const) {
        if (instances) {
          pass.setPipeline(what);
          pass.draw(vertices, instances);
        }
      }
    },
    dispose() {
      [params, drops, surface, kept?.texture].forEach((item) => item?.destroy());
      free(bound);
    },
  };
}

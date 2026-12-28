import roomWgsl from '../fields/field-machine-room.wgsl?raw';
import cutawayWgsl from '../fields/machine-cutaway.wgsl?raw';
import setWgsl from '../fields/machine-room-set.wgsl?raw';
import type { SkinView } from '../looks';
import { bentCoil, cutaways, monoblock, type Cutaway } from '../model/machine-cutaway';
import { machineKinds, machineRoom } from '../model/two-machines';
import { machineRoomView } from '../model/two-machines-scene';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { loopOf, pieces } from './machine-loop';
import type { MachineRoomPicture } from './machine-room-grid';
import { ribbonsOf, roomConstants } from './room-air';
import type { WebGpuContext } from './webgpu-context';

/** A room to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldMachineRoom = MachineRoomPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** The air by its warmth or its movement in place of the furnished room. */
    shown: SkinView | undefined;
  }>;

const { sheet, shows, table, eye } = machineRoomView,
  { person, window } = machineRoom,
  number = (value: number) => value.toFixed(6),
  /** Pixels of the kept picture where the view is small and where it is large, and those of its first, coarse one. */
  widths = [3072, 6144] as const,
  coarse = [1024, 576] as const,
  /** The fine picture is worked out in so many parts, one a frame: the middle first. */
  tiles = [12, 6] as const,
  order = Array.from(
    { length: tiles[0] * tiles[1] },
    (_, k) => [k % tiles[0], Math.floor(k / tiles[0])] as const,
  ).sort((a, b) => away(a) - away(b)),
  words = 20,
  /** Slots of a machine before what its loop holds. */
  slots = 12,
  stride = slots + 2 * loopOf.places;
const both = (part: (own: Cutaway) => readonly number[]) => machineKinds.map((kind) => part(cutaways[kind])),
  middleOf = ([left, low, right, high]: readonly number[]) => [
    (left + right) / 2,
    (low + high) / 2,
    (right - left) / 2,
    (high - low) / 2,
  ],
  /** The wall unit's case in the cut, and its fan. */
  wallCase = [0.15, 2.555, 0.15, 0.215],
  wheel = [0.142, 2.498, 0.062],
  /** Sheets of machine-cutaway.wgsl, by their middles and half their sizes: the first lie behind the pipes, the last before the propane. */
  parts = [
    ...both(({ opening }) => middleOf(opening)),
    wallCase,
    ...both(({ separator }) => separator),
    ...both(({ compressor }) => compressor),
    ...both(({ turner }) => turner),
    ...both(({ valve }) => valve),
    monoblock.plates,
    [...monoblock.pump, monoblock.pump[2]],
    ...both(({ fan: [x, y, r] }) => [x, y, r, r]),
  ],
  /** How many lie behind the pipes, and which are the first of the fans. */
  behind = 3,
  before = parts.length - 2,
  arrayOf = (list: readonly (readonly number[])[]) => `array<vec${list[0].length}f, ${list.length}>`,
  vectors = (list: readonly (readonly number[])[]) => {
    const size = list[0].length;
    return `${arrayOf(list)}(${list.map((one) => `vec${size}f(${one.map(number).join(', ')})`).join(', ')})`;
  },
  /** Every piece of pipe as the shader reads it. */
  tubes = (() => {
    const water = [monoblock.supply, monoblock.back].flatMap((points, k) => {
      let run = 0;
      return points.slice(1).map(([x, y], n) => {
        const [fromX, fromY] = points[n],
          from = run;
        run += Math.hypot(x - fromX, y - fromY);
        // Both run from the first place to the last: out of the plates, and back into them.
        return [fromX, fromY, x, y, 0.0165, from, run, 0, 0, k + 1, 0, 0];
      });
    });
    return [
      ...water,
      ...machineKinds.flatMap((kind, m) => pieces(kind).map((piece) => [...piece, 0, m, 0, 0, 0])),
    ];
  })();
/** The shaders of the room in a season. */
export const machineRoomWgsl = (summer: boolean) =>
  [
    roomConstants,
    `const SUMMER = ${summer};`,
    `const PERSON = ${number(person.at)};`,
    `const SILL = ${number(window[0])};`,
    `const HEAD = ${number(window[1])};`,
    `const TABLE_AT = vec3f(${table.map(number).join(', ')});`,
    `const EYE = vec3f(${eye.map(number).join(', ')});`,
    `const SHEET = vec4f(${sheet.map(number).join(', ')});`,
    `const STRIDE = ${stride}u;`,
    `const PLACES = ${loopOf.places / 2 - 1}u;`,
    `const PARCELS = ${loopOf.parcels}u;`,
    `const CASE_AT = vec4f(${wallCase.map(number).join(', ')});`,
    `const WHEEL = vec3f(${wheel.map(number).join(', ')});`,
    `var<private> PARTS: ${arrayOf(parts)} = ${vectors(parts)};`,
    `var<private> SPLIT: array<f32, 2> = array<f32, 2>(${both(({ partition }) => [partition]).join(', ')});`,
    `var<private> COILS: array<vec4f, 2> = ${vectors(both(({ coil }) => middleOf(coil)))};`,
    `var<private> BENT: ${arrayOf(bentCoil)} = ${vectors(bentCoil)};`,
    setWgsl,
    roomWgsl,
    cutawayWgsl,
  ].join('\n');
function away([x, y]: readonly [number, number]) {
  return Math.hypot(x + 0.5 - tiles[0] / 2, 1.2 * (y + 0.5 - tiles[1] / 2));
}

/** Built on first use. All that stands still is worked out once and kept; what moves is drawn over it in every frame. */
export async function createFieldMachineRoom(shared: WebGpuContext) {
  const { gpu } = shared.device,
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 2, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: 2, texture: {} },
        { binding: 3, visibility: 2, sampler: {} },
        { binding: 4, visibility: 1, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 6, visibility: 3, buffer: { type: 'read-only-storage' } },
        { binding: 7, visibility: 1, buffer: { type: 'read-only-storage' } },
      ],
    }),
    pipelineLayout = gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    [winter, summer] = [false, true].map((warm) => shared.device.createShader(machineRoomWgsl(warm)).gpu),
    full = (module: GPUShaderModule, entryPoint: string, format: GPUTextureFormat) =>
      gpu.createRenderPipelineAsync({
        layout: pipelineLayout,
        vertex: { module, entryPoint: 'room_vertex' },
        fragment: { module, entryPoint, targets: [{ format }] },
      }),
    /** What is laid over the picture, as strips of two triangles or more. */
    layer = (name: string) =>
      gpu.createRenderPipelineAsync({
        layout: pipelineLayout,
        vertex: { module: winter, entryPoint: `${name}_vertex` },
        fragment: {
          module: winter,
          entryPoint: `${name}_fragment`,
          targets: [
            {
              format: composeSceneFormat,
              blend: {
                color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
                alpha: { srcFactor: 'zero', dstFactor: 'one' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-strip' },
      }),
    [copies, ribbons, sheets, dims, pipes, parcels, ...seasons] = await Promise.all([
      full(winter, 'copy_fragment', 'rgba8unorm'),
      ...['ribbon', 'part', 'dim', 'tube', 'speck'].map(layer),
      ...[winter, summer].flatMap((module) => [
        full(module, 'set_fragment', 'rgba8unorm'),
        full(module, 'room_fragment', composeSceneFormat),
      ]),
    ]),
    sampler = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    texture = (size: readonly [number, number]) =>
      gpu.createTexture({ size: [...size], format: 'rgba8unorm', usage: 0x10 | 0x04 }),
    uniform = () => gpu.createBuffer({ size: 4 * words, usage: 0x40 | 0x08 }),
    params = uniform(),
    rasters = [uniform(), uniform()] as const,
    list = (size: number) => gpu.createBuffer({ size: 4 * size, usage: 0x80 | 0x08 }),
    ways = list(tubes.flat().length),
    tells = list(2 * stride),
    specks = list(2 * 8 * loopOf.parcels),
    blank = texture([1, 1]),
    first = texture(coarse),
    raster = (buffer: GPUBuffer, [width, height]: readonly [number, number]) => {
      const data = new Float32Array(words);
      data.set([width, height], 4);
      gpu.queue.writeBuffer(buffer, 0, data);
    };
  raster(rasters[0], coarse);
  gpu.queue.writeBuffer(ways, 0, new Float32Array(tubes.flat()));
  let fine: GPUTexture | undefined,
    /** Which season it shows, and how many of its parts are in. */
    kept: boolean | undefined,
    done = 0,
    drawn = seasons[1],
    bound: Readonly<{ air: GPUBuffer; still: GPUTexture; group: GPUBindGroup }> | undefined;
  const groupOf = (buffer: GPUBuffer, still: GPUTexture, { air, trails }: FieldMachineRoom) =>
    gpu.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer } },
        { binding: 1, resource: { buffer: air } },
        { binding: 2, resource: still.createView() },
        { binding: 3, resource: sampler },
        { binding: 4, resource: { buffer: trails } },
        { binding: 5, resource: { buffer: ways } },
        { binding: 6, resource: { buffer: tells } },
        { binding: 7, resource: { buffer: specks } },
      ],
    });
  shared.assertAlive();
  return {
    /** Works out a part of the kept picture if it is not whole yet, and writes what `draw` reads. */
    prepare(encoder: GPUCommandEncoder, room: FieldMachineRoom, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        [midX, midY] = room.nodes.map((n) => (n - 1) / 2),
        across = shows.right - shows.left,
        /** Device pixels a metre. */
        scale =
          (dense * view.pixelsPerWorld * Math.hypot(room.column.x, room.column.y) * room.nodes[0]) / across,
        middle = viewWorldToCss(view, {
          x: room.origin.x + midX * room.column.x + midY * room.row.x,
          y: room.origin.y + midX * room.column.y + midY * room.row.y,
        }),
        wide = widths[Number(scale * (sheet[2] - sheet[0]) > 1.2 * widths[0])],
        size = [wide, (wide * 9) / 16] as const,
        paint = (
          target: GPUTexture,
          pipeline: GPURenderPipeline,
          group: GPUBindGroup,
          part?: readonly [number, number],
        ) => {
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              { view: target.createView(), loadOp: part ? 'load' : 'clear', storeOp: 'store' },
            ],
          });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
          if (part) {
            const [w, h] = [target.width / tiles[0], target.height / tiles[1]];
            pass.setScissorRect(part[0] * w, part[1] * h, w, h);
          }
          pass.draw(3);
          pass.end();
        };
      if (fine?.width !== wide) {
        const old = fine;
        shared.deferCleanup(() => old?.destroy());
        fine = texture(size);
        raster(rasters[1], size);
        kept = undefined;
      }
      const [works, draws] = room.summer ? seasons.slice(2) : seasons;
      if (kept !== room.summer) {
        kept = room.summer;
        done = 0;
        paint(first, works, groupOf(rasters[0], blank, room));
        paint(fine!, copies, groupOf(rasters[1], first, room));
      } else if (done < order.length) {
        paint(fine!, works, groupOf(rasters[1], blank, room), order[done++]);
      }
      drawn = draws;
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          dense * middle.x - (scale * (shows.left + shows.right)) / 2,
          dense * middle.y + (scale * (shows.top + shows.bottom)) / 2,
          scale,
          0,
          width,
          height,
          room.shown === 'heat' ? 1 : room.shown === 'wind' ? 2 : 0,
          room.wanted,
          ...room.water,
          room.boards,
          room.calm,
          room.fans[1],
          room.screed,
        ]),
      );
      room.machines.forEach((machine, m) => {
        gpu.queue.writeBuffer(tells, 4 * m * stride, new Float32Array([...machine.slots, ...machine.tells]));
        gpu.queue.writeBuffer(specks, 4 * m * 8 * loopOf.parcels, machine.specks);
      });
      if (bound?.air !== room.air || bound.still !== fine) {
        bound = { air: room.air, still: fine!, group: groupOf(params, fine!, room) };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setPipeline(drawn);
      pass.draw(3);
      // The machines from the back: cases, pipes and their shade, what the pipes run into, propane, fans.
      pass.setPipeline(sheets);
      pass.draw(4, behind);
      pass.setPipeline(dims);
      pass.draw(4, tubes.length);
      pass.setPipeline(pipes);
      pass.draw(4, tubes.length);
      pass.setPipeline(sheets);
      pass.draw(4, before - behind, 0, behind);
      pass.setPipeline(parcels);
      pass.draw(4, 2 * loopOf.parcels);
      pass.setPipeline(sheets);
      pass.draw(4, 2, 0, before);
      pass.setPipeline(ribbons);
      pass.draw(2 * ribbonsOf.long, ribbonsOf.count);
    },
    dispose() {
      [params, ...rasters, ways, tells, specks, blank, first, fine].forEach((item) => item?.destroy());
    },
  };
}

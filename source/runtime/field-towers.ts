import boxDistanceWgsl from '../fields/box-distance.wgsl?raw';
import towersWgsl from '../fields/field-towers.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import hashWgsl from '../fields/hash.wgsl?raw';
import noiseWgsl from '../fields/noise.wgsl?raw';
import placedWgsl from '../fields/placed.wgsl?raw';
import sheetWgsl from '../fields/sheet.wgsl?raw';
import type { SkinView } from '../looks';
import { cableTop, heapSlope, towerSite } from '../model/tower-scene';
import { crushedStorey, storeyStrength, towerBuild, weightRoom } from '../model/towers';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { TowersPicture } from './towers-grid';
import type { WebGpuContext } from './webgpu-context';

/** The towers to draw: their grid's first node in the world and the steps to the next one along x and y. */
export type FieldTowers = TowersPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    shown?: SkinView;
  }>;

const { at, enlarged, swing } = towerSite,
  { storeys, width: wide } = towerBuild,
  /** The front takes this much of a tower's width, its side the rest. */
  front = 7.3,
  mostCrashes = 24,
  mostEddies = 48,
  /** Watts at which a damper glows. */
  glows = 120e3,
  bitsEach = 40;
/** Half as wide and high as a weight of 2.5% of the tower is drawn. */
const drum = [1.5, 1.15] as const;
const list = (values: readonly number[]) => values.map((value) => value.toFixed(3)).join(', ');
const constants = [
  `const AT = array<f32, 3>(${list(at)});`,
  `const HALF = ${(wide / 2).toFixed(3)};`,
  `const FRONT = ${front.toFixed(3)};`,
  `const BAY = ${(front / 5).toFixed(4)};`,
  `const SIDE_BAY = ${((wide - front) / 1).toFixed(4)};`,
  `const STOREYS = ${storeys};`,
  // Under the ground: how thick the slab is, how deep its pit and the concrete round it go.
  'const SLAB = 1.200;',
  'const PIT = 5.000;',
  'const DEEP = 7.200;',
  `const ROOM = ${(swing * weightRoom).toFixed(3)};`,
  `const SLOPE = ${heapSlope.toFixed(3)};`,
  `const CABLE = ${cableTop.toFixed(3)};`,
  // Trees and lamps in turn.
  `const PLACES = array<f32, 5>(${list([13, 38.5, 19.5, 58.5, 78])});`,
].join('\n');

/** Built on first use. */
export async function createFieldTowers(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(
      `${constants}\n${fringesWgsl}\n${hashWgsl}\n${noiseWgsl}\n${sheetWgsl}\n${placedWgsl}\n${boxDistanceWgsl}\n${towersWgsl}`,
    ).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2, 3].map((binding) => ({
          binding,
          visibility: 1,
          buffer: { type: 'read-only-storage' as const },
        })),
      ],
    }),
    blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (name: string, topology: GPUPrimitiveTopology = 'triangle-strip') =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: `${name}_vertex` },
        fragment: {
          module,
          entryPoint: `${name}_fragment`,
          targets: [{ format: composeSceneFormat, blend: { color: blend, alpha: blend } }],
        },
        primitive: { topology },
      });
  const [sheet, eddy, bearing, storey, roof, weight, heap, bit] = await Promise.all([
    pipeline('sheet', 'triangle-list'),
    pipeline('eddy'),
    pipeline('bearing'),
    pipeline('storey'),
    pipeline('roof'),
    pipeline('weight'),
    pipeline('heap'),
    pipeline('bit'),
  ]);
  const words = new Float32Array(28),
    walls = new Float32Array(12 * 3 * storeys),
    falls = new Float32Array(8 * mostCrashes),
    whirls = new Float32Array(4 * mostEddies),
    params = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    buffers = [walls, falls, whirls].map(({ byteLength }) =>
      gpu.createBuffer({ size: byteLength, usage: 0x80 | 0x08 }),
    ),
    group = gpu.createBindGroup({
      layout,
      entries: [params, ...buffers].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  let crashCount = 0,
    eddyCount = 0;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(
      { reading, towers, ground, wind, eddies, crashes, nodes, column, row, origin, shown }: FieldTowers,
      view: ViewTransform,
    ) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perMetre = nodes[0] / towerSite.width,
        // The picture's left end on the ground, in nodes.
        level = nodes[1] - 0.5 - towerSite.ground * perMetre,
        start = viewWorldToCss(view, origin),
        { settings, each, time } = reading,
        roofOf = each[2].floors[storeys],
        size = Math.cbrt(settings.share / 0.025);
      words.set([
        scale * perMetre * column.x,
        scale * perMetre * column.y,
        -scale * perMetre * row.x,
        -scale * perMetre * row.y,
        dense * start.x + scale * (-0.5 * column.x + level * row.x),
        dense * start.y + scale * (-0.5 * column.y + level * row.y),
        width,
        height,
        time,
        enlarged * ground,
        Math.min(1, wind / 20),
        Number(settings.locked),
        each[1].floors[0].x,
        enlarged * settings.gap,
        Math.max(0, Math.min(1, (settings.bearings - 1) / 7)),
        Math.min(1, each[1].heat / glows),
        reading.weight.x,
        reading.weight.y,
        // One too heavy to grow sideways gets taller, so that it meets its stops where the model does.
        drum[0],
        drum[1] * Math.min(1.4, size ** 2),
        roofOf.x,
        roofOf.y,
        roofOf.lean,
        Math.min(1, each[2].heat / glows),
        Number(shown === 'forces'),
        Math.min(1, towers[1].bearingForce / storeyStrength(1)),
        Math.min(1, towers[2].cablePull / storeyStrength(storeys)),
        0,
      ]);
      each.forEach(({ floors }, k) => {
        const { worst, fallen, load } = towers[k];
        for (let i = 1; i <= storeys; i++) {
          const low = floors[i - 1],
            high = floors[i];
          walls.set(
            [
              low.x,
              low.y,
              low.lean,
              worst[i] / towerBuild.breaks,
              high.x,
              high.y,
              high.lean,
              Math.max(0, fallen[i]) / crushedStorey,
              k,
              i - 1,
              floors[storeys].heap,
              load[i],
            ],
            12 * (k * storeys + i - 1),
          );
        }
      });
      crashCount = crashes.length;
      crashes.forEach(({ at: began, x, y, dust, size: big }, k) => {
        falls.set([x, y, time - began, (began * 7.3) % 97, big, Number(dust), 0, 0], 8 * k);
      });
      eddyCount = 0;
      eddies.forEach((left, k) => {
        for (const { at: began, side } of left.slice(-mostEddies / 3)) {
          whirls.set(
            [each[k].floors[storeys >> 1].x, side, time - began, each[k].floors[storeys].y + 1],
            4 * eddyCount++,
          );
        }
      });
      gpu.queue.writeBuffer(params, 0, words);
      gpu.queue.writeBuffer(buffers[0], 0, walls);
      if (crashCount) {
        gpu.queue.writeBuffer(buffers[1], 0, falls, 0, 8 * crashCount);
      }
      if (eddyCount) {
        gpu.queue.writeBuffer(buffers[2], 0, whirls, 0, 4 * eddyCount);
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, group);
      for (const [what, vertices, instances] of [
        [sheet, 3, 1],
        [eddy, 4, eddyCount],
        [bearing, 4, 1],
        [storey, 22, 3 * storeys],
        [roof, 4, 3],
        [weight, 4, 1],
        [heap, 4, 3],
        [bit, 4, bitsEach * crashCount],
      ] as const) {
        if (instances) {
          pass.setPipeline(what);
          pass.draw(vertices, instances);
        }
      }
    },
    dispose() {
      [params, ...buffers].forEach((buffer) => buffer.destroy());
    },
  };
}

import boxDistanceWgsl from '../fields/box-distance.wgsl?raw';
import shipWgsl from '../fields/field-ship.wgsl?raw';
import type { SkinView } from '../looks';
import { crateTonnes, forceScale, shipCrane, shipHull, shipQuay, shipThings, shipView } from '../model/ship';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { shipConstantsWgsl, type ShipPicture } from './ship-grid';
import type { WebGpuContext } from './webgpu-context';

/** The ship and the sea to draw: the first node in the world and the steps to the next one along x and y. */
export type FieldShip = ShipPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    shown: SkinView | undefined;
  }>;

/** Pixels across in which sky and water are drawn; they are soft, so a larger picture only scales them up. */
const softly = 1280,
  /** Chance values a side. */
  grains = 256;

const number = (value: number) => (Number.isInteger(value) ? value.toFixed(1) : value.toFixed(5)),
  vector = (values: readonly number[]) => `vec${values.length}f(${values.map(number).join(', ')})`,
  { outline, plate, aft, fore, middle, rail, deckFore, house, centre } = shipHull;
export const fieldShipWgsl = [
  shipConstantsWgsl,
  ...Object.entries({
    CELL: shipView.cell,
    LEVEL: shipView.level,
    // Things come to rest on it, a cell above the tank's floor.
    BED: shipView.height - shipView.cell,
    QUAY: shipQuay.width,
    QUAY_TOP: shipQuay.top,
    PLATE: plate,
    AFT: aft,
    FORE: fore,
    MIDDLE: middle,
    RAIL: rail,
    DECK_FORE: deckFore,
    ARM: shipCrane.arm,
    GRAINS: grains,
  }).map(([name, value]) => `const ${name} = ${number(value)};`),
  `const OUTLINE = array<vec2f, ${outline.length}>(${outline.map(vector).join(', ')});`,
  `const CENTRE = ${vector(centre)};`,
  `const HOUSE = ${vector(house)};`,
  `const LEGS = ${vector(shipCrane.legs)};`,
  `const LIGHT_CRATE = ${shipThings.indexOf('light')}u;`,
  `const LIGHT_TONNES = ${crateTonnes.light}u;`,
  `const HEAVY_TONNES = ${crateTonnes.heavy}u;`,
  boxDistanceWgsl,
  shipWgsl,
].join('\n');

/** Built on first use. */
export async function createFieldShip(shared: WebGpuContext) {
  const gpu = shared.device.gpu,
    module = shared.device.createShader(fieldShipWgsl).gpu,
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    texture = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: 2, texture: {} }),
    scene = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        ...[1, 2].map((binding) => ({
          binding,
          visibility: 3,
          buffer: { type: 'read-only-storage' as const },
        })),
        texture(3),
        { binding: 4, visibility: 2, sampler: {} },
      ],
    }),
    parts = gpu.createBindGroupLayout({
      entries: [...[0, 1, 2, 3].map(texture), { binding: 4, visibility: 2, sampler: {} }],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    blend = { color: over, alpha: over },
    stillFormat = 'rgba8unorm' as const,
    softFormat = 'rgba16float' as const,
    pipeline = (name: string, targets: GPUColorTargetState[], vertex = 'sea') =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: name === 'sea' ? [scene, parts] : [scene] }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: { module, entryPoint: `${name}_fragment`, targets },
        primitive: { topology: vertex === 'sea' ? 'triangle-list' : 'triangle-strip' },
      }),
    [still, soft, sea, thing, force] = await Promise.all([
      pipeline('still', [{ format: stillFormat }]),
      pipeline(
        'soft',
        [0, 1, 2].map(() => ({ format: softFormat })),
      ),
      pipeline('sea', [{ format: composeSceneFormat }]),
      pipeline('thing', [{ format: composeSceneFormat, blend }], 'thing'),
      pipeline('force', [{ format: composeSceneFormat, blend }], 'force'),
    ]),
    params = gpu.createBuffer({ size: 96, usage: 0x40 | 0x08 }),
    chance = gpu.createTexture({ size: [grains, grains], format: 'r8unorm', usage: 0x04 | 0x02 }),
    linear = (addressMode: GPUAddressMode) =>
      gpu.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: addressMode,
        addressModeV: addressMode,
      }),
    again = linear('repeat'),
    smoothly = linear('clamp-to-edge');
  gpu.queue.writeTexture(
    { texture: chance },
    // Always the same picture.
    new Uint8Array(grains ** 2).map((_, k) => {
      const mixed = Math.imul(k ^ (k >>> 7), 0x9e3779b1);
      return Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b) >>> 24;
    }),
    { bytesPerRow: grains },
    [grains, grains],
  );
  let bound: Readonly<{ bodies: GPUBuffer; group: GPUBindGroup }> | undefined,
    count = 0,
    sizes = '',
    targets: GPUTexture[] = [],
    partsGroup: GPUBindGroup | undefined,
    /** What the still picture was painted for. */
    painted = '';
  shared.assertAlive();
  const resize = (width: number, height: number) => {
    const next = `${width} ${height}`;
    if (next === sizes) {
      return;
    }
    sizes = next;
    painted = '';
    const old = targets,
      wide = Math.min(width, softly),
      high = Math.ceil((height * wide) / width),
      // To draw into and to read.
      target = (size: [number, number], format: GPUTextureFormat) =>
        gpu.createTexture({ size, format, usage: 0x10 | 0x04 });
    shared.deferCleanup(() => old.forEach((one) => one.destroy()));
    targets = [
      target([width, height], stillFormat),
      ...[0, 1, 2].map(() => target([wide, high], softFormat)),
    ];
    partsGroup = gpu.createBindGroup({
      layout: parts,
      entries: [...targets.map((one) => one.createView()), smoothly].map((resource, binding) => ({
        binding,
        resource,
      })),
    });
  };
  return {
    /** Paints what `draw` lays together. */
    prepare(
      encoder: GPUCommandEncoder,
      ship: FieldShip,
      view: ViewTransform,
      timing: (what: string) => GPURenderPassTimestampWrites | undefined,
    ) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        scale = dense * view.pixelsPerWorld,
        perMetre = ship.nodes[0] / shipView.width,
        first = viewWorldToCss(view, ship.origin),
        { column, row } = ship,
        { crane, weight, lift, places } = ship.reading,
        window = [
          scale * perMetre * column.x,
          scale * perMetre * column.y,
          scale * perMetre * row.x,
          scale * perMetre * row.y,
          // The upper left corner is half a node before the first.
          dense * first.x - 0.5 * scale * (column.x + row.x),
          dense * first.y - 0.5 * scale * (column.y + row.y),
          width,
          height,
        ];
      resize(width, height);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array([
          ...window,
          ship.columns,
          ship.rows,
          crane.x,
          crane.length,
          crane.holds ? crane.crate! : -1,
          ship.storm,
          ship.time,
          Number(ship.shown === 'pressure'),
          weight.x,
          weight.y,
          forceScale * weight.mass,
          0,
          lift.x,
          lift.y,
          -forceScale * lift.mass,
          0,
        ]),
      );
      count = places.length;
      if (bound?.bodies !== ship.bodies) {
        bound = {
          bodies: ship.bodies,
          group: gpu.createBindGroup({
            layout: scene,
            entries: [
              { buffer: params },
              { buffer: ship.planes },
              { buffer: ship.bodies },
              chance.createView(),
              again,
            ].map((resource, binding) => ({ binding, resource })),
          }),
        };
      }
      const paint = (what: string, how: GPURenderPipeline, into: readonly GPUTexture[]) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: into.map((one) => ({
            view: one.createView(),
            loadOp: 'clear',
            storeOp: 'store',
          })),
          timestampWrites: timing(what),
        });
        pass.setBindGroup(0, bound!.group);
        pass.setPipeline(how);
        pass.draw(3);
        pass.end();
      };
      // It darkens in 24 steps as the storm comes up (`at_rest`).
      const now = [...window, Math.round(24 * ship.storm)].join();
      if (now !== painted) {
        painted = now;
        paint('still', still, targets.slice(0, 1));
      }
      paint('soft', soft, targets.slice(1));
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setBindGroup(0, bound!.group);
      pass.setBindGroup(1, partsGroup!);
      pass.setPipeline(sea);
      pass.draw(3);
      pass.setPipeline(thing);
      pass.draw(4, count);
      pass.setPipeline(force);
      pass.draw(4, 2);
    },
    dispose() {
      params.destroy();
      [chance, ...targets].forEach((one) => one.destroy());
    },
  };
}

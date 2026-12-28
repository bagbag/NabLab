import buildingWgsl from '../fields/field-building.wgsl?raw';
import fringesWgsl from '../fields/fringes.wgsl?raw';
import { skinViews, type SkinView } from '../looks';
import { buildingLinks, buildingView, paneShards } from '../model/building';
import { blockKinds, houseFaces, type BuildingPlace } from '../model/building-block';
import { buildingBalls, streetBodies, streetKinds, streets, townBeyond } from '../model/building-street';
import { tiltedView } from '../model/view-tilt';
import type { ViewPoint, ViewTransform } from '../model/view-transform';
import { drawnCharges, type BuildingPicture } from './building-grid';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

/** The house to draw: its grid's first node in the world and the steps to the next one along x and y. */
export type FieldBuilding = BuildingPicture &
  Readonly<{
    origin: ViewPoint;
    column: ViewPoint;
    row: ViewPoint;
    nodes: readonly [number, number];
    /** The view that is on, if not the house in its own colours. */
    shown: SkinView | undefined;
  }>;

type Vector = readonly [number, number, number];
const cross = (a: Vector, b: Vector): Vector => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  unit = (v: Vector): Vector => {
    const long = Math.hypot(...v);
    return [v[0] / long, v[1] / long, v[2] / long];
  },
  /** A matrix by its columns from three rows. */
  matrix = (...rows: readonly (readonly [number, number, number, number])[]) =>
    [0, 1, 2, 3].flatMap((column) => [...rows.map((row) => row[column]), column === 3 ? 1 : 0]);

/** Triangles of the steel that sticks out of a broken joint, as in `bar_vertex`. */
const barCorners = 3 * 4 * 6,
  cloudSize = 64,
  /** Noise in three dimensions that goes on where it ends, from 0 to 255. */
  cloudNoise = () => {
    let state = 7;
    const values = new Float32Array(cloudSize ** 3);
    for (const [cells, share] of [
      [8, 0.55],
      [16, 0.29],
      [32, 0.16],
    ]) {
      const dots = Array.from(
          { length: cells ** 3 },
          () => (state = (state * 16807) % 2147483647) / 2147483647,
        ),
        // For each place along a side the two dots beside it and the way between them.
        ways = Array.from({ length: cloudSize }, (_, k) => {
          const at = (k * cells) / cloudSize,
            low = Math.floor(at),
            f = at - low;
          return [low, (low + 1) % cells, f * f * (3 - 2 * f)] as const;
        });
      ways.forEach(([z0, z1, fz], z) => {
        ways.forEach(([y0, y1, fy], y) => {
          ways.forEach(([x0, x1, fx], x) => {
            const row = (y: number, z: number) => {
                const at = cells * (y + cells * z);
                return dots[at + x0] * (1 - fx) + dots[at + x1] * fx;
              },
              sheet = (z: number) => row(y0, z) * (1 - fy) + row(y1, z) * fy;
            values[x + cloudSize * (y + cloudSize * z)] += share * (sheet(z0) * (1 - fz) + sheet(z1) * fz);
          });
        });
      });
    }
    // Most of it lies near the middle: spread it out.
    return Uint8Array.from(values, (x) => 255 * Math.min(1, Math.max(0, 0.5 + 1.9 * (x - 0.5))));
  };
/** Quads along the side of a face that a broken joint made ragged. */
const sheet = 5,
  skyLights = 16,
  lights = skyLights + 1,
  shadeSize = 2048,
  /** How much of the sky's light is worked out anew in each frame while things move: a slow change nobody sees. */
  skyEachFrame = 4,
  sun = unit([-0.78, 0.34, 0.5]),
  sky: readonly Vector[] = Array.from({ length: skyLights }, (_, k) => {
    const up = Math.sqrt((k + 0.5) / skyLights),
      angle = 2.399963 * k,
      out = Math.sqrt(1 - up * up);
    return [out * Math.cos(angle), out * Math.sin(angle), up];
  }),
  ways = [sun, ...sky],
  /** What the light along `way` sees: metres to -1 to 1, the nearest at the smallest depth. */
  lightMatrix = (way: Vector) => {
    const across = unit(cross([0.13, 0.97, 0.21], way)),
      up = cross(way, across),
      reach = 1 / 46,
      row = (v: Vector, scale: number, add: number) =>
        [v[0] * scale, v[1] * scale, v[2] * scale, add - 5 * scale * v[2]] as const;
    return matrix(row(across, reach, 0), row(up, reach, 0), row(way, -1 / 220, 0.5));
  },
  viewFloats = 16 + 16 + 20 * lights,
  /** Squares on the ground, along each side. */
  cells = 96,
  /** The two triangles of each square of `sides` sheets, whose corners the squares share. */
  sheets = (sides: number, grid: number) =>
    Array.from({ length: sides * grid * grid }, (_, q) => {
      const line = grid + 1,
        inside = q % (grid * grid),
        at = Math.floor(q / (grid * grid)) * line * line + Math.floor(inside / grid) * line + (inside % grid);
      return [at, at + 1, at + line, at + line, at + 1, at + line + 1];
    }).flat();

/** Where metres of the house are in a view's picture, from -1 to 1, and the way to the eye. */
export function buildingEye(
  flat: ViewTransform,
  { origin, column, row, nodes }: Pick<FieldBuilding, 'origin' | 'column' | 'row' | 'nodes'>,
) {
  const view = tiltedView(flat),
    { turn, pitch } = view.tilt ?? { turn: { cos: 1, sin: 0 }, pitch: { cos: 1, sin: 0 } },
    perMetre = nodes[0] / buildingView.width,
    long = perMetre * Math.hypot(column.x, column.y),
    [midX, midY] = nodes.map((n) => (n - 1) / 2),
    from = {
      x: origin.x + midX * column.x + midY * row.x - view.camera.x,
      y: origin.y + midX * column.y + midY * row.y - view.camera.y,
    },
    { cssWidth, cssHeight } = view.raster,
    /** What of a metre along x, y and z, and of the middle, goes along a way in the world. */
    along = (x: number, y: number, up: number) =>
      [
        perMetre * (column.x * x + column.y * y),
        perMetre * (row.x * x + row.y * y),
        long * up,
        from.x * x + from.y * y,
      ] as const,
    scaled = (v: readonly [number, number, number, number], by: number, add: number) =>
      [v[0] * by, v[1] * by, v[2] * by, v[3] * by + add] as const,
    across = along(turn.cos, -turn.sin, 0),
    down = along(turn.sin * pitch.cos, turn.cos * pitch.cos, -pitch.sin),
    toward = along(turn.sin * pitch.sin, turn.cos * pitch.sin, pitch.cos),
    wide = (2 * view.pixelsPerWorld) / cssWidth,
    high = (2 * view.pixelsPerWorld) / cssHeight;
  return {
    matrix: matrix(
      scaled(across, wide, (2 * view.center.x) / cssWidth - 1),
      scaled(down, -high, 1 - (2 * view.center.y) / cssHeight),
      // The nearest has the smallest depth; 400 m deep holds all of it at any slant.
      scaled(toward, -1 / (400 * long), 0.5),
    ),
    toward: unit([toward[0], toward[1], toward[2]]),
    metre: high * long,
  };
}

/** Draws the houses of a place and its street into a depth of its own; built on first use. */
export async function createFieldBuilding(shared: WebGpuContext, place: BuildingPlace) {
  const { gpu } = shared.device,
    { houses, reach, things: scenery } = place,
    bodies = streetBodies(scenery),
    // Which box of the solver each goes with; the balls are the first of them.
    things = [
      ...scenery.map((thing) => ({
        ...thing,
        body: 1 + bodies.findIndex(({ thing: own, parked }) => parked && own === thing),
      })),
      ...Array.from({ length: buildingBalls }, (_, k) => ({
        kind: 'ball' as const,
        at: [0, 0, 0] as const,
        half: [1, 1, 1] as const,
        seed: 0,
        body: k + 1,
      })),
      // Too far off for a shadow or for rubble.
      ...townBeyond().map((thing) => ({ ...thing, body: 0 })),
    ].map((thing) => ({
      ...thing,
      body: thing.kind === 'ball' || !thing.body ? thing.body : thing.body + buildingBalls,
    })),
    near = things.findLastIndex(({ kind }) => kind === 'ball') + 1,
    lamps = things.filter(({ kind }) => kind === 'lamp'),
    { gpu: module } = shared.device.createShader(
      [
        `const LINKS = ${buildingLinks}u;`,
        `const SHEET = ${sheet}u;`,
        `const CELLS = ${cells}u;`,
        `const HOUSES_ALL = ${houses.length}u;`,
        `const HOUSES = array<vec4f, ${houses.length}>(${houses
          .map(({ kind, at: [x, y] }) => {
            const { long, deep } = blockKinds[kind];
            return `vec4f(${[x - (long - 1) / 2, y - (deep - 1) / 2, long, deep].map((v) => v.toFixed(2)).join()})`;
          })
          .join()});`,
        // Its storeys, and which of the four faces in the shader it has.
        `const HOUSE_LIKE = array<vec2f, ${houses.length}>(${houses
          .map(({ kind, face }) => `vec2f(${blockKinds[kind].storeys}.0, ${houseFaces.indexOf(face)}.0)`)
          .join()});`,
        `const ASIDE = ${reach.aside}.0;`,
        `const BEFORE = ${reach.before}.0;`,
        `const PANE_SHARDS = ${paneShards}u;`,
        `const CHARGES = ${drawnCharges}u;`,
        ...streetKinds.map((kind, k) => `const ${kind.toUpperCase()} = ${k}.0;`),
        ...Object.entries(streets).map(
          ([name, ends]) => `const ${name.toUpperCase()} = vec2f(${ends.map((x) => x.toFixed(2)).join()});`,
        ),
        `const LAMPS_LIT = ${lamps.length}u;`,
        `const LAMPS = array<vec2f, ${lamps.length}>(${lamps
          .map(({ at: [x, y] }) => `vec2f(${x.toFixed(2)}, ${y.toFixed(2)})`)
          .join()});`,
        buildingWgsl,
        fringesWgsl,
      ].join('\n'),
    ),
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    entry = (
      binding: number,
      visibility: number,
      buffer: GPUBufferBindingLayout,
    ): GPUBindGroupLayoutEntry => ({ binding, visibility, buffer }),
    readable = { type: 'read-only-storage' } as const,
    sceneLayout = gpu.createBindGroupLayout({
      entries: [
        entry(0, 3, { type: 'uniform' }),
        ...[1, 2, 8].map((k) => entry(k, 3, readable)),
        ...[3, 4, 5, 6].map((k) => entry(k, 1, readable)),
        entry(7, 3, { type: 'uniform' }),
        entry(9, 1, { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 }),
      ],
    }),
    shadeLayout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 1, visibility: 3, sampler: { type: 'comparison' } },
      ],
    }),
    bearLayout = gpu.createBindGroupLayout({
      entries: [...[1, 3, 10, 11].map((k) => entry(k, 4, readable)), entry(12, 4, { type: 'storage' })],
    }),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    lit = gpu.createPipelineLayout({ bindGroupLayouts: [sceneLayout, shadeLayout] }),
    veilLayout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 2, texture: {} },
        { binding: 1, visibility: 2, sampler: {} },
      ],
    }),
    dustLayout = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 2, texture: {} },
        { binding: 1, visibility: 2, sampler: {} },
        { binding: 2, visibility: 2, texture: { sampleType: 'depth' } },
        { binding: 3, visibility: 2, texture: { viewDimension: '3d' } },
      ],
    }),
    extra: Readonly<Record<string, GPUBindGroupLayout>> = {
      veil_fragment: veilLayout,
      dust_fragment: dustLayout,
      fire_fragment: dustLayout,
    },
    pipeline = (vertex: string, fragment: string, solid = true, samples = 4) =>
      gpu.createRenderPipelineAsync({
        layout: extra[fragment]
          ? gpu.createPipelineLayout({ bindGroupLayouts: [sceneLayout, shadeLayout, extra[fragment]] })
          : lit,
        vertex: { module, entryPoint: vertex },
        fragment: {
          module,
          entryPoint: fragment,
          targets: [{ format: composeSceneFormat, ...(!solid && { blend: { color: over, alpha: over } }) }],
        },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled: solid,
          // The fire finds out itself where a wall stands before it.
          depthCompare: fragment === 'veil_fragment' || fragment === 'fire_fragment' ? 'always' : 'less',
        },
        multisample: { count: samples },
      }),
    shade = (vertex: string, format: GPUTextureFormat = 'depth32float') =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [sceneLayout] }),
        vertex: { module, entryPoint: vertex },
        depthStencil: { format, depthWriteEnabled: true, depthCompare: 'less' },
      }),
    [
      noise,
      ground,
      thing,
      whole,
      broken,
      bar,
      shard,
      dust,
      fire,
      veil,
      pieceShade,
      thingShade,
      bear,
      ...hides
    ] = await Promise.all([
      gpu.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'veil_vertex' },
        fragment: { module, entryPoint: 'noise_fragment', targets: [{ format: 'r8unorm' }] },
      }),
      pipeline('ground_vertex', 'ground_fragment'),
      pipeline('thing_vertex', 'thing_fragment'),
      pipeline('whole_vertex', 'piece_fragment'),
      pipeline('broken_vertex', 'piece_fragment'),
      pipeline('bar_vertex', 'bar_fragment'),
      pipeline('shard_vertex', 'shard_fragment'),
      pipeline('dust_vertex', 'dust_fragment', false, 1),
      pipeline('fire_vertex', 'fire_fragment', false, 1),
      pipeline('veil_vertex', 'veil_fragment', false),
      shade('piece_shade'),
      shade('thing_shade'),
      gpu.createComputePipelineAsync({
        layout: gpu.createPipelineLayout({ bindGroupLayouts: [bearLayout] }),
        compute: { module, entryPoint: 'bear' },
      }),
      ...['whole_hides', 'broken_hides', 'thing_hides', 'ground_hides'].map((vertex) =>
        shade(vertex, 'depth24plus'),
      ),
    ]),
    owned: (GPUBuffer | GPUTexture)[] = [],
    own = <T extends GPUBuffer | GPUTexture>(item: T) => {
      owned.push(item);
      return item;
    },
    uniform = own(gpu.createBuffer({ size: 4 * viewFloats, usage: 0x40 | 0x08 })),
    which = own(gpu.createBuffer({ size: 256 * lights, usage: 0x40 | 0x08 })),
    shapes = [sheets(6, 1), sheets(6, sheet), sheets(6, 8), sheets(1, cells)].map((corners) => {
      const buffer = own(gpu.createBuffer({ size: 4 * corners.length, usage: 0x10 | 0x08 }));
      gpu.queue.writeBuffer(buffer, 0, new Uint32Array(corners));
      return { buffer, corners: corners.length };
    }),
    [box, ragged, round, plain] = shapes,
    drawShape = (
      pass: GPURenderPassEncoder,
      item: GPURenderPipeline,
      { buffer, corners }: (typeof shapes)[number],
      instances: number,
    ) => {
      pass.setPipeline(item);
      pass.setIndexBuffer(buffer, 'uint32');
      pass.drawIndexed(corners, instances);
    },
    smooth = gpu.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'mirror-repeat',
      addressModeV: 'mirror-repeat',
      addressModeW: 'mirror-repeat',
    }),
    layerOf = (texture: GPUTexture) =>
      gpu.createBindGroup({
        layout: veilLayout,
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: smooth },
        ],
      }),
    noises = own(gpu.createTexture({ size: [1024, 1024], format: 'r8unorm', usage: 0x14 })),
    clouds = own(
      gpu.createTexture({
        size: [cloudSize, cloudSize, cloudSize],
        dimension: '3d',
        format: 'r8unorm',
        usage: 0x04 | 0x02,
      }),
    ),
    puffsBefore = (behind: GPUTexture) =>
      gpu.createBindGroup({
        layout: dustLayout,
        entries: [
          { binding: 0, resource: noises.createView() },
          { binding: 1, resource: smooth },
          { binding: 2, resource: behind.createView() },
          { binding: 3, resource: clouds.createView() },
        ],
      }),
    street = own(gpu.createBuffer({ size: 48 * things.length, usage: 0x80 | 0x08 })),
    shades = own(
      gpu.createTexture({
        size: [shadeSize, shadeSize, lights],
        format: 'depth32float',
        usage: 0x10 | 0x04,
      }),
    ),
    layers = Array.from({ length: lights }, (_, layer) =>
      shades.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 }),
    ),
    shadeGroup = gpu.createBindGroup({
      layout: shadeLayout,
      entries: [
        { binding: 0, resource: shades.createView({ dimension: '2d-array' }) },
        {
          binding: 1,
          resource: gpu.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' }),
        },
      ],
    }),
    lightNumbers = [...ways.flatMap(lightMatrix), ...ways.flatMap((way) => [...way, 0])];
  shared.assertAlive();
  gpu.queue.writeTexture(
    { texture: clouds },
    cloudNoise(),
    { bytesPerRow: cloudSize, rowsPerImage: cloudSize },
    [cloudSize, cloudSize, cloudSize],
  );
  const encoder = gpu.createCommandEncoder(),
    once = encoder.beginRenderPass({
      colorAttachments: [{ view: noises.createView(), loadOp: 'clear', storeOp: 'store' }],
    });
  once.setPipeline(noise);
  once.draw(6);
  once.end();
  shared.submit(encoder);
  ways.forEach((_, k) => gpu.queue.writeBuffer(which, 256 * k, new Uint32Array([k])));
  gpu.queue.writeBuffer(
    street,
    0,
    new Float32Array(
      things.flatMap(({ kind, at, half, seed, body }) => [
        ...at,
        streetKinds.indexOf(kind),
        ...half,
        seed,
        body,
        0,
        0,
        0,
      ]),
    ),
  );
  let bound:
      | Readonly<{ pieces: GPUBuffer; loads: GPUBuffer; scene: GPUBindGroup; bears: GPUBindGroup }>
      | undefined,
    targets:
      | (Readonly<{ width: number; height: number; veils: GPUBindGroup; puffs: GPUBindGroup }> &
          Readonly<Record<'colour' | 'depth' | 'dusty' | 'behind', GPUTexture>>)
      | undefined,
    drawn: FieldBuilding | undefined,
    shaded = -1,
    turn = 0,
    stale = 0;
  const bind = ({ pieces, built, bonds, sums, rest, fires, pushes, links, count }: BuildingPicture) => {
    const loads = gpu.createBuffer({ size: 96 * count, usage: 0x80 }),
      group = (layout: GPUBindGroupLayout, items: Readonly<Record<number, GPUBuffer>>, dynamic?: GPUBuffer) =>
        gpu.createBindGroup({
          layout,
          entries: [
            ...Object.entries(items).map(([binding, buffer]) => ({
              binding: Number(binding),
              resource: { buffer },
            })),
            ...(dynamic ? [{ binding: 9, resource: { buffer: dynamic, size: 16 } }] : []),
          ],
        });
    return {
      pieces,
      loads,
      scene: group(
        sceneLayout,
        { 0: uniform, 1: pieces, 2: built, 3: bonds, 4: sums, 5: rest, 6: loads, 7: fires, 8: street },
        which,
      ),
      bears: group(bearLayout, { 1: pieces, 3: bonds, 10: pushes, 11: links, 12: loads }),
    };
  };
  return {
    place,
    /** Writes what `draw` reads, and lets the light fall anew where something moved. */
    prepare(encoder: GPUCommandEncoder, building: FieldBuilding, view: ViewTransform) {
      const { matrix: eye, toward, metre } = buildingEye(view, building),
        { cssWidth, cssHeight } = view.raster,
        { count, joints, panes, time, shown, moved } = building;
      drawn = building;
      gpu.queue.writeBuffer(
        uniform,
        0,
        new Float32Array([
          ...eye,
          ...toward,
          metre,
          ...sun,
          cssHeight / cssWidth,
          time,
          shown ? skinViews.indexOf(shown) + 1 : 0,
          joints,
          panes,
          count,
          0,
          0,
          0,
          ...lightNumbers,
        ]),
      );
      if (bound?.pieces !== building.pieces) {
        const old = bound?.loads;
        shared.deferCleanup(() => old?.destroy());
        bound = bind(building);
        shaded = -1;
      }
      if (shown === 'forces') {
        const pass = encoder.beginComputePass();
        pass.setPipeline(bear);
        pass.setBindGroup(0, bound.bears);
        pass.dispatchWorkgroups(Math.ceil(count / 64));
        pass.end();
      }
      if (shaded !== moved) {
        // Every part of the sky has to see how things stand now, one after the other.
        stale = skyLights;
      }
      const fresh = shaded < 0,
        layersNow = [
          ...(shaded !== moved ? [0] : []),
          ...Array.from(
            { length: fresh ? skyLights : Math.min(stale, skyEachFrame) },
            (_, k) => 1 + ((turn + k) % skyLights),
          ),
        ];
      stale = fresh ? 0 : Math.max(0, stale - skyEachFrame);
      turn += skyEachFrame;
      shaded = moved;
      for (const layer of layersNow) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [],
          depthStencilAttachment: {
            view: layers[layer],
            depthLoadOp: 'clear',
            depthClearValue: 1,
            depthStoreOp: 'store',
          },
        });
        pass.setBindGroup(0, bound.scene, [256 * layer]);
        drawShape(pass, pieceShade, box, count);
        drawShape(pass, thingShade, round, near);
        pass.end();
      }
    },
    draw(
      encoder: GPUCommandEncoder,
      target: GPUTextureView,
      width: number,
      height: number,
      timestampWrites?: GPURenderPassTimestampWrites,
    ) {
      if (targets?.width !== width || targets.height !== height) {
        const old = targets;
        shared.deferCleanup(() => {
          old?.colour.destroy();
          old?.depth.destroy();
          old?.dusty.destroy();
          old?.behind.destroy();
        });
        const made = (format: GPUTextureFormat) =>
            gpu.createTexture({ size: [width, height], format, usage: 0x10, sampleCount: 4 }),
          half = (format: GPUTextureFormat) =>
            gpu.createTexture({ size: [(width + 1) >> 1, (height + 1) >> 1], format, usage: 0x14 }),
          dusty = half(composeSceneFormat),
          behind = half('depth24plus');
        targets = {
          width,
          height,
          colour: made(composeSceneFormat),
          depth: made('depth24plus'),
          dusty,
          behind,
          veils: layerOf(dusty),
          puffs: puffsBefore(behind),
        };
      }
      const { count, joints, steel, panes, time, dusty, kept } = drawn!,
        dusts = dusty && time > 0;
      if (dusts) {
        const behind = targets.behind.createView(),
          hiding = encoder.beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: {
              view: behind,
              depthLoadOp: 'clear',
              depthClearValue: 1,
              depthStoreOp: 'store',
            },
          });
        hiding.setBindGroup(0, bound!.scene, [0]);
        drawShape(hiding, hides[0], box, count);
        drawShape(hiding, hides[1], ragged, count);
        drawShape(hiding, hides[2], round, near);
        hiding.setPipeline(hides[3]);
        hiding.draw(6);
        hiding.end();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            { view: targets.dusty.createView(), loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' },
          ],
          depthStencilAttachment: { view: behind, depthReadOnly: true },
        });
        pass.setBindGroup(0, bound!.scene, [0]);
        pass.setBindGroup(1, shadeGroup);
        // A puff for each joint and each piece, then the ball of a charge.
        pass.setBindGroup(2, targets.puffs);
        pass.setPipeline(dust);
        pass.draw(6, joints + count);
        pass.setPipeline(fire);
        pass.draw(6, kept);
        pass.end();
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: targets.colour.createView(),
            resolveTarget: target,
            loadOp: 'clear',
            storeOp: 'discard',
          },
        ],
        depthStencilAttachment: {
          view: targets.depth.createView(),
          depthLoadOp: 'clear',
          depthClearValue: 1,
          depthStoreOp: 'discard',
        },
        timestampWrites,
      });
      pass.setBindGroup(0, bound!.scene, [0]);
      pass.setBindGroup(1, shadeGroup);
      drawShape(pass, whole, box, count);
      drawShape(pass, broken, ragged, count);
      drawShape(pass, thing, round, things.length);
      drawShape(pass, ground, plain, 1);
      pass.setPipeline(bar);
      pass.draw(barCorners, steel);
      pass.setPipeline(shard);
      pass.draw(3, paneShards * (count - panes));
      if (dusts) {
        pass.setPipeline(veil);
        pass.setBindGroup(2, targets.veils);
        pass.draw(6);
      }
      pass.end();
    },
    dispose() {
      owned.forEach((item) => item.destroy());
      bound?.loads.destroy();
      targets?.colour.destroy();
      targets?.depth.destroy();
    },
  };
}

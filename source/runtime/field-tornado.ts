import wgsl from '../fields/field-tornado.wgsl?raw';
import light from '../fields/tornado-light.wgsl?raw';
import partsWgsl from '../fields/tornado-parts.wgsl?raw';
import { tornadoEye, tornadoWatch } from '../model/tornado';
import { landShader, layLand, partFloats, thingFloats, thingKinds } from '../model/tornado-land';
import type { ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { createSurfaces, surfaceShader } from './surfaces';
import type { TornadoPicture } from './tornado-grid';
import type { WebGpuContext } from './webgpu-context';

/** Pixels across in which the cloud is followed; it is soft, so a larger picture only scales it up. */
const followed = 1280;
const distances = 'r16float',
  /** How far the cloud is, and how much of it is dust. */
  farther = 'rg16float',
  depths = 'depth24plus',
  // Two triangles a card; the barn has 44 of them (`barn_vertex`).
  card = 6,
  barnCards = 44,
  /** A box of `part_vertex`. */
  box = 36,
  // `TUFTS` in the shader.
  tufts = 130 * 256;

/** What its land is made of. */
const surfaceNames = [
  'soil',
  'gravel',
  'grass',
  'straw',
  'boards',
  'sheet',
  'brick',
  'tiled',
  'bark',
  'country',
] as const;

/** Built on first use. */
export async function createFieldTornado(shared: WebGpuContext) {
  const materials = await createSurfaces(shared, surfaceNames),
    { gpu } = shared.device,
    module = shared.device.createShader(
      landShader(surfaceShader(surfaceNames) + light + wgsl + partsWgsl),
    ).gpu,
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    texture = (binding: number, viewDimension: GPUTextureViewDimension): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: 3,
      texture: { viewDimension },
    }),
    scene = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 3, sampler: {} },
        { binding: 2, visibility: 3, sampler: {} },
        ...[3, 4, 5, 6, 7].map((binding) => texture(binding, '3d')),
        { binding: 8, visibility: 1, buffer: { type: 'read-only-storage' } },
        { binding: 9, visibility: 1, buffer: { type: 'read-only-storage' } },
        texture(10, '2d'),
        { binding: 11, visibility: 1, buffer: { type: 'read-only-storage' } },
        { binding: 12, visibility: 1, buffer: { type: 'read-only-storage' } },
      ],
    }),
    parts = gpu.createBindGroupLayout({ entries: [0, 1, 2, 3, 5].map((binding) => texture(binding, '2d')) }),
    // The sky, and the cloud for the river and wet ground to mirror: the land draws into two of `parts`.
    sky = gpu.createBindGroupLayout({ entries: [texture(0, '2d'), texture(4, '2d')] }),
    // The sky alone, for the cloud, which passes into it.
    behind = gpu.createBindGroupLayout({ entries: [texture(4, '2d')] }),
    finished = gpu.createBindGroupLayout({ entries: [texture(6, '2d')] }),
    over = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (
      vertex: string,
      fragment: string,
      how: 'whole' | 'done' | 'march' | 'flat' | 'land' | 'solid' | 'soft' | 'shadow' = 'solid',
    ) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({
          bindGroupLayouts:
            how === 'whole'
              ? [scene, parts]
              : how === 'done'
                ? [scene, finished]
                : how === 'march'
                  ? [scene, behind]
                  : how === 'flat'
                    ? [scene]
                    : [scene, sky, materials.layout],
        }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets:
            how === 'whole' || how === 'done'
              ? [{ format: composeSceneFormat }]
              : how === 'flat'
                ? [{ format: 'rgba16float' }]
                : (['rgba16float', how === 'march' ? farther : distances] as const).map((format) => ({
                    format,
                    ...((how === 'soft' || how === 'shadow') && { blend: { color: over, alpha: over } }),
                  })),
        },
        ...(how !== 'whole' &&
          how !== 'done' &&
          how !== 'march' &&
          how !== 'flat' && {
            depthStencil: {
              format: depths,
              depthWriteEnabled: how === 'solid' || how === 'soft',
              depthCompare: how === 'land' ? 'always' : 'less',
            },
          }),
      });
  const [march, heaven, slice, land, barn, part, piece, shadow, thing, tuft, whole, done] = await Promise.all(
    [
      pipeline('whole', 'march', 'march'),
      pipeline('whole', 'sky', 'flat'),
      pipeline('whole', 'slice', 'flat'),
      pipeline('whole', 'land', 'land'),
      pipeline('barn', 'barn'),
      pipeline('part', 'part'),
      pipeline('piece', 'piece'),
      pipeline('thing', 'thing', 'shadow'),
      pipeline('thing', 'thing', 'soft'),
      pipeline('tuft', 'tuft', 'soft'),
      pipeline('whole', 'whole', 'whole'),
      pipeline('whole', 'done', 'done'),
    ],
  );
  const { things: standing, parts: boxes } = layLand(),
    words = new Float32Array(44),
    uniform = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    things = gpu.createBuffer({ size: 4 * thingFloats * standing.length, usage: 0x80 | 0x08 }),
    built = gpu.createBuffer({ size: 4 * partFloats * boxes.length, usage: 0x80 | 0x08 }),
    smoothly = gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
    again = gpu.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      addressModeW: 'repeat',
    });
  let sizes = '',
    targets: GPUTexture[] = [],
    partsGroup: GPUBindGroup | undefined,
    skyGroup: GPUBindGroup | undefined,
    behindGroup: GPUBindGroup | undefined,
    doneGroup: GPUBindGroup | undefined,
    air: TornadoPicture['air'] | undefined,
    groups: readonly GPUBindGroup[] = [],
    seen = '',
    /** What the cloud and the land were last drawn from, and at which scene time. */
    drawn = '',
    drawnAt = 0,
    shadows = 0;
  gpu.queue.writeBuffer(built, 0, new Float32Array(boxes.flat()));
  shared.assertAlive();
  const groupsOf = (storm: TornadoPicture['air']) =>
    [things, storm.pieces].map((cards) =>
      gpu.createBindGroup({
        layout: scene,
        entries: [
          { buffer: uniform },
          smoothly,
          again,
          ...[storm.fine, storm.first, storm.second, storm.wind, storm.noises].map((one) => one.createView()),
          { buffer: cards },
          { buffer: storm.flights },
          storm.felts.createView(),
          { buffer: storm.pieces },
          { buffer: built },
        ].map((resource, binding) => ({ binding, resource })),
      }),
    );
  const resize = (width: number, height: number, wide: number, high: number) => {
    const next = `${width} ${height}`;
    if (next === sizes) {
      return;
    }
    sizes = next;
    const old = targets;
    shared.deferCleanup(() => old.forEach((one) => one.destroy()));
    // To draw into and to read.
    const target = (size: [number, number], format: GPUTextureFormat) =>
      gpu.createTexture({ size, format, usage: 0x10 | 0x04 });
    targets = [
      target([wide, high], 'rgba16float'),
      target([wide, high], farther),
      target([width, height], 'rgba16float'),
      target([width, height], distances),
      target([width, height], depths),
      target([wide, high], 'rgba16float'),
      target([wide, high], 'rgba16float'),
      target([width, height], composeSceneFormat),
    ];
    partsGroup = gpu.createBindGroup({
      layout: parts,
      entries: [0, 1, 2, 3, 6].map((which, k) => ({
        binding: [0, 1, 2, 3, 5][k],
        resource: targets[which].createView(),
      })),
    });
    behindGroup = gpu.createBindGroup({
      layout: behind,
      entries: [{ binding: 4, resource: targets[5].createView() }],
    });
    skyGroup = gpu.createBindGroup({
      layout: sky,
      entries: [
        { binding: 0, resource: targets[0].createView() },
        { binding: 4, resource: targets[5].createView() },
      ],
    });
    doneGroup = gpu.createBindGroup({
      layout: finished,
      entries: [{ binding: 6, resource: targets[7].createView() }],
    });
  };
  return {
    /** Draws the picture when it has changed; `draw` only shows it. */
    prepare(
      encoder: GPUCommandEncoder,
      picture: TornadoPicture,
      view: ViewTransform,
      timing: (what: string) => GPURenderPassTimestampWrites | undefined,
    ) {
      const { width, height } = view.raster,
        wide = Math.min(width, followed),
        high = Math.ceil((height * wide) / width),
        { eye, ahead, right, up, pixel } = tornadoEye(view, picture.watch),
        { place, cut, core, cold } = picture.reading,
        // Until the axis is first read, the cut stands where the storm does.
        axis = [place.x + (core?.axis[0] ?? 0), place.y + (core?.axis[1] ?? 0)],
        [first, second] = picture.swirls,
        from = eye.join();
      resize(width, height, wide, high);
      if (air !== picture.air) {
        air = picture.air;
        groups = groupsOf(air);
        drawn = '';
      }
      // They stay until the storm, the eye or the raster changes, however often the screen draws. In a storm at rest only
      // the rain and the leaves move, by the clock.
      const now = [
        air.changes,
        ...eye,
        ...ahead,
        ...right,
        ...up,
        pixel,
        width,
        height,
        picture.watch,
        cut,
        ...(cut ? axis : []),
      ].join();
      if (now === drawn && !(picture.still && Math.abs(picture.time - drawnAt) > 0.015)) {
        return;
      }
      drawn = now;
      drawnAt = picture.time;
      if (seen !== from) {
        seen = from;
        // Cards with soft edges lie over what is behind them, and all of them over the shadows.
        const onGround = (kind: number) => kind === thingKinds.shadow || kind === thingKinds.shade,
          far = ([x, y, , kind]: (typeof standing)[number]) =>
            Math.hypot(x - eye[0], y - eye[1]) + (kind === thingKinds.scud ? 50 : onGround(kind) ? 100 : 0),
          sorted = [...standing].sort((a, b) => far(b) - far(a));
        shadows = sorted.filter(([, , , kind]) => onGround(kind)).length;
        gpu.queue.writeBuffer(things, 0, new Float32Array(sorted.flat()));
      }
      words.set([...eye, picture.time % 3600, ...right, first, ...up, second, ...ahead, pixel]);
      words.set([width, height, wide, high], 16);
      words.set(
        [
          place.x,
          place.y,
          ...axis,
          cut,
          cold ? 1 : 0,
          picture.spin,
          0,
          ...picture.moves,
          picture.still ? 1 : 0,
          tornadoWatch[picture.watch].mesh,
        ],
        20,
      );
      words.set([...picture.flash, picture.risen], 32);
      words.set(picture.dust, 40);
      gpu.queue.writeBuffer(uniform, 0, words);
      const [veil, veilFar, stage, stageFar, depth, above, cutting, all] = targets,
        into = (texture: GPUTexture): GPURenderPassColorAttachment => ({
          view: texture.createView(),
          loadOp: 'clear',
          storeOp: 'store',
        });
      const flat = (what: GPURenderPipeline, target: GPUTexture) => {
        const one = encoder.beginRenderPass({
          colorAttachments: [into(target)],
          timestampWrites: timing('sky'),
        });
        one.setBindGroup(0, groups[0]);
        one.setPipeline(what);
        one.draw(3);
        one.end();
      };
      flat(heaven, above);
      const marching = encoder.beginRenderPass({
        colorAttachments: [into(veil), into(veilFar)],
        timestampWrites: timing('cloud'),
      });
      marching.setBindGroup(0, groups[0]);
      marching.setBindGroup(1, behindGroup!);
      marching.setPipeline(march);
      marching.draw(3);
      marching.end();
      if (cut) {
        flat(slice, cutting);
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [into(stage), into(stageFar)],
        depthStencilAttachment: {
          view: depth.createView(),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
        timestampWrites: timing('land'),
      });
      const cards = (what: GPURenderPipeline, group: number, count: number, instances = 1, start = 0) => {
        pass.setPipeline(what);
        pass.setBindGroup(0, groups[group]);
        pass.draw(count, instances, 0, start);
      };
      pass.setBindGroup(1, skyGroup!);
      pass.setBindGroup(2, materials.group);
      cards(land, 0, 3);
      cards(barn, 0, card * barnCards);
      cards(part, 0, box, boxes.length);
      cards(piece, 1, card, picture.air.count);
      cards(shadow, 0, card, shadows);
      cards(tuft, 0, card, tufts);
      cards(thing, 0, card, standing.length - shadows, shadows);
      pass.end();
      const laid = encoder.beginRenderPass({
        colorAttachments: [into(all)],
        timestampWrites: timing('whole'),
      });
      laid.setBindGroup(0, groups[0]);
      laid.setBindGroup(1, partsGroup!);
      laid.setPipeline(whole);
      laid.draw(3);
      laid.end();
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(done);
      pass.setBindGroup(0, groups[0]);
      pass.setBindGroup(1, doneGroup!);
      pass.draw(3);
    },
    dispose() {
      materials.dispose();
      [uniform, things, built, ...targets].forEach((one) => one.destroy());
    },
  };
}

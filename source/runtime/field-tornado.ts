import wgsl from '../fields/field-tornado.wgsl?raw';
import { tornadoEye, woodRadius } from '../model/tornado';
import { landShader, layLand, thingFloats, thingKinds } from '../model/tornado-land';
import type { ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { TornadoPicture } from './tornado-grid';
import type { WebGpuContext } from './webgpu-context';

/** Pixels across in which the cloud is followed; it is soft, so a larger picture only scales it up. */
const followed = 960;
const distances = 'r16float',
  depths = 'depth24plus',
  // Two triangles a card; the barn has 44 of them (`barn_vertex`).
  card = 6,
  barnCards = 44;

/** Built on first use. */
export async function createFieldTornado(shared: WebGpuContext) {
  const { gpu } = shared.device,
    module = shared.device.createShader(landShader(wgsl)).gpu,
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
      ],
    }),
    parts = gpu.createBindGroupLayout({ entries: [0, 1, 2, 3].map((binding) => texture(binding, '2d')) }),
    // The cloud alone, for the land, which draws into the other two of `parts`.
    cloud = gpu.createBindGroupLayout({ entries: [texture(0, '2d')] }),
    over = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' } as const,
    pipeline = (
      vertex: string,
      fragment: string,
      how: 'whole' | 'march' | 'land' | 'solid' | 'soft' | 'shadow' = 'solid',
    ) =>
      gpu.createRenderPipelineAsync({
        layout: gpu.createPipelineLayout({
          bindGroupLayouts: how === 'whole' ? [scene, parts] : how === 'land' ? [scene, cloud] : [scene],
        }),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets:
            how === 'whole'
              ? [{ format: composeSceneFormat }]
              : [
                  {
                    format: 'rgba16float',
                    ...((how === 'soft' || how === 'shadow') && { blend: { color: over, alpha: over } }),
                  },
                  { format: distances },
                ],
        },
        ...(how !== 'whole' &&
          how !== 'march' && {
            depthStencil: {
              format: depths,
              depthWriteEnabled: how === 'solid' || how === 'soft',
              depthCompare: how === 'land' ? 'always' : 'less',
            },
          }),
      });
  const [march, land, barn, piece, shadow, thing, whole] = await Promise.all([
    pipeline('whole', 'march', 'march'),
    pipeline('whole', 'land', 'land'),
    pipeline('barn', 'barn'),
    pipeline('piece', 'piece'),
    pipeline('thing', 'thing', 'shadow'),
    pipeline('thing', 'thing', 'soft'),
    pipeline('whole', 'whole', 'whole'),
  ]);
  const { things: farm, wood } = layLand(),
    shadows = farm.filter(([, , , kind]) => kind === thingKinds.shadow).length,
    words = new Float32Array(28),
    uniform = gpu.createBuffer({ size: words.byteLength, usage: 0x40 | 0x08 }),
    things = gpu.createBuffer({ size: 4 * thingFloats * (farm.length + wood.length), usage: 0x80 | 0x08 }),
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
    cloudGroup: GPUBindGroup | undefined,
    air: TornadoPicture['air'] | undefined,
    groups: readonly GPUBindGroup[] = [],
    seen = '',
    /** What the cloud and the land were last drawn from, and at which scene time. */
    drawn = '',
    drawnAt = 0,
    standing = 0;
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
      target([wide, high], distances),
      target([width, height], 'rgba16float'),
      target([width, height], distances),
      target([width, height], depths),
    ];
    partsGroup = gpu.createBindGroup({
      layout: parts,
      entries: targets.slice(0, 4).map((one, binding) => ({ binding, resource: one.createView() })),
    });
    cloudGroup = gpu.createBindGroup({
      layout: cloud,
      entries: [{ binding: 0, resource: targets[0].createView() }],
    });
  };
  return {
    /** Draws the cloud and the land on their own, when they have changed; `draw` lays the one over the other. */
    prepare(
      encoder: GPUCommandEncoder,
      picture: TornadoPicture,
      view: ViewTransform,
      timing: (what: string) => GPURenderPassTimestampWrites | undefined,
    ) {
      const { width, height } = view.raster,
        wide = Math.min(width, followed),
        high = Math.ceil((height * wide) / width),
        { eye, ahead, right, up, pixel } = tornadoEye(view),
        { place } = picture.reading,
        [first, second] = picture.swirls,
        from = [...eye, ...(picture.rough ?? [])].join();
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
        ...(picture.rough ?? []),
      ].join();
      if (now === drawn && !(picture.still && Math.abs(picture.time - drawnAt) > 0.015)) {
        return;
      }
      drawn = now;
      drawnAt = picture.time;
      if (seen !== from) {
        seen = from;
        // Cards with soft edges lie over what is behind them, and all of them over the shadows.
        const planted = picture.rough
            ? wood.map(([x, y, ...rest]) => [x + picture.rough![0], y + picture.rough![1], ...rest] as const)
            : [],
          far = ([x, y, , kind]: (typeof farm)[number]) =>
            Math.hypot(x - eye[0], y - eye[1]) + (kind === thingKinds.shadow ? 100 : 0);
        const sorted = [...farm, ...planted].sort((a, b) => far(b) - far(a));
        standing = sorted.length;
        gpu.queue.writeBuffer(things, 0, new Float32Array(sorted.flat()));
      }
      words.set([...eye, picture.time % 3600, ...right, first, ...up, second, ...ahead, pixel]);
      words.set([width, height, wide, high], 16);
      words.set(picture.rough ? [...picture.rough, woodRadius, 1] : [0, 0, 0, 0], 20);
      words.set([place.x, place.y], 24);
      gpu.queue.writeBuffer(uniform, 0, words);
      const [veil, veilFar, stage, stageFar, depth] = targets,
        into = (texture: GPUTexture): GPURenderPassColorAttachment => ({
          view: texture.createView(),
          loadOp: 'clear',
          storeOp: 'store',
        });
      const marching = encoder.beginRenderPass({
        colorAttachments: [into(veil), into(veilFar)],
        timestampWrites: timing('cloud'),
      });
      marching.setBindGroup(0, groups[0]);
      marching.setPipeline(march);
      marching.draw(3);
      marching.end();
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
      pass.setBindGroup(1, cloudGroup!);
      cards(land, 0, 3);
      cards(barn, 0, card * barnCards);
      cards(piece, 1, card, picture.air.count);
      cards(shadow, 0, card, shadows);
      cards(thing, 0, card, standing - shadows, shadows);
      pass.end();
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(whole);
      pass.setBindGroup(0, groups[0]);
      pass.setBindGroup(1, partsGroup!);
      pass.draw(3);
    },
    dispose() {
      [uniform, things, ...targets].forEach((one) => one.destroy());
    },
  };
}

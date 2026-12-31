import light from '../fields/solid-light.wgsl?raw';
import { cornerBytes } from '../model/solid-shapes';
import type { SurfaceName } from '../model/surfaces';
import { composeSceneFormat } from './field-compose';
import { createSurfaces, surfaceShader } from './surfaces';
import type { WebGpuContext } from './webgpu-context';

const /** What is drawn is already as a screen takes it: edges come out even. */
  paint = 'rgba8unorm',
  depths = 'depth32float',
  shadowSize = [4096, 1536] as const,
  /** Bytes of `Eye`. */
  eyeBytes = 128,
  /** Places along each side of the lattice of chance, a power of two. */
  lattice = 64;
/** For `noise3`: at each place its own number and those of its neighbors in y, in z and in both. */
function latticeChances() {
  const last = lattice - 1,
    own = Uint8Array.from({ length: lattice ** 3 }, (_, k) => {
      const mixed = Math.imul(k ^ (k >>> 7), 0x9e3779b1);
      return Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b) >>> 24;
    });
  return Uint8Array.from({ length: 4 * own.length }, (_, k) => {
    const x = (k >> 2) & last,
      y = ((k >> 2) / lattice + (k & 1)) & last,
      z = ((k >> 2) / lattice ** 2 + ((k >> 1) & 1)) & last;
    return own[x + lattice * (y + lattice * z)];
  });
}
/** What a scene's shader is given in front of itself: the photographed surfaces it uses, light and materials. */
export const solidShader = (names: readonly SurfaceName[]) => surfaceShader(names) + light;
/** Bodies as `createSolids` gives them. */
export type SolidBodies = Readonly<{ corners: Uint8Array; indices: Uint32Array; bold: number }>;

/**
 * Draws solid bodies: their shadows, the picture itself, the shade in their corners. The scene brings its own shader behind
 * `solidShader`, whose group 0 is its own, and says what to draw in each pass.
 */
export async function createSolidScene(
  shared: WebGpuContext,
  code: string,
  own: GPUBindGroupLayout,
  names: readonly SurfaceName[],
) {
  const { gpu } = shared.device,
    { gpu: module } = shared.device.createShader(code),
    surfaces = await createSurfaces(shared, names),
    // GPUShaderStage, GPUBufferUsage and GPUTextureUsage values as numbers: the globals are not in this build's types.
    eyes = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
        { binding: 1, visibility: 2, texture: { viewDimension: '3d' } },
      ],
    }),
    shade = gpu.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 2, texture: { sampleType: 'depth' } },
        { binding: 1, visibility: 2, sampler: { type: 'comparison' } },
      ],
    }),
    [done, kept] = [
      [2, 3, 4],
      [2, 3, 4, 5, 6],
    ].map((bindings) =>
      gpu.createBindGroupLayout({
        entries: bindings.map((binding) => ({
          binding,
          visibility: 2,
          texture: binding === 3 ? { sampleType: 'depth' as const } : {},
        })),
      }),
    ),
    over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const,
    corners: GPUVertexBufferLayout = {
      arrayStride: cornerBytes,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'snorm8x4' },
        { shaderLocation: 2, offset: 16, format: 'uint32' },
      ],
    },
    layout = (...groups: GPUBindGroupLayout[]) => gpu.createPipelineLayout({ bindGroupLayouts: groups }),
    whole = layout(own, eyes, surfaces.layout, shade),
    finishing = layout(own, eyes, surfaces.layout, done),
    /** In the picture itself: with solid bodies' corners, or without any. */
    pipeline = (
      vertex: string,
      fragment: string,
      {
        bodies = false,
        darkens = false,
        topology = 'triangle-list',
        constants,
        behind = false,
        again = false,
        unpainted = false,
      }: Readonly<{
        bodies?: boolean;
        /** Lies on what is there: its color comes over it by its cover. */
        darkens?: boolean;
        topology?: GPUPrimitiveTopology;
        constants?: Record<string, number>;
        /** Only where nothing else is. */
        behind?: boolean;
        /** The same bodies over again, for something else about them. */
        again?: boolean;
        /** Only their depths. */
        unpainted?: boolean;
      }> = {},
    ) =>
      gpu.createRenderPipelineAsync({
        layout: whole,
        vertex: {
          module,
          entryPoint: `${vertex}_vertex`,
          ...(bodies && { buffers: [corners] }),
          ...(constants && { constants }),
        },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [
            {
              format: paint,
              ...(darkens && { blend: { color: over, alpha: over } }),
              ...(unpainted && { writeMask: 0 }),
            },
          ],
        },
        primitive: { topology },
        depthStencil: {
          format: depths,
          depthWriteEnabled: !behind && !again && !darkens,
          depthCompare: behind || again ? 'equal' : 'greater',
        },
      }),
    /** Over the finished picture. */
    finish = (
      vertex: string,
      fragment: string,
      topology: GPUPrimitiveTopology = 'triangle-strip',
      format: GPUTextureFormat = composeSceneFormat,
      read: GPUBindGroupLayout = done,
    ) =>
      gpu.createRenderPipelineAsync({
        layout: layout(own, eyes, surfaces.layout, read),
        vertex: { module, entryPoint: `${vertex}_vertex` },
        fragment: {
          module,
          entryPoint: `${fragment}_fragment`,
          targets: [
            { format, ...(topology === 'triangle-strip' && { blend: { color: over, alpha: over } }) },
          ],
        },
        primitive: { topology },
      }),
    [shadow, halved, shades, softened, finished] = await Promise.all([
      gpu.createRenderPipelineAsync({
        layout: layout(own, eyes),
        vertex: { module, entryPoint: 'shadow_vertex', buffers: [corners] },
        primitive: { topology: 'triangle-list' },
        depthStencil: {
          format: depths,
          depthWriteEnabled: true,
          depthCompare: 'greater',
          depthBias: -2,
          depthBiasSlopeScale: -2,
        },
      }),
      gpu.createRenderPipelineAsync({
        layout: finishing,
        vertex: { module, entryPoint: 'finish_vertex' },
        fragment: { module, entryPoint: 'halve_fragment', targets: [] },
        depthStencil: { format: depths, depthWriteEnabled: true, depthCompare: 'always' },
      }),
      finish('finish', 'corners', 'triangle-list', 'rg16float'),
      finish('finish', 'soften', 'triangle-list', 'rg16float'),
      finish('finish', 'finish', 'triangle-list'),
    ]),
    texture = (size: readonly number[], format: GPUTextureFormat) =>
      gpu.createTexture({ size: [...size], format, usage: 0x10 | 0x04 }),
    shadows = texture(shadowSize, depths),
    blank = texture([1, 1], 'rg16float'),
    chances = gpu.createTexture({
      size: [lattice, lattice, lattice],
      dimension: '3d',
      format: 'rgba8unorm',
      usage: 0x04 | 0x02,
    }),
    shadeGroup = gpu.createBindGroup({
      layout: shade,
      entries: [
        { binding: 0, resource: shadows.createView() },
        {
          binding: 1,
          resource: gpu.createSampler({ compare: 'greater', magFilter: 'linear', minFilter: 'linear' }),
        },
      ],
    });
  shared.assertAlive();
  gpu.queue.writeTexture(
    { texture: chances },
    latticeChances(),
    { bytesPerRow: 4 * lattice, rowsPerImage: lattice },
    [lattice, lattice, lattice],
  );
  /** An eye and what is painted for it. */
  function canvas() {
    const eye = gpu.createBuffer({ size: eyeBytes, usage: 0x40 | 0x08 }),
      eyeGroup = gpu.createBindGroup({
        layout: eyes,
        entries: [
          { binding: 0, resource: { buffer: eye } },
          { binding: 1, resource: chances.createView() },
        ],
      });
    let targets: GPUTexture[] = [],
      groups: readonly GPUBindGroup[] = [];
    const begin = (
        encoder: GPUCommandEncoder,
        group: GPUBindGroup,
        color: GPUTexture | undefined,
        deep?: GPUTexture,
        again = false,
      ) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: color ? [{ view: color.createView(), loadOp: 'clear', storeOp: 'store' }] : [],
          ...(deep && {
            depthStencilAttachment: {
              view: deep.createView(),
              depthClearValue: 0,
              depthLoadOp: again ? 'load' : 'clear',
              depthStoreOp: 'store',
            },
          }),
        });
        pass.setBindGroup(0, group);
        pass.setBindGroup(1, eyeGroup);
        return pass;
      },
      /** Bodies into a picture; `again` over their own depths. */
      solid = (
        encoder: GPUCommandEncoder,
        group: GPUBindGroup,
        color: GPUTexture,
        deep: GPUTexture,
        drawing: (pass: GPURenderPassEncoder) => void,
        again = false,
      ) => {
        const pass = begin(encoder, group, color, deep, again);
        pass.setBindGroup(2, surfaces.group);
        pass.setBindGroup(3, shadeGroup);
        drawing(pass);
        pass.end();
      };
    return {
      solid,
      /** True where all is new and empty. */
      resize(width: number, height: number) {
        if (targets[0]?.width === width && targets[0].height === height) {
          return false;
        }
        const old = targets;
        shared.deferCleanup(() => old.forEach((one) => one.destroy()));
        targets = [
          texture([width, height], paint),
          texture([width, height], depths),
          ...([depths, 'rg16float', 'rg16float'] as const).map((format) =>
            texture([Math.ceil(width / 2), Math.ceil(height / 2)], format),
          ),
        ];
        const [picture, depth, half, corner, soft] = targets;
        groups = [
          [depth, blank],
          [half, blank],
          [half, corner],
          [depth, soft],
        ].map((read) =>
          gpu.createBindGroup({
            layout: done,
            entries: [picture, ...read].map((one, k) => ({
              binding: k + 2,
              resource: one.createView(),
            })),
          }),
        );
        return true;
      },
      look: (words: Float32Array<ArrayBuffer>) => gpu.queue.writeBuffer(eye, 0, words),
      /** The shadows, the bodies and the shade in their corners. */
      paint(
        encoder: GPUCommandEncoder,
        group: GPUBindGroup,
        drawing: (pass: GPURenderPassEncoder) => void,
        throwing?: (pass: GPURenderPassEncoder) => void,
      ) {
        const [picture, depth, half, corner, soft] = targets;
        if (throwing) {
          const dark = begin(encoder, group, undefined, shadows);
          dark.setPipeline(shadow);
          throwing(dark);
          dark.end();
        }
        solid(encoder, group, picture, depth, drawing);
        [halved, shades, softened].forEach((what, k) => {
          const last = k
            ? begin(encoder, group, [corner, soft][k - 1])
            : begin(encoder, group, undefined, half);
          last.setBindGroup(2, surfaces.group);
          last.setBindGroup(3, groups[k]);
          last.setPipeline(what);
          last.draw(3);
          last.end();
        });
      },
      /** The picture, its depths and the shade in its corners. */
      get shown(): readonly [GPUTexture, GPUTexture, GPUTexture] {
        return [targets[0], targets[1], targets[4]];
      },
      get finished() {
        return groups[3];
      },
      bind(pass: GPURenderPassEncoder, group: GPUBindGroup, read: GPUBindGroup) {
        pass.setBindGroup(0, group);
        pass.setBindGroup(1, eyeGroup);
        pass.setBindGroup(2, surfaces.group);
        pass.setBindGroup(3, read);
      },
      dispose: () => [...targets, eye].forEach((one) => one.destroy()),
    };
  }
  return {
    module,
    /** For `noise3` in a scene's own kernels. */
    chances,
    pipeline,
    finish,
    /** On the chip; `draw` asks for as many copies as wanted, without what is small where that does not show. */
    bodies({ corners: made, indices, bold }: SolidBodies) {
      const [points, order] = [made, indices].map((data, k) => {
        const buffer = gpu.createBuffer({ size: data.byteLength, usage: (k ? 0x10 : 0x20) | 0x08 });
        gpu.queue.writeBuffer(buffer, 0, data as Uint8Array<ArrayBuffer>);
        return buffer;
      });
      return {
        draw(pass: GPURenderPassEncoder, copies = 1, small = true) {
          pass.setVertexBuffer(0, points);
          pass.setIndexBuffer(order, 'uint32');
          pass.drawIndexed(small ? indices.length : bold, copies);
        },
        dispose() {
          points.destroy();
          order.destroy();
        },
      };
    },
    /** Over a kept picture (`still`). */
    over: (vertex: string, fragment: string, topology?: GPUPrimitiveTopology) =>
      finish(vertex, fragment, topology, composeSceneFormat, kept),
    /** A picture of the scene with its own eye and size. All share the shadows, which one of them draws. */
    picture() {
      const sheet = canvas();
      return {
        /** `words` are `solidEyeWords`; `drawing` draws everything, `throwing` what throws shadows. */
        prepare(
          encoder: GPUCommandEncoder,
          group: GPUBindGroup,
          words: Float32Array<ArrayBuffer>,
          drawing: (pass: GPURenderPassEncoder) => void,
          throwing?: (pass: GPURenderPassEncoder) => void,
        ) {
          sheet.resize(words[14], words[15]);
          sheet.look(words);
          sheet.paint(encoder, group, drawing, throwing);
        },
        /** For what the scene draws with a pipeline of `finish`: it can look up how far off the bodies are. */
        bind: (pass: GPURenderPassEncoder, group: GPUBindGroup) => sheet.bind(pass, group, sheet.finished),
        /** The finished picture; all stays bound for what the scene draws over it. */
        show(pass: GPURenderPassEncoder, group: GPUBindGroup) {
          this.bind(pass, group);
          pass.setPipeline(finished);
          pass.draw(3);
        },
        dispose: sheet.dispose,
      };
    },
    /**
     * A picture whose bodies stand still: they are drawn once for each view and kept, together with how each place answers
     * to a light that changes (`answering`: the same bodies with a pipeline that draws them `again`). Only what moves is
     * drawn every time, into a picture of its own. The scene puts all together with a pipeline of `over`; group 3 has the
     * kept picture as in `finish`, its answer at 5 and what moves at 6.
     */
    still() {
      const sheet = canvas();
      let own_: GPUTexture[] = [],
        group: GPUBindGroup;
      return {
        /** For so large a picture (`words` 14 and 15 of its eye); true where all that was kept is gone. */
        resize(width: number, height: number) {
          if (!sheet.resize(width, height)) {
            return false;
          }
          const old = own_;
          shared.deferCleanup(() => old.forEach((one) => one.destroy()));
          own_ = [paint, paint, depths].map((format) => texture([width, height], format as GPUTextureFormat));
          group = gpu.createBindGroup({
            layout: kept,
            entries: [...sheet.shown, own_[0], own_[1]].map((one, k) => ({
              binding: k + 2,
              resource: one.createView(),
            })),
          });
          return true;
        },
        /** How far off what is kept stands, for the shader of what moves. */
        get depth() {
          return sheet.shown[1];
        },
        prepare(
          encoder: GPUCommandEncoder,
          /** The scene's own group: for what is kept, and for what moves, which may read `depth`. */
          [plain, whole]: readonly [GPUBindGroup, GPUBindGroup],
          words: Float32Array<ArrayBuffer>,
          /** The view or what stands in it is another. */
          changed: boolean,
          draws: Readonly<
            Record<'throwing' | 'drawing' | 'answering' | 'moving', (pass: GPURenderPassEncoder) => void>
          >,
        ) {
          const [answer, moved, near] = own_;
          sheet.look(words);
          if (changed) {
            sheet.paint(encoder, plain, draws.drawing, draws.throwing);
            sheet.solid(encoder, plain, answer, sheet.shown[1], draws.answering, true);
          }
          sheet.solid(encoder, whole, moved, near, draws.moving);
        },
        /** All is bound for the scene's pipelines of `over`. */
        bind: (pass: GPURenderPassEncoder, whole: GPUBindGroup) => sheet.bind(pass, whole, group),
        dispose() {
          own_.forEach((one) => one.destroy());
          sheet.dispose();
        },
      };
    },
    dispose() {
      surfaces.dispose();
      [shadows, blank, chances].forEach((one) => one.destroy());
    },
  };
}

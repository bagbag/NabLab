import fieldWgsl from '../fields/field-rain.wgsl?raw';
import wavesWgsl from '../fields/rain-waves.wgsl?raw';
import skyWgsl from '../fields/rain.wgsl?raw';
import { rainColours, rainKm, rainMap, windColours } from '../model/rain';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import { createFieldRainClose } from './field-rain-close';
import type { RainPicture } from './rain-grid';
import type { WebGpuContext } from './webgpu-context';

/** The land to draw, by the frame of its grid in the world. */
export type FieldRain = RainPicture & Readonly<{ frame: ViewPoint & Readonly<{ size: number }> }>;

/** A colour of the map as light. */
export const linear = (hex: string) =>
  [1, 3, 5].map((k) => (Number.parseInt(hex.slice(k, k + 2), 16) / 255) ** 2.2);
const steps = (name: string, colours: readonly (readonly [number, string])[]) =>
  `fn ${name}(value: f32) -> vec4f {
  var colour = vec4f(0.0);
${colours.map(([from, hex]) => `  if (value >= ${from}) { colour = vec4f(${linear(hex).join(', ')}, 1.0); }`).join('\n')}
  return colour;
}`;
/** `rain_colour(mm)`: the map's colour for an amount of rain, linear, and 0 for none. `wind_colour` is the same for m/s. */
export const rainColoursWgsl = steps('rain_colour', rainColours),
  windColoursWgsl = steps('wind_colour', windColours);

// GPUShaderStage.FRAGMENT as a number: the globals are not in this build's types.
const entry = (binding: number, what: Omit<GPUBindGroupLayoutEntry, 'binding' | 'visibility'>) => ({
  binding,
  visibility: 2,
  ...what,
});

/** Built on first use. */
export async function createFieldRain(shared: WebGpuContext) {
  const { gpu } = shared.device,
    module = shared.device.createShader(
      [skyWgsl, rainColoursWgsl, windColoursWgsl, fieldWgsl, wavesWgsl].join('\n'),
    ).gpu,
    // GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: [
        ...[0, 1].map((binding) => entry(binding, { buffer: { type: 'uniform' } })),
        ...[2, 3].map((binding) => entry(binding, { buffer: { type: 'read-only-storage' } })),
        ...[4, 5].map((binding) => entry(binding, { texture: {} })),
        entry(6, { sampler: {} }),
      ],
    }),
    pipeline = await gpu.createRenderPipelineAsync({
      layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'rain_vertex' },
      fragment: { module, entryPoint: 'rain_fragment', targets: [{ format: composeSceneFormat }] },
      primitive: { topology: 'triangle-list' },
    }),
    // Beyond its edge the land goes on as its own mirror image.
    sampler = gpu.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'mirror-repeat',
      addressModeV: 'mirror-repeat',
    }),
    params = gpu.createBuffer({ size: 48, usage: 0x40 | 0x08 });
  const near = await createFieldRainClose(shared);
  let close = false,
    bound: Readonly<{ sky: GPUBuffer; group: GPUBindGroup }> | undefined;
  shared.assertAlive();
  return {
    /** Writes what `draw` reads. */
    prepare(rain: FieldRain, view: ViewTransform) {
      const { width, height, cssWidth } = view.raster,
        dense = width / cssWidth,
        middle = viewWorldToCss(view, rain.frame),
        map = rainMap(view, rain.frame);
      gpu.queue.writeBuffer(
        params,
        0,
        new Float32Array(
          [
            [middle.x, middle.y, map.middle.x, map.middle.y].map((at) => dense * at),
            [(dense * view.pixelsPerWorld * rain.frame.size) / rainKm, dense * map.radius, height, dense],
            [map.left, map.top, map.width, map.height].map((at) => dense * at),
          ].flat(),
        ),
      );
      close = !!rain.close;
      if (rain.close) {
        near.prepare(rain.close, map.left, view);
      }
      if (bound?.sky !== rain.sky) {
        bound = {
          sky: rain.sky,
          group: gpu.createBindGroup({
            layout,
            entries: [
              { buffer: rain.sky },
              { buffer: params },
              { buffer: rain.path },
              { buffer: rain.echo },
              rain.land,
              rain.rain,
              sampler,
            ].map((resource, binding) => ({ binding, resource })),
          }),
        };
      }
    },
    draw(pass: GPURenderPassEncoder) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bound!.group);
      pass.draw(3);
      if (close) {
        near.draw(pass);
      }
    },
    dispose() {
      params.destroy();
      near.dispose();
    },
  };
}

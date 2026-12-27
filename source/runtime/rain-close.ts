import nearWgsl from '../fields/rain-near.wgsl?raw';
import { closeAir, closeCell, closeNodes, closeRim, mostDrops, type NearDrop } from '../model/rain-close';
import type { WebGpuContext } from './webgpu-context';

/** Steps from one kept echo to the next, and how many are kept. */
const every = 9,
  kept = 240;
/** Steps in a second of the scene: a wave of 3.2 cm swings once in 40. */
const pace = 70;
export const nearConstantsWgsl = `const NODES = vec2i(${closeNodes.join(', ')});
const RIM = ${closeRim};
const CELL = f32(${closeCell});
const EVERY = ${every}u;
const KEPT = ${kept}u;`;

/** What draws the close-up (runtime/field-rain-close.ts). */
export type RainClosePicture = Readonly<{
  now: GPUBuffer;
  last: GPUBuffer;
  drops: GPUBuffer;
  heard: GPUBuffer;
  wave: readonly [step: number, node: number, drops: number, between: number];
}>;

/** Single drops in the beam on a wave grid of their own (fields/rain-near.wgsl). */
export async function createRainClose(context: WebGpuContext) {
  const { gpu } = context.device,
    module = context.device.createShader(`${nearConstantsWgsl}\n${nearWgsl}`).gpu,
    // GPUShaderStage and GPUBufferUsage values as numbers: the globals are not in this build's types.
    layout = gpu.createBindGroupLayout({
      entries: (['uniform', 'storage', 'storage', 'storage', 'read-only-storage', 'storage'] as const).map(
        (type, binding) => ({ binding, visibility: 4, buffer: { type } }),
      ),
    }),
    [sow, step, listen] = await Promise.all(
      ['near_sow', 'near_step', 'near_listen'].map((entryPoint) =>
        gpu.createComputePipelineAsync({
          layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
          compute: { module, entryPoint },
        }),
      ),
    ),
    [across, down] = closeNodes.map((nodes) => nodes + 2 * closeRim),
    storage = (floats: number) => gpu.createBuffer({ size: 4 * floats, usage: 0x80 | 0x08 | 0x04 }),
    params = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 }),
    levels = [storage(across * down), storage(across * down)],
    sown = storage(2 * across * down),
    drops = storage(4 * mostDrops),
    heard = storage(4 + kept),
    groups = [0, 1].map((k) =>
      gpu.createBindGroup({
        layout,
        entries: [params, levels[k], levels[1 - k], sown, drops, heard].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      }),
    );
  let done = 0,
    due = 0,
    wave: RainClosePicture['wave'] = [0, 0, 0, 0];
  return {
    get picture(): RainClosePicture {
      return { now: levels[done % 2], last: levels[1 - (done % 2)], drops, heard, wave };
    },
    heard,
    clear(encoder: GPUCommandEncoder) {
      done = due = 0;
      [...levels, heard].forEach((buffer) => encoder.clearBuffer(buffer));
    },
    /** Lets `seconds` go by with the drops where they are now, in a wave of `mm`. */
    advance(encoder: GPUCommandEncoder, seconds: number, mm: number, near: readonly NearDrop[]) {
      due += pace * seconds;
      const steps = Math.floor(due) - done;
      // Half a node a step.
      wave = [(0.5 * closeCell) / mm, closeCell / mm, near.length, due - Math.floor(due)];
      gpu.queue.writeBuffer(params, 0, new Float32Array([...wave, closeAir, 0, 0, 0]));
      gpu.queue.writeBuffer(
        drops,
        0,
        new Float32Array(
          near.flatMap(({ x, y, width, share }) => [x / closeCell - 0.5, y / closeCell - 0.5, width, share]),
        ),
      );
      if (!steps) {
        return;
      }
      const pass = encoder.beginComputePass(),
        run = (pipeline: GPUComputePipeline, x: number, y: number) => {
          pass.setPipeline(pipeline);
          pass.dispatchWorkgroups(x, y);
        };
      pass.setBindGroup(0, groups[done % 2]);
      run(sow, Math.ceil(across / 8), Math.ceil(down / 8));
      for (let k = 0; k < steps; k++) {
        pass.setBindGroup(0, groups[done % 2]);
        run(step, Math.ceil(across / 8), Math.ceil(down / 8));
        run(listen, 1, 1);
        done++;
      }
      pass.end();
    },
    dispose: () => [params, ...levels, sown, drops, heard].forEach((buffer) => buffer.destroy()),
  };
}

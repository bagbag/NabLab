import lowWgsl from '../fields/loco-low.wgsl?raw';
import { exhaustShared, type LocoExhaust } from './loco-exhaust';
import { steamPictureConstants } from './steam-grid';
import type { WebGpuContext } from './webgpu-context';

/** Slots for puffs of each of the 13 outlets low on the engine, s that each is kept, and bytes of one. By then it has long dried. */
export const lowPuffs = { each: 1536, outlets: 13, life: 4, bytes: 64 } as const;
export const lowShared = `const LOW_EACH = ${lowPuffs.each}u;
const LOW_LIFE: f32 = ${lowPuffs.life};
const LOW_HOT = 105.0; // °C that the steam has left once it is as slack as the air
/** A puff. \`p\`: from the engine; \`v\`: over the ground, m/s; \`wide\`: of the plume there, m; \`share\`: kg of steam in a kg of its air;
 * \`drops\`: of that steam, the part that is drops; \`aside\`: where in the plume it lies, in shares of its width;
 * \`size\`: how large it is among the others, 0 to 1. */
struct Tuft { p: vec3f, wide: f32, v: vec3f, share: f32, aside: vec3f, kg: f32, drops: f32, age: f32, seed: f32, size: f32 }
`;

/** The steam from cocks, relief valves, glands and overflow (fields/loco-low.wgsl), in the wind of `exhaust`. */
export async function createLocoLow(shared: WebGpuContext, exhaust: LocoExhaust) {
  const { gpu } = shared.device,
    module = gpu.createShaderModule({
      code: [steamPictureConstants, exhaustShared, lowShared, lowWgsl].join('\n'),
    }),
    move = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'low_move' },
    }),
    count = lowPuffs.each * lowPuffs.outlets,
    asked = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 }),
    puffs = gpu.createBuffer({ size: lowPuffs.bytes * count, usage: 0x80 | 0x04 }),
    [evenly, ending] = (['repeat', 'clamp-to-edge'] as const).map((mode) =>
      gpu.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: mode,
        addressModeV: mode,
        addressModeW: mode,
      }),
    );
  let bound: Readonly<{ machine: GPUBuffer; group: GPUBindGroup }> | undefined, last: number | undefined;
  shared.assertAlive();
  return {
    puffs,
    count,
    /** Brings the puffs to the engine's `time`, s; anew where that went back or far ahead. */
    step(encoder: GPUCommandEncoder, machine: GPUBuffer, time: number) {
      const passed = last === undefined ? 0 : time - last,
        fresh = last === undefined || passed < 0 || passed > 0.5 || bound?.machine !== machine;
      if (!fresh && passed === 0) {
        return;
      }
      last = time;
      if (bound?.machine !== machine) {
        bound = {
          machine,
          group: gpu.createBindGroup({
            layout: move.getBindGroupLayout(0),
            entries: [
              ...[asked, machine, exhaust.stream, puffs].map((buffer, binding) => ({
                binding,
                resource: { buffer },
              })),
              { binding: 4, resource: exhaust.wind.createView() },
              { binding: 5, resource: exhaust.eddies.createView() },
              { binding: 6, resource: evenly },
              { binding: 7, resource: ending },
            ],
          }),
        };
      }
      const turns = time / lowPuffs.life;
      gpu.queue.writeBuffer(
        asked,
        0,
        new Float32Array([fresh ? 0 : passed, turns % 1, Math.floor(turns), +fresh, time % 64]),
      );
      const pass = encoder.beginComputePass();
      pass.setPipeline(move);
      pass.setBindGroup(0, bound.group);
      pass.dispatchWorkgroups(count / 64);
      pass.end();
    },
    dispose() {
      [asked, puffs].forEach((one) => one.destroy());
    },
  };
}

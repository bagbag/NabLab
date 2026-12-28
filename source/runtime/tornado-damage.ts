import wgsl from '../fields/tornado-damage.wgsl?raw';
import { tornadoNumbers, tornadoScale } from '../model/tornado';
import { tornadoDamage, type TornadoDamage } from '../model/tornado-damage';
import { landShader, thingFloats, type TornadoLand } from '../model/tornado-land';
import type { TornadoAir } from './tornado-air';
import type { WebGpuContext } from './webgpu-context';

export type DamageReading = TornadoDamage &
  Readonly<{
    /** The strongest wind that any place on the ground has felt, in m/s. */
    felt: number;
  }>;

/** Goes over the land after the storm, as surveyors do: reads what has broken, unless the last answer is still on its way. */
export async function createDamageSurvey(context: WebGpuContext, land: TornadoLand, air: TornadoAir) {
  const { gpu } = context.device,
    pipeline = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: context.device.createShader(landShader(wgsl)).gpu, entryPoint: 'count' },
    }),
    // Storage 0x80, to copy into 0x08, from 0x04, to read 0x01: the globals are not in this build's types.
    trees = gpu.createBuffer({ size: 16 * land.trees.length, usage: 0x80 | 0x08 }),
    found = gpu.createBuffer({ size: 12, usage: 0x80 | 0x08 | 0x04 }),
    flights = 4 * thingFloats * air.count,
    staging = gpu.createBuffer({ size: 16 + flights, usage: 0x08 | 0x01 }),
    group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: air.felts.createView() },
        { binding: 1, resource: gpu.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
        { binding: 2, resource: { buffer: trees } },
        { binding: 3, resource: { buffer: found } },
      ],
    }),
    marks = Number(tornadoNumbers.MARKS);
  gpu.queue.writeBuffer(trees, 0, new Float32Array(land.trees.flatMap((tree) => [...tree, 0])));
  let waits = false,
    disposed = false,
    asked = 0;
  return {
    /** Answers for a storm that has begun anew are dropped. */
    forget: () => void asked++,
    look(onFound: (damage: DamageReading) => void) {
      if (waits) {
        return;
      }
      waits = true;
      const own = asked,
        encoder = gpu.createCommandEncoder();
      encoder.clearBuffer(found);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(Math.max(land.trees.length, marks ** 2) / 64));
      pass.end();
      encoder.copyBufferToBuffer(found, 0, staging, 0, 12);
      encoder.copyBufferToBuffer(air.flights, 0, staging, 16, flights);
      context.submit(encoder);
      staging.mapAsync(0x01).then(
        () => {
          waits = false;
          if (disposed) {
            return;
          }
          const all = staging.getMappedRange(),
            [uprooted, snapped, felt] = new Uint32Array(all, 0, 3),
            states = new Float32Array(all, 16);
          if (own === asked) {
            onFound({
              ...tornadoDamage(land, (piece) => states[thingFloats * piece + 3] > 0, { uprooted, snapped }),
              felt: (felt / 1000) * tornadoScale.speed,
            });
          }
          staging.unmap();
        },
        // Disposal destroys the staging buffer under a pending read.
        () => (waits = false),
      );
    },
    dispose() {
      disposed = true;
      context.deferCleanup(() => [trees, found, staging].forEach((one) => one.destroy()));
    },
  };
}

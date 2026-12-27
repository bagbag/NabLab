import type { WebGpuContext } from './webgpu-context';

/** Seconds of the scene between two looks at the flames. */
const lookSeconds = 0.06;
/** Counted in this share of a unit. */
const units = 1e6;

const wgsl = `
struct Air { offset: u32, across: u32, up: u32, cell: f32, }
@group(0) @binding(0) var<uniform> air: Air;
@group(0) @binding(1) var<storage, read> outputs: array<f32>;
@group(0) @binding(2) var<storage, read_write> sums: array<atomic<u32>, 2>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= air.across || id.y >= air.up) { return; }
  let heat = max(0.0, outputs[air.offset + id.y * air.across + id.x]);
  let more = u32(heat * air.cell * air.cell * ${units.toExponential()} + 0.5);
  if (more > 0u) { atomicAdd(&sums[u32(2u * id.x >= air.across)], more); }
}`;

/** Listens to a fire: looks now and then how much heat is in the air on its left and right, without holding up a frame. */
export function createFireEar(context: WebGpuContext) {
  const { gpu } = context.device,
    pipeline = gpu.createComputePipeline({
      layout: 'auto',
      compute: { module: context.device.createShader(wgsl).gpu, entryPoint: 'main' },
    }),
    words = gpu.createBuffer({ size: 16, usage: 0x40 | 0x08 }),
    sums = gpu.createBuffer({ size: 8, usage: 0x80 | 0x04 | 0x08 }),
    staging = gpu.createBuffer({ size: 8, usage: 0x01 | 0x08 });
  let heat: readonly number[] = [0, 0],
    looked = -Infinity,
    pending = false;
  /** `source` holds the heat from the word `offset` on, `across` × `up` nodes a `cell` apart. */
  return (
    since: number,
    source: GPUBuffer,
    offset: number,
    [across, up]: readonly [number, number],
    cell: number,
  ): readonly number[] => {
    if (since < looked) {
      heat = [0, 0];
      looked = -Infinity;
    }
    if (!pending && since - looked >= lookSeconds) {
      const asked = (looked = since),
        data = new ArrayBuffer(16);
      new Uint32Array(data).set([offset, across, up]);
      new Float32Array(data)[3] = cell;
      gpu.queue.writeBuffer(words, 0, data);
      const encoder = gpu.createCommandEncoder();
      encoder.clearBuffer(sums);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        gpu.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [words, source, sums].map((buffer, binding) => ({ binding, resource: { buffer } })),
        }),
      );
      pass.dispatchWorkgroups(Math.ceil(across / 8), Math.ceil(up / 8));
      pass.end();
      encoder.copyBufferToBuffer(sums, 0, staging, 0, 8);
      context.submit(encoder);
      pending = true;
      staging
        .mapAsync(0x01)
        .then(() => {
          const read = Array.from(new Uint32Array(staging.getMappedRange()), (sum) => sum / units);
          staging.unmap();
          // A Restart meanwhile starts over.
          if (asked <= looked) {
            heat = read;
          }
        })
        .catch(() => {
          // The fire goes on without a sound.
        })
        .finally(() => (pending = false));
    }
    return heat;
  };
}

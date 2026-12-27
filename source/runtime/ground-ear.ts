import type { WebGpuContext } from './webgpu-context';

/** Scene seconds between two looks. */
const lookSeconds = 0.06;
/** Counted in this share of a unit. */
const units = 1000;

// Just under the soil: the squeeze and the shear that run through there, both as fields/city-rock.wgsl gives them. The picture of
// the rock reaches far to both sides, so its middle half is what lies under the street.
const wgsl = `
@group(0) @binding(0) var rock: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> sums: array<atomic<u32>, 4>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(rock);
  if (id.x >= size.x / 2u) { return; }
  let side = 2u * u32(2u * id.x >= size.x / 2u);
  let waves = textureLoad(rock, vec2u(size.x / 4u + id.x, size.y / 16u), 0).xy;
  atomicAdd(&sums[side], u32(${units}.0 * min(length(waves), 100.0)));
  atomicAdd(&sums[side + 1u], 1u);
}`;

/** Listens to the ground under a street: reads now and then how hard it shakes on the left and on the right. */
export function createGroundEar(context: WebGpuContext) {
  const { gpu } = context.device,
    pipeline = gpu.createComputePipeline({
      layout: 'auto',
      compute: { module: context.device.createShader(wgsl).gpu, entryPoint: 'main' },
    }),
    sums = gpu.createBuffer({ size: 16, usage: 0x80 | 0x04 | 0x08 }),
    staging = gpu.createBuffer({ size: 16, usage: 0x01 | 0x08 });
  let speeds: readonly number[] = [0, 0],
    looked = -Infinity,
    pending = false;
  return (since: number, rock: GPUTexture): readonly number[] => {
    if (since < looked) {
      speeds = [0, 0];
      looked = -Infinity;
    }
    if (!pending && since - looked >= lookSeconds) {
      const asked = (looked = since),
        encoder = gpu.createCommandEncoder();
      encoder.clearBuffer(sums);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        gpu.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: rock.createView() },
            { binding: 1, resource: { buffer: sums } },
          ],
        }),
      );
      pass.dispatchWorkgroups(Math.ceil(rock.width / 128));
      pass.end();
      encoder.copyBufferToBuffer(sums, 0, staging, 0, 16);
      context.submit(encoder);
      pending = true;
      staging
        .mapAsync(0x01)
        .then(() => {
          const [left, few, right, many] = new Uint32Array(staging.getMappedRange());
          // A Restart meanwhile starts over.
          if (asked <= looked) {
            speeds = [left / units / Math.max(1, few), right / units / Math.max(1, many)];
          }
          staging.unmap();
        })
        .catch(() => {
          // The ground goes on without a sound.
        })
        .finally(() => (pending = false));
    }
    return speeds;
  };
}

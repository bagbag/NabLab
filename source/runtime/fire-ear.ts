import { flameHeight, type FireHeat } from '../model/fire-sound';
import { heardShareWgsl, type HeardAt } from './heard-share';
import type { WebGpuContext } from './webgpu-context';

/** Seconds of the scene between two looks at the flames. */
const lookSeconds = 0.06;
/** Counted in this share of a unit. */
const units = 1e8,
  /** The hottest is kept in this share of a unit. */
  heats = 1e4;
/** The world's length that a microphone keeps at least from the flames. */
const least = 0.1;

const wgsl = `
struct Air { offset: u32, across: u32, up: u32, cell: f32, at: vec2f, start: vec2f, }
@group(0) @binding(0) var<uniform> air: Air;
@group(0) @binding(1) var<storage, read> outputs: array<f32>;
@group(0) @binding(2) var<storage, read_write> sums: array<atomic<u32>, 4>;
${heardShareWgsl}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= air.across || id.y >= air.up) { return; }
  let heat = max(0.0, outputs[air.offset + id.y * air.across + id.x]);
  let whole = heat * air.cell * air.cell * ${units.toExponential()};
  let cell = vec2f(id.xy);
  let more = u32(whole * heard_share(cell, air.at, air.start, ${least} / air.cell) + 0.5);
  if (more > 0u) { atomicAdd(&sums[heard_ear(cell, air.at)], more); }
  // The grid ends at the ground.
  if (id.y == air.up - 1u - u32(${flameHeight} / air.cell)) { atomicMax(&sums[3], u32(heat * ${heats.toExponential()})); }
  if (whole >= 0.5) { atomicAdd(&sums[2], u32(whole + 0.5)); }
}`;

const cold: FireHeat = { heard: [0, 0], all: 0, hottest: 0 };

/** Listens to a fire: looks now and then how much heat is in the air to the left and right of its microphone, without holding up a frame. */
export function createFireEar(context: WebGpuContext) {
  const { gpu } = context.device,
    pipeline = gpu.createComputePipeline({
      layout: 'auto',
      compute: { module: context.device.createShader(wgsl).gpu, entryPoint: 'main' },
    }),
    words = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 }),
    sums = gpu.createBuffer({ size: 16, usage: 0x80 | 0x04 | 0x08 }),
    staging = gpu.createBuffer({ size: 16, usage: 0x01 | 0x08 });
  let heat = cold,
    looked = -Infinity,
    pending = false;
  /** `source` holds the heat from the word `offset` on, `across` × `up` nodes a `cell` apart. */
  return (
    since: number,
    source: GPUBuffer,
    offset: number,
    [across, up]: readonly [number, number],
    cell: number,
    places: HeardAt,
  ): FireHeat => {
    if (since < looked) {
      heat = cold;
      looked = -Infinity;
    }
    if (!pending && since - looked >= lookSeconds) {
      const asked = (looked = since),
        data = new ArrayBuffer(32);
      new Uint32Array(data).set([offset, across, up]);
      new Float32Array(data).set([cell, ...places.flat()], 3);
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
      encoder.copyBufferToBuffer(sums, 0, staging, 0, 16);
      context.submit(encoder);
      pending = true;
      staging
        .mapAsync(0x01)
        .then(() => {
          const [left, right, all, hottest] = Array.from(
            new Uint32Array(staging.getMappedRange()),
            (sum, k) => sum / (k < 3 ? units : heats),
          );
          staging.unmap();
          // A Restart meanwhile starts over.
          if (asked <= looked) {
            heat = {
              heard: [left, right],
              all,
              // As slow as a thin thermocouple, which takes a second to follow a flame.
              hottest: heat.all
                ? heat.hottest + (hottest - heat.hottest) * (1 - Math.exp(-lookSeconds))
                : hottest,
            };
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

import type { Surf } from '../model/steady-sound';
import { heardShareWgsl, type HeardAt } from './heard-share';
import type { WebGpuContext } from './webgpu-context';

/** Seconds of the scene between two looks at the water. */
const lookSeconds = 0.06;
/** Counted in this share of a unit, so that a whole sea still fits into 32 bits. */
const units = 1e9;
/** Seconds in which the foam that a wave leaves goes. */
const foamSeconds = 0.9;
/** The world's length that a microphone keeps at least from the water that breaks: it hangs over it. */
const least = 0.08;

// Where water piles up faster than a wave could carry it, it breaks (as fields/grid-shallow-water.wgsl has it for its
// foam). The energy it loses is
// that of the water that piles up.
const wgsl = `
struct Surf { offset: u32, across: u32, up: u32, cell: f32, at: vec2f, start: vec2f, }
@group(0) @binding(0) var<uniform> surf: Surf;
@group(0) @binding(1) var<storage, read> outputs: array<f32>;
@group(0) @binding(2) var<storage, read_write> sums: array<atomic<u32>, 2>;
${heardShareWgsl}
fn depth(p: vec2u) -> f32 { return outputs[surf.offset + surf.across * surf.up + p.y * surf.across + p.x]; }
fn speed(p: vec2u) -> vec2f {
  let at = surf.offset + 2u * (surf.across * surf.up + p.y * surf.across + p.x);
  return vec2f(outputs[at], outputs[at + 1u]);
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.xy + 1u;
  if (p.x + 1u >= surf.across || p.y + 1u >= surf.up) { return; }
  let h = depth(p);
  if (h < 5e-4) { return; }
  let w = p - vec2u(1u, 0u);
  let e = p + vec2u(1u, 0u);
  let s = p - vec2u(0u, 1u);
  let n = p + vec2u(0u, 1u);
  let rise = 0.5 * (depth(w) * speed(w).x - depth(e) * speed(e).x + depth(s) * speed(s).y - depth(n) * speed(n).y) / surf.cell;
  let c = sqrt(h);
  let breaks = smoothstep(0.04, 0.16, rise * surf.cell / (h * c)) * h * rise;
  // By chance up or down, so that many small shares are not all lost.
  let chance = fract(52.9829189 * fract(dot(vec2f(p), vec2f(0.06711056, 0.00583715))));
  let heard = breaks * heard_share(vec2f(p), surf.at, surf.start, ${least} / surf.cell);
  let more = u32(heard * surf.cell * surf.cell * ${units.toExponential()} + chance);
  if (more > 0u) { atomicAdd(&sums[heard_ear(vec2f(p), surf.at)], more); }
}`;

/** Listens to a sea seen from above: looks now and then where it breaks, without holding up a frame for it. */
export function createSurfEar(context: WebGpuContext) {
  const { gpu } = context.device,
    pipeline = gpu.createComputePipeline({
      layout: 'auto',
      compute: { module: context.device.createShader(wgsl).gpu, entryPoint: 'main' },
    }),
    words = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 }),
    sums = gpu.createBuffer({ size: 8, usage: 0x80 | 0x04 | 0x08 }),
    staging = gpu.createBuffer({ size: 8, usage: 0x01 | 0x08 });
  let reading: Surf | undefined,
    readAt = 0,
    looked = -Infinity,
    pending = false;
  /** `source` holds the water's outputs from the word `offset` on, `across` × `up` nodes a `cell` apart. */
  return (
    since: number,
    source: GPUBuffer,
    offset: number,
    [across, up]: readonly [number, number],
    cell: number,
    places: HeardAt,
  ): Surf | undefined => {
    if (since < looked) {
      reading = undefined;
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
      encoder.copyBufferToBuffer(sums, 0, staging, 0, 8);
      context.submit(encoder);
      pending = true;
      staging
        .mapAsync(0x01)
        .then(() => {
          const breaking = Array.from(new Uint32Array(staging.getMappedRange()), (sum) => sum / units);
          staging.unmap();
          // A Restart meanwhile starts over.
          if (asked <= looked) {
            const stays = Math.exp((readAt - asked) / foamSeconds);
            reading = {
              breaking,
              foam: breaking.map((much, k) => much + stays * ((reading?.foam[k] ?? much) - much)),
            };
            readAt = asked;
          }
        })
        .catch(() => {
          // The sea goes on without a sound.
        })
        .finally(() => (pending = false));
    }
    return reading;
  };
}

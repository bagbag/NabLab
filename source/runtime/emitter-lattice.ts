import { complexComputeWgsl } from './complex-compute';
import { emitterClocks, packComplexProducer } from './complex-plan';
// Fills each emitter's Detail lattice in `gridOutputs` with its exact field (docs/field-experiments.md, exact view):
// the time integral per node, which fp_emitter (runtime/field-wgsl.ts) reconstructs per point by Catmull-Rom.
import type { FieldNumericDescriptor } from './field-plan';
import type { WebGpuContext } from './webgpu-context';

type EmitterDescriptor = Extract<FieldNumericDescriptor, { kind: 'complex-emitter' }>;
const jobWords = 28;

const fillWgsl = /* wgsl */ `${complexComputeWgsl}
@group(0) @binding(0) var<storage,read> job:array<u32,${jobWords}>;
@group(0) @binding(1) var<storage,read_write> lattice:array<f32>;
fn job_f(i:u32)->f32 { return bitcast<f32>(job[i]); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3<u32>,@builtin(num_workgroups) groups:vec3<u32>) {
  let node=id.y*groups.x*64u+id.x; let nx=job[22]; let ny=job[23];
  if(node>=nx*ny) { return; }
  let term=ComplexTerm(job[0],bitcast<i32>(job[1]),bitcast<i32>(job[2]),bitcast<i32>(job[3]),vec2<f32>(job_f(4u),job_f(5u)),
    job_f(6u),job_f(7u),vec4<f32>(job_f(8u),job_f(9u),job_f(10u),job_f(11u)),vec4<f32>(job_f(12u),job_f(13u),job_f(14u),job_f(15u)),
    vec4<f32>(job_f(16u),job_f(17u),job_f(18u),job_f(19u)));
  let world=vec2<f32>(f32(bitcast<i32>(job[24])+i32(node%nx)),f32(bitcast<i32>(job[25])+i32(node/nx)))*job_f(26u);
  let value=cx_term(term,world,job_f(20u),job_f(21u));
  lattice[job[27]+2u*node]=value.x; lattice[job[27]+2u*node+1u]=value.y;
}`;

export type EmitterLatticeFill = Readonly<{
  /** Queues one fill per emitter with a lattice; in queue order before the field evaluation that reads them. */
  fill(descriptors: Iterable<FieldNumericDescriptor>, target: GPUBuffer): void;
  dispose(): void;
}>;

/** The pipeline compiles at the first lattice, so scenes without emitters never build it. */
export function createEmitterLatticeFill(context: WebGpuContext): EmitterLatticeFill {
  const gpu = context.device.gpu;
  let pipeline: GPUComputePipeline | undefined;
  const jobs: GPUBuffer[] = [];
  return {
    fill(descriptors, target) {
      const emitters = [...descriptors].filter(
        (
          descriptor,
        ): descriptor is EmitterDescriptor & { lattice: NonNullable<EmitterDescriptor['lattice']> } =>
          descriptor.kind === 'complex-emitter' && descriptor.lattice !== undefined,
      );
      if (!emitters.length) {
        return;
      }
      pipeline ??= gpu.createComputePipeline({
        layout: 'auto',
        compute: { module: gpu.createShaderModule({ code: fillWgsl }), entryPoint: 'main' },
      });
      const encoder = gpu.createCommandEncoder(),
        pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      emitters.forEach(({ producer, frame, sceneTime, lattice }, k) => {
        const words = new ArrayBuffer(jobWords * 4),
          view = new DataView(words),
          clocks = emitterClocks(producer, sceneTime);
        new Uint8Array(words).set(new Uint8Array(packComplexProducer(producer, frame).records));
        view.setFloat32(80, clocks.carrier, true);
        view.setFloat32(84, clocks.sinceStart, true);
        view.setUint32(88, lattice.nx, true);
        view.setUint32(92, lattice.ny, true);
        view.setInt32(96, lattice.i0, true);
        view.setInt32(100, lattice.j0, true);
        view.setFloat32(104, lattice.h, true);
        view.setUint32(108, lattice.wordOffset, true);
        jobs[k] ??= gpu.createBuffer({ size: jobWords * 4, usage: 128 | 8 });
        gpu.queue.writeBuffer(jobs[k], 0, words);
        pass.setBindGroup(
          0,
          gpu.createBindGroup({
            layout: pipeline!.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: jobs[k] } },
              { binding: 1, resource: { buffer: target } },
            ],
          }),
        );
        const groups = Math.ceil((lattice.nx * lattice.ny) / 64),
          x = Math.min(groups, 65535);
        pass.dispatchWorkgroups(x, Math.ceil(groups / x));
      });
      pass.end();
      gpu.queue.submit([encoder.finish()]);
    },
    dispose() {
      jobs.splice(0).forEach((job) => job.destroy());
    },
  };
}

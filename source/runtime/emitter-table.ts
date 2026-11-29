import { complexComputeWgsl } from './complex-compute';
import { emitterClocks, packComplexProducer } from './complex-plan';
// Fills each emitter's distance table in `gridOutputs` with its exact view (docs/field-experiments.md, exact view):
// emitter_field per node, which fp_emitter (runtime/field-wgsl.ts) reconstructs per point by Catmull-Rom.
import type { FieldNumericDescriptor } from './field-plan';
import type { WebGpuContext } from './webgpu-context';

type EmitterDescriptor = Extract<FieldNumericDescriptor, { kind: 'complex-emitter' }>;
const jobWords = 26;

const fillWgsl = /* wgsl */ `${complexComputeWgsl}
@group(0) @binding(0) var<storage,read> job:array<u32,${jobWords}>;
@group(0) @binding(1) var<storage,read_write> table:array<f32>;
fn job_f(i:u32)->f32 { return bitcast<f32>(job[i]); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3<u32>,@builtin(num_workgroups) groups:vec3<u32>) {
  let node=id.y*groups.x*64u+id.x;
  if(node>=job[23]) { return; }
  let term=ComplexTerm(job[0],bitcast<i32>(job[1]),bitcast<i32>(job[2]),bitcast<i32>(job[3]),vec2<f32>(job_f(4u),job_f(5u)),
    job_f(6u),job_f(7u),vec4<f32>(job_f(8u),job_f(9u),job_f(10u),job_f(11u)),vec4<f32>(job_f(12u),job_f(13u),job_f(14u),job_f(15u)),
    vec4<f32>(job_f(16u),job_f(17u),job_f(18u),job_f(19u)));
  let value=emitter_field(cx_emitter(term),f32(job[22]+node)*job_f(24u),job_f(21u),job_f(20u),f32(term.l));
  table[job[25]+2u*node]=value.x; table[job[25]+2u*node+1u]=value.y;
}`;

export type EmitterTableFill = Readonly<{
  /** Queues one fill per emitter with a table; in queue order before the field evaluation that reads them. */
  fill(descriptors: Iterable<FieldNumericDescriptor>, target: GPUBuffer): void;
  /** Admits the table publisher before any shared field or grid values are overwritten. */
  prepareFill(descriptors: Iterable<FieldNumericDescriptor>, target: GPUBuffer): Promise<() => void>;
  dispose(): void;
}>;

/** The pipeline compiles at the first table, so scenes without emitters never build it. */
export function createEmitterTableFill(context: WebGpuContext): EmitterTableFill {
  const gpu = context.device.gpu;
  let pipeline: GPUComputePipeline | undefined;
  const jobs: GPUBuffer[] = [];
  const tableEmitters = (descriptors: Iterable<FieldNumericDescriptor>) =>
    [...descriptors].filter(
      (descriptor): descriptor is EmitterDescriptor & { table: NonNullable<EmitterDescriptor['table']> } =>
        descriptor.kind === 'complex-emitter' && descriptor.table !== undefined,
    );
  const pipelineDescriptor = (): GPUComputePipelineDescriptor => ({
    layout: 'auto',
    compute: { module: gpu.createShaderModule({ code: fillWgsl }), entryPoint: 'main' },
  });
  const jobBuffer = () => gpu.createBuffer({ size: jobWords * 4, usage: 128 | 8 });
  const plan = (emitters: ReturnType<typeof tableEmitters>, target: GPUBuffer) => {
    const prepared = emitters.map(({ producer, frame, sceneTime, table }, k) => {
      const words = new ArrayBuffer(jobWords * 4);
      const view = new DataView(words);
      const clocks = emitterClocks(producer, sceneTime);
      new Uint8Array(words).set(new Uint8Array(packComplexProducer(producer, frame).records));
      view.setFloat32(80, clocks.carrier, true);
      view.setFloat32(84, clocks.sinceStart, true);
      view.setUint32(88, table.first, true);
      view.setUint32(92, table.count, true);
      view.setFloat32(96, table.h, true);
      view.setUint32(100, table.wordOffset, true);
      const group = gpu.createBindGroup({
        layout: pipeline!.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: jobs[k] } },
          { binding: 1, resource: { buffer: target } },
        ],
      });
      const groups = Math.ceil(table.count / 64);
      const x = Math.min(groups, context.capabilities.limits.maxComputeWorkgroupsPerDimension);
      const y = Math.ceil(groups / x);
      if (y > context.capabilities.limits.maxComputeWorkgroupsPerDimension) {
        throw Error('Emitter table exceeds the device dispatch limits');
      }
      return { words, group, x, y };
    });
    return () => {
      const encoder = gpu.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline!);
      prepared.forEach(({ words, group, x, y }, k) => {
        gpu.queue.writeBuffer(jobs[k], 0, words);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(x, y);
      });
      pass.end();
      gpu.queue.submit([encoder.finish()]);
    };
  };
  return {
    fill(descriptors, target) {
      const emitters = tableEmitters(descriptors);
      if (emitters.length) {
        pipeline ??= gpu.createComputePipeline(pipelineDescriptor());
        while (jobs.length < emitters.length) {
          jobs.push(jobBuffer());
        }
        plan(emitters, target)();
      }
    },
    async prepareFill(descriptors, target) {
      const emitters = tableEmitters(descriptors);
      if (!emitters.length) {
        return () => {};
      }
      pipeline ??= await gpu.createComputePipelineAsync(pipelineDescriptor());
      if (jobs.length < emitters.length) {
        const staged: GPUBuffer[] = [];
        gpu.pushErrorScope('out-of-memory');
        try {
          let failed: GPUError | null;
          try {
            while (jobs.length + staged.length < emitters.length) {
              staged.push(jobBuffer());
            }
          } finally {
            failed = await gpu.popErrorScope();
          }
          if (failed) {
            throw Error(`Emitter table jobs could not be reserved: ${failed.message}`);
          }
          jobs.push(...staged);
        } catch (error) {
          staged.forEach((buffer) => buffer.destroy());
          throw error;
        }
      }
      return plan(emitters, target);
    },
    dispose() {
      jobs.splice(0).forEach((job) => job.destroy());
    },
  };
}

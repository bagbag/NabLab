import type { Buffer } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import distanceFieldWgsl from '../../fields/distance-field.wgsl?raw';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { distanceReference, type Point } from '../fixtures/distance-wgsl-reference';

let context: WebGpuContext | undefined;
const buffers: Buffer[] = [];
afterEach(() => {
  for (const buffer of buffers.splice(0)) {
    buffer.destroy();
  }
  context?.dispose();
  context = undefined;
});

async function run(points: readonly (readonly [number, number, number?])[]) {
  context = await createWebGpuContext();
  const inputs = new Float32Array(points.length * 4);
  points.forEach(([x, y, degenerate = 0], index) => inputs.set([x, y, degenerate, 0], index * 4));
  const input = context.device.createBuffer({ size: inputs.byteLength, usage: ['storage', 'copy_dst'] });
  const outputBytes = points.length * 6 * 16;
  const output = context.device.createBuffer({ size: outputBytes, usage: ['storage', 'copy_src'] });
  const readback = context.device.createBuffer({ size: outputBytes, usage: ['copy_dst', 'copy_src'] });
  buffers.push(input, output, readback);
  input.write(inputs);

  return context.run((scope) =>
    scope(async () => {
      const gpu = context!.device.gpu;
      const module = gpu.createShaderModule({
        code: `${distanceFieldWgsl}
@group(0) @binding(0) var<storage,read> probes:array<vec4<f32>>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4<f32>>;
fn field(p:vec2<f32>) -> f32 {
  let a=df_circle(p,0.45);
  let b=df_box(p-vec2<f32>(0.35,0.0),vec2<f32>(0.35,0.25));
  return df_smoothUnion(a,b,0.2);
}
@compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id:vec3<u32>) {
  if(id.x>=arrayLength(&probes)){return;}
  let point=probes[id.x];
  let p=point.xy;
  let circle=df_circle(p,0.45);
  let box=df_box(p,vec2<f32>(0.35,0.25));
  var capsule=df_capsule(p,vec2<f32>(-0.3,0.1),vec2<f32>(0.3,0.1),0.2);
  if(point.z>0.5){capsule=df_capsule(p,vec2<f32>(0.0),vec2<f32>(0.0),0.2);}
  let unionValue=df_smoothUnion(circle,box,0.2);
  let intersection=df_smoothIntersection(circle,box,0.2);
  let subtraction=df_smoothSubtraction(circle,box,0.2);
  let warped=df_warpPoint(p,vec2<f32>(0.25,-0.5),0.4);
  let gradient=df_heightGradient(vec4<f32>(0.1,0.5,-0.1,0.3),vec2<f32>(0.2,0.4));
  let normal=df_heightNormal(gradient,0.75);
  let light=df_compassLight(315.0,42.0);
  let shade=df_hillshade(normal,light,0.25);
  let h=0.001;
  let finalGradient=vec2<f32>(field(p+vec2<f32>(h,0.0))-field(p-vec2<f32>(h,0.0)),field(p+vec2<f32>(0.0,h))-field(p-vec2<f32>(0.0,h)))/(2.0*h);
  let finalNormal=df_heightNormal(finalGradient,0.75);
  let offset=id.x*6u;
  results[offset]=vec4<f32>(circle,box,capsule,unionValue);
  results[offset+1u]=vec4<f32>(intersection,subtraction,warped);
  results[offset+2u]=vec4<f32>(gradient,normal.xy);
  results[offset+3u]=vec4<f32>(normal.z,light);
  results[offset+4u]=vec4<f32>(shade,finalNormal);
  results[offset+5u]=vec4<f32>(df_smoothUnion(circle,box,0.0),df_smoothIntersection(circle,box,0.0),df_smoothSubtraction(circle,box,0.0),0.0);
}`,
      });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(({ type }) => type === 'error');
      if (errors.length) {
        throw Error(
          errors.map(({ lineNum, linePos, message }) => `${lineNum}:${linePos} ${message}`).join('\n'),
        );
      }
      const pipeline = await gpu.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'probe' },
      });
      const group = gpu.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: input.gpu } },
          { binding: 1, resource: { buffer: output.gpu } },
        ],
      });
      const encoder = gpu.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(points.length / 64));
      pass.end();
      encoder.copyBufferToBuffer(output.gpu, 0, readback.gpu, 0, outputBytes);
      gpu.queue.submit([encoder.finish()]);
      await gpu.queue.onSubmittedWorkDone();
      return new Float32Array(await readback.read(outputBytes));
    }),
  );
}

const probes: readonly (readonly [number, number, number?])[] = [
  [0, 0, 1],
  [0.45, 0],
  [0.42, 0],
  [0, 0.45],
  [0.35, 0],
  [0.3, 0.1],
  [0.5, 0.1],
  [-0.5, -0.25],
  [0.35, 0.25],
  [0.1, -0.15],
  [-0.2, 0.3],
  [0, 0.1, 1],
];

test('distance shape WGSL compiles and matches independent bounded geometry and field probes on WebGPU', async () => {
  const actual = await run(probes);
  const close = (value: number, expected: number, tolerance = 2e-5) =>
    expect(Math.abs(value - expected)).toBeLessThanOrEqual(tolerance);
  probes.forEach(([x, y, degenerate = 0], index) => {
    const p: Point = [x, y],
      offset = index * 24;
    close(actual[offset], distanceReference.circle(p, 0.45));
    close(actual[offset + 1], distanceReference.box(p, [0.35, 0.25]));
    close(
      actual[offset + 2],
      distanceReference.capsule(p, degenerate ? [0, 0] : [-0.3, 0.1], degenerate ? [0, 0] : [0.3, 0.1], 0.2),
    );
    const a = distanceReference.circle(p, 0.45),
      b = distanceReference.box(p, [0.35, 0.25]);
    close(actual[offset + 3], distanceReference.smoothUnion(a, b, 0.2));
    close(actual[offset + 4], distanceReference.smoothIntersection(a, b, 0.2));
    close(actual[offset + 5], distanceReference.smoothSubtraction(a, b, 0.2));
    const [warpX, warpY] = distanceReference.warpPoint(p, [0.25, -0.5], 0.4);
    close(actual[offset + 6], warpX);
    close(actual[offset + 7], warpY);
    close(actual[offset + 8], 2);
    close(actual[offset + 9], 1);
    const gradient = distanceReference.heightGradient([0.1, 0.5, -0.1, 0.3], [0.2, 0.4]);
    const normal = distanceReference.heightNormal(gradient, 0.75);
    close(actual[offset + 8], gradient[0]);
    close(actual[offset + 9], gradient[1]);
    close(actual[offset + 10], normal[0]);
    close(actual[offset + 11], normal[1]);
    close(actual[offset + 12], normal[2]);
    const light = distanceReference.compassLight(315, 42);
    close(actual[offset + 13], light[0]);
    close(actual[offset + 14], light[1]);
    close(actual[offset + 15], light[2]);
    close(actual[offset + 16], distanceReference.hillshade(normal, light, 0.25));
    close(actual[offset + 20], distanceReference.smoothUnion(a, b, 0));
    close(actual[offset + 21], distanceReference.smoothIntersection(a, b, 0));
    close(actual[offset + 22], distanceReference.smoothSubtraction(a, b, 0));
  });
  // The origin is the removed hole; at x=0.42 the result remains inside A\B.
  const holeCenter = probes.findIndex(([x, y]) => x === 0 && y === 0) * 24,
    exposedMinuend = probes.findIndex(([x, y]) => x === 0.42 && y === 0) * 24;
  expect(actual[holeCenter + 22]).toBeGreaterThan(0);
  expect(actual[exposedMinuend + 22]).toBeLessThan(0);
  expect(distanceReference.smoothSubtraction(-0.03, 0.07, 0)).toBe(-0.03);
  expect(distanceReference.smoothSubtraction(-0.4, -0.4, 0)).toBe(0.4);

  probes.forEach(([x, y], index) => {
    const offset = index * 24 + 17;
    const h = 0.001,
      field = ([qx, qy]: Point) => {
        const a = distanceReference.circle([qx, qy], 0.45),
          b = distanceReference.box([qx - 0.35, qy], [0.35, 0.25]);
        return distanceReference.smoothUnion(a, b, 0.2);
      },
      gradient: Point = [
        (field([x + h, y]) - field([x - h, y])) / (2 * h),
        (field([x, y + h]) - field([x, y - h])) / (2 * h),
      ],
      expected = distanceReference.heightNormal(gradient, 0.75);
    expected.forEach((value, axis) => close(actual[offset + axis], value, 8e-4));
  });
});

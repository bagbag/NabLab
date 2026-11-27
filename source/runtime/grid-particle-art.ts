import type { ViewPoint, ViewTransform } from '../model/view-transform';
import { viewWorldToCss } from '../model/view-transform';
import { composeSceneFormat } from './field-compose';
import type { WebGpuContext } from './webgpu-context';

export type GridParticleSource = Readonly<{
  /** The live solver's position/velocity and force buffer. Used only for this draw. */
  buffer: GPUBuffer;
  count: number;
  origin: ViewPoint;
  column: ViewPoint;
  row: ViewPoint;
}>;

const shader = /* wgsl */ `
struct Particle {
  positionVelocity: vec4f,
  force: vec4f,
};
struct View {
  x: vec4f,
  y: vec4f,
};
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

struct Dot {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
};
@vertex
fn particle_vertex(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instance: u32) -> Dot {
  let quad = array<vec2f, 6>(
    vec2f(-1., -1.), vec2f(1., -1.), vec2f(-1., 1.),
    vec2f(-1., 1.), vec2f(1., -1.), vec2f(1., 1.),
  );
  let local = quad[vertexIndex];
  let node = vec3f(particles[instance].positionVelocity.xy, 1.);
  return Dot(vec4f(dot(view.x.xyz, node) + local.x * view.x.w, dot(view.y.xyz, node) + local.y * view.y.w, 0., 1.), local);
}
@fragment
fn particle_fragment(dot: Dot) -> @location(0) vec4f {
  let alpha = 0.64 * (1. - smoothstep(0.42, 1., length(dot.local)));
  return vec4f(0.89, 0.92, 1., alpha);
}
`;

export async function createGridParticleArt(context: WebGpuContext) {
  const gpu = context.device.gpu;
  const module = gpu.createShaderModule({ code: shader });
  const layout = gpu.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: 1, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 1, buffer: { type: 'read-only-storage' } },
    ],
  });
  const pipeline = await gpu.createRenderPipelineAsync({
    label: 'Grid particle dots',
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'particle_vertex' },
    fragment: {
      module,
      entryPoint: 'particle_fragment',
      targets: [
        {
          format: composeSceneFormat,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          },
        },
      ],
    },
  });
  context.assertAlive();
  const uniform = gpu.createBuffer({ size: 32, usage: 0x40 | 0x08 });
  let source: GPUBuffer | undefined;
  let group: GPUBindGroup | undefined;
  return {
    prepare({ buffer, origin, column, row }: GridParticleSource, view: ViewTransform) {
      if (buffer !== source) {
        source = buffer;
        group = gpu.createBindGroup({
          layout,
          entries: [
            { binding: 0, resource: { buffer: uniform } },
            { binding: 1, resource: { buffer } },
          ],
        });
      }
      const center = viewWorldToCss(view, origin);
      const { cssWidth, cssHeight } = view.raster;
      const sx = 2 / cssWidth;
      const sy = -2 / cssHeight;
      const scale = view.pixelsPerWorld;
      const radius = 1.15;
      gpu.queue.writeBuffer(
        uniform,
        0,
        new Float32Array([
          sx * scale * column.x,
          sx * scale * row.x,
          center.x * sx - 1,
          sx * radius,
          sy * scale * column.y,
          sy * scale * row.y,
          center.y * sy + 1,
          -sy * radius,
        ]),
      );
    },
    draw(pass: GPURenderPassEncoder, count: number) {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group!);
      pass.draw(6, count);
    },
    dispose() {
      uniform.destroy();
    },
  };
}

/** Nodes `x0 ≤ x < x1` by `y0 ≤ y < y1` of a plane. */
export type PlaneRegion = Readonly<{ x0: number; y0: number; x1: number; y1: number }>;

/** The sum of each plane of a grid buffer over a region, on the GPU: only one word per plane comes back. */
export type PlaneSum = Readonly<{
  /**
   * The sums over `region` of the `planes` planes of `nodes[0] · nodes[1]` words that follow each other from the start of
   * `buffer` (the grid's force plane, `inspect().meanSquare`); a region past the plane clips to it. It reads the buffer as the queue holds it when its
   * commands run, so call it after the `advance` whose state it should see.
   */
  read(
    buffer: GPUBuffer,
    nodes: readonly [number, number],
    planes: number,
    region: PlaneRegion,
  ): Promise<Float32Array>;
  /** Sums LBM force planes and counts occupied and boundary-rim medium nodes in one map. */
  readLbmForces(
    forces: GPUBuffer,
    medium: GPUBuffer,
    nodes: readonly [number, number],
  ): Promise<Readonly<{ force: readonly [number, number]; occupied: number; rim: number }>>;
  /** Later reads throw; one in flight completes. */
  dispose(): void;
}>;

const wgsl = /* wgsl */ `
struct Region { nodes: vec2u, lo: vec2u, hi: vec2u, pad: vec2u, }
@group(0) @binding(0) var<uniform> region: Region;
@group(0) @binding(1) var<storage, read> plane: array<f32>;
@group(0) @binding(2) var<storage, read_write> sums: array<f32>;
var<workgroup> partial: array<f32, 256>;

// One workgroup per plane: each thread sums a stride of the region's nodes, then the workgroup folds the partials.
@compute @workgroup_size(256)
fn plane_sum(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) group: vec3u) {
  let size = region.hi - region.lo;
  let base = group.x * region.nodes.x * region.nodes.y;
  var total = 0.0;
  for (var k = lane; k < size.x * size.y; k += 256u) {
    total += plane[base + (region.lo.y + k / size.x) * region.nodes.x + region.lo.x + k % size.x];
  }
  partial[lane] = total;
  for (var stride = 128u; stride > 0u; stride >>= 1u) {
    workgroupBarrier();
    if (lane < stride) {
      partial[lane] += partial[lane + stride];
    }
  }
  if (lane == 0u) {
    sums[group.x] = partial[0];
  }
}
`;

const lbmWgsl = /* wgsl */ `
struct Region { nodes: vec2u, pad: vec2u, }
@group(0) @binding(0) var<uniform> region: Region;
@group(0) @binding(1) var<storage, read> forces: array<f32>;
@group(0) @binding(2) var<storage, read> medium: array<f32>;
@group(0) @binding(3) var<storage, read_write> sums: array<f32>;
var<workgroup> partial: array<f32, 256>;

@compute @workgroup_size(256)
fn lbm_force_and_occupancy(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) group: vec3u) {
  let count = region.nodes.x * region.nodes.y;
  var total = 0.0;
  for (var index = lane; index < count; index += 256u) {
    if (group.x < 2u) {
      total += forces[group.x * count + index];
    } else {
      let occupied = select(0.0, 1.0, medium[index] > 0.0);
      let p = vec2u(index % region.nodes.x, index / region.nodes.x);
      let rim = any(p < vec2u(2u)) || any(p >= region.nodes - vec2u(2u));
      total += select(occupied, select(0.0, 1.0, rim) * occupied, group.x == 3u);
    }
  }
  partial[lane] = total;
  for (var stride = 128u; stride > 0u; stride >>= 1u) {
    workgroupBarrier();
    if (lane < stride) {
      partial[lane] += partial[lane + stride];
    }
  }
  if (lane == 0u) {
    sums[group.x] = partial[0];
  }
}
`;

// GPUBufferUsage as numbers: the globals are not in this build's types.
const MAP_READ = 0x01,
  COPY_SRC = 0x04,
  COPY_DST = 0x08,
  UNIFORM = 0x40,
  STORAGE = 0x80;

const clip = (value: number, size: number) => Math.min(Math.max(Math.floor(value), 0), size);

export function createPlaneSum(device: GPUDevice): PlaneSum {
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: wgsl }), entryPoint: 'plane_sum' },
  });
  let lbmPipeline: GPUComputePipeline | undefined;
  let disposed = false;
  return {
    async read(buffer, nodes, planes, region) {
      if (disposed) {
        throw Error('The plane sum is disposed');
      }
      // A region past the plane clips to it, and an empty one sums to 0: a negative bound would wrap as a u32 index.
      const x0 = clip(region.x0, nodes[0]),
        y0 = clip(region.y0, nodes[1]),
        x1 = Math.max(x0, clip(region.x1, nodes[0])),
        y1 = Math.max(y0, clip(region.y1, nodes[1]));
      const bytes = 4 * planes,
        sums = device.createBuffer({ size: bytes, usage: STORAGE | COPY_SRC }),
        staging = device.createBuffer({ size: bytes, usage: MAP_READ | COPY_DST }),
        own = device.createBuffer({ size: 32, usage: UNIFORM | COPY_DST });
      try {
        device.queue.writeBuffer(own, 0, new Uint32Array([...nodes, x0, y0, x1, y1, 0, 0]));
        const group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [own, buffer, sums].map((item, binding) => ({ binding, resource: { buffer: item } })),
          }),
          encoder = device.createCommandEncoder(),
          pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(planes);
        pass.end();
        encoder.copyBufferToBuffer(sums, 0, staging, 0, bytes);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(0x01);
        return new Float32Array(staging.getMappedRange().slice(0));
      } finally {
        // Each read owns its buffers, so one in flight when `dispose` is called still completes.
        [sums, staging, own].forEach((item) => item.destroy());
      }
    },
    async readLbmForces(forces, medium, nodes) {
      if (disposed) {
        throw Error('The plane sum is disposed');
      }
      const bytes = 16,
        sums = device.createBuffer({ size: bytes, usage: STORAGE | COPY_SRC }),
        staging = device.createBuffer({ size: bytes, usage: MAP_READ | COPY_DST }),
        own = device.createBuffer({ size: 16, usage: UNIFORM | COPY_DST });
      try {
        lbmPipeline ??= device.createComputePipeline({
          layout: 'auto',
          compute: {
            module: device.createShaderModule({ code: lbmWgsl }),
            entryPoint: 'lbm_force_and_occupancy',
          },
        });
        device.queue.writeBuffer(own, 0, new Uint32Array(nodes));
        const group = device.createBindGroup({
            layout: lbmPipeline.getBindGroupLayout(0),
            entries: [own, forces, medium, sums].map((item, binding) => ({
              binding,
              resource: { buffer: item },
            })),
          }),
          encoder = device.createCommandEncoder(),
          pass = encoder.beginComputePass();
        pass.setPipeline(lbmPipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(4);
        pass.end();
        encoder.copyBufferToBuffer(sums, 0, staging, 0, bytes);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(0x01);
        const values = new Float32Array(staging.getMappedRange().slice(0));
        return { force: [values[0]!, values[1]!] as const, occupied: values[2]!, rim: values[3]! };
      } finally {
        [sums, staging, own].forEach((item) => item.destroy());
      }
    },
    dispose() {
      disposed = true;
    },
  };
}

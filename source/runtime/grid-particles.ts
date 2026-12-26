import commonWgsl from '../fields/grid-particles-common.wgsl?raw';

/** The particle count a row defaults to and may not exceed (fx-qbfee). */
export const particleCount = { default: 20_000, max: 1_000_000 } as const;

/** Floats per particle in `buffers.particles`. */
export const particleStride = 8;

/** The slice markers of a row's `sequence` that the adapter expands to `GridParticles.binSort` and `deposit`. */
export const particleSort = 'particles:sort',
  particleDeposit = 'particles:deposit';

/**
 * Particles that bin into a grid's cells (docs/field-experiments.md#grid-foundation, fx-qbfee): the buffers, a counting
 * sort by cell and a cloud-in-cell deposit onto the nodes, over `grid-particles-common.wgsl`. Cells are the grid's
 * nodes; positions are in node units. A row composes its own kernels after `gridParticlesWgsl` and runs them with
 * `layout` as bind group 2; a neighbour loop visits the 3x3 cells around a particle through `gp_range`, so a contact
 * distance must stay within one cell. A particle's weight channel deposits exactly one unit; the momentum channels
 * scale by `speed`, the bound on a particle's speed that keeps the i32 accumulators from overflowing.
 */
export type GridParticles = Readonly<{
  count: number;
  nodes: readonly [number, number];
  /** Bind group 2 of a row's pipelines: `gridParticlesWgsl`'s bindings. */
  group: GPUBindGroup;
  buffers: Readonly<{
    /** Two vec4f per particle (`particleStride` floats): position and velocity, then the row's force in xy. */
    particles: GPUBuffer;
    /** u32 words laid out by `gridParticlesWords`. */
    data: GPUBuffer;
  }>;
  /** Overwrites the particles (`particleStride` floats each, up to `count`). */
  seed(data: Float32Array): void;
  /** The bound on a particle's speed in node units per second, for the deposit's scaling. */
  setSpeed(speed: number): void;
  /**
   * Takes `from`'s particles (the same count) onto this lattice, whose node x is `from`'s node scale·x + offset per axis:
   * positions are remapped and clamped onto the lattice, velocities kept.
   */
  adopt(
    encoder: GPUCommandEncoder,
    from: GridParticles,
    scale: Readonly<{ x: number; y: number }>,
    offset: Readonly<{ x: number; y: number }>,
  ): void;
  /** Bins, scans and scatters the particles by cell. Ends no pass. */
  binSort(pass: GPUComputePassEncoder): void;
  /** Deposits the particles' weight and momentum onto the nodes, resolved to `buffers.field`. */
  deposit(pass: GPUComputePassEncoder): void;
  /** Bytes of the largest buffer, which a device's storage limit must admit. */
  readonly largestBuffer: number;
  dispose(): void;
}>;

export const gridParticlesWgsl = commonWgsl;

// GPUBufferUsage and GPUShaderStage values as numbers: the globals are not in this build's types.
const storage = 0x80 | 0x04 | 0x08,
  uniform = 0x40 | 0x08,
  compute = 0x04,
  paramBytes = 32,
  // Bytes per particle, which `checkGridLimits` sizes against.
  particleBytes = particleStride * 4;

/** The passes in order, with their dispatch threads per cell, per node channel or per particle. */
const sortPasses = [
    ['gp_sort_clear', 'cells'],
    ['gp_bin', 'particles'],
    ['gp_scan', 'one'],
    ['gp_scatter', 'particles'],
  ] as const,
  depositPasses = [
    ['gp_deposit_clear', 'channels'],
    ['gp_deposit', 'particles'],
    ['gp_resolve', 'channels'],
  ] as const,
  workgroup = { cells: 256, channels: 256, particles: 64 } as const;

const layoutEntry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
  binding,
  visibility: compute,
  buffer: { type },
});

/** What a device shares across instances: bind group 2's layout, and the passes per row layout they run beside. */
const layouts = new WeakMap<GPUDevice, GPUBindGroupLayout>(),
  pipelineCache = new WeakMap<object, Map<string, GPUComputePipeline>>();
const layoutOf = (device: GPUDevice) => {
  let layout = layouts.get(device);
  if (!layout) {
    layout = device.createBindGroupLayout({
      entries: [layoutEntry(0, 'uniform'), ...[1, 2].map((binding) => layoutEntry(binding, 'storage'))],
    });
    layouts.set(device, layout);
  }
  return layout;
};

/**
 * The passes for pipelines that run in one compute pass with a row's: their layouts must repeat the row's groups 0 and
 * 1, since some implementations drop bound groups when a pipeline of another layout is set. Cached by the row's group 0
 * layout; without `prefix`, empty ones.
 */
function passesOf(device: GPUDevice, prefix?: readonly [GPUBindGroupLayout, GPUBindGroupLayout]) {
  const key = prefix?.[0] ?? device;
  let found = pipelineCache.get(key);
  if (!found) {
    const module = device.createShaderModule({ code: commonWgsl }),
      empty = () => device.createBindGroupLayout({ entries: [] }),
      layout = device.createPipelineLayout({
        bindGroupLayouts: [...(prefix ?? [empty(), empty()]), layoutOf(device)],
      });
    found = new Map(
      [...sortPasses, ...depositPasses, ['gp_remap']].map(([entryPoint]) => [
        entryPoint,
        device.createComputePipeline({ layout, compute: { module, entryPoint } }),
      ]),
    );
    pipelineCache.set(key, found);
  }
  return found;
}

/** Bind group 2's layout, which a row's pipeline layouts take after its groups 0 and 1. */
export const gridParticlesLayout = (device: GPUDevice): GPUBindGroupLayout => layoutOf(device);

/**
 * Where each table starts in `buffers.data`, in u32 words: the per-cell counts, the per-cell start slots (one more at the
 * end), the particle indices ordered by cell, the fixed-point deposits (three i32 channels per node) and the resolved f32
 * bits of the same: weight, weight·vx, weight·vy.
 */
export function gridParticlesWords(nodes: readonly [number, number], count: number) {
  const cells = nodes[0] * nodes[1],
    starts = cells,
    sorted = 2 * cells + 1,
    acc = sorted + count,
    field = acc + 3 * cells;
  return { starts, sorted, acc, field, total: field + 3 * cells };
}

/** The largest buffer of `count` particles on `nodes`, for a device limit check before any allocation. */
export const gridParticlesBytes = (nodes: readonly [number, number], count: number): number =>
  Math.max(count * particleBytes, gridParticlesWords(nodes, count).total * 4);

export function createGridParticles(
  device: GPUDevice,
  {
    nodes,
    count,
    speed = 1,
    prefix,
  }: Readonly<{
    nodes: readonly [number, number];
    count: number;
    speed?: number;
    /** The row's bind group 0 and 1 layouts, which the passes' pipeline layouts repeat. */
    prefix?: readonly [GPUBindGroupLayout, GPUBindGroupLayout];
  }>,
): GridParticles {
  if (!Number.isInteger(count) || count < 1 || count > particleCount.max) {
    throw Error(`Particle count must be a whole number from 1 to ${particleCount.max}, not ${count}`);
  }
  if (nodes[0] < 2 || nodes[1] < 2) {
    throw Error(`Particles need at least 2x2 nodes, not ${nodes[0]}x${nodes[1]}`);
  }
  const cells = nodes[0] * nodes[1],
    make = (size: number) => device.createBuffer({ size: Math.max(16, size), usage: storage }),
    params = device.createBuffer({
      size: paramBytes,
      usage: uniform,
    }),
    particles = make(count * particleBytes),
    data = make(gridParticlesWords(nodes, count).total * 4),
    all = [params, particles, data],
    layout = layoutOf(device),
    pipelines = passesOf(device, prefix),
    writeParams = (speedBound: number, map: readonly number[] = [1, 1, 0, 0]) => {
      const words = new ArrayBuffer(paramBytes);
      new Uint32Array(words, 0, 3).set([...nodes, count]);
      new Float32Array(words, 12, 5).set([speedBound, ...map]);
      device.queue.writeBuffer(params, 0, words);
    };
  let bound = speed;
  writeParams(bound);
  // Made on first use, so the buffers can be allocated inside an out-of-memory scope and bound after it.
  let group: GPUBindGroup | undefined;
  const run = (pass: GPUComputePassEncoder, steps: typeof sortPasses | typeof depositPasses) => {
    pass.setBindGroup(2, self.group);
    const groups = {
      cells: Math.ceil(cells / workgroup.cells),
      channels: Math.ceil((cells * 3) / workgroup.channels),
      particles: Math.ceil(count / workgroup.particles),
      one: 1,
    };
    for (const [entryPoint, threads] of steps) {
      pass.setPipeline(pipelines.get(entryPoint)!);
      pass.dispatchWorkgroups(groups[threads]);
    }
  };
  const self: GridParticles = {
    count,
    nodes,
    get group() {
      group ??= device.createBindGroup({
        layout,
        entries: all.map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
      return group;
    },
    buffers: { particles, data },
    largestBuffer: gridParticlesBytes(nodes, count),
    seed(values) {
      if (values.length > count * particleStride) {
        throw Error(`Seeded ${values.length / particleStride} particles into room for ${count}`);
      }
      device.queue.writeBuffer(particles, 0, values as Float32Array<ArrayBuffer>);
    },
    setSpeed(value) {
      bound = value;
      writeParams(bound);
    },
    adopt(encoder, from, scale, offset) {
      if (from.count !== count) {
        throw Error(`Adopted ${from.count} particles into room for ${count}`);
      }
      writeParams(bound, [scale.x, scale.y, offset.x, offset.y]);
      encoder.copyBufferToBuffer(from.buffers.particles, 0, particles, 0, count * particleBytes);
      const pass = encoder.beginComputePass();
      pass.setBindGroup(2, self.group);
      // Alone in its pass, so the pipeline with empty groups 0 and 1.
      pass.setPipeline(passesOf(device).get('gp_remap')!);
      pass.dispatchWorkgroups(Math.ceil(count / workgroup.particles));
      pass.end();
    },
    binSort: (pass) => run(pass, sortPasses),
    deposit: (pass) => run(pass, depositPasses),
    dispose: () => all.forEach((buffer) => buffer.destroy()),
  };
  return self;
}

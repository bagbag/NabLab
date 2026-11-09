// Particle machinery for grid solvers (fx-qbfee): the counting sort, the fixed-point deposit and the cost of sort plus
// neighbour loop per slice, which the item stops on above 2 ms for 100 000 particles in Chromium.
import { afterEach, expect, test } from 'vite-plus/test';

import {
  createGridParticles,
  particleStride,
  gridParticlesLayout,
  gridParticlesWgsl,
  gridParticlesWords,
  type GridParticles,
} from '../../runtime/grid-particles';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const contexts: WebGpuContext[] = [],
  made: GridParticles[] = [];
afterEach(() => {
  made.splice(0).forEach((item) => item.dispose());
  contexts.splice(0).forEach((context) => context.dispose());
});

/** Deterministic noise in [0, 1) (xorshift). */
function noise(seed = 1) {
  let s = seed;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

/** Random particles (position in node units inside the lattice, velocity in [-1, 1)). */
function scatter(count: number, nodes: readonly [number, number], seed = 7): Float32Array {
  const random = noise(seed),
    data = new Float32Array(count * particleStride);
  for (let i = 0; i < count; i++) {
    data.set(
      [random() * (nodes[0] - 1), random() * (nodes[1] - 1), random() * 2 - 1, random() * 2 - 1],
      i * particleStride,
    );
  }
  return data;
}

async function fixture(count: number, nodes: readonly [number, number]) {
  const context = await createWebGpuContext();
  contexts.push(context);
  const device = context.device.gpu,
    particles = createGridParticles(device, { nodes, count });
  made.push(particles);
  const submit = (step: (pass: GPUComputePassEncoder) => void) => {
    const encoder = device.createCommandEncoder(),
      pass = encoder.beginComputePass();
    step(pass);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
  const read = async (source: GPUBuffer, size: number) => {
    const staging = device.createBuffer({ size, usage: 0x08 | 0x01 }),
      encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(source, 0, staging, 0, size);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(0x01);
    const copy = staging.getMappedRange().slice(0);
    staging.destroy();
    return copy;
  };
  return { device, particles, submit, read };
}

test('the GPU counting sort matches a CPU sort of 10 000 random positions', async () => {
  const nodes = [64, 48] as const,
    count = 10_000,
    data = scatter(count, nodes),
    { particles, submit, read } = await fixture(count, nodes);
  particles.seed(data);
  submit((pass) => particles.binSort(pass));
  const cells = nodes[0] * nodes[1],
    words = gridParticlesWords(nodes, count),
    tables = new Uint32Array(await read(particles.buffers.data, words.total * 4)),
    starts = tables.subarray(words.starts, words.starts + cells + 1),
    sorted = tables.subarray(words.sorted, words.sorted + count);
  const members: number[][] = Array.from({ length: cells }, () => []);
  for (let i = 0; i < count; i++) {
    members[Math.floor(data[i * 8 + 1]) * nodes[0] + Math.floor(data[i * 8])].push(i);
  }
  let begin = 0;
  for (let cell = 0; cell < cells; cell++) {
    expect(starts[cell]).toBe(begin);
    // Order within a cell is up to the atomics.
    expect(Array.from(sorted.slice(begin, begin + members[cell].length)).toSorted((a, b) => a - b)).toEqual(
      members[cell],
    );
    begin += members[cell].length;
  }
  expect(starts[cells]).toBe(count);
});

test('the deposit conserves the particle count and momentum and matches a CPU cloud-in-cell', async () => {
  const nodes = [40, 30] as const,
    count = 10_000,
    data = scatter(count, nodes, 11),
    { particles, submit, read } = await fixture(count, nodes);
  particles.seed(data);
  submit((pass) => particles.deposit(pass));
  const words = gridParticlesWords(nodes, count),
    field = new Float32Array(await read(particles.buffers.data, words.total * 4)).subarray(words.field),
    expected = new Float64Array(nodes[0] * nodes[1] * 3);
  for (let i = 0; i < count; i++) {
    const [x, y, vx, vy] = data.subarray(i * 8, i * 8 + 4),
      [i0, j0] = [Math.min(Math.floor(x), nodes[0] - 2), Math.min(Math.floor(y), nodes[1] - 2)],
      [tx, ty] = [x - i0, y - j0];
    for (let k = 0; k < 4; k++) {
      const w = (k & 1 ? tx : 1 - tx) * (k & 2 ? ty : 1 - ty),
        at = ((j0 + (k >> 1)) * nodes[0] + i0 + (k & 1)) * 3;
      expected[at] += w;
      expected[at + 1] += w * vx;
      expected[at + 2] += w * vy;
    }
  }
  let total = 0,
    worst = 0;
  for (let n = 0; n < expected.length; n++) {
    if (n % 3 === 0) {
      total += field[n];
    }
    worst = Math.max(worst, Math.abs(field[n] - expected[n]));
  }
  // The count is exact by construction; a node's channel sums the roundings (up to 1.5 steps each) of its dozen or so particles.
  expect(Math.abs(total - count)).toBeLessThanOrEqual(count * 2 ** -16);
  expect(worst).toBeLessThan(16 * 2 ** -16);
});

// A soft-sphere neighbour loop over the 3x3 cells, the shape of a Gas row's interaction pass.
const neighbours = /* wgsl */ `
const RADIUS = 0.5;
@compute @workgroup_size(64)
fn nb(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= gp.count) { return; }
  let p = gp_get(id.x).xy;
  let c = vec2i(gp_cell(p));
  var a = vec2f(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let q = c + vec2i(dx, dy);
      if (any(q < vec2i(0)) || any(q >= vec2i(gp.nodes))) { continue; }
      let r = gp_range(gp_cell_index(vec2u(q)));
      for (var s = r.x; s < r.y; s++) {
        let j = gp_sorted(s);
        if (j == id.x) { continue; }
        let d = p - gp_get(j).xy;
        let l = length(d);
        if (l < RADIUS && l > 0.0) { a += d / l * (1.0 - l / RADIUS); }
      }
    }
  }
  gp_force_set(id.x, a);
}`;

const slices = 1000;
for (const [count, nodes] of [
  [20_000, [256, 256]],
  [100_000, [256, 256]],
  [100_000, [128, 128]],
] as const) {
  test(`${count} particles on ${nodes.join('x')} nodes: sort, neighbour loop and deposit per slice`, async () => {
    const { device, particles, submit } = await fixture(count, nodes);
    particles.seed(scatter(count, nodes));
    const pipeline = await device.createComputePipelineAsync({
        layout: device.createPipelineLayout({
          bindGroupLayouts: [
            device.createBindGroupLayout({ entries: [] }),
            device.createBindGroupLayout({ entries: [] }),
            gridParticlesLayout(device),
          ],
        }),
        compute: {
          module: device.createShaderModule({ code: `${gridParticlesWgsl}\n${neighbours}` }),
          entryPoint: 'nb',
        },
      }),
      groups = Math.ceil(count / 64),
      time = async (step: (pass: GPUComputePassEncoder) => void) => {
        submit((pass) => step(pass)); // warm-up
        await device.queue.onSubmittedWorkDone();
        const start = performance.now();
        submit((pass) => {
          for (let k = 0; k < slices; k++) {
            step(pass);
          }
        });
        await device.queue.onSubmittedWorkDone();
        return (performance.now() - start) / slices;
      };
    const sortMs = await time((pass) => particles.binSort(pass)),
      bothMs = await time((pass) => {
        particles.binSort(pass);
        pass.setPipeline(pipeline);
        pass.dispatchWorkgroups(groups);
      }),
      depositMs = await time((pass) => particles.deposit(pass));
    console.info(
      `[fx-qbfee timing] ${count} particles, ${nodes.join('x')} nodes: sort ${sortMs.toFixed(3)} ms, sort+neighbours ${bothMs.toFixed(3)} ms, deposit ${depositMs.toFixed(3)} ms per slice`,
    );
    expect(bothMs).toBeGreaterThan(0);
  });
}

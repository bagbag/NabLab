// Offset rings from contour segments: the flood's nearest segments, and rings at world distances under any camera.
import { bind, createBindGroupLayout } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { squareLattice, type Lattice } from '../../model/lattice';
import { createOffsetRings, offsetRingsArtWgsl, type OffsetRings } from '../../runtime/offset-rings';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, rings: OffsetRings | undefined;
const owned: { destroy(): void }[] = [];
afterEach(() => {
  rings?.dispose();
  rings = undefined;
  for (const resource of owned.splice(0)) {
    resource.destroy();
  }
  context?.dispose();
  context = undefined;
});

type Segment = readonly [number, number, number, number];

/** Marching squares of a field over a lattice, one cell's segments together and cells in a shuffled order, as the
 * contour pass's atomics leave them. Saddles join the corners below the centre value's side, like ambiguity 'center'. */
function contours(lattice: Lattice, field: (x: number, y: number) => number, level: number): Segment[] {
  const node = (i: number, j: number) => [(lattice.i0 + i) * lattice.h, (lattice.j0 + j) * lattice.h];
  const cells: Segment[][] = [];
  for (let j = 0; j < lattice.ny - 1; j++) {
    for (let i = 0; i < lattice.nx - 1; i++) {
      const corners = [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)],
        values = corners.map(([x, y]) => field(x, y)),
        crossings: number[][] = [];
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4;
        if (values[k] >= level !== values[next] >= level) {
          const t = (level - values[k]) / (values[next] - values[k]);
          crossings[k] = [0, 1].map(
            (axis) => corners[k][axis] + (corners[next][axis] - corners[k][axis]) * t,
          );
        }
      }
      const edges = [0, 1, 2, 3].filter((k) => crossings[k]);
      const segment = (a: number, b: number): Segment => [...crossings[a], ...crossings[b]] as never;
      if (edges.length === 2) {
        cells.push([segment(edges[0], edges[1])]);
      } else if (edges.length === 4) {
        const centerHigh = values.reduce((sum, value) => sum + value, 0) / 4 >= level;
        cells.push(
          centerHigh === values[0] >= level ? [segment(0, 1), segment(2, 3)] : [segment(0, 3), segment(1, 2)],
        );
      }
    }
  }
  // A fixed shuffle, so failures repeat.
  let seed = 7;
  for (let i = cells.length - 1; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const k = seed % (i + 1);
    [cells[i], cells[k]] = [cells[k], cells[i]];
  }
  return cells.flat();
}

function exactDistance(segments: readonly Segment[], x: number, y: number): number {
  let best = Infinity;
  for (const [ax, ay, bx, by] of segments) {
    const dx = bx - ax,
      dy = by - ay,
      size = dx * dx + dy * dy,
      t = size > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / size)) : 0;
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

async function setup() {
  context = await createWebGpuContext();
  rings = await createOffsetRings(context);
  return { context, rings };
}

function upload(segments: readonly Segment[]) {
  const device = context!.device,
    data = new Float32Array(Math.max(1, segments.length) * 4);
  segments.forEach((segment, i) => data.set(segment, i * 4));
  const buffer = device.createBuffer({ size: data.byteLength, usage: ['storage', 'copy_dst'] }),
    indirect = device.createBuffer({ size: 16, usage: ['storage', 'indirect', 'copy_dst'] });
  owned.push(buffer, indirect);
  device.gpu.queue.writeBuffer(buffer.gpu, 0, data);
  device.gpu.queue.writeBuffer(indirect.gpu, 0, new Uint32Array([4, segments.length, 0, 0]));
  return { buffer, indirect };
}

function flood(segments: readonly Segment[], lattice: Lattice) {
  const { buffer, indirect } = upload(segments),
    encoder = context!.device.gpu.createCommandEncoder();
  context!.device.gpu.pushErrorScope('validation');
  rings!.flood(encoder, buffer.gpu, indirect.gpu, lattice);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return context!.device.gpu.popErrorScope();
}

async function readSeeds(): Promise<Uint32Array> {
  expect(context!.failure?.message).toBeUndefined();
  const { seeds } = rings!.inspect()!;
  const staging = context!.device.createBuffer({ size: seeds.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = context!.device.gpu.createCommandEncoder();
  owned.push(staging);
  encoder.copyBufferToBuffer(seeds, 0, staging.gpu, 0, seeds.size);
  context!.device.gpu.queue.submit([encoder.finish()]);
  return new Uint32Array(await staging.read(seeds.size));
}

const probeWgsl = /* wgsl */ `
struct Probe { origin: vec2<f32>, worldPerPixel: f32, mode: u32, }
@group(0) @binding(0) var<uniform> probe: Probe;
@vertex fn probe_vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(vec2<f32>(f32((id<<1u)&2u),f32(id&2u))*2.0-1.0,0.0,1.0);
}
@fragment fn probe_fragment(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let world=probe.origin+position.xy*probe.worldPerPixel;
  if(probe.mode==0u) { return vec4<f32>(offset_ring_distance(world),0.0,0.0,1.0); }
  return offset_rings(world,1.0/probe.worldPerPixel,1.0,vec3<f32>(1.0),vec4<f32>(0.0));
}`;

/** Art's ring functions over a size×size raster whose pixel (0, 0) corner sits at `origin`. */
async function probe(
  look: Parameters<OffsetRings['group']>[0],
  origin: readonly [number, number],
  worldPerPixel: number,
  size: number,
  mode: 'distance' | 'rings',
): Promise<Float32Array> {
  const device = context!.device,
    gpu = device.gpu;
  const module = device.createShader(`${offsetRingsArtWgsl}\n${probeWgsl}`).gpu;
  const errors = (await module.getCompilationInfo()).messages.filter((message) => message.type === 'error');
  expect(errors.map((message) => `${message.lineNum}:${message.linePos} ${message.message}`)).toEqual([]);
  const probeLayout = createBindGroupLayout(device, { entries: [bind.uniform(0, 'fragment')] });
  const pipeline = await gpu.createRenderPipelineAsync({
    layout: gpu.createPipelineLayout({ bindGroupLayouts: [probeLayout, rings!.layout] }),
    vertex: { module, entryPoint: 'probe_vertex' },
    fragment: { module, entryPoint: 'probe_fragment', targets: [{ format: 'rgba32float' }] },
  });
  const uniform = device.createBuffer({ size: 16, usage: ['uniform', 'copy_dst'] });
  const words = new ArrayBuffer(16);
  new Float32Array(words).set([origin[0], origin[1], worldPerPixel]);
  new Uint32Array(words)[3] = mode === 'distance' ? 0 : 1;
  gpu.queue.writeBuffer(uniform.gpu, 0, words);
  const texture = device.createTexture({
    kind: '2d',
    size: [size, size],
    format: 'rgba32float',
    usage: ['render_attachment', 'copy_src'],
  });
  owned.push(uniform, texture);
  const encoder = gpu.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{ view: texture.gpu.createView(), loadOp: 'clear', storeOp: 'store' }],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    0,
    gpu.createBindGroup({
      layout: probeLayout,
      entries: [{ binding: 0, resource: { buffer: uniform.gpu } }],
    }),
  );
  pass.setBindGroup(1, rings!.group(look));
  pass.draw(3);
  pass.end();
  gpu.queue.submit([encoder.finish()]);
  const bytes = await texture.read({ mipLevel: 0, region: 'all' });
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

const anyLook = { spacing: 0.05, count: 1, width: 1, glow: 0 };
const circle = (x: number, y: number) => 0.25 - Math.hypot(x - 0.5, y - 0.5);
const blob = (x: number, y: number) =>
  Math.exp(-((x - 0.42) ** 2 + (y - 0.5) ** 2) / 0.012) +
  Math.exp(-((x - 0.62) ** 2 + (y - 0.47) ** 2) / 0.008);

test('every cell ends with its nearest outline segment, saddles included', async () => {
  await setup();
  const lattice = squareLattice(97),
    segments = contours(lattice, blob, 0.5);
  expect(segments.length).toBeGreaterThan(100);
  expect((await flood(segments, lattice))?.message).toBeUndefined();
  const seeds = await readSeeds(),
    cells = lattice.nx - 1;
  expect(seeds[cells * cells]).toBe(segments.length);
  let worst = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const x = (i + 0.5) * lattice.h,
        y = (j + 0.5) * lattice.h,
        seed = seeds[j * cells + i];
      expect(seed).toBeGreaterThan(0);
      // The seed and, for a saddle, its partner after it.
      const found = exactDistance(segments.slice(seed - 1, seed + 1), x, y);
      worst = Math.max(worst, found - exactDistance(segments, x, y));
    }
  }
  // Off by a fraction of a cell where jump flooding settles on a near neighbour; art's look around the cell mends it.
  expect(worst).toBeLessThan(lattice.h * 0.05);
});

test('a saddle cell draws both of its pieces, though only the first seeds the cell', async () => {
  await setup();
  // One cell of a 3×3 grid, cut at its top-left and bottom-right corners.
  const lattice = { i0: 0, j0: 0, nx: 3, ny: 3, h: 1 },
    segments: Segment[] = [
      [0.3, 0, 0, 0.3],
      [1, 0.7, 0.7, 1],
    ];
  flood(segments, lattice);
  const seeds = await readSeeds();
  expect(Array.from(seeds)).toEqual([1, 1, 1, 1, 2]);
  // A 2×2 pixel raster per world unit; pixel (1, 1) centres at (0.75, 0.75), right by the second piece.
  const distance = await probe(anyLook, [0, 0], 0.5, 4, 'distance');
  expect(distance[(1 * 4 + 1) * 4]).toBeCloseTo(exactDistance(segments, 0.75, 0.75), 5);
});

test('art reads exact distances, also past the grid, and draws rings at the same world radii under pan and zoom', async () => {
  await setup();
  const lattice = squareLattice(65),
    segments = contours(lattice, circle, 0);
  flood(segments, lattice);
  // Distances over a window reaching a quarter past the grid's edge.
  const size = 48,
    distance = await probe(anyLook, [-0.25, -0.25], 1.5 / size, size, 'distance');
  // Exact within a cell of the outline; farther out jump flooding may settle on a neighbouring segment, about 2% of a
  // cell off (sub-pixel, as cells stay a few pixels), and past the grid the edge cells answer.
  const worst = { near: 0, far: 0, outside: 0 };
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = -0.25 + (i + 0.5) * (1.5 / size),
        y = -0.25 + (j + 0.5) * (1.5 / size),
        exact = exactDistance(segments, x, y),
        side = x < 0 || x > 1 || y < 0 || y > 1 ? 'outside' : exact < lattice.h ? 'near' : 'far';
      worst[side] = Math.max(worst[side], Math.abs(distance[(j * size + i) * 4] - exact));
    }
  }
  expect(worst.near).toBeLessThan(1e-5);
  expect(worst.far).toBeLessThan(lattice.h * 0.05);
  expect(worst.outside).toBeLessThan(lattice.h);

  // Along the row through the centre, ring k sits k spacings out from the outline, at whatever pan and zoom.
  const look = { spacing: 0.04, count: 3, width: 1, glow: 0.5 },
    outline = 0.25;
  for (const [left, worldPerPixel] of [
    [0.5, 0.5 / 256],
    [0.62, 0.3 / 256],
  ] as const) {
    const raster = 256,
      top = 0.5 - (raster / 2) * worldPerPixel,
      pixels = await probe(look, [left, top], worldPerPixel, raster, 'rings'),
      row = raster / 2,
      coverage = (i: number) => pixels[(row * raster + i) * 4],
      emission = (i: number) => pixels[(row * raster + i) * 4 + 3];
    for (let ring = 1; ring <= 3; ring++) {
      // The pixel holding the ring's world radius is lit, the last ring at 40%, and more than 3 pixels to either side.
      const at = Math.floor((0.5 + outline + ring * look.spacing - left) / worldPerPixel);
      expect(coverage(at)).toBeGreaterThan(0.15);
      expect(coverage(at)).toBeGreaterThan(coverage(at - 3) + 0.1);
      expect(coverage(at)).toBeGreaterThan(coverage(at + 3) + 0.1);
      expect(emission(at)).toBeCloseTo(coverage(at) * look.glow, 5);
    }
    // No fourth ring.
    const beyond = Math.floor((0.5 + outline + 4 * look.spacing - left) / worldPerPixel);
    expect(coverage(beyond)).toBe(0);
  }
});

test('flood cost at the default analysis budget', async () => {
  await setup();
  // 2000 × 1000 cells, the default budget's two million, around a blob.
  const lattice = { i0: 0, j0: 0, nx: 2001, ny: 1001, h: 1 / 1000 },
    segments = contours(lattice, (x, y) => blob(x / 2, y), 0.5);
  const { buffer, indirect } = upload(segments);
  const gpu = context!.device.gpu,
    run = async (floods: number) => {
      const start = performance.now(),
        encoder = gpu.createCommandEncoder();
      for (let i = 0; i < floods; i++) {
        rings!.flood(encoder, buffer.gpu, indirect.gpu, lattice);
      }
      gpu.queue.submit([encoder.finish()]);
      await gpu.queue.onSubmittedWorkDone();
      return performance.now() - start;
    };
  await run(1);
  const one = await run(1),
    eleven = await run(11);
  console.log(
    `offset ring flood, 2000×1000 cells, ${segments.length} segments: ${((eleven - one) / 10).toFixed(2)} ms each`,
  );
  expect(rings!.stats.floods).toBe(13);
});

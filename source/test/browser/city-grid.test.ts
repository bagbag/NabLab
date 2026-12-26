import { afterEach, expect, test } from 'vite-plus/test';

import {
  buildCity,
  cityBlock,
  cityGravity,
  cityKinds,
  cityMaterials,
  cityStiffness,
  type CityBlock,
} from '../../model/city-block';
import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createCityAdapter } from '../../runtime/city-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, city: GridAdapter | undefined;
afterEach(() => {
  city?.dispose();
  city = undefined;
  context?.dispose();
});

async function open(block: CityBlock, params: Readonly<Record<string, number>> = {}, onHalt?: () => void) {
  context = await createWebGpuContext();
  const base = defaultGridDefinition('city'),
    grid = { ...base, size: 32, params: { ...base.params, charge: 0, pace: 1, detail: 1, ...params } },
    node: GridFieldObject = {
      ...scalarObjectDefaults('city'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid,
    };
  const adapter = await createCityAdapter(context, node, onHalt, () => block),
    outputs = context.device.createBuffer({ size: 4 * 32 * 32, usage: ['storage', 'copy_src'] }).gpu;
  city = adapter;
  const read = async () => {
    const { gpu } = context.device,
      size = 32 * block.count,
      staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(adapter.inspect().current, 0, staging.gpu, 0, size);
    gpu.queue.submit([encoder.finish()]);
    const bytes = await staging.read(size),
      f = new Float32Array(bytes),
      words = new Int32Array(bytes);
    staging.destroy();
    return Array.from({ length: block.count }, (_, i) => {
      const metre = words[8 * i + 6],
        [x, y, vx, vy] = f.subarray(8 * i, 8 * i + 4);
      return {
        x: ((metre << 16) >> 16) + x,
        y: (metre >> 16) + y,
        speed: Math.hypot(vx, vy),
        mass: cityMaterials[cityKinds[block.kind[i]]].density * block.side ** 2,
        moves: !block.fixed[i] && !(words[8 * i + 7] & 128),
      };
    });
  };
  const run = async (seconds: number, rate = 50) => {
    for (let k = Math.round(seconds * rate); k > 0; k--) {
      adapter.advance(1 / rate, outputs, 0);
      if (k % 25 === 0) {
        await context.device.gpu.queue.onSubmittedWorkDone();
      }
    }
    return read();
  };
  return { adapter, outputs, run };
}

test('a beam held at both ends sags as the beam formula says', async () => {
  for (const split of [1, 2]) {
    const cells = 21 * split,
      block = buildCity([{ left: 20, columns: 21, rows: 1, cell: () => 'concrete', chunk: () => 0 }], split),
      layers = split;
    // The footing goes, and the beam hangs in the air by its two ends.
    for (let i = 0; i < block.count; i++) {
      const column = i % cells;
      block.y[i] = (Math.floor(i / cells) - 0.5) * block.side + 20;
      block.fixed[i] = i < cells || column < split || column >= cells - split ? 1 : 0;
      if (i < cells) {
        block.y[i] -= 10;
        block.up[i] = -1;
      }
    }
    const { run } = await open(block, { detail: split });
    const { y } = (await run(4))[cells + Math.floor(cells / 2)],
      // Between the middles of the two held ends.
      span = (cells - 2 * split + 1) * block.side,
      deep = layers * block.side,
      load = cityGravity * deep,
      bending = (load * span ** 4) / (384 * cityStiffness * (deep ** 3 / 12)),
      shearing = (load * span ** 2) / (8 * 0.35 * cityStiffness * deep),
      sag = block.y[cells + Math.floor(cells / 2)] - y;
    expect(sag / (bending + shearing), `split ${split}`).toBeGreaterThan(0.95);
    expect(sag / (bending + shearing), `split ${split}`).toBeLessThan(1.05);
    city!.dispose();
    context.dispose();
  }
});

const energyOf = (pieces: Awaited<ReturnType<Awaited<ReturnType<typeof open>>['run']>>) =>
  pieces.reduce(
    (sum, { y, speed, mass, moves }) => sum + (moves ? mass * (0.5 * speed ** 2 + cityGravity * y) : 0),
    0,
  );

test('the city stands still by itself, and gains no energy as it falls', async () => {
  const block = cityBlock(1),
    { run, adapter } = await open(block);
  const before = await run(0.02),
    after = await run(5);
  expect(Math.max(...after.map(({ y }, i) => Math.abs(y - before[i].y)))).toBeLessThan(0.05);
  expect(adapter.city!.standing.all).toBe(1);
  const node = (charge: number): GridFieldObject => ({
    ...scalarObjectDefaults('city'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...adapter.definition, params: { ...adapter.definition.params, charge } },
  });
  adapter.update(node(2));
  // The pulse is over after a second.
  let last = energyOf(await run(1.5)),
    rise = 0;
  for (let k = 0; k < 16; k++) {
    const energy = energyOf(await run(0.25));
    rise = Math.max(rise, energy - last);
    last = energy;
  }
  // Against the 300 000 it starts with: joints give back what they hold, no more.
  expect(rise).toBeLessThan(500);
  expect(adapter.halted).toBe(false);
  expect(adapter.city!.standing.all).toBeLessThan(0.7);
  adapter.restart(0);
  const again = await run(0.02);
  expect(Math.max(...again.map(({ y }, i) => Math.abs(y - before[i].y)))).toBeLessThan(0.01);
});

test('the dust of a collapse settles on the street instead of blowing off it', async () => {
  const { run, adapter, outputs } = await open(cityBlock(1), { charge: 2 }),
    dust = async () => {
      const staging = context.device.createBuffer({ size: 4 * 32 * 32, usage: ['copy_dst', 'copy_src'] }),
        encoder = context.device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(outputs, 0, staging.gpu, 0, 4 * 32 * 32);
      context.device.gpu.queue.submit([encoder.finish()]);
      const values = new Float32Array(await staging.read(4 * 32 * 32));
      staging.destroy();
      const [columns, rows] = adapter.nodes,
        sum = (from: number, to: number) =>
          values.subarray(from * columns, to * columns).reduce((total, value) => total + value, 0);
      return { all: sum(0, rows), high: sum(0, Math.floor(rows / 2)) };
    };
  // Flow that drives itself grows faster in shorter steps.
  await run(5, 250);
  const early = await dust();
  await run(11, 250);
  const late = await dust();
  expect(early.all).toBeGreaterThan(20);
  expect(late.all / early.all).toBeGreaterThan(0.1);
  expect(late.all / early.all).toBeLessThan(1);
  expect(late.high / late.all).toBeLessThan(0.1);
});

test('a loose heap comes to rest', async () => {
  const heap = buildCity([{ left: 35, columns: 16, rows: 30, cell: () => 'brick', chunk: () => 0 }]);
  heap.right.fill(-1);
  heap.up.fill(-1);
  heap.x.forEach((_, i) => {
    heap.x[i] += 0.04 * Math.sin(i * 12.9);
  });
  const { run } = await open(heap),
    height = (pieces: Awaited<ReturnType<typeof run>>) => Math.max(...pieces.map(({ y }) => y)),
    early = await run(12),
    late = await run(4);
  expect(height(late)).toBeGreaterThan(1.5);
  expect(Math.max(...late.map(({ speed }) => speed))).toBeLessThan(0.05);
  expect(Math.abs(height(late) - height(early))).toBeLessThan(0.02);
});

test('a city that runs away stops and says so, and starts again', async () => {
  let halts = 0;
  const { run, adapter, outputs } = await open(cityBlock(1), {}, () => halts++);
  await run(0.1);
  // One piece at ten thousand metres a second.
  context.device.gpu.queue.writeBuffer(
    adapter.inspect().current,
    32 * 4000 + 8,
    new Float32Array([10_000, 0]),
  );
  await run(1);
  expect(halts).toBe(1);
  expect(adapter.halted).toBe(true);
  expect(adapter.advance(0.02, outputs, 0)).toBe(0);
  adapter.restart(0);
  await run(0.5);
  expect(adapter.halted).toBe(false);
});

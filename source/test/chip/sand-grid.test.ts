import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { layGrains, sandPlaces, sandSilo, sandWalls, type SandGrains } from '../../model/sand';
import { scalarObjectDefaults } from '../../model/scalar-document';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createSandAdapter } from '../../runtime/sand-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, sand: GridAdapter | undefined;
afterEach(() => {
  sand?.dispose();
  sand = undefined;
  context?.dispose();
});

const nodes = 64;
async function open(params: Readonly<Record<string, number>>, lay?: (grain: number) => SandGrains) {
  context = await createWebGpuContext();
  const base = defaultGridDefinition('sand'),
    node: GridFieldObject = {
      ...scalarObjectDefaults('sand'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...base,
        size: nodes,
        extent: { width: 1, height: 0.625 },
        params: { ...base.params, ...params },
      },
    };
  const adapter = await createSandAdapter(context, node, undefined, ({ params: { grain, place } }) =>
      lay ? lay(grain) : layGrains(sandPlaces[place], grain),
    ),
    outputs = context.device.createBuffer({ size: 4 * nodes * nodes, usage: ['storage', 'copy_src'] }).gpu,
    { gpu } = context.device;
  sand = adapter;
  const run = async (seconds: number) => {
    for (let k = Math.round(seconds * 50); k > 0; k--) {
      adapter.advance(0.02, outputs, 0);
      if (k % 10 === 0) {
        await gpu.queue.onSubmittedWorkDone();
      }
    }
  };
  /** What the walls carry, once the eased readings have come to it, averaged over half a second. */
  const load = async () => {
    let floor = 0,
      sides = 0;
    for (let k = -20; k < 25; k++) {
      adapter.advance(0.02, outputs, 0);
      await gpu.queue.onSubmittedWorkDone();
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (k >= 0) {
        floor += adapter.sand!.reading.floor / 25;
        sides += adapter.sand!.reading.sides / 25;
      }
    }
    return { floor, sides, weight: adapter.sand!.reading.weight };
  };
  const grains = async () => {
    const size = 32 * adapter.sand!.count,
      staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(adapter.inspect().current, 0, staging.gpu, 0, size);
    gpu.queue.submit([encoder.finish()]);
    const bytes = await staging.read(size),
      f = new Float32Array(bytes),
      words = new Int32Array(bytes);
    staging.destroy();
    return Array.from({ length: size / 32 }, (_, i) => ({
      x: ((words[8 * i + 6] << 16) >> 16) + f[8 * i],
      y: (words[8 * i + 6] >> 16) + f[8 * i + 1],
      speed: Math.hypot(f[8 * i + 2], f[8 * i + 3]),
      radius: f[8 * i + 7],
    })).filter(({ radius }) => radius > 0);
  };
  /** Stands a wall upright at `x`, up to `top`. */
  const stand = (wall: (typeof sandWalls)[number], x: number, foot: number, top: number) =>
    gpu.queue.writeBuffer(
      adapter.inspect().third,
      32 * sandWalls.indexOf(wall),
      new Float32Array([x, foot, x, top]),
    );
  /** The hand at a place in metres, or gone. */
  const hold = (x: number, y: number, holds = true) =>
    adapter.poke([{ x: 0.5 + (x - 16) / 32, y: 0.5 - (y + 1.4 - 10) / 32, amplitude: 0, holds }], {
      x: 0.5,
      y: 0.5,
      size: 1,
      rotation: 0,
    });
  const set = (changes: Readonly<Record<string, number>>) =>
    adapter.update({ ...node, grid: { ...node.grid, params: { ...node.grid.params, ...changes } } });
  return { adapter, run, load, grains, stand, hold, set };
}

test('sand in a box rests, and the walls carry its weight, no more and no less', async () => {
  const { run, load, grains, hold } = await open({ place: 0 });
  await run(1);
  const all = await grains(),
    { floor, sides, weight } = await load(),
    laid = all.reduce((sum, { radius }) => sum + Math.PI * radius ** 2 * 9.81, 0);
  console.log('box', all.length, { floor, sides, weight, laid }, Math.max(...all.map(({ speed }) => speed)));
  expect(weight / laid).toBeCloseTo(1, 2);
  expect(floor + sides).toBeGreaterThan(0.99);
  expect(floor + sides).toBeLessThan(1.01);
  expect(all.filter(({ speed }) => speed > 0.02).length).toBeLessThan(all.length / 100);
  // A fist on the sand adds its own push, and takes it away again.
  hold(12, 11);
  await run(0.1);
  for (let y = 11; y > 1; y -= 0.5) {
    hold(12, y);
    await run(0.06);
  }
  // It stays down until the sand under it has given way as far as it does.
  for (let k = 0; k < 10; k++) {
    hold(12, 1);
    await run(0.06);
  }
  const pressed = await load();
  hold(12, 1, false);
  await run(1.5);
  const after = await load();
  console.log('fist', pressed, after);
  expect(pressed.floor + pressed.sides).toBeGreaterThan(1.08);
  expect(after.floor + after.sides).toBeGreaterThan(0.98);
  expect(after.floor + after.sides).toBeLessThan(1.02);
  // The plate leans on it, and still does once it is let go.
  for (let y = 14; y > 6; y -= 0.5) {
    hold(16, y);
    await run(0.05);
  }
  await run(0.5);
  const leans = await load();
  hold(16, 6, false);
  const left = await load();
  console.log('plate', leans, left, sand!.sand!.reading.plate);
  expect(leans.floor + leans.sides).toBeGreaterThan(2.3);
  expect(leans.floor + leans.sides).toBeLessThan(3.2);
  expect(left.floor + left.sides).toBeGreaterThan(1.5);
  hold(16, sand!.sand!.reading.plate);
  await run(0.1);
  hold(16, 14);
  await run(1);
  hold(16, 14, false);
  // The wall pushed in as well, though the sand then stands higher.
  hold(27.1, 9);
  for (let x = 27; x > 20; x -= 0.4) {
    hold(x, 9);
    await run(0.06);
  }
  hold(20, 9, false);
  await run(2.5);
  const pushed = await load();
  console.log('wall', pushed, sand!.sand!.reading.slide);
  expect(sand!.sand!.reading.slide).toBeLessThan(25);
  expect(pushed.floor + pushed.sides).toBeGreaterThan(0.97);
  expect(pushed.floor + pushed.sides).toBeLessThan(1.03);
});

test('the load on the floor of a silo levels off as it is filled, but not without friction', async () => {
  const wide = 3.5,
    floorLoad = async (high: number, friction: number) => {
      const { run, load, stand } = await open({ place: 1, friction }, (grain) => {
        const { x, y, radius, laid } = layGrains('silo', grain, high),
          inside = [...x.keys()].filter((i) => i < laid && x[i] < sandSilo.left + wide - grain / 2),
          pick = <T extends Float64Array | Float32Array>(from: T) =>
            from.filter((_, i) => inside.includes(i)) as T;
        return { x: pick(x), y: pick(y), radius: pick(radius), laid: inside.length };
      });
      stand('left', sandSilo.left - 0.12, 6.3, 26);
      stand('right', sandSilo.left + wide + 0.12, 6.3, 26);
      await run(1);
      const { floor, sides, weight } = await load();
      sand!.dispose();
      context.dispose();
      console.log('silo', { high, friction, floor, sides, weight });
      expect(floor + sides).toBeCloseTo(1, 1);
      return { floor: floor * weight, weight };
    };
  const [low, middle, high] = [await floorLoad(4, 0.6), await floorLoad(8, 0.6), await floorLoad(12, 0.6)],
    slippery = await floorLoad(12, 0.02);
  const adds = (high.floor - middle.floor) / (high.weight - middle.weight),
    first = (middle.floor - low.floor) / (middle.weight - low.weight);
  // Each further metre adds less.
  expect(first).toBeLessThan(0.9);
  expect(adds).toBeLessThan(0.7 * first);
  expect(slippery.floor / slippery.weight).toBeGreaterThan(0.93);
});

test('the slope that stays is steeper with more friction', async () => {
  const slope = async (friction: number) => {
    const { run, grains, stand, hold } = await open({ place: 0, friction, grain: 0.3 }, (grain) => {
      const { x, y, radius, laid } = layGrains('box', grain, 9),
        inside = [...x.keys()].filter((i) => i < laid && x[i] < 15 - grain / 2),
        pick = <T extends Float64Array | Float32Array>(from: T) =>
          from.filter((_, i) => inside.includes(i)) as T;
      return { x: pick(x), y: pick(y), radius: pick(radius), laid: inside.length };
    });
    stand('slide', 15.12, 0.12, 12);
    await run(0.4);
    hold(15.12, 8);
    for (let x = 15.12; x < 29; x += 0.08) {
      hold(x, 8);
      await run(0.02);
    }
    hold(29, 8, false);
    await run(4);
    const tops: number[] = [];
    for (const { x, y, speed } of await grains()) {
      const k = Math.floor((x - 5) / 0.6);
      if (speed < 0.3) {
        tops[k] = Math.max(tops[k] ?? 0, y);
      }
    }
    const line = tops
        .map((y, k) => [0.6 * k, y] as const)
        .filter(([, y]) => y > 0.2 * tops[1] && y < 0.85 * tops[1]),
      mean = (k: 0 | 1) => line.reduce((sum, at) => sum + at[k], 0) / line.length,
      [mx, my] = [mean(0), mean(1)],
      steep =
        -line.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) /
        line.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
    sand!.dispose();
    context.dispose();
    console.log('slope', { friction, degrees: (Math.atan(steep) * 180) / Math.PI, top: tops[1] });
    return (Math.atan(steep) * 180) / Math.PI;
  };
  const slippery = await slope(0.1),
    middling = await slope(0.4),
    rough = await slope(1);
  expect(slippery).toBeLessThan(10);
  expect(middling).toBeGreaterThan(slippery + 3);
  expect(rough).toBeGreaterThan(middling + 3);
});

test('a silo stays shut until its outlet opens; a narrow one blocks and a wide one runs', async () => {
  const { adapter, run, grains, hold, set } = await open({ place: 1 });
  const out = async () => (await grains()).filter(({ y }) => y < sandSilo.floor - 0.5).length;
  await run(1);
  expect(await out()).toBe(0);
  set({ outlet: 0.7 });
  await run(4);
  const narrow = await out();
  await run(2);
  const still = await out();
  // Taps on the arch let some go, until the next one stands.
  for (let k = 0; k < 3; k++) {
    hold(16, 7);
    await run(0.06);
    hold(16, 7, false);
    await run(1);
  }
  const tapped = await out();
  adapter.restart(0);
  set({ outlet: 3 });
  await run(4);
  const wide = await out();
  console.log('outlet', { narrow, still, tapped, wide, all: (await grains()).length });
  expect(still).toBe(narrow);
  expect(narrow).toBeLessThan(100);
  expect(tapped).toBeGreaterThan(narrow + 5);
  expect(wide).toBeGreaterThan(300);
});

test('pouring lets the waiting grains go, and Refill takes them back', async () => {
  const { adapter, run, grains, hold, set } = await open({ place: 2 });
  await run(0.1);
  const before = (await grains()).length;
  set({ tool: 1 });
  hold(16, 14);
  await run(2);
  hold(16, 14, false);
  await run(2);
  const all = await grains();
  console.log('pour', before, all.length, adapter.sand!.reading.waiting);
  expect(all.length).toBeGreaterThan(before + 100);
  expect(adapter.halted).toBe(false);
  adapter.restart(0);
  await run(0.1);
  expect((await grains()).length).toBe(before);
});

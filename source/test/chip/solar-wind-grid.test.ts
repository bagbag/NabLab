import { afterEach, expect, test } from 'vite-plus/test';

import gasWgsl from '../../fields/magnet-gas.wgsl?raw';
import lightsWgsl from '../../fields/northern-lights.wgsl?raw';
import windWgsl from '../../fields/solar-wind.wgsl?raw';
import type { GridFieldObject } from '../../model/field-document';
import { earthMoment, leastPressure, usualWind } from '../../model/solar-wind';
import { solarWindSceneParts, windSpace } from '../../model/solar-wind-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { readWords } from '../../runtime/read-words';
import { createSolarWindAdapter } from '../../runtime/solar-wind-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, wind: GridAdapter | undefined;
afterEach(() => {
  wind?.dispose();
  wind = undefined;
  context?.dispose();
  usualWind.density = 1;
});

const { grid: node } = solarWindSceneParts('solar-wind'),
  wide = windSpace.right - windSpace.left,
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
/** The scene's grid on `cells` cells a unit. */
async function open(cells: number, params: Readonly<Record<string, number>> = {}) {
  const set: GridFieldObject = {
    ...node,
    grid: { ...node.grid, size: wide * cells, params: { ...node.grid.params, ...params } },
  };
  context = await createWebGpuContext();
  const adapter = await createSolarWindAdapter(context, set),
    [columns, rows] = adapter.nodes,
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu;
  wind = adapter;
  return {
    adapter,
    columns,
    rows,
    /** Runs so many time units. */
    async run(units: number) {
      for (let left = Math.round(units / windSpace.pace / adapter.slice); left > 0;) {
        const some = Math.min(24, left);
        left -= adapter.advance((some + 1e-3) * adapter.slice, outputs, 0);
        await context.device.gpu.queue.onSubmittedWorkDone();
      }
    },
    /** Puts gas (ρ, u, v, p) and field lines (A at the corners) in place of what the scene starts with. */
    set(state: (x: number, y: number) => readonly number[], potential: (x: number, y: number) => number) {
      adapter.trigger!('wind');
      adapter.advance(0, outputs, 0);
      const corner = (i: number, j: number) =>
          potential(windSpace.left + i / cells, -windSpace.side + j / cells),
        gas = new Float32Array(4 * columns * rows),
        lines = new Float32Array(columns * rows);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < columns; i++) {
          const k = j * columns + i,
            [r, u, v, p] = state(windSpace.left + (i + 0.5) / cells, -windSpace.side + (j + 0.5) / cells),
            [a, b, c, d] = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)],
            bx = (cells * (c - a + d - b)) / 2,
            by = (cells * (a - b + c - d)) / 2;
          lines[k] = a;
          gas.set([r, r * u, r * v, 1.5 * p + 0.5 * r * (u * u + v * v) + 0.5 * (bx * bx + by * by)], 4 * k);
        }
      }
      const { current, third } = adapter.inspect();
      context.device.gpu.queue.writeBuffer(current, 0, gas);
      context.device.gpu.queue.writeBuffer(third!, 0, lines);
    },
    /** Runs so many time units by the gas's own clock, which falls behind where waves are too fast for a whole step. */
    async runExactly(units: number) {
      for (let time = 0; time < units;) {
        time += (await readWords(context, adapter.inspect().meanSquare!, [{ word: 1, count: 1 }]))[0];
        adapter.advance(1.001 * adapter.slice, outputs, 0);
      }
    },
    /** ρ, ρu, ρv and E of every cell, the lowest row first. */
    gas: () => readWords(context, adapter.inspect().current, [{ word: 0, count: 4 * columns * rows }]),
    /** ρ, u, v, p and the field without the Earth's in every cell of `many` rows from `j` that has all its corners. */
    async row(j: number, many = 1) {
      const { current, third } = adapter.inspect(),
        gas = await readWords(context, current, [{ word: 4 * j * columns, count: 4 * columns * many }]),
        a = await readWords(context, third!, [{ word: j * columns, count: (many + 1) * columns }]);
      return Array.from({ length: columns * many - 1 }, (_, i) => {
        const [r, m, n, e] = gas.subarray(4 * i),
          bx = (cells * (a[i + columns] - a[i] + a[i + columns + 1] - a[i + 1])) / 2,
          by = (cells * (a[i] - a[i + 1] + a[i + columns] - a[i + columns + 1])) / 2;
        return {
          density: r,
          u: m / r,
          v: n / r,
          pressure: (e - (m * m + n * n) / (2 * r) - (bx * bx + by * by) / 2) / 1.5,
          bx,
          by,
        };
      });
    },
    lights: async () => (await readWords(context, adapter.solarWind!.north, [{ word: 0, count: 1 }]))[0],
  };
}

/** So weak a magnet that nothing comes of it far from the Earth. The ball stays, so tests keep clear of it. */
const faint = { magnet: 0.05, field: 0 };

test('the shock tube of Brio and Wu keeps its waves', async () => {
  const cells = windSpace.cells,
    middle = 5,
    // The tube is 400 cells long, and its time goes with its length.
    length = 400 / cells,
    { set, runExactly, row, rows } = await open(cells, faint);
  set(
    (x) => (x < middle ? [1, 0, 0, 1] : [0.125, 0, 0, 0.1]),
    (x, y) => 0.75 * y + Math.abs(x - middle),
  );
  await runExactly(0.1 * length);
  const states = await row(rows - 20);
  // In the left fan and behind it, on both sides of the contact, and before the slow shock. The values at a heat ratio
  // of 5/3, on 1600 and 3200 cells, of the same method written apart from this one for the processor.
  for (const [at, density, u, v, pressure, by] of [
    [0.4, 0.7325, 0.4993, -0.1895, 0.5943, 0.6547],
    [0.45, 0.6467, 0.6795, -0.2785, 0.4837, 0.5356],
    [0.53, 0.652, 0.6532, -1.6075, 0.5097, -0.5377],
    [0.61, 0.2743, 0.6531, -1.6075, 0.5092, -0.5377],
    [0.68, 0.1158, -0.2737, -0.1957, 0.0881, -0.8872],
  ]) {
    const s = states[Math.floor((middle + (at - 0.5) * length - windSpace.left) * cells)];
    expect(Math.abs(s.density - density)).toBeLessThan(0.01);
    for (const [got, want] of [
      [s.bx, 0.75],
      [s.u, u],
      [s.v, v],
      [s.pressure, pressure],
      [s.by, by],
    ]) {
      expect(Math.abs(got - want)).toBeLessThan(0.015);
    }
  }
});

test('a blast keeps its gas and energy, and is the same on both sides of the field', async () => {
  const cells = 32,
    middle = 5.5,
    { set, runExactly, gas, row, columns, rows } = await open(cells, faint);
  // The field points up and to the right.
  set(
    (x, y) => [1, 0, 0, Math.hypot(x - middle, y) < 0.5 ? 6 : 0.6],
    (x, y) => 0.5 * (y - x),
  );
  const reach = 3 * cells,
    centre = [(middle - windSpace.left) * cells, rows / 2],
    look = async () => {
      const all = await gas(),
        at = (i: number, j: number, word: number) =>
          all[4 * ((centre[1] + j) * columns + centre[0] + i) + word];
      let mass = 0,
        energy = 0,
        uneven = 0,
        moved = 0;
      for (let j = -reach; j < reach; j++) {
        for (let i = -reach; i < reach; i++) {
          mass += at(i, j, 0);
          energy += at(i, j, 3);
          moved += Math.abs(at(i, j, 0) - 1);
          uneven +=
            Math.abs(at(i, j, 0) - at(j, i, 0)) +
            Math.abs(at(i, j, 0) - at(-1 - i, -1 - j, 0)) +
            Math.abs(at(i, j, 1) - at(j, i, 2));
        }
      }
      return { mass, energy, uneven: uneven / Math.max(moved, 1), moved };
    },
    before = await look();
  // No cell gets so thin that the solver has to lift its pressure, which would make energy of nothing.
  let thinnest = Infinity;
  for (let k = 0; k < 8; k++) {
    await runExactly(0.125);
    (await row(rows / 2 - reach, 2 * reach)).forEach(({ pressure }, i) => {
      if (Math.abs((i % columns) - centre[0]) < reach) {
        thinnest = Math.min(thinnest, pressure);
      }
    });
  }
  expect(thinnest).toBeGreaterThan(10 * leastPressure);
  const after = await look();
  expect(after.moved).toBeGreaterThan(1000);
  expect(Math.abs(after.mass / before.mass - 1)).toBeLessThan(1e-6);
  expect(Math.abs(after.energy / before.energy - 1)).toBeLessThan(1e-5);
  // The faint magnet's field, which points another way, is up to 0.4 % of this one.
  expect(after.uneven).toBeLessThan(0.01);
});

test('the day side front stands where the exact solution has it', async () => {
  // J. Hurley, Interaction between the solar wind and the geomagnetic field (New York University, 1961; NASA NTRS
  // 19630007463): where the nose stands before a magnet of the plane, by the gas pressure there.
  const exact = (moment: number, pressure: number) => 1.351 * (moment ** 2 / (2 * pressure)) ** 0.25,
    cells = 16;
  const front = async (magnet: number, storm = false, density = 1) => {
    usualWind.density = density;
    const { adapter, run, row, rows } = await open(cells, { magnet, field: 0 });
    adapter.trigger!('wind');
    await run(9);
    if (storm) {
      adapter.trigger!('storm');
      await run(5);
    }
    const states = await row(rows / 2),
      [north, away] = adapter.solarWind!.moment;
    // From the sun inwards, the last place where the gas presses harder than the field.
    let nose = 0,
      most = 0;
    for (let i = 0; i < (-windSpace.left - 0.35) * cells; i++) {
      const s = states[i],
        x = windSpace.left + (i + 0.5) / cells;
      most = Math.max(most, s.pressure);
      if (s.pressure > 0.5 * ((s.bx + away / x ** 2) ** 2 + (s.by + north / x ** 2) ** 2)) {
        nose = -(windSpace.left + (i + 1) / cells);
      }
    }
    adapter.dispose();
    context.dispose();
    return { nose, exact: exact(earthMoment * magnet, most) };
  };
  const weak = await front(0.5),
    usual = await front(1),
    dense = await front(1, false, 6),
    storm = await front(1, true);
  for (const { nose, exact: at } of [weak, usual, dense, storm]) {
    expect(Math.abs(nose - at)).toBeLessThan(1.2 / cells);
  }
  expect(weak.nose).toBeLessThan(usual.nose - 0.2);
  expect(dense.nose).toBeLessThan(usual.nose - 0.2);
  expect(storm.nose).toBeLessThan(usual.nose - 0.2);
});

test('the field given to the gas is that of a magnet of the plane', async () => {
  context = await createWebGpuContext();
  const { device } = context,
    [north, away] = [0.7, 0.2],
    places = [0.7, -0.4, -1.3, 0.5, 0.1, 2],
    { gpu: module } = device.createShader(`${gasWgsl}\n${windWgsl}\n${lightsWgsl}
@group(0) @binding(14) var<storage, read_write> given: array<vec4f, 3>;
@compute @workgroup_size(3) fn give(@builtin(local_invocation_index) k: u32) {
  given[k] = vec4f(mg_given(given[k].xy), 0.0, 0.0);
}`),
    pipeline = await device.gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'give' },
    }),
    given = device.gpu.createBuffer({ size: 48, usage: 0x8c }),
    sun = device.gpu.createBuffer({ size: 32, usage: 0x48 });
  device.gpu.queue.writeBuffer(sun, 0, new Float32Array([north, away]));
  device.gpu.queue.writeBuffer(
    given,
    0,
    new Float32Array([0, 1, 2].flatMap((k) => [places[2 * k], places[2 * k + 1], 0, 0])),
  );
  const encoder = device.gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    0,
    device.gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 7, resource: { buffer: sun } },
        { binding: 14, resource: { buffer: given } },
      ],
    }),
  );
  pass.dispatchWorkgroups(1);
  pass.end();
  context.submit(encoder);
  const words = await readWords(context, given, [{ word: 0, count: 12 }]),
    // The magnet's own field lines are the contours of this; its curl is the field.
    lines = (x: number, y: number) => (north * x - away * y) / (x * x + y * y),
    e = 1e-5;
  for (const k of [0, 1, 2]) {
    const [x, y] = [places[2 * k], places[2 * k + 1]];
    expect(words[4 * k]).toBeCloseTo((lines(x, y + e) - lines(x, y - e)) / (2 * e), 5);
    expect(words[4 * k + 1]).toBeCloseTo((lines(x - e, y) - lines(x + e, y)) / (2 * e), 5);
  }
});

test('nothing moves before the wind; a south field and then a storm bring the lights', async () => {
  const { adapter, columns, rows, run, gas, lights } = await open(16),
    outputs = context.device.createBuffer({ size: 4 * columns * rows, usage: ['storage', 'copy_src'] }).gpu;
  expect(adapter.advance(1, outputs, 0)).toBe(0);
  expect(adapter.solarWind!.streaks).toBe(0);
  adapter.trigger!('wind');
  await run(10);
  const calm = await lights();
  adapter.update({
    ...node,
    grid: { ...adapter.definition, params: { ...adapter.definition.params, field: -0.2 } },
  });
  await run(16);
  const south = await lights();
  adapter.trigger!('storm');
  expect(adapter.solarWind!.reading.storm).toBe(true);
  await run(12);
  const storm = await lights();
  await run(8);
  console.info(`lights: calm ${calm}, south ${south}, storm ${storm}`);
  expect(calm).toBeLessThan(0.1);
  expect(south).toBeGreaterThan(calm + 0.04);
  expect(storm).toBeGreaterThan(south + 0.2);
  expect(adapter.solarWind!.reading.storm).toBe(false);
  expect((await gas()).every(Number.isFinite)).toBe(true);
  adapter.restart(0);
  adapter.advance(0.01, outputs, 0);
  expect(await lights()).toBe(0);
  expect(adapter.solarWind!.reading).toEqual({ blows: false, storm: false, lights: 0, best: 0 });
}, 90_000);

test('the hand turns the magnet, and the gas stands it', async () => {
  const { adapter, run, gas } = await open(16, { field: -0.2, magnet: 1.4 });
  adapter.trigger!('wind');
  await run(6);
  const turned = () => Math.atan2(adapter.solarWind!.moment[1], adapter.solarWind!.moment[0]),
    earth = -windSpace.left / wide,
    hold = (angle: number, holds = true) =>
      adapter.poke(
        [
          {
            x: earth + 0.03 * Math.sin(angle),
            y: 0.5 - 0.03 * Math.cos(angle),
            amplitude: 0,
            holds,
          },
        ],
        world,
      );
  // From above the Earth a third of the way round, away from the sun.
  expect(turned()).toBeCloseTo(windSpace.tilt, 5);
  hold(0);
  hold(1);
  hold(2);
  hold(2, false);
  await run(6);
  expect(turned()).toBeCloseTo(windSpace.tilt + 2, 3);
  expect((await gas()).every(Number.isFinite)).toBe(true);
}, 60_000);

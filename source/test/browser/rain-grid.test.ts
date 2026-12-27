// The weather radar on the real GPU. Nothing in its shader says how rain, hail or hills look to a radar: the sum over the
// drops has to bring it out. What to compare with comes from sums over all sizes on the CPU and, for what
// rain takes out of the beam, from Recommendation ITU-R P.838-3 (vertical waves, k and alpha read off between 9 and 10 GHz).
import { afterEach, expect, test } from 'vite-plus/test';

import { rainGates, rainRays, rainRead } from '../../model/rain';
import { rainScene } from '../../model/rain-scene';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createRainAdapter, type Shower } from '../../runtime/rain-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, rain: GridAdapter | undefined;
afterEach(() => {
  rain?.dispose();
  rain = undefined;
  context?.dispose();
  context = undefined;
});

type Cell = Readonly<Record<'ray' | 'gate' | 'left' | 'rain' | 'hail' | 'echo' | 'speed', number>>;

/** What the radar hears in one turn of its beam, with how much rain truly falls and how much of the wave is left. */
async function hear(showers: readonly Shower[], params: Readonly<Record<string, number>> = {}) {
  const { device } = (context ??= await createWebGpuContext()),
    { grid } = rainScene('weather-radar'),
    node = { ...grid, grid: { ...grid.grid, size: 32, params: { ...grid.grid.params, ...params } } },
    adapter = await createRainAdapter(context, node),
    outputs = device.createBuffer({ size: 4 * 32 * 32, usage: ['storage', 'copy_src'] }),
    read = async (buffer: GPUBuffer, size: number) => {
      const staging = device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
        encoder = device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, 0, staging.gpu, 0, size);
      device.gpu.queue.submit([encoder.finish()]);
      const words = new Float32Array(await staging.read(size));
      staging.destroy();
      return words;
    };
  rain?.dispose();
  rain = adapter;
  adapter.trigger!('turn');
  adapter.advance(node.grid.params.turn, outputs.gpu, 0, {
    showers,
    world: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
  } as unknown as Parameters<GridAdapter['advance']>[3]);
  const { current, previous } = adapter.inspect(),
    path = await read(previous, 16 * rainRays * rainGates),
    echo = await read(current, 16 * rainRays * rainGates);
  outputs.destroy();
  return Array.from({ length: rainRays * rainGates }, (_, k): Cell => ({
    ray: Math.floor(k / rainGates),
    gate: k % rainGates,
    left: path[4 * k],
    rain: path[4 * k + 2],
    hail: path[4 * k + 3],
    echo: echo[4 * k],
    speed: echo[4 * k + 2],
  }));
}
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length,
  /** A shower east and south of the radar, in km. */
  shower = (x: number, y: number, size: number, share = 1): Shower => ({
    x: 0.5 + x / 120,
    y: 0.5 + y / 120,
    size: size / 120,
    share,
    seed: 7,
  }),
  /** What is read from the echo where so much falls, had nothing weakened the beam. */
  reads = (cells: readonly Cell[], from: number, to: number) => {
    const all = cells.filter((cell) => cell.rain > from && cell.rain < to && cell.left > 0.03);
    expect(all.length).toBeGreaterThan(40);
    return rainRead(mean(all.map(({ echo, left }) => echo / left ** 2))) / mean(all.map((cell) => cell.rain));
  };

test('rain is read about right, large drops and hail as far too much', async () => {
  const south = [shower(4, 34, 16)],
    usual = await hear(south);
  // The sum on the CPU reads 10 as 10.3 and 30 as 29.5.
  for (const [from, to] of [
    [8, 12],
    [25, 35],
  ]) {
    expect(reads(usual, from, to)).toBeGreaterThan(0.8);
    expect(reads(usual, from, to)).toBeLessThan(1.25);
  }
  // Drops twice as wide: 10 reads as 34.
  const large = reads(await hear(south, { wide: 2 }), 8, 12);
  expect(large).toBeGreaterThan(2.7);
  expect(large).toBeLessThan(4.3);
  // Hail in 30 mm an hour, summed over all sizes: 64 to 70 at 3 cm and 92 to 104 at 5 cm.
  const hail = async (wave: number) => {
    const cells = await hear([shower(4, 34, 16, 0.65)], { hail: 1, wave });
    return reads(
      cells.filter((cell) => cell.hail > 0.7),
      24,
      36,
    );
  };
  const [short, long] = [await hail(0), await hail(1)];
  expect(short).toBeGreaterThan(1.7);
  expect(short).toBeLessThan(2.8);
  expect(long).toBeGreaterThan(2.6);
  expect(long).toBeLessThan(4.2);
});

/** Decibels that straight ways through a shower in the south, where no hill stands, take out of the beam, and that the ITU says. */
const lost = (cells: readonly Cell[]) => {
  const rays = Array.from({ length: 7 }, (_, k) => 177 + k);
  return {
    heard: mean(
      rays.map((ray) => {
        const own = cells.filter((cell) => cell.ray === ray);
        return 20 * Math.log10(own[rainGates - 1].left / own[4].left);
      }),
    ),
    itu: mean(
      rays.map((ray) =>
        cells
          .filter((cell) => cell.ray === ray && cell.gate > 3)
          .reduce((sum, cell) => sum - 2 * 0.25 * 0.0082 * cell.rain ** 1.261, 0),
      ),
    ),
  };
};

test('heavy rain weakens the beam as the ITU says, and longer waves much less', async () => {
  const wall = [shower(0, 20, 14, 2)],
    short = lost(await hear(wall)),
    long = lost(await hear(wall, { wave: 1 }));
  expect(short.itu).toBeLessThan(-6);
  expect(short.heard / short.itu).toBeGreaterThan(0.75);
  expect(short.heard / short.itu).toBeLessThan(1.3);
  expect(long.heard / short.heard).toBeLessThan(0.5);
});

test('a ridge shines like rain and hides what falls behind it; dry air stays dark', async () => {
  const cells = await hear([shower(-42, 6, 9)]),
    behind = cells.filter((cell) => cell.rain > 5),
    dry = cells.filter((cell) => cell.ray > 60 && cell.ray < 120),
    ridge = cells.filter((cell) => cell.ray > 250 && cell.ray < 280 && cell.gate < 120 && cell.rain === 0);
  expect(Math.max(...ridge.map((cell) => rainRead(cell.echo)))).toBeGreaterThan(20);
  expect(rainRead(mean(behind.map((cell) => cell.echo)))).toBeLessThan(
    0.3 * mean(behind.map((cell) => cell.rain)),
  );
  expect(dry.filter((cell) => rainRead(cell.echo) > 0.2).length / dry.length).toBeLessThan(0.02);
});

test('the wind comes out of the phase from pulse to pulse, and folds over where that turns by half', async () => {
  const everywhere = [shower(0, 0, 70)],
    /** How fast the rain goes away towards the wind's end and its start, and across. */
    winds = async (params: Readonly<Record<string, number>>) => {
      const cells = await hear(everywhere, { amount: 4, tilt: 3, ...params }),
        towards = (from: number, to: number) =>
          mean(
            cells
              .filter(({ ray, gate }) => ray >= from && ray < to && gate > 20 && gate < 200)
              .map(({ speed }) => speed),
          );
      // It goes 14 degrees south of east.
      return { goes: towards(102, 106), comes: towards(282, 286), across: towards(12, 16) };
    },
    calm = await winds({ wind: 6 });
  expect(Math.abs(calm.goes - 6)).toBeLessThan(0.6);
  expect(Math.abs(calm.comes + 6)).toBeLessThan(0.6);
  expect(Math.abs(calm.across)).toBeLessThan(0.3);
  // Half a turn a pulse is 8 m/s at 3.2 cm and 12.5 at 5 cm: 11 looks like 5 the other way, or like itself.
  const short = await winds({ wind: 11 }),
    long = await winds({ wind: 11, wave: 1 });
  expect(Math.abs(short.goes + 5)).toBeLessThan(0.6);
  expect(Math.abs(short.comes - 5)).toBeLessThan(0.6);
  expect(long.goes).toBeGreaterThan(9.5);
  // What stands still has no speed, however the wind blows.
  const ridge = (await hear([], { wind: 6 })).filter(({ echo }) => echo > 1e4);
  expect(ridge.length).toBeGreaterThan(40);
  expect(mean(ridge.map(({ speed }) => Math.abs(speed)))).toBeLessThan(0.1);
});

/** The distance in km where it is highest, in steps of 2 km. */
const peak = (of: readonly number[]) => 2 * of.indexOf(Math.max(...of)) + 1;

test('melting snow draws a ring where the beam climbs through it, and nothing draws one below', async () => {
  const everywhere = [shower(0, 0, 70)],
    /** Decibels by which rain is read too strongly, east of the hills, by distance in steps of 2 km. */
    excess = async (tilt: number) => {
      const cells = await hear(everywhere, { amount: 4, tilt });
      return Array.from({ length: 30 }, (_, step) => {
        const own = cells.filter(
          ({ ray, gate, rain: falls, left }) =>
            ray > 60 && ray < 130 && Math.floor(gate / 8) === step && falls > 1 && left > 0.03,
        );
        return (
          10 *
          Math.log10(
            mean(own.map(({ echo, left }) => echo / left ** 2)) /
              mean(own.map(({ rain: falls }) => 200 * falls ** 1.6)),
          )
        );
      });
    },
    [low, raised, steep] = [await excess(0.6), await excess(3), await excess(5)];
  // Flakes shine most 120 to 200 m below 0 °C, which is 1.7 km up: the beam gets there at 28 and at 17 km.
  expect(Math.abs(peak(raised) - 28)).toBeLessThanOrEqual(2);
  expect(Math.abs(peak(steep) - 17)).toBeLessThanOrEqual(2);
  // The sum on the CPU, over the height of the beam as well: 0.3, 9.2 and -0.7 (measured layers: about 9 over the rain below).
  const [inside, ring, outside] = [mean(raised.slice(4, 8)), Math.max(...raised), mean(raised.slice(20, 28))];
  expect(ring - inside).toBeGreaterThan(7.5);
  expect(ring - inside).toBeLessThan(10.5);
  expect(ring - outside).toBeGreaterThan(7.5);
  expect(Math.max(...low.slice(4, 25)) - inside).toBeLessThan(1.5);
});

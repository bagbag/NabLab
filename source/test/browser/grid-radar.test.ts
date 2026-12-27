// The radar on the real GPU, against rules written before the first run: an echo's distance is right within half a pulse,
// a plate square on is strong and turned by 20 degrees at most a tenth of that, a corner stays within 6 dB over 25 degrees
// to either side, and what the grid's edges throw back is at least 20 dB weaker than an echo.
import { afterEach, expect, test } from 'vite-plus/test';

import { antennaBack, antennaUp, echoWidth, plateHalf, radarPulse, sweepAims } from '../../model/radar';
import { radarScene } from '../../model/radar-scene';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  context?.dispose();
});

/** Whether a place, in waves to the right of the row's middle and ahead of it, is metal. */
type Metal = (right: number, ahead: number) => boolean;
const degree = Math.PI / 180;
/** A thing of metal at a place, turned. */
const at =
  (right: number, ahead: number, turn: number, metal: Metal): Metal =>
  (x, y) => {
    const [c, s] = [Math.cos(turn * degree), Math.sin(turn * degree)];
    return metal(c * (x - right) + s * (y - ahead), c * (y - ahead) - s * (x - right));
  };
const thick = 0.3;
/** The scene's own plate, which turns about its middle. */
const scenePlate = (turn: number): Metal => {
  const { grid: air, others } = radarScene('grid-radar'),
    [metal] = others,
    plate = metal.kind === 'group' ? metal.children.find(({ id }) => id === 'plate') : undefined;
  if (plate?.kind !== 'field' || plate.producer.kind !== 'shape' || plate.producer.shape !== 'box') {
    throw Error('The radar scene has no plate');
  }
  const wave = air.grid.params.wavelength,
    half = plate.frame.size / wave,
    long = half * plate.producer.aspect;
  return at((plate.frame.x - 0.5) / wave, (1 - plate.frame.y) / wave - antennaUp, turn, (x, y) => {
    return Math.abs(x) < long && Math.abs(y) < half;
  });
};
const ball: Metal = (x, y) => Math.hypot(x, y - 3) < 3;
/** Two plates of 4 waves at a right angle, open towards the antenna. */
const corner = at(
  0,
  0,
  -135,
  (x, y) => (x > -thick && x < 4 && y > -thick && y < 0) || (y > -thick && y < 4 && x > -thick && x < 0),
);

async function radar() {
  context = await createWebGpuContext();
  const { grid: scene } = radarScene('grid-radar'),
    node = { ...scene, grid: { ...scene.grid, inputs: {} } };
  grid = await createGridAdapter(context, node, 0);
  const [nx, ny] = grid.nodes,
    { band, definition } = grid,
    cells = definition.params.wavelength * definition.size,
    target = context.device.createBuffer({ size: 16 * nx * ny, usage: ['storage'] });
  grid.advance(0, target.gpu, 0);
  /** Puts metal into the air and sets the radar. */
  const set = (metal: Metal, params: Readonly<Record<string, number>>) => {
    const radar = grid!,
      behind: Metal = (x, y) => Math.abs(x) < plateHalf && y < -antennaBack && y > -antennaBack - thick,
      walls = Float32Array.from({ length: nx * ny }, (_, k) => {
        const x = ((k % nx) - nx / 2 + 0.5) / cells,
          y = (ny - band - Math.floor(k / nx) - 0.5) / cells - antennaUp;
        return metal(x, y) || behind(x, y) ? 1 : -1;
      });
    context!.device.gpu.queue.writeBuffer(radar.inspect().medium, 0, walls);
    const { grid: air } = node;
    radar.update({ ...node, grid: { ...air, params: { ...air.params, ...params } } });
    return radar;
  };
  const run = async (metal: Metal, params: Readonly<Record<string, number>>, over: () => boolean) => {
    const radar = set(metal, params);
    radar.trigger!('pulse');
    // The first advance sends it and forgets the last one.
    for (let k = 0; k < 400 && !(k && over()); k++) {
      radar.advance(0.05, target.gpu, 0);
      await context!.device.gpu.queue.onSubmittedWorkDone();
    }
    expect(radar.halted).toBe(false);
    expect(over()).toBe(true);
    return radar.radar!;
  };
  return {
    /** What a pulse in this direction brings back. */
    send: async (metal: Metal, aim = 0) =>
      (await run(metal, { aim, sweep: 0 }, () => !!grid!.radar?.done)).trace,
    /** The beams of one sweep. */
    sweep: async (metal: Metal) =>
      (await run(metal, { sweep: 1 }, () => grid!.radar?.beams.length === sweepAims.length)).beams,
  };
}

test('an echo tells how far a thing is and which way it faces', async () => {
  const { send } = await radar(),
    half = 5 / 2,
    from = 40 + antennaBack;
  const echo = async (metal: Metal, aim?: number) => (await send(metal, aim)).echo;
  // To the side the beam meets an edge well within reach.
  let loudest = -Infinity;
  for (const aim of [0, 30, 45, 60]) {
    const empty = await send(() => false, aim);
    expect(empty.echo).toBeUndefined();
    loudest = Math.max(loudest, ...empty.levels.subarray(Math.ceil(empty.deafTo / empty.step)));
  }
  const square = await echo(scenePlate(0)),
    turned = await echo(scenePlate(20)),
    round = await echo(at(0, 40, 0, ball)),
    slanted = await echo(at(28 * Math.sin(50 * degree), 28 * Math.cos(50 * degree), -50, ball), 50),
    corners = [];
  for (const turn of [0, -25, -12, 12, 25]) {
    corners.push(await echo(at(0, 42, turn, corner)));
  }

  for (const found of [square, round]) {
    expect(Math.abs(found!.distance - from)).toBeLessThan(half / 2);
    expect(found!.level - loudest).toBeGreaterThan(20);
  }
  expect(slanted!.level - loudest).toBeGreaterThan(20);
  expect(Math.abs(slanted!.distance - 28 - antennaBack)).toBeLessThan(half / 2);
  expect(square!.level - (turned?.level ?? -Infinity)).toBeGreaterThan(20);
  const [straight, ...others] = corners;
  for (const found of others) {
    expect(straight!.level - found!.level).toBeLessThan(6);
  }
});

test('a sweep finds each thing in its direction and at its distance', async () => {
  const { sweep } = await radar(),
    places = [
      [-40, 30],
      [5, 45],
      [35, 24],
    ] as const,
    balls = places.map(([aim, far]) =>
      at(far * Math.sin(aim * degree), far * Math.cos(aim * degree), -aim, ball),
    ),
    beams = await sweep((x, y) => balls.some((metal) => metal(x, y)));
  for (const [aim, far] of places) {
    const heard = beams.map(({ trace: { levels, step } }) =>
        Math.max(...levels.subarray(Math.round((far - 2) / step), Math.round((far + 3) / step))),
      ),
      loudest = beams[heard.indexOf(Math.max(...heard))];
    expect(Math.abs(loudest.aim / degree - aim)).toBeLessThan(5);
    expect(Math.max(...heard)).toBeGreaterThan(-35);
  }
});

test('things seem as large as the formulas for flat waves in a plane say', async () => {
  const { send } = await radar(),
    /** Decibels between the echo width the radar measures and the formula's. */
    off = async (metal: Metal, width: number) => {
      const { echo } = await send(metal);
      return 10 * Math.log10(echoWidth(echo!.level, echo!.distance, radarPulse(12, 5, 0)) / width);
    };
  // A round thing throws back pi times its radius.
  for (const radius of [1.5, 2.5, 4]) {
    expect(Math.abs(await off((x, y) => Math.hypot(x, y - 40) < radius, Math.PI * radius))).toBeLessThan(2.5);
  }
  // A plate square on throws back 2 pi times its length squared, over the wave.
  for (const long of [2, 3, 4]) {
    const metal: Metal = (x, y) => Math.abs(x) < long / 2 && y > 40 && y < 40 + thick;
    expect(Math.abs(await off(metal, 2 * Math.PI * long ** 2))).toBeLessThan(2.5);
  }
  // A corner sends back what a plate as wide as its mouth does, whichever way it is turned a little.
  const mouth = 2.5 * Math.SQRT2,
    small = (turn: number) =>
      at(
        0,
        42,
        turn - 135,
        (x, y) =>
          (x > -thick && x < 2.5 && y > -thick && y < 0) || (y > -thick && y < 2.5 && x > -thick && x < 0),
      );
  expect(Math.abs(await off(small(0), 2 * Math.PI * mouth ** 2))).toBeLessThan(2.5);
});

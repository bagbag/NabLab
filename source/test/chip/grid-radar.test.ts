// The radar on the real GPU, against rules written before the first run: an echo's distance is right within half a pulse,
// a plate square on is strong and turned by 20 degrees at most a tenth of that, a corner stays within 6 dB over 25 degrees
// to either side, and what the grid's edges throw back is at least 20 dB weaker than an echo. The speed of a thing that
// comes or goes is right within a tenth, and sixteen pulses bring an echo back that noise has drowned.
import { afterEach, expect, test } from 'vite-plus/test';

import type { CompositionFrame } from '../../composition';
import {
  antennaBack,
  antennaUp,
  approach,
  echoWidth,
  plateHalf,
  radarPulse,
  sweepAims,
} from '../../model/radar';
import { radarScene, type RadarSceneId } from '../../model/radar-scene';
import { middle } from '../../runtime/grid-solvers/radar';
import { createGridAdapter, type GridAdapter, type GridMedium } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
afterEach(() => {
  grid?.dispose();
  context?.dispose();
});

/** How deep in metal a place is, in waves, to the right of the row's middle and ahead of it; negative outside. */
type Metal = (right: number, ahead: number) => number;
const degree = Math.PI / 180;
/** A thing of metal at a place, turned. */
const at =
  (right: number, ahead: number, turn: number, metal: Metal): Metal =>
  (x, y) => {
    const [c, s] = [Math.cos(turn * degree), Math.sin(turn * degree)];
    return metal(c * (x - right) + s * (y - ahead), c * (y - ahead) - s * (x - right));
  };
const thick = 0.3;
/** A box about a middle, by its half sizes. */
const box = (x: number, y: number, cx: number, cy: number, w: number, h: number) =>
  Math.min(w - Math.abs(x - cx), h - Math.abs(y - cy));
const round = (x: number, y: number, cx: number, cy: number, radius: number) =>
  radius - Math.hypot(x - cx, y - cy);
/** Two plates of a length at a right angle. */
const angle = (long: number) => (x: number, y: number) =>
  Math.max(
    box(x, y, (long - thick) / 2, -thick / 2, (long + thick) / 2, thick / 2),
    box(x, y, -thick / 2, (long - thick) / 2, thick / 2, (long + thick) / 2),
  );
/** A box out of a radar scene. */
const sceneBox = (scene: RadarSceneId, name: string) => {
  const { grid: air, others } = radarScene(scene),
    [metal] = others,
    plate = metal.kind === 'group' ? metal.children.find(({ id }) => id === name) : undefined;
  if (plate?.kind !== 'field' || plate.producer.kind !== 'shape' || plate.producer.shape !== 'box') {
    throw Error(`The scene ${scene} has no box ${name}`);
  }
  return { frame: plate.frame, aspect: plate.producer.aspect, wave: air.grid.params.wavelength };
};
/** The scene's own plate, which turns about its middle. */
const scenePlate = (
  turn: number,
  [scene, id]: readonly [RadarSceneId, string] = ['grid-radar', 'plate'],
): Metal => {
  const plate = sceneBox(scene, id),
    { wave } = plate,
    half = plate.frame.size / wave,
    long = half * plate.aspect;
  return at((plate.frame.x - 0.5) / wave, (1 - plate.frame.y) / wave - antennaUp, turn, (x, y) => {
    return box(x, y, 0, 0, long, half);
  });
};
const ball: Metal = (x, y) => round(x, y, 0, 3, 3);
/** Two plates of 4 waves at a right angle, open towards the antenna. */
const corner = at(0, 0, -135, angle(4));

/** `row` is the bar behind a Van Atta row. */
async function radar(row?: CompositionFrame) {
  context = await createWebGpuContext();
  const { grid: scene } = radarScene('grid-radar'),
    node = { ...scene, grid: { ...scene.grid, inputs: {} } };
  grid = await createGridAdapter(context, node, 0);
  const [nx, ny] = grid.nodes,
    { band, definition } = grid,
    cells = definition.params.wavelength * definition.size,
    target = context.device.createBuffer({ size: 16 * nx * ny, usage: ['storage'] });
  grid.advance(0, target.gpu, 0);
  const behind: Metal = (x, y) => box(x, y, 0, -antennaBack - thick / 2, plateHalf, thick / 2),
    [middleX, middleY] = middle(definition, band),
    walls = new Float32Array(nx * ny),
    medium: GridMedium | undefined = row && {
      roles: [undefined, undefined, undefined],
      params: new Uint32Array(),
      inputs: undefined,
      world: node.frame,
      row,
    };
  /** Puts metal into the air, or only into the part of it within `reach` waves of straight ahead. */
  const place = (metal: Metal, reach = Infinity) => {
    for (let i = 0; i < nx; i++) {
      const x = (i - middleX) / cells;
      for (let j = 0; j < ny && Math.abs(x) < reach; j++) {
        const y = (middleY - j) / cells;
        walls[j * nx + i] = Math.max(metal(x, y), behind(x, y));
      }
    }
    context!.device.gpu.queue.writeBuffer(grid!.inspect().medium, 0, walls);
  };
  /** Puts metal into the air and sets the radar. */
  const set = (metal: Metal, params: Readonly<Record<string, number>>) => {
    const radar = grid!;
    place(metal);
    const { grid: air } = node;
    radar.update({ ...node, grid: { ...air, params: { ...air.params, ...params } } });
    return radar;
  };
  const run = async (
    event: string,
    metal: Metal,
    params: Readonly<Record<string, number>>,
    over: () => boolean,
    /** Waves a second at which the metal comes closer. */
    speed = 0,
  ) => {
    const radar = set(metal, params);
    const before = radar.radar?.pulse;
    radar.trigger!(event);
    for (let k = 0; k < 1000 && !(radar.radar?.pulse !== before && over()); k++) {
      // As often as a picture is drawn, if something moves.
      const step = speed ? 1 / 60 : 0.05;
      if (speed) {
        place((x, y) => metal(x, y + speed * k * step), 5);
      }
      radar.advance(step, target.gpu, 0, medium);
      await context!.device.gpu.queue.onSubmittedWorkDone();
    }
    expect(radar.halted).toBe(false);
    expect(over()).toBe(true);
    return radar.radar!;
  };
  return {
    /** What a pulse in this direction brings back. */
    send: async (metal: Metal, aim = 0, more: Readonly<Record<string, number>> = {}, speed = 0) =>
      (await run('pulse', metal, { aim, ...more }, () => !!grid!.radar?.done, speed)).trace,
    /** The strongest wave in the air after so many seconds more. */
    after: async (seconds: number) => {
      for (let left = seconds; left > 1e-9; left -= 0.05) {
        grid!.advance(0.05, target.gpu, 0, medium);
      }
      const { gpu } = context!.device,
        { current } = grid!.inspect(),
        // GPUBufferUsage MAP_READ | COPY_DST, as numbers: the globals are not in this build's types.
        staging = gpu.createBuffer({ size: current.size, usage: 0x01 | 0x08 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(current, 0, staging, 0, current.size);
      gpu.queue.submit([encoder.finish()]);
      await staging.mapAsync(0x01);
      const strongest = new Float32Array(staging.getMappedRange()).reduce(
        (most, value) => Math.max(most, Math.abs(value)),
        0,
      );
      staging.destroy();
      return strongest;
    },
    /** The beams of one sweep. */
    sweep: async (metal: Metal) =>
      (await run('sweep', metal, {}, () => grid!.radar?.beams.length === sweepAims.length)).beams,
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
    const empty = await send(() => -1e3, aim);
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
    beams = await sweep((x, y) => Math.max(...balls.map((metal) => metal(x, y))));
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
    expect(Math.abs(await off((x, y) => round(x, y, 0, 40, radius), Math.PI * radius))).toBeLessThan(1);
  }
  // A plate square on throws back 2 pi times its length squared, over the wave.
  for (const long of [2, 3, 4]) {
    const metal: Metal = (x, y) => box(x, y, 0, 40 + thick / 2, long / 2, thick / 2);
    expect(Math.abs(await off(metal, 2 * Math.PI * long ** 2))).toBeLessThan(1.5);
  }
  // A corner sends back what a plate as wide as its mouth does, whichever way it is turned a little.
  const mouth = 2.5 * Math.SQRT2,
    small = at(0, 42, -135, angle(2.5));
  expect(Math.abs(await off(small, 2 * Math.PI * mouth ** 2))).toBeLessThan(1.5);
});

test('the tone of an echo tells how fast a thing comes or goes', async () => {
  const { send } = await radar(),
    // Waves in a second.
    fast = 0.5 / (1 / 60),
    read = async (speed: number, far: number) =>
      fast * approach((await send(at(0, far, 0, ball), 0, { pulse: 12 }, speed)).echo!.tone!.shift);
  expect(Math.abs(await read(0, 35))).toBeLessThan(0.1);
  for (const [speed, far] of [
    [-1.5, 30],
    [-0.75, 38],
    [0.75, 33],
    [1.5, 41],
  ]) {
    expect(Math.abs((await read(speed, far)) / speed - 1)).toBeLessThan(0.1);
  }
});

test('noise drowns an echo, and pulses added up bring it back', async () => {
  const { send } = await radar(),
    metal = at(0, 35, 0, ball),
    quiet = (await send(metal)).echo!,
    lost = await send(metal, 0, { noise: -28 }),
    found = await send(metal, 0, { noise: -28, pulses: 16 });
  expect(lost.echo).toBeUndefined();
  expect(found.floor).toBeLessThan(lost.floor - 8);
  expect(Math.abs(found.echo!.distance - quiet.distance)).toBeLessThan(0.5);
  expect(Math.abs(found.echo!.level - quiet.level)).toBeLessThan(2);
});

test('the waves of a pulse fade between a Van Atta row and its bar', async () => {
  const { frame } = sceneBox('grid-radar-answer', 'answer'),
    { send, after } = await radar({ ...frame, rotation: 0 }),
    { echo } = await send(scenePlate(0, ['grid-radar-answer', 'answer'])),
    heard = await after(0);
  // Behind its cables, it answers where the bar alone would not.
  expect(echo!.distance - 40 - antennaBack).toBeGreaterThan(2);
  expect(heard).toBeGreaterThan(0);
  expect(await after(8)).toBeLessThan(heard / 10);
});

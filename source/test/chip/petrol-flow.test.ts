import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { noRoom, type PetrolFlowAsks } from '../../model/gas-asks';
import { boostGas } from '../../model/petrol-boost-parts';
import { engineShapes, withExhaust } from '../../model/petrol-parts';
import { layWalls, petrolGrid } from '../../model/petrol-walls';
import { rotorAt, wankelWalls } from '../../model/wankel-parts';
import { createPetrolFlow, petrolFlow } from '../../runtime/petrol-flow';
import type { WebGpuContext } from '../../runtime/webgpu-context';

let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

const shape = engineShapes.small.petrol,
  grid_ = petrolGrid(shape),
  { cells, planes } = grid_,
  { half } = shape,
  still = {
    seconds: 1 / 60, pace: 0, anew: false, crown: -0.4, liftIn: 0, liftOut: 0, plate: 1.52, comes: 0, passes: 0, draws: 0, goes: 0, onward: 0,
    sprays: 0, idles: 0, pumps: 0, choke: 1.5, bang: 0, jet: { reach: 0, speed: 0, widens: 0, drives: 0 }, soot: 0,
    /** Of the cylinder: the share that the fire has had, its gas's density and its share of burnt gas. */
    fire: 0, dense: 1, burnt: 0,
  }; // prettier-ignore
/** What the flows and the cylinder's numbers make of the rooms. */
function asked({ fire, dense, burnt, ...flows }: typeof still): PetrolFlowAsks {
  const { comes, passes, draws, goes, onward } = flows,
    room = { swells: 0, fire: 0, thin: 1, burnt, outside: burnt, dense: 1, heat: 400 };
  return {
    ...flows,
    doors: [comes, 0, 0, 0, 0, 0, 0, -onward],
    rooms: [
      { ...room, gives: passes - comes, burnt: 0, outside: 0 },
      { ...room, gives: draws - passes, burnt: 0, outside: 0 },
      { ...room, gives: onward - goes, burnt: 1, outside: 1, heat: 1200 },
      { ...room, gives: goes - draws, fire, dense },
      ...Array.from({ length: 4 }, () => noRoom),
    ],
  };
}

async function open(of = shape) {
  const { cell, low, planes: at, size } = petrolGrid(of),
    [wide, high] = size,
    flow = await createPetrolFlow({ device: { gpu } } as unknown as WebGpuContext, of),
    read = async (buffer: GPUBuffer) => {
      const to = gpu.createBuffer({ size: buffer.size, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, 0, to, 0, buffer.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const values = to.getMappedRange().slice(0);
      to.destroy();
      return values;
    };
  return {
    step(of_: typeof still | PetrolFlowAsks) {
      const asks = 'rooms' in of_ ? of_ : asked(of_),
        encoder = gpu.createCommandEncoder();
      flow.step(encoder, asks);
      gpu.queue.submit([encoder.finish()]);
    },
    /** dm²/s to the right through the upright line at x, in the pipes above the cylinder's rim. */
    async through(x: number, from = -Infinity, to = Infinity) {
      const grid = new Float32Array(await read(flow.grid)),
        column = Math.round((x - low[0]) / cell);
      let sum = 0;
      for (let y = 0; y < high; y++) {
        if (low[1] + y * cell < from || low[1] + y * cell > to) {
          continue;
        }
        const i = y * wide + column;
        sum += grid[at.open_x + i]! * grid[at.speed + i]! * cell;
      }
      return sum;
    },
    async petrol() {
      const grid = new Float32Array(await read(flow.grid));
      return grid.subarray(planes.petrol, planes.petrol + cells).reduce((sum, one) => sum + one, 0);
    },
    async dots() {
      const values = await read(flow.dots),
        numbers = new Float32Array(values),
        words = new Uint32Array(values);
      return Array.from({ length: values.byteLength / petrolFlow.bytes }, (_, k) => {
        const at = (k * petrolFlow.bytes) / 4;
        return { k, x: numbers[at]!, y: numbers[at + 1]!, state: words[at + 2]! };
      }).filter(({ state }) => state);
    },
    lay: flow.lay,
    grid: async () => new Float32Array(await read(flow.grid)),
    dispose: flow.dispose,
  };
}

test('what the engine draws in passes the whole intake into the cylinder, and what it pushes out the whole exhaust', async () => {
  const gas = await open();
  for (let k = 0; k < 20; k++) {
    gas.step({
      ...still,
      anew: !k,
      crown: -0.3 - 0.01 * k,
      liftIn: 0.09,
      comes: 1.2,
      passes: 1.2,
      draws: 1.2,
    });
  }
  for (const x of [-2.4, -1.72, -1.2, -0.8]) {
    expect(Math.abs((await gas.through(x)) - 1.2)).toBeLessThan(0.1);
  }
  expect(await gas.through(1)).toBeCloseTo(0, 1);
  for (let k = 0; k < 20; k++) {
    gas.step({
      ...still,
      crown: -0.49 + 0.01 * k,
      liftOut: 0.09,
      goes: 1.2,
      onward: 1.2,
      fire: 1,
      burnt: 1,
    });
  }
  expect(Math.abs((await gas.through(0.7)) - 1.2)).toBeLessThan(0.1);
  expect(Math.abs((await gas.through(1.5)) - 1.2)).toBeLessThan(0.1);
  expect(await gas.through(-1.2)).toBeCloseTo(0, 1);
  gas.dispose();
});

test('behind the shut valve the pipe goes on filling: what passes the throttle is less before the valve', async () => {
  const gas = await open();
  for (let k = 0; k < 20; k++) {
    gas.step({ ...still, anew: !k, comes: 1.2, passes: 1 });
  }
  expect(Math.abs((await gas.through(-2.5)) - 1.2)).toBeLessThan(0.1);
  expect(Math.abs((await gas.through(-1.72)) - 1)).toBeLessThan(0.1);
  expect(await gas.through(-1.1)).toBeGreaterThan(0.2);
  expect(await gas.through(-1.1)).toBeLessThan(0.8);
  gas.dispose();
});

test('with both valves shut the cylinder keeps its gas and the pipes stand still, while the piston presses it together', async () => {
  const gas = await open(),
    inside = async () =>
      (await gas.dots()).filter(({ x, y }) => Math.abs(x) < half && y < 0.02).map(({ k }) => k);
  for (let k = 0; k < 30; k++) {
    gas.step({ ...still, anew: !k, crown: -0.7 });
  }
  const before = await inside();
  for (let k = 0; k < 20; k++) {
    gas.step({ ...still, crown: -0.7 + 0.02 * k, dense: 0.8 / (0.8 - 0.02 * k) });
  }
  expect(Math.abs(await gas.through(-1.2))).toBeLessThan(0.05);
  expect(Math.abs(await gas.through(1))).toBeLessThan(0.05);
  // The same dots, closer together.
  const after = new Set(await inside());
  expect(before.filter((k) => after.has(k)).length / before.length).toBeGreaterThan(0.9);
  // The flame turns all of it into burnt gas.
  gas.step({ ...still, crown: -0.3, dense: 2, fire: 1, burnt: 1 });
  const burnt = (await gas.dots()).filter(({ x, y }) => Math.abs(x) < half && y < 0);
  expect(burnt.length).toBeGreaterThan(0);
  expect(burnt.every(({ state }) => state === 2)).toBe(true);
  gas.dispose();
});

test('the injector’s drops dry into the air, and the flame leaves none of their petrol in the cylinder', async () => {
  const gas = await open();
  for (let k = 0; k < 40; k++) {
    gas.step({
      ...still,
      anew: !k,
      crown: -0.3 - 0.01 * k,
      liftIn: 0.09,
      comes: 1.2,
      passes: 1.2,
      draws: 1.2,
      sprays: k < 20 ? 900 : 0,
    });
  }
  const drawn = await gas.petrol();
  expect(drawn).toBeGreaterThan(100);
  gas.step({ ...still, crown: -0.7, fire: 1 });
  gas.step({ ...still, crown: -0.7, fire: 1 });
  expect(await gas.petrol()).toBeLessThan(0.6 * drawn);
  gas.dispose();
});

test('the big engine’s channels and long cylinder pass what it draws in and pushes out', async () => {
  const gas = await open(engineShapes.big.petrol);
  // Its piston goes far below the small one's grid.
  for (let k = 0; k < 90; k++) {
    gas.step({
      ...still,
      anew: !k,
      crown: -0.5 - 0.016 * k,
      liftIn: 0.07,
      comes: 1.2,
      passes: 1.2,
      draws: 1.2,
    });
  }
  for (const x of [-2.4, -1.72, -1.2, -0.8]) {
    expect(Math.abs((await gas.through(x)) - 1.2)).toBeLessThan(0.2);
  }
  expect((await gas.dots()).filter(({ y }) => y < -1.6).length).toBeGreaterThan(50);
  for (let k = 0; k < 90; k++) {
    gas.step({
      ...still,
      crown: -1.95 + 0.016 * k,
      liftOut: 0.07,
      goes: 1.2,
      onward: 1.2,
      fire: 1,
      burnt: 1,
    });
  }
  // The solver's few rounds leave more over on the big grid's long cylinder.
  expect(Math.abs((await gas.through(0.7)) - 1.2)).toBeLessThan(0.25);
  expect(Math.abs((await gas.through(1.5)) - 1.2)).toBeLessThan(0.25);
  gas.dispose();
});

/** The Wankel's gas with its shaft at so many degrees: `leaves` dm²/s by each chamber's ports, and nothing burning. */
const turned = (degrees: number, leaves: readonly number[] = [0, 0, 0], flows = {}): PetrolFlowAsks => {
  const of = asked({ ...still, ...flows, crown: (degrees * Math.PI) / 180 });
  return {
    ...of,
    rooms: [
      ...of.rooms.slice(0, 3),
      ...leaves.map((gives) => ({ ...noRoom, gives, heat: 400 })),
      noRoom,
      noRoom,
    ],
  };
};
/** Which chamber a dot in the bore is in: between the rotor's apexes k and the next. */
const chamberOf = ({ x, y }: Readonly<{ x: number; y: number }>, degrees: number) => {
  const { middle, turn } = rotorAt((degrees * Math.PI) / 180),
    angle = Math.atan2(y - middle[1], x - middle[0]) - turn;
  return Math.floor((((angle / (2 * Math.PI)) % 1) + 1) * 3) % 3;
};

const rotorRoom = wankelWalls();
test('the Wankel’s rotor takes the gas of a closed chamber along: none of it gets past an apex', async () => {
  const gas = await open(engineShapes.small.wankel),
    // Within the bore, clear of the pipes' ends.
    bored = async () =>
      (await gas.dots()).filter(({ x, y }) => x > -0.9 && Math.hypot(x, y) < 1.17 && rotorRoom(x, y) < 0);
  // The first chamber passes the right side, away from both ports.
  for (let k = 0; k < 20; k++) {
    gas.step({ ...turned(-150), anew: !k });
  }
  // The dots of the first chamber, each followed from step to step: one that jumps has left, and another taken its place.
  const followed = new Map(
    (await bored()).filter((dot) => chamberOf(dot, -150) === 0).map((dot) => [dot.k, dot]),
  );
  const at = followed.size;
  let lost = 0;
  // As far from one picture to the next as at 1/40 of 6000 rpm and 60 pictures a second: 15 degrees of the shaft, its
  // apexes thirteen cells.
  for (let k = 15; k <= 195; k += 15) {
    gas.step(turned(-150 + k));
    const now = new Map((await gas.dots()).map((dot) => [dot.k, dot]));
    for (const [key, was] of followed) {
      const dot = now.get(key);
      if (!dot || Math.hypot(dot.x - was.x, dot.y - was.y) > 0.7) {
        followed.delete(key);
      } else if (chamberOf(dot, k - 150) !== 0 && rotorRoom(dot.x, dot.y) < 0) {
        followed.delete(key);
        lost++;
      } else {
        followed.set(key, dot);
      }
    }
  }
  // Enough dots to judge by, most still there at the end, and few carried over an apex.
  expect(at).toBeGreaterThan(200);
  expect(followed.size).toBeGreaterThan(100);
  // So far at once, about 7 in 100 are carried over (5 with six steps instead of four); at 8 degrees under 1.
  expect(lost / at).toBeLessThan(0.09);
  gas.dispose();
});

test('what a Wankel chamber draws through its port comes in at the mouth', async () => {
  const gas = await open(engineShapes.small.wankel);
  // The first chamber is over the intake's port.
  for (let k = 0; k < 30; k++) {
    gas.step({ ...turned(600, [-1, 0, 0], { comes: 1, passes: 1, draws: 1 }), anew: !k });
  }
  for (const x of [-2.9, -2]) {
    expect(Math.abs((await gas.through(x)) - 1)).toBeLessThan(0.15);
  }
  gas.dispose();
});

test('a boosted engine’s gas is one from its compressor through tank and bend to the cylinder, and on through its turbine', async () => {
  const turbo = { ...shape, boost: 'turbo' as const },
    { doors, walls, grid } = boostGas(turbo),
    gas = await open(turbo),
    charge = 1.5,
    step = (feed: number, k: number) => {
      const of = asked({ ...still, anew: !k, crown: -0.3 - 0.005 * (k % 100), liftIn: 0.09, draws: 1.2 });
      gas.step({
        ...of,
        // The tank takes in `feed`, gives 1.2 to the cylinder and keeps the rest; the turbine passes 1.
        doors: [feed, charge * feed, -feed, -feed / 2, feed / 2, -0.5, 0.5, -1],
        rooms: [
          { ...noRoom, gives: 1.2 - feed, dense: charge },
          { ...noRoom, dense: charge },
          { ...noRoom, gives: 1, burnt: 1, outside: 1 },
          { ...noRoom, gives: -1.2, dense: charge },
          noRoom,
          { ...noRoom, gives: (1 - charge) * feed, dense: charge },
          { ...noRoom, burnt: 1, outside: 1 },
          noRoom,
        ],
      });
    };
  let k = 0;
  for (const feed of [0.6, 1.2, 2.4]) {
    for (let n = 0; n < 20; n++) {
      step(feed, k++);
    }
    // In through the stub, leftward; out of the tank through its bend, past the throttle and to the valve.
    const [left, low, right, high] = doors[0]!;
    expect(Math.abs((await gas.through(left - 0.02, low, high)) + feed)).toBeLessThan(0.12);
    for (const x of [-2.75, -2.2, -1.72, -1.2]) {
      expect(Math.abs((await gas.through(x, 0)) - 1.2)).toBeLessThan(0.12);
    }
    expect(right).toBeGreaterThan(left);
    // Behind the turbine, across the silencer's whole room.
    expect(Math.abs((await gas.through(doors[7]![0] - 0.5, -1.3, 0.4)) - 1)).toBeLessThan(0.12);
  }
  // Where the tank's own grid once ended, in the bend, dots pass and stay what they are.
  const before = new Map(
    (await gas.dots()).filter(({ x, y }) => x < -2.72 && y > 0).map((dot) => [dot.k, dot]),
  );
  for (let n = 0; n < 6; n++) {
    step(2.4, k++);
  }
  const after = await gas.dots();
  expect(
    after.filter((dot) => dot.x > -2.72 && dot.x < -2 && dot.y > 0 && before.has(dot.k)).length,
  ).toBeGreaterThan(5);
  expect(after.filter(({ x, y }) => walls(x, y) > 3 * grid.cell)).toEqual([]);
  gas.dispose();
});

test('too fast to see single strokes, a turbo engine’s gas streams from its tank through both narrow valves and its turbine', async () => {
  const turbo = { ...shape, boost: 'turbo' as const },
    { doors } = boostGas(turbo),
    charge = 1.7;
  // A gentle stream, and as much as at full power.
  for (const stream of [1, 25]) {
    const gas = await open(turbo),
      fed = stream / charge,
      of = asked({ ...still, crown: -0.9, liftIn: 0.05, liftOut: 0.05 });
    for (let n = 0; n < 30; n++) {
      gas.step({
        ...of,
        anew: !n,
        smeared: true,
        doors: [fed, stream, -fed, -fed / 2, fed / 2, -stream / 2, stream / 2, -stream],
        rooms: [
          { ...noRoom, dense: charge },
          { ...noRoom, gives: stream - fed, dense: charge },
          { ...noRoom, burnt: 1, outside: 1 },
          noRoom,
          noRoom,
          { ...noRoom, gives: fed - stream, dense: charge },
          { ...noRoom, burnt: 1, outside: 1 },
        ],
      });
    }
    // Rightward in the intake, and out of the cylinder as much as comes.
    for (const x of [-2.75, -1.9]) {
      expect(Math.abs((await gas.through(x, 0)) / fed - 1)).toBeLessThan(0.05);
    }
    expect(Math.abs((await gas.through(1, 0)) / stream - 1)).toBeLessThan(0.05);
    expect(Math.abs((await gas.through(doors[7]![0] - 0.5, -1.3, 0.4)) / stream - 1)).toBeLessThan(0.05);
    gas.dispose();
  }
});

test('the turbo Wankel’s gas goes from its tank to a chamber, and from the other up into its turbine and on', async () => {
  const turbo = { ...engineShapes.small.wankel, boost: 'turbo' as const },
    { doors, walls, grid } = boostGas(turbo),
    gas = await open(turbo),
    feed = 1.2,
    of = turned(600, [-feed, 0, 1]);
  for (let k = 0; k < 40; k++) {
    gas.step({
      ...of,
      anew: !k,
      // The tank gives to the chamber over the intake's port what comes in; the one over the exhaust's gives 1 to the turbine.
      doors: [feed, feed, -feed, -feed / 2, feed / 2, -0.5, 0.5, -1],
      rooms: [
        noRoom,
        noRoom,
        { ...noRoom, burnt: 1, outside: 1 },
        ...of.rooms.slice(3, 6),
        noRoom,
        noRoom,
        { ...noRoom, burnt: 1, outside: 1 },
      ],
    });
  }
  const [left, low, , high] = doors[0]!;
  expect(Math.abs((await gas.through(left - 0.02, low, high)) + feed)).toBeLessThan(0.12);
  for (const x of [-2.9, -2]) {
    expect(Math.abs((await gas.through(x, -1.2, -0.6)) - feed)).toBeLessThan(0.15);
  }
  expect(Math.abs((await gas.through(-1.3, 0.5, 1.2)) + 1)).toBeLessThan(0.15);
  expect(Math.abs((await gas.through(doors[7]![0] - 0.5, 1.8, 3.8)) - 1)).toBeLessThan(0.15);
  const dots = await gas.dots();
  expect(dots.filter(({ x, y }) => y > 1.9 && x > -1).length).toBeGreaterThan(50);
  expect(dots.filter(({ x, y }) => walls(x, y) > 3 * grid.cell)).toEqual([]);
  gas.dispose();
});

test('between narrower walls the gas goes on, and where metal is now nothing of it stays in the picture', async () => {
  const gas = await open(),
    narrow = withExhaust(shape, { ...shape.chosen, width: 0.8 }) as typeof shape,
    walls = layWalls(narrow),
    flows = { ...still, liftOut: 0.09, goes: 1.2, onward: 1.2, burnt: 1 };
  for (let k = 0; k < 10; k++) {
    gas.step({ ...flows, anew: !k });
  }
  /** How many cells show gas where the narrower walls leave none. */
  const left = async () => {
      const grid = await gas.grid();
      let count = 0;
      for (let k = 0; k < cells; k++) {
        count += +(walls.values[2 * cells + k] === 0 && grid[planes.seen + 4 * k + 3]! > 0.01);
      }
      return count;
    },
    before = new Set((await gas.dots()).map(({ k }) => k));
  expect(await left()).toBeGreaterThan(500);
  gas.lay(walls, narrow);
  gas.step(flows);
  expect(await left()).toBe(0);
  expect((await gas.dots()).filter(({ k }) => before.has(k)).length).toBeGreaterThan(0.9 * before.size);
  for (let k = 0; k < 10; k++) {
    gas.step(flows);
  }
  expect(Math.abs((await gas.through(1.5)) - 1.2)).toBeLessThan(0.1);
  gas.dispose();
});

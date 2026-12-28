import { afterEach, expect, test } from 'vite-plus/test';

import {
  buildCity,
  cityBlock,
  cityCrane,
  cityGravity,
  cityKinds,
  cityMaterials,
  cityQuake,
  cityShake,
  citySling,
  cityStreets,
  cityStiffness,
  glassTower,
  groundShift,
  ironDensity,
  soilDepth,
  soilGrain,
  soils,
  soilStreet,
  stoneDensity,
  throwPath,
  type CityBlock,
} from '../../model/city-block';
import { citySceneCatalogue } from '../../model/city-scenes';
import type { GridFieldObject } from '../../model/field-document';
import { defaultGridDefinition } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { citySleepFrom, createCityAdapter } from '../../runtime/city-grid';
import { rockTopBytes } from '../../runtime/city-rock';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext,
  city: GridAdapter | undefined,
  ball: Readonly<{ x: number; y: number; vx: number; vy: number; spin: number; speed: number; mass: number }>;
afterEach(() => {
  city?.dispose();
  city = undefined;
  context?.dispose();
});

async function open(block: CityBlock, params: Readonly<Record<string, number>> = {}, onHalt?: () => void) {
  context = await createWebGpuContext();
  const base = defaultGridDefinition('city'),
    grid = { ...base, size: 32, params: { ...base.params, pace: 1, detail: 1, ...params } },
    node: GridFieldObject = {
      ...scalarObjectDefaults('city'),
      motion: { mode: 'still' },
      kind: 'grid',
      grid,
    };
  const adapter = await createCityAdapter(context, node, onHalt, () => block),
    outputs = context.device.createBuffer({ size: 4 * 32 * 32, usage: ['storage', 'copy_src'] }).gpu;
  city = adapter;
  /** The pieces, and the wrecking ball or the first stone after them. */
  const read = async () => {
    const { gpu } = context.device,
      size = 32 * (block.count + 1),
      staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
      encoder = gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(adapter.inspect().current, 0, staging.gpu, 0, size);
    gpu.queue.submit([encoder.finish()]);
    const bytes = await staging.read(size),
      f = new Float32Array(bytes),
      words = new Int32Array(bytes);
    staging.destroy();
    const all = Array.from({ length: block.count + 1 }, (_, i) => {
      const metre = words[8 * i + 6],
        [x, y, vx, vy, , spin] = f.subarray(8 * i, 8 * i + 6);
      return {
        x: ((metre << 16) >> 16) + x,
        y: (metre >> 16) + y,
        vx,
        vy,
        spin,
        speed: Math.hypot(vx, vy),
        mass:
          i < block.count
            ? cityMaterials[cityKinds[block.kind[i]]].density * block.side ** 2
            : (params.tool === 2 ? stoneDensity : ironDensity) * Math.PI * cityCrane.radius ** 2,
        moves: !block.fixed[i] && !(words[8 * i + 7] & 128),
      };
    });
    ball = all.pop()!;
    return all;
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
  /** What stands now. The adapter takes a new count only when it waits for none, so by itself it may be a late one. */
  const standing = async () => {
    await context.device.gpu.queue.onSubmittedWorkDone();
    await run(0.02);
    return adapter.city!.standing;
  };
  return { adapter, outputs, run, standing };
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
    { run, adapter, standing } = await open(block);
  const before = await run(0.02),
    after = await run(5);
  expect(Math.max(...after.map(({ y }, i) => Math.abs(y - before[i].y)))).toBeLessThan(0.05);
  expect((await standing()).all).toBe(1);
  adapter.trigger!('foot');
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
  expect((await standing()).all).toBeLessThan(0.7);
  adapter.restart(0);
  const again = await run(0.02);
  expect(Math.max(...again.map(({ y }, i) => Math.abs(y - before[i].y)))).toBeLessThan(0.01);
  // Back up, and nothing goes off again.
  await run(2);
  expect((await standing()).all).toBe(1);
});

test('every other street stands still by itself, and one cut brings part of it down', async () => {
  // The street, the building that comes down, one that does not, and the metres its towers may sway.
  for (const [street, falls, stays, sway] of [
    [2, 4, 3, 0.05],
    [3, 1, 3, 0.05],
    [4, 3, 4, 0.25],
    [5, 1, 0, 0.05],
  ]) {
    for (const detail of [1, 2]) {
      const name = `street ${street}, detail ${detail}`,
        { run, adapter, standing } = await open(cityBlock(detail, street), { street, detail }),
        before = await run(0.02),
        after = await run(6);
      expect(
        Math.max(...after.map(({ x, y }, i) => Math.hypot(x - before[i].x, y - before[i].y))),
        name,
      ).toBeLessThan(sway);
      expect((await standing()).all, name).toBe(1);
      adapter.trigger!('cut');
      await run(13);
      expect((await standing()).each[falls], name).toBeLessThan(0.8);
      expect((await standing()).each[stays], name).toBeGreaterThan(0.9);
      city!.dispose();
      context.dispose();
    }
  }
}, 150_000);

test('the dust of a collapse settles on the street instead of blowing off it', async () => {
  const { run, adapter, outputs } = await open(cityBlock(1)),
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
  adapter.trigger!('foot');
  // Flow that drives itself grows faster in shorter steps.
  await run(5, 250);
  let before = await dust();
  expect(before.all).toBeGreaterThan(20);
  for (let second = 6; second <= 16; second++) {
    await run(1, 250);
    const now = await dust();
    // About a fifth of it lands every second. Flow that drives itself took two thirds in one, and a good part of the rest up.
    expect(now.all / before.all, `${second} s`).toBeGreaterThan(0.7);
    expect(now.all / before.all, `${second} s`).toBeLessThan(1);
    expect(now.high / now.all, `${second} s`).toBeLessThan(0.1);
    before = now;
  }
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

/** Something small and far from the ball. */
const chimneyStump = () =>
  buildCity([{ left: 70, columns: 2, rows: 2, cell: () => 'brick', chunk: () => 0 }]);

test('the ball swings as a pendulum does, and keeps its energy while it touches nothing', async () => {
  const { run, adapter } = await open(chimneyStump(), { tool: 1 }),
    { x, y, chain } = cityCrane,
    angle = 0.35,
    hold = (holds: boolean) =>
      // The street's middle is the grid's, whose height here is its width.
      adapter.poke(
        [
          {
            x: 0.5 + (x + chain * Math.sin(angle) - 39) / 78,
            y: 0.5 - (y - chain * Math.cos(angle) - 37) / 78,
            amplitude: 0,
            holds,
          },
        ],
        { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      ),
    energy = () => 0.5 * ball.speed ** 2 + cityGravity * (ball.y - (y - chain));
  hold(true);
  await run(3);
  expect(ball.x - x).toBeCloseTo(chain * Math.sin(angle), 1);
  hold(false);
  await run(0.1);
  const before = energy(),
    passes: number[] = [];
  for (let k = 1; k <= 1000; k++) {
    const last = ball.x - x;
    await run(0.02);
    const now = ball.x - x;
    if (last > 0 && now <= 0) {
      passes.push(0.02 * (k - now / (now - last)));
    }
  }
  expect(energy() / before).toBeCloseTo(1, 2);
  const period = 2 * Math.PI * Math.sqrt(chain / cityGravity) * (1 + angle ** 2 / 16);
  expect(passes).toHaveLength(2);
  expect((passes[1] - passes[0]) / period).toBeCloseTo(1, 2);
}, 60_000);

test('the ball loses the momentum that what it hits gains, and no energy comes from nowhere', async () => {
  // A slab in the air, just off the ball's left side.
  const slab = buildCity([{ left: 36.3, columns: 4, rows: 8, cell: () => 'concrete', chunk: () => 0 }]);
  for (let i = 0; i < slab.count; i++) {
    if (slab.fixed[i]) {
      slab.up[i] = -1;
    } else {
      slab.y[i] += 22.2;
    }
  }
  const { run, adapter } = await open(slab, { tool: 1 }),
    momentum = (pieces: Awaited<ReturnType<typeof run>>) =>
      pieces.reduce((sum, { vx, mass }) => sum + mass * vx, 0);
  const before = energyOf(await run(0.02)) + 0.5 * ball.mass * 10 ** 2 + ball.mass * cityGravity * ball.y;
  context.device.gpu.queue.writeBuffer(
    adapter.inspect().current,
    32 * slab.count + 8,
    new Float32Array([-10, 0]),
  );
  const after = await run(0.06),
    gained = momentum(after),
    lost = ball.mass * (-10 - ball.vx);
  expect(ball.vx).toBeGreaterThan(-9);
  expect(gained / lost).toBeGreaterThan(0.97);
  expect(gained / lost).toBeLessThan(1.03);
  expect(energyOf(after) + ball.mass * (0.5 * ball.speed ** 2 + cityGravity * ball.y)).toBeLessThan(before);
});

/** The hand at a place on the street, in metres. */
const holdAt = (adapter: GridAdapter, x: number, y: number, holds: boolean) =>
  // The street's middle is the grid's, whose height here is its width.
  adapter.poke([{ x: 0.5 + (x - 39) / 78, y: 0.5 - (y - 37) / 78, amplitude: 0, holds }], {
    x: 0.5,
    y: 0.5,
    size: 1,
    rotation: 0,
  });

const [{ sling }] = cityStreets;

test('a stone flies along the path shown while aiming, and the next one waits after it', async () => {
  const { run, adapter } = await open(chimneyStump(), { tool: 2 });
  await run(0.1);
  holdAt(adapter, sling - 4, citySling.y - 3, true);
  await run(1.5);
  const path = throwPath(adapter.city!.ball!, sling, 1);
  holdAt(adapter, 0, 0, false);
  for (const { x, y } of path.slice(1)) {
    await run(0.1);
    expect(Math.hypot(ball.x - x, ball.y - y)).toBeLessThan(0.3);
  }
  expect(path.at(-1)!.x).toBeGreaterThan(sling + 15);
  expect(adapter.city!.ball!.x).toBeCloseTo(sling, 1);
});

test('what a thrown stone hits gains the momentum and the turn that the stone loses', async () => {
  // A slab in the air, hit above its middle.
  const slab = buildCity([{ left: 15, columns: 4, rows: 12, cell: () => 'concrete', chunk: () => 0 }]);
  for (let i = 0; i < slab.count; i++) {
    if (slab.fixed[i]) {
      slab.up[i] = -1;
    } else {
      slab.y[i] += 21;
    }
  }
  const { run, adapter } = await open(slab, { tool: 2 }),
    sums = (pieces: Awaited<ReturnType<typeof run>>) => {
      const all = [
        ...pieces.map((piece) => ({ ...piece, inertia: (piece.mass * slab.side ** 2) / 6 })),
        { ...ball, moves: true, inertia: (ball.mass * cityCrane.radius ** 2) / 2 },
      ].filter(({ moves }) => moves);
      return {
        along: all.reduce((sum, { mass, vx }) => sum + mass * vx, 0),
        turn: all.reduce(
          (sum, { mass, x, y, vx, vy, spin, inertia }) => sum + mass * (x * vy - y * vx) + inertia * spin,
          0,
        ),
        weight: all.reduce((sum, { mass, x }) => sum + mass * x, 0) * cityGravity,
      };
    };
  await run(0.02);
  holdAt(adapter, sling - 4, citySling.y, true);
  // Quickly, as the slab falls.
  await run(0.3);
  holdAt(adapter, 0, 0, false);
  await run(0.34);
  const speed = ball.vx,
    first = sums(await run(0.02));
  let weighed = 0,
    last = first;
  for (let k = 0; k < 15; k++) {
    const next = sums(await run(0.02));
    weighed += 0.01 * (last.weight + next.weight);
    last = next;
  }
  const lost = ball.mass * (speed - ball.vx);
  expect(ball.vx / speed).toBeLessThan(0.9);
  expect(Math.abs(last.along - first.along) / lost).toBeLessThan(0.03);
  expect(Math.abs(last.turn + weighed - first.turn) / (lost * slab.side * 12)).toBeLessThan(0.05);
});

test('the footings move as the ground does while it shakes, and stay where they are without it', async () => {
  const strength = 2;
  for (const shakes of [true, false]) {
    const block = chimneyStump(),
      { run, adapter } = await open(block, { tool: 3, strength });
    if (shakes) {
      adapter.trigger!('earthquake');
    }
    for (const seconds of [2.3, 1.4]) {
      const pieces = await run(seconds),
        free = groundShift(adapter.time, Math.min(1, adapter.time / cityShake.grows)),
        shift = shakes ? strength * free : 0;
      expect(adapter.city!.ground).toBeCloseTo(shift, 3);
      expect(Math.abs(free)).toBeGreaterThan(0.005);
      for (let i = 0; i < block.count; i++) {
        if (block.fixed[i]) {
          expect(pieces[i].x - block.x[i]).toBeCloseTo(shift, 2);
        }
      }
    }
    city!.dispose();
    context.dispose();
  }
});

test('the street stands still again after the shaking', async () => {
  const block = chimneyStump(),
    { run, adapter } = await open(block, { tool: 3 });
  adapter.trigger!('earthquake');
  await run(2.3);
  adapter.update({
    ...scalarObjectDefaults('city'),
    motion: { mode: 'still' },
    kind: 'grid',
    grid: { ...adapter.definition, params: { ...adapter.definition.params, tool: 0 } },
  });
  // A short frame first, so that later ones take slices it did not.
  await run(0.005, 200);
  const pieces = await run(1);
  for (let i = 0; i < block.count; i++) {
    if (block.fixed[i]) {
      expect(pieces[i].x - block.x[i]).toBeCloseTo(0, 4);
    }
  }
});

test('a short pull throws too, even if the hand still draws back', async () => {
  const { run, adapter } = await open(chimneyStump(), { tool: 2 });
  await run(0.1);
  holdAt(adapter, sling - citySling.reach, citySling.y, true);
  while (sling - adapter.city!.ball!.x < citySling.least + 0.1) {
    await run(0.02);
  }
  const { vx } = adapter.city!.ball!;
  holdAt(adapter, 0, 0, false);
  await run(1);
  expect(vx).toBeLessThan(-1);
  expect(ball.x).toBeGreaterThan(sling + 3);
});

test('an earthquake set off again while it fades goes on without a jolt', async () => {
  const { run, adapter } = await open(chimneyStump(), { tool: 3 }),
    { lasts, fades } = cityShake;
  const swings = async (seconds: number) => {
    let last = adapter.city!.ground,
      most = 0,
      jolt = 0;
    for (let k = Math.round(50 * seconds); k > 0; k--) {
      await run(0.02);
      const now = adapter.city!.ground;
      jolt = Math.max(jolt, Math.abs(now - last));
      most = Math.max(most, Math.abs(now));
      last = now;
    }
    return { most, jolt };
  };
  adapter.trigger!('earthquake');
  await run(lasts - 4);
  const { jolt } = await swings(6);
  adapter.trigger!('earthquake');
  const again = await swings(6);
  expect(again.jolt).toBeLessThan(1.2 * jolt);
  expect(again.most).toBeGreaterThan(0.1);
  await run(lasts - 6 + fades + 0.1);
  expect(adapter.city!.ground).toBe(0);
}, 60_000);

test('every button of the scene does its thing, and does it again', async () => {
  const { run, adapter } = await open(chimneyStump());
  await run(0.1);
  for (const { event } of citySceneCatalogue[0].play.events.flatMap(({ buttons }) => [...buttons])) {
    for (let k = 0; k < 2; k++) {
      const { time } = adapter;
      adapter.trigger!(event);
      if (event === 'earthquake') {
        await run(1);
        expect(adapter.city!.ground, event).not.toBe(0);
      } else {
        await run(0.1);
        expect(adapter.city!.charges[0]?.start, event).toBe(time);
      }
    }
  }
});

/** A charge by hand at a place on the street, in metres. */
const chargeAt = (adapter: GridAdapter, x: number, y: number) =>
  adapter.poke([{ x: 0.5 + (x - 39) / 78, y: 0.5 - (y - 37) / 78, amplitude: 1 }], {
    x: 0.5,
    y: 0.5,
    size: 1,
    rotation: 0,
  });

test('charges in quick succession all burn on, and past the most that can, the oldest gives way', async () => {
  const { run, adapter } = await open(chimneyStump()),
    where = () => adapter.city!.charges.map(({ x }) => Math.round(x));
  await run(0.1);
  // Within one frame, then one a frame.
  for (const x of [10, 20]) {
    chargeAt(adapter, x, 5);
  }
  await run(0.1);
  for (const x of [30, 40]) {
    chargeAt(adapter, x, 5);
    await run(0.1);
  }
  expect(where()).toEqual([40, 30, 20, 10]);
  for (const x of [45, 50, 55, 60, 65]) {
    chargeAt(adapter, x, 5);
    await run(0.1);
  }
  // Both of the first frame are as far gone: one of them went.
  expect(where().slice(0, 7)).toEqual([65, 60, 55, 50, 45, 40, 30]);
  expect(where()).toHaveLength(8);
  adapter.restart(0);
  await run(0.1);
  expect(where()).toEqual([]);
});

test('a charge in a room tears the frame round it, and more of it than one as near outside', async () => {
  const torn: number[] = [];
  // The middle of a room, 1.75 m from its columns; then as far from the front.
  for (const x of [62.75, 54.75]) {
    const block = buildCity([glassTower(56.5)]),
      { run, adapter } = await open(block),
      steel = cityKinds.indexOf('steel');
    await run(0.02);
    chargeAt(adapter, x, 17.75);
    await run(1);
    const staging = context.device.createBuffer({ size: 32 * block.count, usage: ['copy_dst', 'copy_src'] }),
      encoder = context.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(adapter.city!.bonds, 0, staging.gpu, 0, 32 * block.count);
    context.device.gpu.queue.submit([encoder.finish()]);
    const bonds = new Float32Array(await staging.read(32 * block.count));
    staging.destroy();
    let broken = 0;
    for (let i = 0; i < block.count; i++) {
      for (const [k, to] of [block.right[i], block.up[i]].entries()) {
        if (to >= 0 && block.kind[i] === steel && block.kind[to] === steel && !bonds[8 * i + 4 * k + 3]) {
          broken++;
        }
      }
    }
    torn.push(broken);
    city!.dispose();
    context.dispose();
  }
  expect(torn[0]).toBeGreaterThan(10);
  expect(torn[0]).toBeGreaterThan(2 * torn[1]);
});

test('a wall that stands takes most of a charge off what is behind it', async () => {
  const pushed: number[] = [];
  for (const wall of [false, true]) {
    const slab = { columns: 2, rows: 6, cell: () => 'concrete' as const, chunk: () => 0 },
      block = buildCity([
        { left: 22, ...slab },
        { left: wall ? 18 : 60, ...slab, columns: 4, rows: 16 },
      ]);
    // It slides freely.
    for (let i = 0; i < block.count; i++) {
      if (block.fixed[i] && block.building[i] === 0) {
        block.up[i] = -1;
      }
    }
    const { run, adapter } = await open(block);
    await run(0.02);
    chargeAt(adapter, 15, 2);
    const pieces = await run(0.12);
    pushed.push(
      pieces.reduce((sum, { vx, mass }, i) => sum + (block.building[i] || block.fixed[i] ? 0 : mass * vx), 0),
    );
    city!.dispose();
    context.dispose();
  }
  expect(pushed[0]).toBeGreaterThan(1);
  expect(pushed[1] / pushed[0]).toBeLessThan(0.4);
});

/** Digs along a line in metres, as a swipe over the street does. */
const digs = (adapter: GridAdapter, from: readonly [number, number], to: readonly [number, number]) => {
  for (let k = 0; k <= 20; k++) {
    const x = from[0] + ((to[0] - from[0]) * k) / 20,
      y = from[1] + ((to[1] - from[1]) * k) / 20;
    adapter.poke(
      [
        {
          x: 0.5 + (x - 39) / 78,
          y: 0.5 - (y - 37) / 78,
          amplitude: 0,
          velocity: { x: 1, y: 0 },
        },
      ],
      { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    );
  }
};
/** How far each house has sunk on average, and its largest way aside, in metres. */
const movedOf = (
  block: CityBlock,
  before: Awaited<ReturnType<Awaited<ReturnType<typeof open>>['run']>>,
  after: typeof before,
) =>
  block.buildings.map((_, b) => {
    const own = after.flatMap((piece, i) => (block.building[i] === b ? [{ piece, was: before[i] }] : []));
    return {
      sunk: own.reduce((sum, { piece, was }) => sum + was.y - piece.y, 0) / own.length,
      aside: Math.max(...own.map(({ piece, was }) => Math.abs(piece.x - was.x))),
    };
  });

test('without soil, a click under the street sets the charge off on it', async () => {
  const { run, adapter } = await open(chimneyStump());
  await run(0.02);
  chargeAt(adapter, 9, -1);
  await run(0.02);
  expect(adapter.city!.charges[0]).toMatchObject({ x: expect.closeTo(9, 1), y: 0.3 });
});

test('houses stand still on soil that nothing holds up', async () => {
  for (const [detail, soil, street] of [
    [1, soils[0], 0],
    [2, soils[1], 0],
    [2, soils[2], 1],
    [2, soils[3], 1],
  ] as const) {
    const block = soilStreet(detail, soil, street),
      { run, standing } = await open(block, { detail }),
      before = await run(0.02),
      after = await run(5);
    for (const { sunk, aside } of movedOf(block, before, after)) {
      expect(Math.abs(sunk)).toBeLessThan(0.02);
      expect(aside).toBeLessThan(0.02);
    }
    expect((await standing()).all).toBe(1);
    city!.dispose();
    context.dispose();
  }
}, 120_000);

test('an earthquake under the street reaches one house after the other, on soft ground and on firm', async () => {
  for (const ground of [3, 4]) {
    const block = soilStreet(2, soils[ground - 1], 1),
      { run, adapter } = await open(block, { detail: 2, ground, tool: 3, street: 1, strength: 1.6 }),
      feet = block.buildings.map((_, b) =>
        [...block.building.keys()].filter((i) => block.building[i] === b && block.row[i] < 0.9),
      ),
      reached = feet.map(() => Infinity);
    await run(0.02);
    // Under the first house.
    chargeAt(adapter, 4, -3);
    for (let k = 1; k <= 150; k++) {
      const now = await run(0.02);
      feet.forEach((own, b) => {
        const mean = (key: 'vx' | 'vy') => own.reduce((sum, i) => sum + now[i][key], 0) / own.length,
          speed = Math.hypot(mean('vx'), mean('vy'));
        if (speed > 0.05) {
          reached[b] = Math.min(reached[b], 0.02 * k);
        }
      });
    }
    expect(reached).toEqual([...reached].sort((one, other) => one - other));
    expect(reached.at(-1)! - reached[0]).toBeGreaterThan(0.1);
    city!.dispose();
    context.dispose();
  }
}, 120_000);

test('a weak earthquake leaves the street standing, a strong one does not', async () => {
  const stands: number[] = [];
  for (const strength of [0.25, 4]) {
    const { run, adapter, standing } = await open(soilStreet(1, soils[2], 1), {
      ground: 3,
      tool: 3,
      street: 1,
      strength,
    });
    await run(0.02);
    adapter.trigger!('earthquake');
    // By then the rock is still again.
    await run(19);
    stands.push((await standing()).all);
    city!.dispose();
    context.dispose();
  }
  expect(stands[0]).toBeGreaterThan(0.98);
  expect(stands[1]).toBeLessThan(0.8);
}, 120_000);

test('a fault leaves a step along its line, and the rock beside it shakes but keeps its place', async () => {
  const { run, adapter, standing } = await open(soilStreet(1, soils[2], 1), {
      ground: 3,
      tool: 3,
      street: 1,
      strength: 2.6,
    }),
    /** How far each 0.25 m of the rock's top is off its place, aside and up: what the tally ends with. */
    top = async () => {
      const { third } = adapter.inspect(),
        size = rockTopBytes / 2,
        staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
        encoder = context.device.gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(third, third.size - size, staging.gpu, 0, size);
      context.device.gpu.queue.submit([encoder.finish()]);
      const ways = new Float32Array(await staging.read(size));
      staging.destroy();
      return Array.from({ length: ways.length / 2 }, (_, i) => ({
        // From where the fault, which leans, comes out of the rock.
        x: cityQuake.left + (i + 0.5) / 4 - 40 - 5 / Math.tan((cityQuake.dip * Math.PI) / 180),
        aside: ways[2 * i],
        up: ways[2 * i + 1],
      }));
    };
  /** How much higher the rock is on the right of the fault's line than on the left. */
  const step = (line: Awaited<ReturnType<typeof top>>) => {
    const near = (at: number) =>
      line.reduce((best, own) => (Math.abs(own.x - at) < Math.abs(best.x - at) ? own : best));
    return near(0.5).up - near(-0.5).up;
  };
  await run(0.02);
  // Not from the sky, nor from a house.
  chargeAt(adapter, 40, 40);
  chargeAt(adapter, 40, 14);
  chargeAt(adapter, 40, 8.5);
  expect(adapter.city!.faults).toHaveLength(0);
  chargeAt(adapter, 40, -5);
  expect(adapter.city!.faults).toHaveLength(1);
  let most = 0,
    stood = 1,
    broke = 0;
  for (let k = 0; k < 95; k++) {
    await run(0.2);
    for (const { x, aside, up } of await top()) {
      most = Math.max(most, Math.abs(x) > 6 ? Math.hypot(aside, up) : 0);
    }
    const { all } = await standing();
    expect(all).toBeLessThanOrEqual(stood);
    stood = all;
    // After 14 s all has slipped, and the rock still moves.
    broke = k === 69 ? step(await top()) : broke;
  }
  const last = await top();
  expect(most).toBeGreaterThan(0.1);
  expect(most).toBeLessThan(0.5);
  expect(broke).toBeGreaterThan(0.5);
  expect(step(last)).toBeCloseTo(broke, 1);
  for (const { x, aside, up } of last) {
    if (Math.abs(x) > 6) {
      expect(Math.hypot(aside, up)).toBeLessThan(0.1);
    }
  }
}, 120_000);

test('dug away under one side, loose soil slides and comes to rest, and the light house there goes down while the next but one stands', async () => {
  const block = soilStreet(1, soils[0]),
    { run, adapter } = await open(block),
    before = await run(0.02);
  for (let y = 9; y > 6; y -= 0.8) {
    digs(adapter, [41, y], [46, y]);
  }
  await run(10);
  const early = await run(2),
    late = await run(2),
    [far, , near] = movedOf(block, before, late),
    soil = late.flatMap((piece, i) =>
      block.building[i] === block.buildings.length && piece.moves ? [{ ...piece, was: early[i] }] : [],
    );
  expect(near.sunk).toBeGreaterThan(0.3);
  expect(Math.abs(far.sunk)).toBeLessThan(0.02);
  // Nothing creeps on.
  expect(soil.filter(({ x, y, was }) => Math.hypot(x - was.x, y - was.y) > 0.05).length).toBeLessThan(20);
}, 120_000);

test('a charge in the ground leaves its deepest crater from the middle of the soil', async () => {
  const block = soilStreet(1, soils[1]),
    { run, adapter } = await open(block),
    middle = 76;
  const holes: number[] = [];
  for (const deep of [1, 3, 7.5]) {
    adapter.restart(0);
    await run(0.02);
    chargeAt(adapter, middle, soilDepth - deep);
    const after = await run(6),
      top = Array.from({ length: 16 }, () => 0);
    after.forEach(({ x, y, moves }, i) => {
      const k = Math.floor((x - middle + 4) * 2);
      if (moves && block.building[i] === block.buildings.length && k >= 0 && k < 16) {
        top[k] = Math.max(top[k], y + soilGrain / 2);
      }
    });
    holes.push(soilDepth - Math.min(...top));
  }
  expect(holes[1]).toBeGreaterThan(2);
  expect(holes[1]).toBeGreaterThan(1.15 * Math.max(holes[0], holes[2]));
}, 120_000);

test('the strongest charge brings down more than one of size 4 and throws nothing beyond reason', async () => {
  for (const buried of [false, true]) {
    const left: number[] = [];
    for (const strength of [4, 16]) {
      const block = buried ? soilStreet(1, soils[1]) : cityBlock(1, 0),
        { run, adapter, standing } = await open(block, { strength });
      await run(0.02);
      chargeAt(adapter, 45, buried ? soilDepth - 3 : 2);
      const pieces = await run(1);
      expect(pieces.every(({ x, y, speed }) => Number.isFinite(x + y) && speed < 400)).toBe(true);
      await run(4);
      left.push((await standing()).all);
      city!.dispose();
      context.dispose();
    }
    expect(left[1]).toBeLessThan(left[0]);
  }
}, 120_000);

test('what a charge breaks loose flies away from it and is not sucked back', async () => {
  const { run, adapter } = await open(buildCity([glassTower(56.5)])),
    from = 54.75;
  await run(0.02);
  chargeAt(adapter, from, 17.75);
  const pieces = await run(0.2),
    flying = (way: number) =>
      pieces.reduce(
        (sum, { x, vx, mass, moves }) => sum + (moves && way * vx * Math.sign(x - from) > 3 ? mass : 0),
        0,
      );
  expect(flying(1)).toBeGreaterThan(2);
  expect(flying(-1)).toBeLessThan(0.5 * flying(1));
});

test('a wall on the other side of a charge sends its blast back, which pushes harder than the charge alone', async () => {
  const pushed: number[] = [];
  for (const echoes of [false, true]) {
    const slab = { columns: 2, rows: 48, cell: () => 'steel' as const, chunk: () => 0 },
      block = buildCity([
        { left: 28, ...slab },
        { left: echoes ? 12 : 90, ...slab, columns: 4 },
      ]);
    // It slides freely.
    for (let i = 0; i < block.count; i++) {
      if (block.fixed[i] && block.building[i] === 0) {
        block.up[i] = -1;
      }
    }
    const { run, adapter } = await open(block);
    await run(0.02);
    chargeAt(adapter, 21, 12);
    let most = 0;
    // The suction that follows takes much of it back.
    for (let k = 0; k < 6; k++) {
      const push = (await run(0.02)).reduce(
        (sum, { vx, mass }, i) => sum + (block.building[i] || block.fixed[i] ? 0 : mass * vx),
        0,
      );
      most = Math.max(most, push);
    }
    pushed.push(most);
    city!.dispose();
    context.dispose();
  }
  expect(pushed[0]).toBeGreaterThan(10);
  expect(pushed[1] / pushed[0]).toBeGreaterThan(1.3);
});

/** Which houses of a street sleep, by the word the solver keeps of each in front of the rock's. */
async function sleepers(adapter: GridAdapter, houses: number) {
  const { third } = adapter.inspect(),
    { gpu } = context.device,
    size = 4 * houses,
    staging = context.device.createBuffer({ size, usage: ['copy_dst', 'copy_src'] }),
    encoder = gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(third, citySleepFrom, staging.gpu, 0, size);
  gpu.queue.submit([encoder.finish()]);
  const until = new Float32Array(await staging.read(size));
  staging.destroy();
  return Array.from({ length: houses }, (_, b) => until[b] <= adapter.time);
}

test('in a whole city the houses sleep until something reaches them, and again once they are still', async () => {
  const street = 6,
    block = cityBlock(1, street),
    houses = block.buildings.length,
    asleep = (adapter: GridAdapter) => sleepers(adapter, houses),
    // The app's own pace and pictures.
    slow = { street, pace: 0.5, strength: 3 },
    click = (adapter: GridAdapter, x: number, y: number) =>
      adapter.poke([{ x: 0.5 + (x - 125) / 250, y: 0.5 - (y - 123) / 250, amplitude: 1 }], {
        x: 0.5,
        y: 0.5,
        size: 1,
        rotation: 0,
      });
  const { adapter, run, standing } = await open(block, slow);
  await run(0.5, 60);
  expect((await asleep(adapter)).every(Boolean)).toBe(true);
  // A charge wakes the office block beside it at once, and its wave has not come to the castle yet.
  click(adapter, 114.75, 1);
  await run(0.1, 60);
  const woken = await asleep(adapter);
  expect([woken[7], ...woken.slice(14)]).toEqual([false, true, true]);
  // The block comes down. The castle, which the wave woke, sleeps again and stands.
  await run(12, 60);
  const { each } = await standing(),
    late = await asleep(adapter);
  expect(each[7]).toBeLessThan(0.7);
  expect(late.slice(14)).toEqual([true, true]);
  expect(each.slice(14)).toEqual([1, 1]);
  // Both high-rises stand on their own, and the taller one falls when its foot goes.
  expect([each[5], each[12]].every((share) => share > 0.98)).toBe(true);
  adapter.restart(0);
  await run(0.1, 60);
  expect((await asleep(adapter)).every(Boolean)).toBe(true);
  click(adapter, 177, 2);
  await run(10, 60);
  expect((await standing()).each[12]).toBeLessThan(0.3);
});

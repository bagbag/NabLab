import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { leverOf, pistonAt } from '../../model/engine-crank';
import { locoSizes } from '../../model/loco-sizes';
import { layLocoSteam } from '../../model/loco-steam';
import { beatStep, mallet, malletStep, usualMalletSetup, type MalletSetup } from '../../model/mallet';
import type { MalletHands } from '../../model/mallet-crew';
import { gripAt, railGrip } from '../../model/rail-grip';
import { drySteam, innerOf, looks, saturated, stiffOf } from '../../model/steam-state';
import { createMalletChip, malletTable, type ChipMallet } from '../../runtime/mallet-chip';
import { steamStateWgsl } from '../../runtime/steam-line-chip';

/** The Mallet's shader on the real chip, with the limits that every page has. */
let gpu: GPUDevice, chip: Awaited<ReturnType<typeof createMalletChip>>;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
  chip = await createMalletChip(gpu);
});
afterAll(() => {
  chip.dispose();
  gpu.destroy();
});

const picture = 1 / 60,
  off = (value: number, right: number) => Math.abs(value / right - 1),
  sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
async function pictures(engine: ChipMallet, seconds: number, each?: () => void) {
  for (let k = 0; k < Math.round(seconds / picture); k++) {
    each?.();
    engine.run(picture);
    await engine.settled();
  }
}
/** An engine under way with all hands held. */
function driven(kmh: number, hands: Partial<MalletHands>, setup: Partial<MalletSetup> = {}) {
  const engine = chip.start({ ...usualMalletSetup, ...setup }),
    turning = kmh / 3.6 / locoSizes.wheels.driver;
  Object.assign(engine.hands, { throttle: 1, lever: 1, brake: 0, drains: 0, injector: 1, ...hands });
  for (const key of ['throttle', 'lever', 'brake', 'drains', 'boost', 'sandRear', 'sandFront'] as const) {
    engine.mine.add(key);
  }
  engine.train.goes = true;
  engine.put({
    speed: kmh / 3.6,
    turning: [turning, turning],
    levers: [engine.hands.lever, engine.hands.lever],
  });
  return engine;
}

/** What `code`'s `work` makes of each four numbers, on the chip; `table` for a shader that reads the engine's. */
async function worked(code: string, values: readonly (readonly number[])[], table?: Uint8Array<ArrayBuffer>) {
  const buffer = gpu.createBuffer({ size: 16 * values.length, usage: 0x8c }),
    to = gpu.createBuffer({ size: 16 * values.length, usage: 0x09 }),
    pipeline = gpu.createComputePipeline({
      layout: 'auto',
      compute: {
        module: gpu.createShaderModule({
          code: `${code}
@group(0) @binding(3) var<storage, read_write> values: array<vec4f>;
@compute @workgroup_size(1) fn each(@builtin(global_invocation_id) id: vec3u) { values[id.x] = work(values[id.x]); }`,
        }),
        entryPoint: 'each',
      },
    }),
    entries = [{ binding: 3, resource: { buffer } }],
    encoder = gpu.createCommandEncoder(),
    pass = encoder.beginComputePass();
  gpu.queue.writeBuffer(buffer, 0, Float32Array.from(values.flat()));
  if (table) {
    const its = gpu.createBuffer({ size: table.byteLength, usage: 0x88 });
    gpu.queue.writeBuffer(its, 0, table);
    entries.push({ binding: 1, resource: { buffer: its } });
  }
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
  pass.dispatchWorkgroups(values.length);
  pass.end();
  encoder.copyBufferToBuffer(buffer, 0, to, 0, buffer.size);
  gpu.queue.submit([encoder.finish()]);
  await to.mapAsync(1);
  const got = new Float32Array(to.getMappedRange());
  return values.map((_, k) => [...got.subarray(4 * k, 4 * k + 4)]);
}

test('the shader knows wet and hot steam as the steam tables do', async () => {
  const states = [0.3, 1, 5, 15, 20].flatMap((bar) => {
      const { density } = saturated(bar * 1e5);
      return [0.7, 0.99, 1.01, 1.4].map((part) => [density * part, bar * 1e5]);
    }),
    { floor } = drySteam,
    got = await worked(
      `${steamStateWgsl}
fn work(its: vec4f) -> vec4f { return vec4f(pressure_of(its.x, its.x * its.y), inner_of(its.x, its.z), stiff_of(its.x, its.z), 0.0); }`,
      states.map(([density, pressure]) => [density, innerOf(density, pressure) - floor, pressure, 0]),
    );
  states.forEach(([density, pressure], k) => {
    expect(off(got[k][0], pressure)).toBeLessThan(3e-4);
    expect(Math.abs(got[k][1] + floor - innerOf(density, pressure))).toBeLessThan(300);
    expect(off(got[k][2], stiffOf(density, pressure))).toBeLessThan(1e-3);
  });
});

test('steam that expands from 12 bar to 1.2 without heat wets itself: 0.86 of it stays dry', async () => {
  const { density } = saturated(12e5),
    [[last, pressure]] = await worked(
      `${steamStateWgsl}
fn work(its: vec4f) -> vec4f {
  var density = its.x;
  var pressure = its.y;
  var inner = its.z;
  for (var k = 0; k < 4000 && pressure > 1.2e5; k++) {
    inner -= pressure * 1e-3 / density;
    density /= 1.001;
    pressure = pressure_of(density, density * inner);
  }
  return vec4f(density, pressure, 0.0, 0.0);
}`,
      [[density, 12e5, innerOf(density, 12e5) - drySteam.floor, 0]],
    );
  expect(pressure).toBeLessThan(1.2e5);
  expect(looks(last, pressure).dry).toBeCloseTo(0.87, 1);
});

test('valves, pistons and grip in the shader are those that the gauges and the picture show', async () => {
  const { code, table, way } = malletTable(usualMalletSetup),
    { stroke, rod } = way.laid[0].its,
    asked = [0.2, 1.4, 2.9, 4.1, 6].flatMap((angle, k) =>
      [-1, -0.33, 0.55, 1].map((lever, j) => [angle, lever, 0.4 * (k - 2) + 0.03, j % 2]),
    ),
    got = await worked(
      `${code}
fn work(its: vec4f) -> vec4f {
  return vec4f(valve_at(0, its.x, its.y), valve_at(1, its.x, its.y), piston_from(table.cylinders[0], its.x), grip_at(its.z, 5.0, its.w, 0.2));
}`,
      asked,
      table,
    );
  asked.forEach(([angle, lever, slip, sand], k) => {
    expect(got[k][0]).toBeCloseTo(way.valveAt(0, angle, lever), 5);
    expect(got[k][1]).toBeCloseTo(way.valveAt(1, angle, lever), 5);
    expect(got[k][2]).toBeCloseTo(pistonAt({ radius: stroke / 2, rod }, angle), 5);
    expect(got[k][3]).toBeCloseTo(gripAt(1, slip, 5, sand, mallet.steep, railGrip.bare.wet), 4);
  });
});

/** The chip with another shader: all of `changes` must be found in it. */
async function changed(changes: readonly (readonly [RegExp, string])[]) {
  const make = gpu.createShaderModule;
  gpu.createShaderModule = ({ code }) => {
    gpu.createShaderModule = make;
    return gpu.createShaderModule({
      code: changes.reduce((all, [from, to]) => {
        expect(all).toMatch(from);
        return all.replace(from, to);
      }, code),
    });
  };
  return createMalletChip(gpu);
}

test('pistons and rods lend the wheels their speed and give it back', async () => {
  const [slides] = mallet.slides,
    crank = { radius: locoSizes.stroke / 2, rod: locoSizes.mainRod },
    inertia = 0.1 * slides * crank.radius ** 2,
    // No steam, no friction, no rail, and wheels so light that the rods show.
    free = await changed([
      [/const INERTIA = .*/, `const INERTIA = ${inertia};`],
      [/const RINGS = .*/, 'const RINGS = vec2f(0.0);'],
      [/const BEARINGS = .*/, 'const BEARINGS = 0.0;'],
      [/let grips = .*/, 'let grips = 0.0;'],
      [/dot\(force - /, 'dot(-'],
    ]),
    engine = free.start(),
    [wheels] = engine.cranks,
    moves = () =>
      (inertia +
        slides *
          [0, Math.PI / 2].reduce((all, ahead) => all + leverOf(crank, wheels.angle + ahead) ** 2, 0)) *
      wheels.speed ** 2,
    speeds: number[] = [];
  engine.put({ turning: [10, 10] });
  engine.run(1 / 240);
  await engine.settled();
  const before = moves();
  for (let k = 0; k < 240; k++) {
    engine.run(1 / 240);
    await engine.settled();
    speeds.push(wheels.speed);
    expect(off(moves(), before)).toBeLessThan(0.01);
  }
  expect(Math.min(...speeds)).toBeLessThan(0.93 * Math.max(...speeds));
  free.dispose();
});

/**
 * Work in kJ of rear and front, and kg of steam, of a turn at a steady speed from a full boiler, with 1488 slices and every
 * 0.117 ms on the processor in 64 bits: twelve times the slices that were enough there (`git log -- source/model/steam-line.ts`).
 * Its pipes were up to 14 cm shorter or longer. The few kJ allowed beside the share are for a short lever at speed, where hardly any work is left.
 */
test(
  'a turn at a steady speed does the work of one with six times the slices',
  { timeout: 60e3 },
  async () => {
    const held = await changed([
      [/const INERTIA = .*/, 'const INERTIA = 1e15;'],
      [/impulse \/ asked\.mass - 9\.81 .*/, '0.0;'],
      [/let holds = \(asked\.rolls .*/, 'let holds = 0.0;'],
    ]);
    for (const [kmh, lever, boost, open, rear, front, steam] of [
      [15, 0.9, 0, 1, 721.29, 734.92, 4.458],
      [8, 1, 1, 1, 1023.92, 935.18, 10.598],
      [30, 0.6, 0, 1, 502.05, 559.17, 3.26],
      [60, 0.5, 0, 1, 162.53, 210.73, 2.318],
      [60, 0.3, 0, 1, -109.74, 43.34, 1.392],
      [45, -1, 0, 0.4, -818.4, -1014.15, 0.002],
      [80, -1, 0, 0, -96.68, -969.03, 0],
    ]) {
      const engine = held.start(),
        turning = kmh / 3.6 / locoSizes.wheels.driver,
        turn = (2 * Math.PI) / turning,
        { line, cylinders, opens } = engine.steamed,
        sums = () => [
          cylinders[0].work() + cylinders[1].work(),
          cylinders[2].work() + cylinders[3].work(),
          1e3 * line.flows[opens.regulator].mass,
        ],
        run = async (seconds: number) => {
          for (let left = Math.round(seconds / malletStep); left > 0; left -= 852) {
            Object.assign(engine.boiler.state, { bar: 15.5, mist: 0, flue: 750, brushes: 50 });
            engine.run(Math.min(left, 852) * malletStep);
            await engine.settled();
          }
        };
      Object.assign(engine.hands, { throttle: open, lever, boost, superheat: 1 });
      engine.put({ turning: [turning, turning], levers: [lever, lever], speed: kmh / 3.6 });
      await run(Math.max(3, Math.ceil(6 / turn)) * turn);
      const was = sums();
      await run(2 * turn);
      const [a, b, c] = sums().map((value, k) => (value - was[k]) / 2e3),
        name = `${kmh} km/h, lever ${lever}`;
      expect(engine.train.speed * 3.6, name).toBeCloseTo(kmh, 3);
      expect(Math.abs(a - rear), name).toBeLessThan(0.05 * Math.abs(rear) + 4);
      expect(Math.abs(b - front), name).toBeLessThan(0.05 * Math.abs(front) + 4);
      expect(Math.abs(a + b - rear - front), name).toBeLessThan(0.05 * Math.abs(rear + front) + 1);
      expect(Math.abs(c - steam), name).toBeLessThan(0.005 * steam + 0.01);
    }
    held.dispose();
  },
);

/** The crew on the steepest of the hill, a picture later than what it sees. */
function onTheSlope(wagons: number) {
  const engine = chip.start({ ...usualMalletSetup, wagons, place: 330 }),
    { train } = engine;
  train.goes = true;
  return {
    ...engine,
    train,
    /** m gone in so many seconds, and m that it ran back at most from where it was the furthest. */
    async goes(seconds: number) {
      const from = train.gone;
      let most = from,
        back = 0;
      await pictures(engine, seconds, () => {
        most = Math.max(most, train.gone);
        back = Math.max(back, most - train.gone);
      });
      return { gone: train.gone - from, back };
    },
  };
}

test('the crew starts eight wagons on the slope and never lets them run back', async () => {
  const { gone, back } = await onTheSlope(8).goes(10);
  expect(back).toBeLessThan(0.05);
  expect(gone).toBeGreaterThan(0.5);
});

test('it catches a train that runs back, and takes it up', async () => {
  const { goes, hands, mine, train } = onTheSlope(8);
  mine.add('brake').add('throttle');
  hands.brake = hands.throttle = 0;
  await goes(1.5);
  expect(train.speed).toBeLessThan(-0.4);
  mine.clear();
  // The air needs its time to the last wagon.
  expect((await goes(6)).back).toBeLessThan(5);
  expect((await goes(9)).gone).toBeGreaterThan(0.5);
});

test('it holds ten wagons, which no steam can start there', async () => {
  const { goes, hands } = onTheSlope(10),
    { gone, back } = await goes(6);
  expect(back).toBeLessThan(0.05);
  expect(gone).toBeLessThan(1);
  expect(hands.brake).toBeGreaterThan(0.02);
  expect(hands.throttle).toBe(1);
});

test('the engine fits what a page gets by default', () => {
  const { limits } = gpu;
  expect(limits.maxComputeWorkgroupStorageSize).toBe(16384);
  expect(limits.maxComputeInvocationsPerWorkgroup).toBe(256);
  // As many slices as invocations at most.
  const { pipes } = layLocoSteam([0, 0]).parts;
  expect(sum(pipes.map(({ slices }) => slices))).toBeLessThanOrEqual(256);
});

/** What a turn does at some 20 km/h under a full boiler, held by the brakes. */
async function turns(boost: 0 | 1) {
  const engine = driven(20, { boost, sandRear: 1, sandFront: 1 }),
    { line, cylinders, linings, opens, pipes } = engine.steamed,
    hold = () => {
      Object.assign(engine.boiler.state, { bar: 15.5, mist: 0, flue: 750, brushes: 50 });
      engine.hands.brake = Math.max(0, Math.min(1, 2 * (engine.train.speed - 20 / 3.6)));
    },
    parts = layLocoSteam([0, 0]).parts.openings,
    /** kg and J that came out of the boiler and the air less what went there. */
    came = () =>
      parts.reduce(
        (all, { from, to }, k) => {
          const way = +!('pipe' in from) - +!('pipe' in to);
          return {
            mass: all.mass + way * line.flows[k].mass,
            heat: all.heat + way * line.flows[k].heat,
          };
        },
        { mass: 0, heat: 0 },
      ),
    now = () => {
      const { mass, heat } = line.total(),
        into = came();
      return {
        turned: engine.cranks[0].angle,
        steam: line.flows[opens.regulator].mass,
        work: cylinders.map((one) => one.work()),
        // All that came and is not in the pipes, on the walls, out of the cocks, in the iron or at the wheels.
        mass:
          into.mass -
          mass -
          linings.water -
          sum(
            cylinders.map(
              ({ walls, sums }) => sums.water + sum(walls.map(({ film, metres }) => film * metres)),
            ),
          ),
        heat: into.heat - heat - linings.lost - sum(cylinders.map((one) => one.sums.metal + one.work())),
      };
    };
  let receiver = 0;
  await pictures(engine, 3, hold);
  const was = now();
  await pictures(engine, 2, () => {
    hold();
    receiver += line.pressure[line.pipes[pipes.receiver].first + 7] / 120e5;
  });
  const is = now(),
    turned = is.turned - was.turned,
    did = is.work.map((work, k) => work - was.work[k]),
    steamed = is.steam - was.steam;
  return {
    receiver,
    kmh: engine.train.speed * 3.6,
    steam: steamed / turned,
    pulls: [did[0] + did[1], did[2] + did[3]].map((work) => work / turned / locoSizes.wheels.driver),
    lostMass: (is.mass - was.mass) / steamed,
    lostHeat: (is.heat - was.heat) / (steamed * 2.9e6),
  };
}
test('in compound both units pull alike on the same steam, in boost more on twice as much', async () => {
  const compound = await turns(0),
    boost = await turns(1);
  for (const { lostMass, lostHeat } of [compound, boost]) {
    // 32 bits for each picture, 64 for the sums.
    expect(Math.abs(lostMass)).toBeLessThan(3e-4);
    expect(Math.abs(lostHeat)).toBeLessThan(2e-3);
  }
  // By hand: 157 kN each at about 5 bar between them.
  expect(off(compound.receiver, 5.1)).toBeLessThan(0.15);
  expect(off(compound.pulls[0], 157e3)).toBeLessThan(0.12);
  expect(off(compound.pulls[1], 157e3)).toBeLessThan(0.13);
  expect(boost.steam / compound.steam).toBeGreaterThan(1.6);
});

test('it sets off by itself with four wagons, one unit slips for itself, and another start begins anew', async () => {
  const engine = chip.start();
  engine.train.goes = true;
  await pictures(engine, 9);
  const { speed, simple, rooms, rates } = engine.read();
  expect(speed * 3.6).toBeGreaterThan(5);
  expect(simple).toBe(false);
  expect(rooms.celsius[5]).toBeGreaterThan(250);
  expect(rates[engine.opens.nozzle]).toBeGreaterThan(0.1);
  // A beat each 2.8 ms, of steam as it leaves the nozzle.
  expect(engine.beats.count).toBe(Math.floor(engine.sums.time / (beatStep * malletStep) + 1e-6));
  const last = 3 * ((engine.beats.count - 1) % (engine.beats.of.length / 3));
  expect(engine.beats.of[last + 1]).toBeGreaterThan(95);
  expect(engine.marks[0].some((bar) => bar > 10)).toBe(true);

  engine.put({ turning: [engine.cranks[0].speed + 4, engine.cranks[1].speed] });
  await pictures(engine, 0.1);
  const [rear, front] = engine.read().slips;
  expect(rear).toBeGreaterThan(1);
  expect(Math.abs(front)).toBeLessThan(0.3);

  const next = chip.start({ ...usualMalletSetup, place: 330 });
  expect(next.read()).toMatchObject({ time: 0, speed: 0, place: 330 });
  next.run(picture);
  await next.settled();
  expect(next.read().time).toBeCloseTo(picture, 3);
});

test('a second in pieces is the same second, and what is under way counts as late', async () => {
  const reads = async (piece: number) => {
      const engine = driven(30, { throttle: 0.5, lever: 0.6 });
      for (let k = 0; k < Math.round(0.4 / piece); k++) {
        engine.run(piece);
      }
      expect(engine.late).toBeCloseTo(0.4, 2);
      await engine.settled();
      expect(engine.late).toBeCloseTo(0, 9);
      return engine;
    },
    // One run of 0.4 s goes out in several turns of the chip.
    whole = await reads(0.4),
    { sums } = whole,
    { angles } = whole.read(),
    parts = await reads(0.1);
  expect(parts.sums.gasSteps / sums.gasSteps).toBeCloseTo(1, 2);
  expect(parts.read().angles[0]).toBeCloseTo(angles[0], 2);
  expect(parts.read().angles[1]).toBeCloseTo(angles[1], 2);
});

test('thrown into reverse at 80 km/h it brakes the train as a pump, and the relief valves of the front lift', async () => {
  const engine = driven(80, { throttle: 0, lever: -1 }, { place: 100 }),
    { cylinders, line } = engine.steamed;
  let most = 0;
  await pictures(engine, 3, () => {
    most = Math.max(most, ...engine.read().ends.bar.slice(4));
  });
  expect(sum(cylinders.map((one) => one.work()))).toBeLessThan(-3e6);
  expect(
    sum(cylinders.slice(2).flatMap(({ opens }) => opens.reliefs.map((k) => line.flows[k].mass))),
  ).toBeGreaterThan(0.1);
  // A fifth over where they start to lift, at most.
  expect(most).toBeLessThan(1.2 * layLocoSteam([0, 0]).laid[2].its.relief.bar);
  expect(engine.train.speed * 3.6).toBeLessThan(79);
  expect(looks(line.density[0], line.pressure[0]).celsius).toBeGreaterThan(90);
});

test('the brake takes hold over seconds, and harder the slower it rolls', async () => {
  const engine = driven(36, { throttle: 0, lever: 0 }),
    { train } = engine,
    /** m/s lost a second. */
    lost = async (seconds: number) => {
      const from = train.speed;
      await pictures(engine, seconds);
      return (from - train.speed) / seconds;
    };
  await lost(0.5);
  engine.hands.brake = 1;
  const first = await lost(0.5);
  await lost(4);
  const fast = await lost(1);
  while (train.speed > 2.5) {
    await lost(0.5);
  }
  const slow = await lost(1);
  expect(first).toBeLessThan(0.6 * fast);
  expect(fast).toBeGreaterThan(0.25);
  expect(fast).toBeLessThan(0.55);
  expect(slow).toBeGreaterThan(1.25 * fast);
});

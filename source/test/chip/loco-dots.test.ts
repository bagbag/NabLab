import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { locoGear } from '../../model/loco-gear';
import { locoSeams } from '../../model/loco-rooms';
import { locoSizes } from '../../model/loco-sizes';
import { frontUnit, G, locoGroups } from '../../model/loco-stuff';
import { malletStep } from '../../model/mallet';
import { createSteamRun, samples, steamStrips } from '../../model/steam-run';
import { steamReading, steamSceneParts } from '../../model/steam-scene';
import { createLocoFlow, steamFlow } from '../../runtime/loco-flow';
import { createMalletChip } from '../../runtime/mallet-chip';
import type { WebGpuContext } from '../../runtime/webgpu-context';

let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

const { stroke, piston, axis, valve, saddle, bores } = locoSizes,
  names = ['rear', 'front'] as const,
  [wide, high] = steamFlow.size,
  cells = wide * high,
  /** With the coarser levels: where the free parts of left and lower faces, of cells, and the speeds begin (fields/loco-flow.wgsl). */
  all = cells + cells / 4 + cells / 16,
  planes = { left: 2 * all, below: 3 * all, room: 4 * all, speed: 5 * all },
  picture = Math.round(1 / 60 / malletStep) * malletStep,
  /** Rows between live steam's two valves, and past the way out that boost opens; columns of both and of the valve's seat. */
  passes = { row: 140, columns: [125, 134] },
  leaves = { row: 101, columns: [110, 125] },
  seat = { column: 122, rows: [100, 136] };

async function read(buffer: GPUBuffer) {
  const to = gpu.createBuffer({ size: buffer.size, usage: 0x01 | 0x08 }),
    encoder = gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(buffer, 0, to, 0, buffer.size);
  gpu.queue.submit([encoder.finish()]);
  await to.mapAsync(1);
  const values = new Float32Array(to.getMappedRange().slice(0));
  to.destroy();
  return values;
}
type Hands = Readonly<Record<string, number>>;
/** The engine on rollers at a speed, with the steam's picture after it from picture `from` on. */
async function rollers(hands: Hands) {
  const chip = await createMalletChip(gpu),
    params = { ...steamSceneParts('steam-train').grid.grid.params, ...hands },
    run = createSteamRun(params, (setup) => chip.start(setup)),
    flow = await createLocoFlow({ device: { gpu }, assertAlive: () => {} } as unknown as WebGpuContext),
    buffer = (words: number) => gpu.createBuffer({ size: 4 * words, usage: 0x80 | 0x04 | 0x08 }),
    places = buffer(4 * (locoGroups + 1)),
    seen = buffer(run.seen.length),
    machine = buffer(run.machine.length);
  run.go();
  return {
    run,
    flow,
    kg: (name: (typeof steamStrips)[number]) => run.seen[4 * samples * steamStrips.indexOf(name) + 3],
    /** Another picture; where pistons and valves are, from their cylinders. */
    async picture(kmh: number, draws: boolean, changed: Hands = {}) {
      Object.assign(params, changed);
      const speed = kmh / 3.6,
        turn = speed / locoSizes.wheels.driver;
      run.engine.put({ speed, turning: [turn, turn], place: 45 });
      run.run(params, picture);
      await run.engine.settled();
      const now = steamReading(run.machine),
        metal = names.map((unit, u) => {
          const gear = locoGear(unit, now[`${unit}_angle`], now[`${unit}_gear`]),
            { cylinder, behind } = locoSizes[unit];
          for (const [group, [x, y]] of [
            [G.CROSSES, gear.cross],
            [G.VALVES, gear.valvePin],
          ] as const) {
            gpu.queue.writeBuffer(places, 16 * (group + u * frontUnit), new Float32Array([x, y, 1, 0]));
          }
          return [gear.cross[0] + behind - cylinder, gear.valvePin[0] + locoSizes.gear.lever - cylinder];
        });
      if (draws) {
        gpu.queue.writeBuffer(seen, 0, run.seen);
        gpu.queue.writeBuffer(machine, 0, run.machine);
        const encoder = gpu.createCommandEncoder();
        flow.step(encoder, places, seen, machine, now.time, 1 / 60);
        gpu.queue.submit([encoder.finish()]);
      }
      return { metal, simple: now.simple, time: now.time };
    },
    dispose() {
      flow.dispose();
      chip.dispose();
      [places, seen, machine].forEach((one) => one.destroy());
    },
  };
}
/** m²/s of the cut that go up through a row of cells' lower faces, and how many of these are free. */
function through(grid: Float32Array, row: number, [from, to]: readonly number[]) {
  let goes = 0,
    free = 0;
  for (let x = from; x < to; x++) {
    const at = row * wide + x;
    free += grid[planes.below + at];
    goes += grid[planes.below + at] * grid[planes.speed + cells + at] * steamFlow.cell;
  }
  return { goes, free };
}
/** The same through a column's left faces. */
const across = (grid: Float32Array, column: number, [from, to]: readonly number[]) =>
  Array.from({ length: to - from }, (_, k) => (from + k) * wide + column).reduce(
    (sum, at) => sum + grid[planes.left + at] * grid[planes.speed + at] * steamFlow.cell,
    0,
  );

const block = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y) => y * wide + x));
/** (m/s)² of the free steam in all, and of what its mean over 3 × 3 cells leaves out: zigzags from cell to cell. */
function swings(grid: Float32Array) {
  const sum = { all: 0, fine: 0 };
  for (let i = wide + 1; i < cells - wide - 1; i++) {
    if (block.some((by) => grid[planes.room + i + by] < 0.99)) {
      continue;
    }
    for (const plane of [planes.speed, planes.speed + cells]) {
      const speed = grid[plane + i];
      sum.all += speed ** 2;
      sum.fine += (speed - block.reduce((mean, by) => mean + grid[plane + i + by] / 9, 0)) ** 2;
    }
  }
  return sum;
}

/**
 * How far a drawn trail's way changes from the piece before each seam to the one after it, and over as far beside the seam: m
 * summed, over the pieces' own length.
 */
function turns() {
  const sums = locoSeams.map(() => ({ over: [0, 0], beside: [0, 0] })),
    words = steamFlow.bytes / 4;
  return {
    look(dots: Float32Array) {
      const places = new Uint32Array(dots.buffer);
      for (let i = 0; i < steamFlow.dots * words; i += steamFlow.leads * words) {
        if (!places[i + 3]) {
          continue;
        }
        const x = (n: number) => dots[i + (n ? 8 + 2 * n : 0)],
          y = (n: number) => dots[i + (n ? 9 + 2 * n : 1)];
        locoSeams.forEach(({ unit, pipe, x: seam }, k) => {
          const its = locoSizes[names[unit]],
            bore = locoSizes.bores[pipe],
            // The pipe's middle there, m over the rail.
            middle = [2.02, 1.36, 1.93, 2.27][k];
          for (let n = 1; n + 2 <= steamFlow.trail; n++) {
            const from = x(n) - its.cylinder - seam;
            if (Math.abs(y(n) - middle) > 1.1 * bore || Math.abs(from) > 1.5 * bore) {
              continue;
            }
            const before = [x(n) - x(n - 1), y(n) - y(n - 1)],
              after = [x(n + 2) - x(n + 1), y(n + 2) - y(n + 1)],
              long = [Math.hypot(...before), Math.hypot(...after)];
            if (Math.min(...long) > 0.002) {
              const sum = sums[k][from * (x(n + 1) - its.cylinder - seam) <= 0 ? 'over' : 'beside'];
              sum[0] += Math.hypot(after[0] - before[0], after[1] - before[1]);
              sum[1] += (long[0] + long[1]) / 2;
            }
          }
        });
      }
    },
    get jumps() {
      return sums.map(({ over, beside }) => over[0] / over[1] / (beside[0] / beside[1]));
    },
  };
}

/** Follows every dot from picture to picture: which openings they went through, and how often one lay in metal or wall. */
function follower() {
  const was: string[] = [],
    crossed = new Set<string>(),
    lost = { metal: 0, wall: 0 };
  return {
    crossed,
    lost,
    look(dots: Float32Array, grid: Float32Array, metal: readonly (readonly number[])[]) {
      const words = new Uint32Array(dots.buffer);
      let shown = 0;
      for (let i = 0; i < steamFlow.dots; i++) {
        const k = (i * steamFlow.bytes) / 4,
          place = words[k + 3],
          before = was[i];
        if (!place) {
          was[i] = '';
          continue;
        }
        shown++;
        if (place >= 5) {
          was[i] = ['dry', 'live pipe', 'receiver', 'exhaust'][place - 5];
        } else {
          const u = (place - 1) & 1,
            its = locoSizes[names[u]],
            x = dots[k] - its.cylinder,
            sits = its.valve.y - valve.bore / 2,
            // On the edge of a way that the valve slides over, a dot is still in the way.
            y = Math.abs(dots[k + 1] - sits) < 0.001 ? sits - 0.001 : dots[k + 1],
            [face, slides] = metal[u],
            off = Math.abs(x - slides),
            roof = axis + its.bore / 2;
          if (place > 2) {
            was[i] = `${names[u]} hollow`;
          } else {
            const at =
                Math.floor((y - sits) / steamFlow.cell + steamFlow.seat) * wide +
                Math.floor(x / steamFlow.cell) +
                56 +
                steamFlow.first[u],
              chest = y > sits && y < sits + valve.bore && Math.abs(x) < valve.chest;
            lost.wall += +!(
              grid[planes.left + at] ||
              grid[planes.left + at + 1] ||
              grid[planes.below + at] ||
              grid[planes.below + at + wide]
            );
            // The piston's corner by the cover is free for the flow: metal hides it.
            lost.metal += +(
              (y < roof &&
                Math.abs(x - face) < piston / 2 - 0.005 &&
                !(y > roof - 0.12 && Math.abs(x) > 0.4)) ||
              (chest && off > valve.port - its.valve.port - its.valve.lap + 0.005 && off < valve.port - 0.002)
            );
            const part =
              u === 0 && x > valve.chest + 0.01
                ? y > its.valve.y + bores.receiver + 0.06
                  ? 'passage'
                  : y < its.valve.y - bores.receiver - 0.03
                    ? 'way out'
                    : x < saddle.seat - its.cylinder - 0.03
                      ? 'ahead'
                      : x > saddle.seat - its.cylinder + 0.03 || y > its.valve.y + bores.receiver
                        ? 'beyond'
                        : undefined
                : y < roof
                  ? x > face
                    ? 'head'
                    : 'crank'
                  : !chest || (off > 0.28 && off < 0.4)
                    ? undefined
                    : off < 0.3
                      ? 'live'
                      : x > slides
                        ? 'ahead'
                        : 'behind';
            was[i] = part ? `${names[u]} ${part}` : before;
          }
        }
        // One that has just come has no way behind it.
        if (before && before !== was[i] && dots[k + 6] > 0.2) {
          crossed.add(`${before} > ${was[i]}`);
        }
      }
      return shown;
    },
  };
}

/** Every opening on the steam's way from the regulator to the chimney, as it runs. */
const onward = names.flatMap((unit) => [
    `${unit} live > ${unit} head`,
    `${unit} live > ${unit} crank`,
    `${unit} head > ${unit} ahead`,
    `${unit} crank > ${unit} behind`,
    `${unit} behind > ${unit} hollow`,
    `${unit} hollow > ${unit} ahead`,
  ]),
  joints = [
    'live pipe > rear live',
    'rear ahead > rear beyond',
    'rear beyond > receiver',
    'receiver > front live',
    'front ahead > exhaust',
  ],
  back = (pairs: readonly string[]) => pairs.map((pair) => pair.split(' > ').toReversed().join(' > '));
test.each([
  [12, 0.9, [...onward, ...joints]],
  [38, 0.9, [...onward, ...joints]],
  // Its lever against its run: it pumps.
  [12, -0.9, back(onward)],
])(
  'steam goes through every opening as its kg say at %i km/h, lever %f, and rests when it stands',
  async (kmh, lever, openings) => {
    const engine = await rollers({ lever, ownLever: 1 }),
      { flow, kg } = engine,
      { crossed, lost, look } = follower(),
      seams = turns(),
      /** Of each unit m² of the cut that went out by each way of its cylinder, then in: solved, and by the engine's kg and room. */
      solved = names.map(() => [0, 0, 0, 0]),
      told = names.map(() => [0, 0, 0, 0]),
      rests: number[] = [],
      /** m²/s that differ between a pipe's seam and the row over the chest: nothing prescribes the flow there. */
      differs = [0, 0],
      swing = { all: 0, fine: 0 };
    let was: number[][] | undefined,
      leaks = 0,
      shuts = 0;
    // Hold speed as on rollers. Allow the steam line to fill first; at the end it stands.
    for (let n = 0; n < 480; n++) {
      const runs = n < 330,
        { metal, simple } = await engine.picture(
          runs ? kmh : 0,
          n >= 230,
          runs ? {} : { throttle: 0, ownThrottle: 1, brake: 1, ownBrake: 1 },
        );
      if (n < 230 || (!runs && (n < 450 || n % 5))) {
        continue;
      }
      const grid = await read(flow.grid);
      if (!runs) {
        // Its kg still swing, but no steam may stream: m/s, the mean of each cylinder's cells.
        for (const [u, first] of steamFlow.first.entries()) {
          const free = Array.from(
            { length: steamFlow.seat * 112 },
            (_, i) => ((i / 112) | 0) * wide + first + (i % 112),
          ).filter((i) => i % wide < first + 107 && grid[planes.room + i] > 0.5);
          rests[u] = Math.max(
            rests[u] ?? 0,
            free.reduce(
              (sum, i) => sum + Math.hypot(grid[planes.speed + i], grid[planes.speed + cells + i]),
              0,
            ) / free.length,
          );
        }
        continue;
      }
      const dots = await read(flow.dots);
      expect(look(dots, grid, metal)).toBeGreaterThan(8000);
      if (n % 4 === 0) {
        seams.look(dots);
      }
      // Without boost nothing goes down live steam's passage, nor aside.
      expect(simple).toBe(0);
      for (const { row, columns } of [passes, leaves]) {
        expect(Math.abs(through(grid, row, columns).goes)).toBeLessThan(0.02);
      }
      if (n % 4 === 0) {
        const { all, fine } = swings(grid);
        swing.all += all;
        swing.fine += fine;
      }
      differs[0] += Math.abs(across(grid, 88, [170, 200]) - through(grid, 137, [40, 72]).goes) / 100;
      differs[1] += Math.abs(across(grid, 164, [148, 180]) + through(grid, 137, [184, 216]).goes) / 100;
      const now = names.map((unit) => [kg(`${unit}_head`), kg(`${unit}_crank`)]);
      names.forEach((unit, u) => {
        const middle = steamFlow.first[u] + 56;
        [
          [middle, middle + 52],
          [middle - 52, middle],
        ].forEach((columns, side) => {
          const { goes, free } = through(grid, steamFlow.seat, columns);
          if (free < 0.25) {
            // A shut end has no net flow through its walls.
            shuts++;
            leaks = Math.max(leaks, Math.abs(goes));
          }
          if (was) {
            solved[u][side + (goes < 0 ? 2 : 0)] -= goes * picture;
            const long = stroke / 2 - (side ? -1 : 1) * metal[u][0] + locoSizes.steam.spare * stroke,
              comes =
                (locoSizes[unit].bore * long * 2 * (now[u][side] - was[u][side])) /
                (now[u][side] + was[u][side]);
            // Shut in the drawing, it may still leak a little in the engine.
            if (free >= 0.25) {
              told[u][side + (comes > 0 ? 2 : 0)] += comes;
            }
          }
        });
      });
      was = now;
    }
    engine.dispose();
    // One stream: dots reach every room by its opening, and none is lost in metal or walls.
    expect([...crossed]).toEqual(expect.arrayContaining([...openings]));
    expect(lost.metal).toBeLessThan(8);
    expect(lost.wall).toBeLessThan(8);
    expect(shuts).toBeGreaterThan(30);
    expect(leaks).toBeLessThan(1e-6);
    solved.flat().forEach((goes, k) => {
      const kgs = told.flat()[k];
      expect(Math.abs(goes - kgs)).toBeLessThan(0.05 + 0.06 * Math.abs(kgs));
    });
    differs.forEach((goes) => expect(goes).toBeLessThan(0.15));
    // No line shows where the solved part goes over into a pipe. Trails that add up the flow bend less beside a seam than one
    // moment's do, so a seam's own small bend counts for more.
    seams.jumps.forEach((jump) => expect(jump).toBeLessThan(1.6));
    // Its streams run smoothly at any speed.
    expect(Math.sqrt(swing.fine / swing.all)).toBeLessThan(0.08);
    rests.forEach((speed) => expect(speed).toBeLessThan(0.1));
  },
);
test('with boost the intercepting valve is shut, reduced new steam feeds the receiver and the spent leaves aside', async () => {
  const engine = await rollers({ lever: 0.9, ownLever: 1, boost: 1 }),
    { flow } = engine,
    { crossed, lost, look } = follower(),
    seams = turns(),
    /** m² of the cut down live steam's passage, and out aside. */
    went = { passage: 0, aside: 0 };
  let leaks = 0;
  for (let n = 0; n < 280; n++) {
    const { metal, simple } = await engine.picture(12, n >= 180);
    if (n < 190) {
      continue;
    }
    const grid = await read(flow.grid);
    expect(simple).toBe(1);
    leaks = Math.max(leaks, Math.abs(across(grid, seat.column, seat.rows)));
    went.passage -= through(grid, passes.row, passes.columns).goes * picture;
    went.aside -= through(grid, leaves.row, leaves.columns).goes * picture;
    const dots = await read(flow.dots);
    look(dots, grid, metal);
    if (n % 4 === 0) {
      seams.look(dots);
    }
  }
  engine.dispose();
  seams.jumps.forEach((jump) => expect(jump).toBeLessThan(1.6));
  // m²/s, beside 1.5 and more that go down the passage and aside: only what the steam right before the valve swells.
  expect(leaks).toBeLessThan(0.02);
  expect(went.passage).toBeGreaterThan(1);
  expect(went.aside).toBeGreaterThan(1);
  expect(lost.metal).toBeLessThan(8);
  expect(lost.wall).toBeLessThan(8);
  expect([...crossed]).toEqual(
    expect.arrayContaining([
      'live pipe > rear passage',
      'rear passage > rear beyond',
      'rear beyond > receiver',
      'rear ahead > rear way out',
    ]),
  );
  expect(crossed).not.toContain('rear ahead > rear beyond');
});

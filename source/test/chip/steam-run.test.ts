import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../../model/grid-field';
import { malletHill, malletStep } from '../../model/mallet';
import { coalThrow, createSteamRun, drawnWay, puffs, samples, steamStrips } from '../../model/steam-run';
import { steamNames, steamSceneParts, steamTasks, steamTimetable } from '../../model/steam-scene';
import { steamFrame } from '../../model/steam-view';
import { createMalletChip } from '../../runtime/mallet-chip';

let gpu: GPUDevice, chip: Awaited<ReturnType<typeof createMalletChip>>;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
  chip = await createMalletChip(gpu);
});
afterAll(() => {
  chip.dispose();
  gpu.destroy();
});
const all = defaultGridDefinition('steam').params,
  opening = steamSceneParts('steam-train').grid.grid.params,
  picture = Math.round(1 / 60 / malletStep) * malletStep;
const start = (params: typeof all) => createSteamRun(params, (setup) => chip.start(setup));
/** Runs it picture by picture, as the scene does. */
async function pictures(
  run: ReturnType<typeof createSteamRun>,
  params: typeof all,
  seconds: number,
  /** s that pass before the eye for one of the engine's. */
  slower = 1,
) {
  for (let t = 0; t < seconds; t += picture) {
    run.run(params, picture, slower * picture);
    await run.engine.settled();
  }
  // What the last answer brought is written down with the next picture.
  run.run(params, 0);
  return run.state.reading;
}

test('with the settings that the scene opens with, wheels and train move within three seconds', async () => {
  const run = start(opening);
  expect(run.state.goes).toBe(false);
  run.go();
  expect(run.state.goes).toBe(true);
  const { gone, throttle, puff, rear_head } = await pictures(run, opening, 3);
  expect(gone).toBeGreaterThan(0.5);
  expect(throttle).toBeCloseTo(opening.throttle, 5);
  expect(rear_head).toBeGreaterThan(0.5);
  expect(puff).toBeGreaterThanOrEqual(0);

  // What the picture gets: steam along every strip, hot behind the superheater, and the puffs of the chimney in turn.
  const at = (strip: (typeof steamStrips)[number], j: number) =>
    run.seen.subarray(4 * (steamStrips.indexOf(strip) * samples + j));
  for (const strip of steamStrips) {
    for (let j = 0; j < samples; j++) {
      const [bar, celsius, dry] = at(strip, j);
      expect(bar).toBeGreaterThan(0.3);
      expect(bar).toBeLessThan(20);
      expect(celsius).toBeGreaterThan(20);
      expect(dry).toBeGreaterThan(0);
    }
  }
  expect(at('loops', samples - 1)[1]).toBeGreaterThan(at('loops', 0)[1] + 30);
  const [head, mark] = (['head', 'mark'] as const).map((name) => run.machine[steamNames.indexOf(name)]);
  expect(head).toBe(Math.floor(run.engine.beats.count / puffs.beats) - 1);
  expect(mark).toBeLessThan(puffs.every);
  expect(run.ring[4 * head + 3]).toBeCloseTo(run.state.reading.place, 1);

  // A probe reads the near rear cylinder: bore below, chest above, metal between.
  const nodes = run.nodes(new Float32Array(steamFrame.wide * steamFrame.high)),
    column = (row: number) => nodes[(steamFrame.high - 1 - row) * steamFrame.wide + 45];
  expect(column(17)).toBe(0);
  expect(column(22)).toBeCloseTo(run.state.reading.rear_chest_bar, 0);
});

test('at a stop with the steam shut nothing white leaves the chimney', async () => {
  const run = start(opening),
    white = () => run.ring.filter((_, k) => k % 4 === 0).reduce((sum, puff) => sum + puff, 0) / puffs.count;
  run.go();
  await pictures(run, opening, 4);
  expect(white()).toBeGreaterThan(0.2);
  await pictures(run, { ...opening, throttle: 0, brake: 1 }, 20);
  expect(run.state.reading.speed).toBe(0);
  expect(white()).toBeLessThan(0.01);
});

test('one hand takes a single control, the crew keeps the others, and coal lands on the fire', async () => {
  const run = start(all),
    params = { ...all, ownDamper: 1, damper: 0.3, ownSand: 1, sand: 2, ownCoal: 1, stoker: 0 };
  run.go();
  const crewed = await pictures(run, params, 2);
  expect(crewed.damper).toBeCloseTo(0.3, 5);
  expect(crewed.throttle).toBeGreaterThan(0.5);
  expect(crewed.sand).toBe(2);
  expect(crewed.aided).toBe(1);
  expect(crewed.thrown).toBe(0);
  run.coal();
  expect((await pictures(run, params, 0.1)).thrown).toBe(coalThrow);
  expect((await pictures(run, all, 0.1)).damper).toBeGreaterThan(0.9);
});

test('held by the brake on the slope it stands, and the task starts there', async () => {
  const params = {
      ...opening,
      task: 3,
      wagons: steamTasks.slope.wagons,
      brake: 1,
    },
    run = start(params);
  run.go();
  const { place, speed, gone } = await pictures(run, params, 1);
  expect(place).toBeCloseTo(steamTasks.slope.from, 1);
  expect(place).toBeLessThan(malletHill.up[2]);
  expect(speed).toBeCloseTo(0, 6);
  expect(gone).toBeCloseTo(0, 1);
});

test('on the run the sand ends, the boiler is owed its steam, and wet rails hold less until they are sanded', async () => {
  const params = { ...opening, rain: 1, sand: 3, ownCoal: 1, stoker: 0, ownDamper: 1, damper: 0 },
    run = start(params);
  run.go();
  const { rear_limit, burnt } = await pictures(run, params, 3),
    { record } = run.state;
  expect(record.sand).toBeCloseTo(steamTimetable.sand - 2 * 3, 0);
  // Hardly anything burns, but what the cylinders took has to be made again.
  expect(record.spent).toBeGreaterThan(burnt + 0.5);
  expect(record.rails).toBe(1);
  const bare = await pictures(run, { ...params, sand: 0 }, 0.1);
  expect(bare.rear_limit).toBeLessThan(0.6 * rear_limit);
  expect((await pictures(run, { ...params, rain: 0, sand: 0 }, 0.1)).rear_limit).toBeGreaterThan(
    1.3 * bare.rear_limit,
  );
  expect(run.state.record.rails).toBeUndefined();
});

/** The fourth number of a strip's first place, the kg in it, and of its second, the m/s of a pipe's steam. */
const fourth = (run: ReturnType<typeof createSteamRun>, strip: (typeof steamStrips)[number], place = 0) =>
  run.seen[4 * (steamStrips.indexOf(strip) * samples + place) + 3];
const kilograms = (run: ReturnType<typeof createSteamRun>, pipe: number) => {
  const { first, now } = run.engine.steamed.line.pipes[pipe];
  return run.engine.steamed.line.mass.subarray(first, first + now).reduce((a, b) => a + b, 0);
};

test('each strip tells the kg it holds, and each pipe how fast its steam goes', async () => {
  // The mist over the water: true while slow, the same both ways, and always more for more.
  expect(drawnWay(0.001, 1 / 60)).toBeCloseTo(0.001, 5);
  expect(drawnWay(-0.5, 1 / 60)).toBeCloseTo(-drawnWay(0.5, 1 / 60), 12);
  expect(drawnWay(0, 1 / 60)).toBe(0);
  expect(drawnWay(1, 1 / 60)).toBeGreaterThan(drawnWay(0.5, 1 / 60));
  expect(drawnWay(1, 1 / 60) * 60).toBeLessThan(5);

  const held = { ...all, ownThrottle: 1, throttle: 0, ownBrake: 1, brake: 1 },
    still = start(held);
  still.go();
  await pictures(still, held, 0.5);
  // Only what the warm iron stirs.
  expect(Math.abs(fourth(still, 'dry', 1))).toBeLessThan(0.3);

  const run = start(opening);
  run.go();
  await pictures(run, opening, 0.2);
  // From the dome on: forwards.
  expect(fourth(run, 'dry', 1)).toBeGreaterThan(1);
  // In the engine's m/s, however slowly it is shown: slowed so far that the averaging over what is seen hardly holds them
  // back, twice as slow again gives the same.
  const paces = [];
  for (const slower of [40, 80]) {
    const slowed = start(opening);
    slowed.go();
    await pictures(slowed, opening, 0.2, slower);
    paces.push(fourth(slowed, 'dry', 1));
  }
  expect(paces[1] / paces[0]).toBeGreaterThan(0.8);
  expect(paces[1] / paces[0]).toBeLessThan(1.25);
  // Just opened, the pressure falls and the water boils up of itself; over it the steam drifts to the dome.
  const value = (name: (typeof steamNames)[number]) => run.machine[steamNames.indexOf(name)];
  expect(value('flashes')).toBeGreaterThan(1);
  expect(value('drifts')).toBeGreaterThan(0);
  const { pipes, cylinders } = run.engine.steamed;
  expect(fourth(run, 'dry')).toBeCloseTo(kilograms(run, pipes.dry), 3);
  expect(fourth(run, 'rear_head')).toBeCloseTo(kilograms(run, cylinders[0].rooms[0]), 3);
});

test('what moves goes on with every picture, not only when the instruments are renewed', async () => {
  const run = start(opening),
    times: number[] = [];
  run.go();
  for (let k = 0; k < 30; k++) {
    run.run(opening, picture);
    await run.engine.settled();
    times.push(run.moment.time);
  }
  expect(times[0]).toBe(0);
  times.slice(1).forEach((time, k) => expect(time - times[k]).toBeCloseTo(picture, 9));
});

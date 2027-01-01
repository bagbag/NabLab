import { expect, test } from 'vite-plus/test';

import { machines } from '../model/engine-machine';
import {
  createPetrolRun,
  petrolChannels,
  petrolSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';
import { engineChosen, petrolSettingsOf } from '../model/petrol-scene';
import { petrolWaves } from '../model/petrol-waves';

function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run.moment;
}
/** Started and held at 3000 rpm, then given this much of the lever. */
function pulls(own: Partial<PetrolSettings>, throttle: number) {
  const settings: PetrolSettings = { ...petrolSettings, load: 0, hold: true, speed: 3000, ...own },
    run = createPetrolRun(settings);
  run.order('crank');
  on(run, 2);
  run.set({ ...settings, throttle });
  return { run, settings, moment: on(run, 3) };
}
const diesel = { start: 10, startOwn: false, injection: 800, compression: 17, glow: false, cold: false };

test('boosted, the petrol engine pulls harder; a belt takes its own torque, and little with the lever shut', () => {
  const direct = { direct: { start: 280, pressure: 150 }, boostLimit: 0.5 },
    none = pulls(direct, 1).moment,
    turbo = pulls({ ...direct, boost: 'turbo' }, 1).moment,
    belt = pulls({ ...direct, boost: 'belt' }, 1);
  expect(none.boost).toBeUndefined();
  for (const boosted of [turbo, belt.moment]) {
    expect(boosted.boost!.bar).toBeGreaterThan(0.3);
    expect(boosted.boost!.bar).toBeLessThan(0.65);
    expect(boosted.reading.power).toBeGreaterThan(1.08 * none.reading.power);
  }
  expect(turbo.boost!.takes).toBe(0);
  const takes = belt.moment.boost!.takes;
  expect(takes).toBeGreaterThan(2);
  belt.run.set(belt.settings);
  const shut = on(belt.run, 2).boost!;
  expect(shut.takes).toBeLessThan(0.5 * takes);
  expect(shut.short).toBe('shut');
});

test('with its bypass open at idle, the belt holds no pressure in the tank', () => {
  const run = createPetrolRun({ ...petrolSettings, load: 0, boost: 'belt' });
  run.order('crank');
  // The bypass is wide: what the rotors move falls by some ten Pa through it.
  expect(Math.abs(on(run, 8).boost!.bar)).toBeLessThan(0.005);
});

test('the diesel gets more than its most fuel only where boost has brought it the air', () => {
  const none = pulls({ diesel }, 2).moment,
    turbo = pulls({ diesel, boost: 'turbo' }, 2).moment;
  expect(none.diesel!.fuel).toBeCloseTo(machines.small.dose.most, 5);
  expect(turbo.diesel!.fuel).toBeGreaterThan(1.15 * machines.small.dose.most);
  // The lever asks for twice the most fuel: the air allows less, and that is no governor.
  expect(turbo.diesel!.allows).toBeCloseTo(turbo.diesel!.fuel, 0);
  expect(turbo.limited).toBe(false);
  expect(turbo.reading.power).toBeGreaterThan(1.15 * none.reading.power);
});

test('a knocking cycle of a turbo engine can be worked out again, and a carburettor is not boosted', () => {
  const run = createPetrolRun({ ...petrolSettings, load: 0, hold: true, speed: 3000, throttle: 1, boost: 'turbo', octane: 85, compression: 12, sparkOwn: true, spark: 35 }); // prettier-ignore
  run.order('crank');
  on(run, 2);
  let knock;
  for (let k = 0; k < 90 && !knock; k++) {
    run.advance(1 / 30);
    knock = run.take()?.knock;
  }
  expect(petrolWaves(knock!.from)).toBeDefined();
  const params = { boost: 1, brake: 0, task: 0 };
  expect(petrolSettingsOf({ ...params, feed: 0 }).boost).toBe('turbo');
  expect(petrolSettingsOf({ ...params, feed: 2 }).boost).toBe('none');
});

test('where the spark held back does not stop the knock, the controller takes boost away; one’s own spark does not', () => {
  const big = machines.big,
    held: PetrolSettings = {
      ...petrolSettings,
      machine: 'big',
      flywheel: big.flywheel.petrol,
      compression: big.begins.compression,
      load: 0,
      hold: true,
      speed: 370,
      throttle: 1,
      boost: 'turbo',
      boostLimit: 1,
    },
    after = (own: Partial<PetrolSettings>, seconds: number) => {
      const run = createPetrolRun({ ...held, ...own });
      run.order('crank');
      return on(run, seconds).boost!;
    },
    minded = after({}, 22),
    by = after({ sparkOwn: true, spark: 18 }, 22);
  expect(minded.eased).toBeGreaterThan(0.3);
  expect(minded.short).toBe('knock');
  expect(by.eased).toBe(0);
  expect(by.bar).toBeGreaterThan(minded.bar + 0.3);
});

test('a turbo’s compressor pumps all the time while the throttle takes gulps, and both move the same air', () => {
  const { run } = pulls({ boost: 'turbo' }, 1),
    { samples } = run.take()!,
    flows = (name: 'charge' | 'throttle') => {
      const all = Array.from(
        { length: samples.length / petrolChannels.length },
        (_, k) => samples[k * petrolChannels.length + petrolChannels.indexOf(name)]!,
      );
      return { least: Math.min(...all), mean: all.reduce((sum, one) => sum + one, 0) / all.length };
    },
    charge = flows('charge'),
    throttle = flows('throttle');
  expect(charge.least).toBeGreaterThan(0.5 * charge.mean);
  expect(throttle.least).toBeLessThan(0);
  expect(Math.abs(charge.mean / throttle.mean - 1)).toBeLessThan(0.05);
});

test('each engine, fuel and boost has its own limit, and its turbo diesel comes near the one it begins with', () => {
  const params = { machine: 0, feed: 0, boost: 1, brake: 0, task: 0, fuel: 0 },
    asDiesel = engineChosen(params, { feed: 'diesel' });
  expect(asDiesel.boost_limit).toBe(1);
  expect(engineChosen({ ...params, ...asDiesel }, { machine: 'big' }).boost_limit).toBe(0.8);
  // A link's limit outside what the engine takes is held inside it.
  expect(petrolSettingsOf({ ...params, machine: 1, boost_limit: 1.2 }).boostLimit).toBe(0.6);
  // The small diesel at 3000 rpm.
  expect(pulls({ diesel, boost: 'turbo', boostLimit: 1 }, 2).moment.boost!.bar).toBeGreaterThan(0.8);
});

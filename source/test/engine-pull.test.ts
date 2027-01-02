// The dyno pull, on the run that the app runs: its curve is what the brake reads at held speeds, and it gives the hands back.
import { expect, test } from 'vite-plus/test';

import type { PullCurve } from '../model/engine-pull';
import { createPetrolRun, petrolSettings, type PetrolRun, type PetrolSettings } from '../model/petrol-run';

function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run.moment;
}
function started(settings: PetrolSettings, seconds = 3) {
  const run = createPetrolRun(settings);
  run.order('crank');
  on(run, seconds);
  return run;
}
/** Orders a pull and runs until it is over; the seconds that it climbed. */
function pulls(run: PetrolRun) {
  run.order('pull');
  let climbed = 0;
  for (let k = 0; k < 30 * 60; k++) {
    run.advance(1 / 30);
    const { pull } = run.moment;
    if (!pull || pull.state === 'done') {
      break;
    }
    climbed += pull.state === 'climbs' ? 1 / 30 : 0;
  }
  return { climbed, pull: run.moment.pull };
}
const at = (curve: PullCurve, rpm: number) => {
  const k = curve.rpm.findIndex((one) => one >= rpm),
    share = (rpm - curve.rpm[k - 1]!) / (curve.rpm[k]! - curve.rpm[k - 1]!);
  return curve.torque[k - 1]! + share * (curve.torque[k]! - curve.torque[k - 1]!);
};

test.each(['none', 'turbo'] as const)(
  'with boost %s the curve is what the brake reads at held speeds',
  (boost) => {
    const settings: PetrolSettings = { ...petrolSettings, boost },
      run = started(settings),
      { climbed, pull } = pulls(run),
      { curve } = pull!;
    expect(pull!.state).toBe('done');
    expect(climbed).toBeGreaterThan(8);
    expect(climbed).toBeLessThan(15);
    // Without the flywheel's share it would read a quarter to a half too little.
    for (const speed of [3500, 5500]) {
      run.set({ ...settings, throttle: 1, hold: true, speed });
      on(run, 5);
      let held = 0;
      for (let k = 0; k < 60; k++) {
        run.advance(1 / 30);
        held += run.moment.reading.torque / 60;
      }
      expect(Math.abs(at(curve!, speed) / held - 1), `${speed} rpm`).toBeLessThan(0.05);
    }
  },
);

test('a pull starts a standing engine, takes the lever and the brake, and gives them back at its end', () => {
  const settings: PetrolSettings = { ...petrolSettings, throttle: 0.1, hold: true, speed: 1000 },
    run = createPetrolRun(settings);
  run.order('pull');
  expect(run.moment.pull!.state).toBe('starts');
  on(run, 8);
  expect(run.moment.pull!.state).toBe('climbs');
  expect(run.moment.throttle).toBeGreaterThan(0.95);
  const { pull } = pulls(run);
  expect(pull!.curve!.rpm.at(-1)).toBeGreaterThan(6200);
  const after = on(run, 8);
  expect(after.state).toBe('running');
  expect(after.throttle).toBeLessThan(0.2);
  expect(Math.abs(after.evenRpm - 1000)).toBeLessThan(150);
});

test('a hand on the lever, on the load or on Stop ends a pull at once, and nothing is drawn', () => {
  const run = started(petrolSettings),
    climbs = () => {
      run.set(petrolSettings);
      run.order('pull');
      on(run, 5);
      expect(run.moment.pull!.state).toBe('climbs');
    };
  for (const hand of [{ throttle: 0.5 }, { load: 30 }]) {
    climbs();
    run.set({ ...petrolSettings, ...hand });
    expect(run.moment.pull).toBeUndefined();
    expect(on(run, 1).takes).toBe(0);
  }
  climbs();
  run.order('stop');
  expect(run.moment.pull).toBeUndefined();
  expect(run.moment.state).toBe('off');
});

test('without the limiter it ends where the engine gets no faster, and where a valve bends', () => {
  const free = { ...petrolSettings, unlimited: true, weakSprings: true },
    { curve } = pulls(started(free)).pull!;
  expect(curve!.rpm.at(-1)).toBeGreaterThan(6550);
  // Nothing is left there for the brake.
  expect(curve!.torque.at(-1)).toBeLessThan(0.1 * curve!.most.torque.value);
  const broken = { ...free, compression: 13, octane: 102, boostLimit: 0.7 },
    run = started({ ...broken, boost: 'belt' }),
    { pull } = pulls(run);
  expect(run.moment.valves!.bent.exhaust).toBeGreaterThan(1e-3);
  expect(pull!.state).toBe('done');
  // What the bent one then gives is not in the curve.
  expect(pull!.curve!.most.power.value).toBeGreaterThan(15);
});

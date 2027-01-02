// The diesel on its bench, on the code the app runs: it idles by itself, a cold one needs its glow plug, the tasks count.
import { expect, test } from 'vite-plus/test';

import { machines } from '../model/engine-machine';
import { exhaustStart } from '../model/exhaust-line';
import { createPetrolPlayback } from '../model/petrol-playback';
import {
  createPetrolRun,
  petrolSettings,
  type DieselSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';
import { petrolHandsOf, petrolSettingsOf } from '../model/petrol-scene';

const own: DieselSettings = {
    start: 10,
    startOwn: false,
    injection: 800,
    compression: 17,
    glow: false,
    cold: false,
  },
  settings = (next: Partial<PetrolSettings> = {}, diesel: Partial<DieselSettings> = {}): PetrolSettings => ({
    ...petrolSettings,
    load: 0,
    flywheel: machines.small.flywheel.diesel,
    ...next,
    diesel: { ...own, ...diesel },
  });
function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run;
}
const started = (next: PetrolSettings, seconds: number) => {
  const run = createPetrolRun(next);
  run.order('crank');
  return on(run, seconds);
};

test('it starts and idles by itself, carries a load, governs its top and stops', () => {
  const run = started(settings(), 20);
  expect(run.moment.state).toBe('running');
  expect(Math.abs(run.moment.rpm - machines.small.speeds.idle)).toBeLessThan(150);
  expect(run.moment.diesel!.fuel).toBeLessThan(6);
  run.set(settings({ throttle: 24 / machines.small.dose.most, load: 25 }));
  on(run, 12);
  expect(run.moment.rpm).toBeGreaterThan(2000);
  expect(run.moment.reading.torque).toBeGreaterThan(20);
  // Letting go under load, it falls back to its idle and does not stall.
  run.set(settings({ throttle: 1, load: 25 }));
  on(run, 8);
  run.set(settings({ load: 25 }));
  on(run, 15);
  expect(run.moment.state).toBe('running');
  expect(run.moment.rpm).toBeGreaterThan(600);
  run.set(settings({ throttle: 1 }));
  on(run, 6);
  expect(run.moment.rpm).toBeLessThan(machines.small.speeds.limit.diesel + 300);
  run.order('stop');
  // No throttle brakes it: without the bench's load it would coast for long.
  run.set(settings({ load: 25 }));
  on(run, 15);
  expect(run.moment.rpm).toBe(0);
});

test('cold it does not start without the glow plug, and with it starts and wins the task', () => {
  const cold = (glow: boolean) => started(settings({ task: 1 }, { cold: true, glow }), 12).moment;
  expect(cold(false)).toMatchObject({ state: 'off', ended: 'no start' });
  expect(cold(false).task.score).toBeUndefined();
  const helped = cold(true);
  expect(helped.state).toBe('running');
  expect(helped.task.score).toBeLessThan(2);
});

test('once it has run for a while the glow plug can go off, and the idle comes back from misfires', () => {
  const run = started(settings({}, { cold: true, glow: true }), 15);
  run.set(settings({}, { cold: true, glow: false }));
  on(run, 60);
  expect(run.moment.state).toBe('running');
  expect(run.moment.reading.misfires).toBeLessThan(0.05);
  expect(Math.abs(run.moment.rpm - machines.small.speeds.idle)).toBeLessThan(150);
});

test('the cold start counts only from a standing, cold engine', () => {
  const run = started(settings({ task: 1 }, { cold: true, glow: true }), 8),
    best = run.moment.task.score;
  run.order('stop');
  run.set(settings({ task: 1, load: 25 }, { cold: true }));
  on(run, 15);
  run.order('crank');
  on(run, 12);
  expect(run.moment).toMatchObject({ state: 'off', ended: 'no start' });
  // Warm, stopped and started again while it still coasts: that is no cold start.
  const warm = started(settings({ task: 1 }, { cold: false }), 6);
  warm.order('stop');
  warm.set(settings({ task: 1 }, { cold: true }));
  on(warm, 0.2);
  warm.order('crank');
  on(warm, 8);
  expect(warm.moment.task.score).toBeUndefined();
  expect(run.moment.task.score).toBe(best);
});

test('the torque task counts only without black smoke, and more rail pressure gives more of it', () => {
  const held = (mg: number, injection: number) =>
    started(
      settings({ hold: true, speed: 2000, throttle: mg / machines.small.dose.most, task: 2 }, { injection }),
      16,
    ).moment.task.score;
  expect(held(30, 800)).toBeUndefined();
  expect(held(26, 2000)).toBeGreaterThan(held(20, 800)! + 3);
});

test('its picture carries the spray of the shown cycle, over stand-ins for the petrol engine’s', () => {
  const run = started(settings({ throttle: 0.5, load: 25 }), 6),
    playback = createPetrolPlayback(),
    params = { feed: 3, speed: 2000 };
  let spraying = 0,
    injected = 0;
  playback.take(run.take()!);
  for (let k = 0; k < 90; k++) {
    playback.advance(1 / 30, run.moment.rpm, 60);
    const shown = playback.shown(run.moment, petrolHandsOf(params), 'engine', undefined, {
      machine: 'small',
      flywheel: 0.2,
      camshaft: 'mild',
      exhaustPipes: exhaustStart,
      hold: false,
      load: 25,
    });
    spraying += +shown.diesel!.injecting;
    injected = Math.max(injected, shown.diesel!.injected);
    expect(shown.spark).toBe(false);
    expect(shown.hands.mixture).toBe(0);
  }
  // The spray grows and then is gone at once: no half spray as the exhaust opens.
  const kept = createPetrolPlayback(),
    sprayed: number[] = [];
  run.advance(1);
  kept.take(run.take()!);
  kept.advance(0, run.moment.rpm, 100);
  for (let k = 0; k < 2800; k++) {
    sprayed.push(
      kept.shown(run.moment, petrolHandsOf(params), 'engine', undefined, {
        machine: 'small',
        flywheel: 0.2,
        camshaft: 'mild',
        exhaustPipes: exhaustStart,
        hold: false,
        load: 25,
      }).diesel!.injected,
    );
    kept.advance((100 * 120) / kept.cycle!.hands.speed / 2880, kept.cycle!.hands.speed, 100);
  }
  expect(sprayed.filter((mg, k) => k && mg < sprayed[k - 1]! - 1e-6)).toEqual([0]);
  expect(spraying).toBeGreaterThan(0);
  // No two injections are alike.
  expect(Math.abs(injected - 18)).toBeLessThan(2);
});

test('the desk’s diesel settings reach the bench', () => {
  const params = {
    feed: 3,
    fuel: 18,
    injection_start: 12,
    start_own: 1,
    injection: 900,
    diesel_compression: 16,
    glow: 1,
    cold: 0,
    brake: 0,
    task: 3,
  };
  expect(petrolSettingsOf(params)).toMatchObject({
    throttle: 0.5,
    task: 3,
    diesel: { start: 12, startOwn: true, injection: 900, compression: 16, glow: true, cold: false },
  });
  expect(petrolSettingsOf({ ...params, feed: 0 }).diesel).toBeUndefined();
});

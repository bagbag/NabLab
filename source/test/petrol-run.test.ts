import { expect, test } from 'vite-plus/test';

import { createPetrolPlayback } from '../model/petrol-playback';
import {
  createPetrolRun,
  petrolBench,
  petrolSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';
import { petrolFieldWords, petrolWaves } from '../model/petrol-waves';

/** Runs on as the page does, and gives the lowest speed on the way. */
function on(run: PetrolRun, seconds: number) {
  let lowest = Infinity;
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
    lowest = Math.min(lowest, run.moment.rpm);
  }
  return lowest;
}
function started(settings: Partial<PetrolSettings> = {}, seconds = 4) {
  const run = createPetrolRun({ ...petrolSettings, ...settings });
  run.order('crank');
  on(run, seconds);
  return run;
}

test('with a free brake the engine’s torque and the brake’s load decide the speed, from the starter to standstill', () => {
  const run = started({}, 6);
  expect(run.moment.state).toBe('running');
  expect(run.moment.rpm).toBeGreaterThan(petrolBench.idle - 120);
  expect(run.moment.rpm).toBeLessThan(petrolBench.idle + 120);
  const settled = (next: Partial<PetrolSettings>) => {
    run.set({ ...petrolSettings, ...next });
    on(run, 12);
    // Where it settles, the shaft gives what the brake takes, at the mean speed: one cylinder turns unevenly.
    let rpm = 0,
      torque = 0;
    for (let k = 0; k < 300; k++) {
      run.advance(0.0033);
      rpm += run.moment.rpm / 300;
      torque += run.moment.reading.torque / 300;
    }
    expect(Math.abs(torque - (next.load! * rpm) / 3000)).toBeLessThan(0.5);
    return rpm;
  };
  const light = settled({ throttle: 0.6, load: 25 }),
    heavy = settled({ throttle: 0.6, load: 35 });
  expect(light).toBeGreaterThan(2500);
  expect(heavy).toBeLessThan(light - 200);
  run.order('stop');
  on(run, 6);
  expect(run.moment.state).toBe('off');
  expect(run.moment.rpm).toBe(0);
});

test('unloaded and wide open the rev limiter holds it', () => {
  const run = started({ throttle: 1, load: 0 }, 7);
  expect(run.moment.rpm).toBeLessThan(petrolBench.limit + 300);
  expect(run.moment.rpm).toBeGreaterThan(petrolBench.limit - 500);
});

test('the automatic ignition comes near the best torque that setting it by hand finds, without knocking', () => {
  const at = { hold: true, throttle: 1, speed: 3000 },
    auto = started(at, 10),
    byHand = [6, 8, 10, 12, 16, 22].map((spark) => {
      const run = started({ ...at, sparkOwn: true, spark }, 4);
      return run.moment.reading.knockShare > 0.02 ? 0 : run.moment.reading.torque;
    });
  expect(auto.moment.reading.torque).toBeGreaterThan(Math.max(...byHand) - 1);
  expect(auto.moment.reading.knockShare).toBeLessThan(0.1);
  expect(auto.moment.damage).toBeLessThan(0.02);
});

test('long heavy knocking damages the piston, which costs power until it is repaired', () => {
  const hands = { hold: true, throttle: 1, sparkOwn: true, spark: 32, compression: 12, octane: 85 },
    run = started(hands, 3),
    early = run.moment.reading.torque;
  expect(run.moment.damage).toBeLessThan(0.15);
  on(run, 35);
  expect(run.moment.damage).toBeGreaterThan(0.2);
  expect(run.moment.reading.torque).toBeLessThan(early - 1.5);
  run.order('repair');
  on(run, 1);
  expect(run.moment.damage).toBeLessThan(0.02);
});

test('a task’s best counts only by one’s own hand: most power, and idling under a sudden load', () => {
  const power = { task: 1, hold: true, throttle: 1, compression: 9, spark: 18 },
    crew = started(power, 8),
    own = started({ ...power, sparkOwn: true, mixtureOwn: true }, 8);
  expect(crew.moment.task.score).toBeUndefined();
  expect(own.moment.task.score).toBeGreaterThan(5);
  const idle = (throttle: number) => started({ task: 3, idleOwn: true, throttle, load: 0 }, 15).moment;
  const held = idle(0.065);
  expect(held.task.score).toBeGreaterThan(700);
  expect(held.task.score).toBeLessThan(1400);
  expect(idle(0.045).ended).toBe('stalled');
});

test('the picture plays a kept cycle slowly, stands with the engine, and shows the waves of a knock', () => {
  const run = started({ hold: true, throttle: 1, sparkOwn: true, spark: 32 }, 2),
    cycle = run.take()!,
    playback = createPetrolPlayback(),
    shown = () => playback.shown(run.moment, cycle.hands, 'chamber', waves);
  let waves: ReturnType<typeof petrolWaves>;
  playback.take(cycle);
  playback.advance(0, true, undefined);
  // One shown cycle of 3 s.
  expect((playback.slow * 120) / cycle.hands.speed).toBeCloseTo(3, 1);
  playback.advance(1.5, true, undefined);
  const before = shown();
  expect(before.seconds).toBeCloseTo(1.5 / playback.slow, 6);
  playback.advance(1, false, undefined);
  expect(shown().seconds).toBe(before.seconds);

  waves = petrolWaves(cycle.knock!.from)!;
  const at = (slow: number) => {
    // To just after the waves begin.
    const fresh = createPetrolPlayback(),
      turns = (((waves!.onset - 3 * Math.PI + 4 * Math.PI) % (4 * Math.PI)) + 0.05) / ((cycle.hands.speed * Math.PI) / 30); // prettier-ignore
    fresh.take(cycle);
    fresh.advance(0, true, slow);
    fresh.advance(turns * slow, true, slow);
    return fresh.shown(run.moment, cycle.hands, 'chamber', waves);
  };
  const momentary = at(2000),
    envelope = at(100);
  expect(momentary.rings).toBe(true);
  expect(envelope.rings).toBe(false);
  expect(momentary.field).toHaveLength(petrolFieldWords);
  expect(Math.min(...momentary.field!.filter((_, k) => !(k % 2)))).toBeLessThan(-0.5);
  expect(Math.min(...envelope.field!)).toBeGreaterThanOrEqual(0);
});

test('at real speed a second of pictures shows every part of the stroke, even in step with the screen', () => {
  const run = started({ hold: true, speed: 3600, throttle: 1 }, 6),
    playback = createPetrolPlayback(),
    seen = new Set<number>(),
    cycle = run.take()!;
  playback.take(cycle);
  for (let k = 0; k < 60; k++) {
    playback.advance(1 / 60, true, 1);
    const shown = playback.shown(run.moment, cycle.hands, 'chamber', undefined);
    expect(shown.blur).toBe(1);
    seen.add(Math.floor((12 * shown.angle) / (4 * Math.PI)));
  }
  expect(seen.size).toBe(12);
});

test('a shown cycle lights once: its flame grows until it has burnt all, and then is gone at once', () => {
  const run = started({ hold: true, speed: 3000, throttle: 1 }),
    cycle = run.take()!,
    playback = createPetrolPlayback(),
    burnt: number[] = [];
  playback.take(cycle);
  playback.advance(0, true, 100);
  for (let k = 0; k < 2800; k++) {
    burnt.push(playback.shown(run.moment, cycle.hands, 'chamber', undefined).flame.burnt);
    playback.advance((100 * 120) / 3000 / 2880, true, 100);
  }
  const falls = burnt.filter((now, k) => k && now < burnt[k - 1]! - 1e-9);
  expect(falls).toEqual([0]);
  expect(Math.max(...burnt)).toBeGreaterThan(0.99);
});

test('too lean or too rich the flame goes out in some cycles, then in all; what is left bangs in the exhaust behind a hot one', () => {
  const held = (mixture: number) => {
    const run = started({ hold: true, speed: 2000, throttle: 0.4 }, 2);
    run.set({ ...petrolSettings, hold: true, speed: 2000, throttle: 0.4, mixture, mixtureOwn: true });
    on(run, 3);
    let bangs = 0,
      misfires = 0;
    for (let k = 0; k < 240; k++) {
      run.advance(1 / 60);
      bangs += +!!run.take()?.bang;
      misfires += run.moment.reading.misfires / 240;
    }
    return { ...run.moment.reading, bangs, misfires };
  };
  const right = held(1),
    lean = held(0.66);
  expect(right.misfires).toBeLessThan(0.001);
  expect(right.bangs).toBe(0);
  expect(lean.misfires).toBeGreaterThan(0.03);
  expect(lean.misfires).toBeLessThan(0.8);
  expect(lean.bangs).toBeGreaterThan(0);
  expect(lean.torque).toBeLessThan(0.6 * right.torque);
  for (const mixture of [0.58, 1.75]) {
    expect(held(mixture).misfires).toBeGreaterThan(0.95);
  }
});

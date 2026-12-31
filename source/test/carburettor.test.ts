import { expect, test } from 'vite-plus/test';

import { createCarburettor } from '../model/carburettor';
import { machines, type Machine } from '../model/engine-machine';
import { createPetrolEngine } from '../model/petrol-engine';
import {
  createPetrolRun,
  petrolSettings,
  type CarburettorSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';

/** A warm engine held at a speed, its carburettor's mixture as each cycle draws it in. */
function held(speed: number, throttle: number, pump = true, machine: Machine = machines.small) {
  const mixer = createCarburettor(machine.carburettor),
    engine = createPetrolEngine(
      { speed, throttle },
      {},
      {
        passes: (gate) => gate,
        step: (seconds, came, behind, holds, gone) =>
          mixer.step(seconds, came, behind, holds, gone, {
            throttle: engine.hands.throttle,
            choke: 0,
            tap: true,
            pump,
            warmth: 1,
          }),
      },
      machine,
    );
  const cycle = () => {
    let drew = 0;
    engine.run(() => {
      // Once the intake has shut, it is the mean of all that came in.
      drew = engine.angle > machine.intake.shuts - 4 * Math.PI && !drew ? engine.hands.mixture : drew;
    }, Math.PI / 360);
    return drew;
  };
  return {
    engine,
    cycle,
    /** After 2.5 s: what wets the pipe's wall takes half a second to dry. */
    settled: () => Array.from({ length: Math.ceil((2.5 * speed) / 120) }, cycle).at(-1)!,
  };
}

/** The bench's engine with a carburettor, its generator switched off. */
function bench(carburettor: Partial<CarburettorSettings> = {}) {
  let settings: PetrolSettings = {
    ...petrolSettings,
    load: 0,
    idleOwn: true,
    carburettor: { choke: 0, tap: true, pump: true, screw: 0.035, ...carburettor },
  };
  const run = createPetrolRun(settings);
  return {
    run,
    set(throttle: number, next: Partial<CarburettorSettings> = {}) {
      settings = { ...settings, throttle, carburettor: { ...settings.carburettor!, ...next } };
      run.set(settings);
    },
  };
}
function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run.moment;
}

test('warm, the mixture stays near the best for power from the idle screw to the open throttle', () => {
  for (const speed of [900, 2000, 4500]) {
    for (const throttle of [0.035, 0.05, 0.13, 0.3, 1]) {
      const mixture = held(speed, throttle).settled();
      expect(mixture, `${speed} rpm, throttle ${throttle}`).toBeGreaterThan(0.8);
      expect(mixture, `${speed} rpm, throttle ${throttle}`).toBeLessThan(1.35);
    }
  }
});

test('the big engine is neither too thin at full throttle nor too rich at a part of it', () => {
  for (const speed of [150, 370]) {
    for (const throttle of [0.12, 0.3, 1]) {
      const mixture = held(speed, throttle, true, machines.big).settled();
      expect(mixture, `${speed} rpm, throttle ${throttle}`).toBeGreaterThan(0.85);
      expect(mixture, `${speed} rpm, throttle ${throttle}`).toBeLessThan(1.35);
    }
  }
});

test('a throttle opened at once runs lean without the accelerator pump', () => {
  const [with_, without] = [true, false].map((pump) => {
    const { engine, cycle, settled } = held(1800, 0.15, pump);
    settled();
    engine.adopt({ throttle: 1 });
    // The first charge was half drawn in when it opened.
    cycle();
    return Math.min(...Array.from({ length: 5 }, cycle));
  });
  expect(without).toBeLessThan(1);
  expect(with_!).toBeGreaterThan(without! + 0.1);
});

test('a cold engine needs the choke, warms by running and then idles by its screw', () => {
  const open = bench();
  open.run.order('crank');
  expect(on(open.run, 8)).toMatchObject({ state: 'off', ended: 'no start' });

  const { run, set } = bench({ choke: 0.75 });
  run.order('crank');
  expect(on(run, 6).state).toBe('running');
  set(0.2, { choke: 0.3 });
  on(run, 20);
  set(0.2, { choke: 0 });
  on(run, 20);
  set(0);
  const idle = on(run, 10);
  expect(idle.carburettor!.warmth).toBe(1);
  expect(idle.state).toBe('running');
  expect(idle.rpm).toBeGreaterThan(800);
  expect(idle.rpm).toBeLessThan(1200);
  set(0, { screw: 0.06 });
  expect(on(run, 8).rpm).toBeGreaterThan(idle.rpm + 150);
  // Shut on a warm engine, the choke floods it.
  set(0, { screw: 0.035, choke: 1 });
  expect(on(run, 15)).toMatchObject({ state: 'off', ended: 'stalled' });
});

test('with the tap shut the bowl runs dry, and with it open again the engine starts', () => {
  const { run, set } = bench({ choke: 0.75 });
  run.order('crank');
  on(run, 6);
  set(1, { choke: 0.3, tap: false });
  expect(on(run, 20).state).toBe('running');
  expect(on(run, 25).state).toBe('off');
  expect(run.moment.carburettor!.level).toBeLessThan(0.004);
  // Warm by now, it would flood with the choke shut.
  set(0, { choke: 0, tap: true });
  expect(on(run, 10).carburettor!.level).toBeGreaterThan(0.03);
  run.order('crank');
  expect(on(run, 6).state).toBe('running');
});

test('a standing engine pumped full of petrol still starts with the throttle open', () => {
  const { run, set } = bench();
  for (let stroke = 0; stroke < 40; stroke++) {
    set(0);
    on(run, 0.1);
    set(1);
    on(run, 0.1);
  }
  expect(run.moment.mixture).toBeLessThan(4);
  run.order('crank');
  expect(on(run, 6).state).toBe('running');
});

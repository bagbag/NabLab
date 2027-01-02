import { expect, test } from 'vite-plus/test';

import { valveLift } from '../model/engine-gas';
import { machines } from '../model/engine-machine';
import { createPetrolEngine, gapOf } from '../model/petrol-engine';
import { createPetrolRun, petrolChannels, petrolSettings, type PetrolSettings } from '../model/petrol-run';
import { camshafts, compressionMost, createValveTrain, fitted, valveRoom } from '../model/valve-train';

const { PI } = Math,
  by = PI / 360,
  names = ['intake', 'exhaust'] as const;
/** The valves alone, without gas, for some cycles; `each` sees them after every step. */
function turns(
  machine: ReturnType<typeof fitted>,
  rpm: number,
  each: (train: ReturnType<typeof createValveTrain>, angle: number) => void,
  compression = 9.5,
) {
  const train = createValveTrain(machine, () => gapOf(compression, machine), -PI);
  let angle = -PI;
  for (let k = 0; k < 2 * 1440; k++) {
    angle += by;
    train.step(angle, by, by / ((rpm * PI) / 30), { intake: 0, exhaust: 0 });
    each(train, angle);
    angle -= angle >= 3 * PI ? 4 * PI : 0;
  }
  return train;
}
/** rpm at which a cam of the shape of a sine squared throws its valve off at the nose: where the spring's whole force is
 * what the falling valve takes. */
function floatsAt(machine: ReturnType<typeof fitted>, name: 'intake' | 'exhaust') {
  const { lift, opens, shuts } = machine[name],
    { mass, spring } = machine.train;
  return (
    (30 / PI) *
    Math.sqrt(((spring.shut + spring.more * lift) * (shuts - opens) ** 2) / (2 * PI ** 2 * lift * mass[name]))
  );
}
function runs(
  settings: Partial<PetrolSettings>,
  seconds: number,
  each?: (run: ReturnType<typeof createPetrolRun>) => unknown,
) {
  const run = createPetrolRun({ ...petrolSettings, load: 0, ...settings });
  run.order('crank');
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
    if (each?.(run)) {
      break;
    }
  }
  return run;
}

test('a valve rides its cam until its spring can no longer hold it there, at the speed that force and mass give', () => {
  for (const cam of camshafts) {
    for (const weak of [false, true]) {
      const machine = fitted('small', cam, weak);
      for (const name of names) {
        const first = floatsAt(machine, name),
          most = (rpm: number) => {
            let off = 0;
            turns(machine, rpm, (train, angle) => {
              off = Math.max(off, Math.abs(train[name].lift - valveLift(machine[name], angle)));
            });
            return off;
          };
        expect(most(0.99 * first)).toBe(0);
        expect(most(1.1 * first)).toBeGreaterThan(1e-4);
      }
    }
  }
});

test('on their cams all valves keep off the piston, and a flying one is bent just where the crown meets it', () => {
  for (const cam of camshafts) {
    const machine = fitted('small', cam),
      compression = Math.min(13, compressionMost(machine));
    for (const name of names) {
      const room = valveRoom(machine, name);
      for (let angle = -PI; angle < 3 * PI; angle += by) {
        expect(room(angle, gapOf(compression, machine)) - valveLift(machine[name], angle)).toBeGreaterThan(
          9e-4,
        );
      }
    }
  }
  const machine = fitted('small', 'mild', true),
    gap = gapOf(13, machine),
    room = valveRoom(machine, 'exhaust');
  let nearest = Infinity,
    bent = false;
  turns(
    machine,
    7600,
    ({ exhaust }, angle) => {
      const left = room(angle, gap) - exhaust.lift;
      expect(left).toBeGreaterThan(-1e-9);
      if (!bent) {
        nearest = Math.min(nearest, left);
        bent = exhaust.bent > 0;
        expect(bent).toBe(left < 1e-9);
      }
    },
    13,
  );
  expect(bent).toBe(true);
});

test('weak springs and no rev limiter: it runs into the float, a valve meets the piston, leaks, and is mended', () => {
  const build = {
      weakSprings: true,
      compression: 13,
      octane: 102,
      boost: 'belt',
      boostLimit: 0.7,
      flywheel: 0.05,
      throttle: 1,
    } as const,
    bentOf = (run: ReturnType<typeof createPetrolRun>) =>
      Math.max(run.moment.valves!.bent.intake, run.moment.valves!.bent.exhaust);
  const held = runs(build, 4);
  expect(held.moment.valves!.floats).toBe(true);
  expect(bentOf(held)).toBe(0);

  let peak = 0;
  const free = runs({ ...build, unlimited: true }, 8, (run) => {
    peak = Math.max(peak, run.moment.reading.peak);
    return bentOf(run) > 0;
  });
  expect(free.moment.rpm).toBeGreaterThan(machines.small.speeds.limit.petrol);
  for (let k = 0; k < 60; k++) {
    free.advance(1 / 30);
  }
  // Each blow bends it further.
  expect(bentOf(free)).toBeGreaterThan(1e-3);
  expect(free.moment.reading.peak).toBeLessThan(0.2 * peak);
  free.order('repair');
  free.advance(1 / 30);
  expect(bentOf(free)).toBe(0);
});

test('past a bent valve gas goes in and out while it burns, and none is made or lost', () => {
  const engine = createPetrolEngine({ throttle: 1, speed: 2000 }),
    seconds = by / ((2000 * PI) / 30);
  for (let k = 0; k < 2880; k++) {
    engine.step(by);
  }
  engine.valves.exhaust.bent = 2e-4;
  let went = 0;
  const first = engine.gas.mass;
  for (let k = 0; k < 2880; k++) {
    engine.step(by);
    went += (engine.flows.intake - engine.flows.exhaust) * seconds;
    if (engine.flame.lit) {
      expect(engine.flame.burnt).toBeLessThanOrEqual(engine.gas.mass * (1 + 1e-9));
      expect(engine.gas.pressure).toBeGreaterThan(0);
    }
  }
  expect(first + went).toBeCloseTo(engine.gas.mass, 9);
});

test('a longer camshaft fills better at high speed and worse at low, and with its overlap the idle stumbles', () => {
  const at = (camshaft: PetrolSettings['camshaft'], speed: number) => {
      const settings = { camshaft, hold: true, speed, throttle: 1, octane: 98 },
        run = runs(settings, speed / 1000);
      return run.moment.reading.torque;
    },
    /** The spread of the work of idle's cycles, by their mean. */
    spread = (camshaft: PetrolSettings['camshaft']) => {
      const works: number[] = [],
        wide = petrolChannels.length;
      runs({ camshaft }, 30, (run) => {
        const cycle = run.take();
        if (cycle && run.moment.time > 15) {
          let work = 0;
          for (let i = wide; i < cycle.samples.length; i += wide) {
            work += cycle.samples[i]! * (cycle.samples[i + 1]! - cycle.samples[i + 1 - wide]!);
          }
          works.push(work);
        }
      });
      const mean = works.reduce((sum, one) => sum + one, 0) / works.length;
      return Math.sqrt(works.reduce((sum, one) => sum + (one - mean) ** 2, 0) / works.length) / mean;
    };
  expect(at('race', 1500)).toBeLessThan(0.75 * at('mild', 1500));
  expect(at('race', 6000)).toBeGreaterThan(1.25 * at('mild', 6000));
  expect(spread('mild')).toBeLessThan(0.05);
  expect(spread('race')).toBeGreaterThan(0.1);
});

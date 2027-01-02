import { expect, test } from 'vite-plus/test';

import { machines } from '../model/engine-machine';
import { createDirectInjection } from '../model/injection';
import { createPetrolEngine } from '../model/petrol-engine';
import {
  injectorChannels,
  createPetrolRun,
  petrolSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';

const direct = { start: 280, pressure: 150 };

function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run.moment;
}
/** A cold engine started with the brake holding it at full throttle. */
function held(settings: Partial<PetrolSettings>, seconds: number) {
  const all = { ...petrolSettings, hold: true, speed: 3000, throttle: 1, ...settings },
    run = createPetrolRun(all);
  run.order('crank');
  on(run, seconds);
  return { run, set: (next: Partial<PetrolSettings>) => run.set({ ...all, ...next }) };
}

/** An engine on its own at this speed, after its injector has learnt its air over a dozen cycles. */
function cycled(speed: number, spray?: { start: number; warmth: number }) {
  const injector =
      spray && createDirectInjection(machines.small, () => ({ ...spray, pressure: 150, asked: 1 })),
    engine = createPetrolEngine({ speed, spark: 18 }, {}, undefined, machines.small, injector),
    result = Array.from({ length: 12 }, () => engine.run(undefined, Math.PI / 360)).at(-1)!;
  return { ...result, air: engine.meter.air };
}

test('petrol that evaporates in the cylinder lets more air in than petrol in the pipe’s air', () => {
  // Without an injector the petrol is all vapour in the air, as a warm port injector gives it.
  const port = cycled(3000),
    inside = cycled(3000, { start: 280, warmth: 1 });
  // Measured: 9 % (SAE 2002-01-0839). Here some evaporates after the intake has shut, and some on the piston's heat.
  expect(inside.air / port.air).toBeGreaterThan(1.04);
  expect(inside.air / port.air).toBeLessThan(1.1);
  expect(inside.torque).toBeGreaterThan(1.03 * port.torque);
  expect(inside.unburnt).toBeLessThan(0.06);
});

test('injected too late it has not mixed by the spark, too early it wets a cold piston', () => {
  const unburnt = (start: number, warmth: number) => cycled(1500, { start, warmth }).unburnt;
  expect(unburnt(150, 1)).toBeGreaterThan(unburnt(280, 1) + 0.05);
  expect(unburnt(340, 0)).toBeGreaterThan(unburnt(280, 0) + 0.02);
  // What stays on cold metal does not burn.
  expect(unburnt(280, 0)).toBeGreaterThan(unburnt(280, 1) + 0.1);
});

test('a cold engine lets much less petrol out unburnt with the direct injector than with the port’s', () => {
  const port = held({}, 4).run.moment.reading,
    inside = held({ direct }, 4).run.moment.reading;
  expect(port.unburnt).toBeGreaterThan(0.4);
  expect(inside.unburnt).toBeLessThan(0.6 * port.unburnt);
});

test('a throttle opened at once runs the port injector lean for longer than the direct one', () => {
  const lean = (settings: Partial<PetrolSettings>) => {
    const { run, set } = held({ speed: 1800, throttle: 0.15, ...settings }, 6);
    run.take();
    set({ speed: 1800, throttle: 1, ...settings });
    const mixtures: number[] = [];
    while (mixtures.length < 6) {
      run.advance(1 / 300);
      const cycle = run.take();
      if (cycle) {
        mixtures.push(cycle.hands.mixture);
      }
    }
    return mixtures;
  };
  const port = lean({}),
    inside = lean({ direct });
  // The third and fourth charge: the wall still holds back, the injector in the head has caught up.
  for (const k of [2, 3]) {
    expect(port[k]!).toBeLessThan(1.02);
    expect(inside[k]!).toBeGreaterThan(port[k]!);
  }
});

test('at the rev limiter an injector stops its petrol and the spark goes on', () => {
  const free = { ...petrolSettings, direct, load: 0 },
    run = createPetrolRun({ ...free, throttle: 0.4 });
  run.order('crank');
  on(run, 4);
  run.set({ ...free, throttle: 1 });
  run.take();
  let dry = 0,
    sparked = 0;
  on(run, 3);
  run.take();
  for (let k = 0; k < 300; k++) {
    run.advance(1 / 300);
    const cycle = run.take();
    if (
      cycle?.injector &&
      cycle.injector.every((value, n) => n % injectorChannels.length !== 0 || value === 0)
    ) {
      dry++;
      sparked += +(cycle.spark !== undefined || run.moment.limited);
    }
  }
  expect(run.moment.rpm).toBeLessThan(machines.small.speeds.limit.petrol + 300);
  expect(dry).toBeGreaterThan(3);
  expect(sparked).toBeGreaterThan(0);
});

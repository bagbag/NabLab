import { expect, test } from 'vite-plus/test';

import { boosting, createBoost } from '../model/engine-boost';
import { machines, turboStart, wankel, type TurboBuilt } from '../model/engine-machine';
import { scrollOf } from '../model/exhaust-line';
import { createGasLine, gasLine } from '../model/gas-line';
import type { GasPipe } from '../model/gas-pipe';
import { createPetrolRun, petrolSettings, type PetrolRun, type PetrolSettings } from '../model/petrol-run';
import { petrolSettingsOf, turboKinds } from '../model/petrol-scene';

const { pipes, boost: sizes } = machines.small,
  built = (own: Partial<TurboBuilt>): TurboBuilt => ({ ...turboStart, ...own }),
  lineOf = (own: Partial<TurboBuilt>) => {
    const line = createGasLine(pipes, undefined, undefined, { kind: 'turbo', sizes, swept: 5e-4 });
    line.reshape(line.shape, built(own));
    return line;
  };

function on(run: PetrolRun, seconds: number) {
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
  }
  return run.moment;
}
/** The small turbo engine, or another, held at its speed and after 2 s given the whole lever for so many s. */
function pulls(own: Partial<PetrolSettings>, turbo: Partial<TurboBuilt>, seconds: number) {
  const settings: PetrolSettings = { ...petrolSettings, load: 0, hold: true, speed: 3000, boost: 'turbo', ...own, turbo: built(turbo) }, // prettier-ignore
    run = createPetrolRun(settings);
  run.order('crank');
  on(run, 2);
  run.set({ ...settings, throttle: 1 });
  on(run, seconds);
  return { run, settings };
}

test.each([
  ['into the air', { liftOff: 'air' }],
  ['back to the compressor', { liftOff: 'back' }],
  ['back into a closed airbox', { liftOff: 'back', airbox: true }],
] as const)(
  'as the lift-off valve lets the boost out %s, no gas is made or lost, and nothing flutters',
  (_, own) => {
    const line = lineOf(own),
      { boost, before, behind, flows } = line,
      rooms = {
        // The cylinder draws the pipe behind the throttle empty, as an engine that runs down.
        side: () => ({ pressure: 2e4, heat: 320, gas: 287, gamma: 1.4, share: 0 }),
        moves: () => undefined,
      },
      kilos = () => before.holds() + behind.holds() + boost!.holds(),
      step = 1e-4;
    let came = 0,
      let_ = 0,
      turns = 0,
      was = 0;
    const run = (seconds: number, throttle: number) => {
      for (let k = 0; k < seconds / step; k++) {
        line.step(step, { throttle, intake: 2e-4, exhaust: 0 }, rooms);
        came += step * (flows.mouth - flows.intake - (own.liftOff === 'air' ? flows.vent : 0));
        let_ += step * flows.vent;
        turns += Number(boost!.state.flow < 0 && was >= 0);
        was = boost!.state.flow;
      }
    };
    boost!.set.limit = 1e5;
    boost!.state.speed = 24000;
    const first = kilos();
    run(0.1, pipes.throttle);
    expect(let_).toBe(0);
    const full = boost!.holds();
    run(0.4, gasLine.shut * pipes.throttle);
    // Without a valve it turns back more than three times (engine-boost.test.ts).
    expect(turns).toBeLessThanOrEqual(1);
    expect(let_).toBeGreaterThan(0.2 * full);
    expect(Math.abs(kilos() - first - came)).toBeLessThan(1e-6 * first);
  },
);

test('an open lift-off valve empties the tank as fast as its hole lets gas through, and the rest cools as it swells', () => {
  const [gas, gamma] = [287, 1.4],
    boost = createBoost('turbo', sizes, 5e-4, { gas, gamma }, { pressure: 1.013e5, heat: 300 }, 300),
    inlet = { pressure: 1.013e5, heat: 300, gas, gamma, area: 1e-3, speed: 0, share: 0 },
    beyond = { pressure: 2e4, heat: 300, gas, gamma, share: 0 },
    step = 2e-5;
  boost.build(built({ liftOff: 'air' }));
  const begins = boost.save();
  boost.load({ ...begins, mass: 2 * begins.mass, energy: 2 * begins.energy, behind: 2e4, lifts: 1 });
  let [mass, heat] = [2 * begins.mass, 300];
  for (let k = 0; k < 0.08 / step; k++) {
    boost.draws(step, inlet);
    // (What the wheel moves is kept out of the tank here.)
    boost.fills(step, 0, 0, 0, 0, beyond);
    // By the textbook's nozzle, at the speed of sound or below.
    const pressure = (mass * gas * heat) / boost.volume,
      ratio = Math.max(1.013e5 / pressure, 0.5283),
      flow = ((Math.PI / 4) * sizes.fittings.valve ** 2 * boost.state.lifts * pressure * Math.sqrt((2 * gamma) / (gamma - 1) / gas / heat)) * Math.sqrt(ratio ** (2 / gamma) - ratio ** ((gamma + 1) / gamma)); // prettier-ignore
    heat *= (1 - (step * flow) / mass) ** (gamma - 1);
    mass -= step * flow;
  }
  const now = boost.side();
  expect(mass).toBeLessThan(0.75 * 2 * begins.mass);
  expect(Math.abs(boost.holds() / mass - 1)).toBeLessThan(0.03);
  expect(Math.abs(now.heat / 300 / (boost.holds() / (2 * begins.mass)) ** (gamma - 1) - 1)).toBeLessThan(
    0.005,
  );
});

test('a wastegate with its own pipe sends its gas out there, and none is made or lost between header and air', () => {
  const line = lineOf({ gatePipe: true }),
    { boost, flows } = line,
    [pipe, scroll] = [line.gated!, line.scroll!],
    rooms = {
      side: () => ({ pressure: 2.5e5, heat: 1100, gas: 289, gamma: 1.33, share: 1 }),
      moves: () => undefined,
    },
    kilos = () => line.after.holds() + line.tail.holds() + pipe.holds() + scroll.held.mass,
    step = 1e-4;
  // The tank far over the limit: the gate opens.
  boost!.set.limit = 1e4;
  boost!.load({ ...boost!.save(), energy: 1.6 * boost!.save().energy, speed: 12000, opens: 1, limit: 1e4 });
  let came = 0,
    aside = 0;
  const first = kilos();
  for (let k = 0; k < 0.06 / step; k++) {
    line.step(step, { throttle: 0, intake: 0, exhaust: 2e-4 }, rooms);
    came += step * (flows.exhaust - flows.tail - flows.gate);
    aside += step * flows.gate;
  }
  expect(aside).toBeGreaterThan(5e-4);
  expect(Math.abs(kilos() - first - came)).toBeLessThan(1e-6 * first);
  // The scroll makes no heat, and nearly all its gas has burnt.
  expect(scroll.side().heat).toBeLessThan(1100);
  expect(scroll.side().heat).toBeGreaterThan(900);
  expect(scroll.side().share).toBeGreaterThan(0.9);
});

test('what stands in a turbo’s pipes comes back as it was saved', () => {
  const own = { wheels: 1.3, nozzle: 0.8, liftOff: 'back', airbox: true, gatePipe: true } as const,
    rooms = { side: () => ({ pressure: 1.2e5, heat: 900, gas: 289, gamma: 1.33, share: 1 }), moves: () => undefined }, // prettier-ignore
    line = lineOf(own),
    other = lineOf({}),
    goes = (one: typeof line) => {
      for (let k = 0; k < 50; k++) {
        one.step(1e-4, { throttle: 1e-4, intake: 1e-4, exhaust: 1e-4 }, rooms);
      }
      return one.save();
    };
  line.boost!.state.speed = 9000;
  goes(line);
  other.load(line.save());
  const [was, now] = [goes(line).boost!, goes(other).boost!];
  expect(now.built).toEqual(own);
  expect(now.gate!.length).toBe(was.gate!.length);
  for (const key of ['mass', 'energy', 'speed', 'flow'] as const) {
    expect(Math.abs(now[key] / was[key] - 1)).toBeLessThan(1e-4);
  }
  expect(Math.abs(now.scroll![0]! / was.scroll![0]! - 1)).toBeLessThan(5e-4);
});

test('small wheels answer sooner and large ones later, and each says why it holds less than asked', () => {
  const [quick, huge] = (['quick', 'huge'] as const).map((name) => {
      const { turbo_wheels: wheels, turbo_housing: nozzle } = turboKinds[name];
      return pulls({ speed: 4000 }, { wheels, nozzle }, 6).run.moment.boost!;
    }),
    /** With a tight housing and 3000 rpm of gas. */
    surges = pulls({}, { wheels: 1.6, nozzle: 0.6 }, 6).run.moment.boost!,
    chokes = pulls({ speed: 5000, boostLimit: 1 }, { wheels: 0.7 }, 4).run.moment.boost!;
  expect(quick!.lag).toBeLessThan(0.7 * huge!.lag!);
  expect(huge!.rpm).toBeLessThan(0.6 * quick!.rpm);
  expect(surges.short).toBe('surge');
  expect(chokes.short).toBe('small');
});

test('the desk builds what it says: the engine’s own turbo first, no lift-off valve for the diesel', () => {
  const params = { machine: 0, feed: 0, boost: 1, brake: 0, task: 0, turbo_wheels: 1, turbo_housing: 1, lift_off: 1, airbox: 0, gate_pipe: 0 }; // prettier-ignore
  expect(petrolSettingsOf({ ...params, lift_off: 0 }).turbo).toEqual(turboStart);
  expect(petrolSettingsOf(params).turbo.liftOff).toBe('air');
  expect(petrolSettingsOf({ ...params, feed: 3, fuel: 0 }).turbo.liftOff).toBe('none');
  // Without a turbo none of it counts.
  expect(petrolSettingsOf({ ...params, boost: 2 }).turbo).toEqual(turboStart);
});

test('heard: the valve hisses only as the throttle shuts, and the Wankel’s flutters no more with it', () => {
  const own = { rotary: true as const, flywheel: wankel.flywheel, boostLimit: 0.4, speed: 4000 },
    { run, settings } = pulls(own, { liftOff: 'air' }, 3),
    most = (of: 'vent' | 'venting') => run.heard()![of].reduce((top, v) => Math.max(top, v), 0);
  on(run, 0.3);
  expect(most('venting')).toBe(0);
  run.set(settings);
  on(run, 0.3);
  const heard = run.heard()!;
  // N of its jet: kg/s by the speed of sound.
  expect(heard.venting.reduce((top, v) => Math.max(top, v), 0)).toBeGreaterThan(5);
  expect(heard.vent.reduce((top, v) => Math.max(top, v), 0)).toBeGreaterThan(0.02);
  expect(heard.boost!.flow.every((flow) => flow > -1e-4)).toBe(true);
});

const cpOf = ({ gas, gamma }: { gas: number; gamma: number }) => (gamma * gas) / (gamma - 1);
/** W that the walls of a pipe take from its gas, as `model/gas-pipe.ts` says it: by its friction, after Reynolds. */
function walled(pipe: GasPipe, slice: number, gas: number, gamma: number, wall: number) {
  const [density, momentum, energy] = pipe.parts as [Float64Array, Float64Array, Float64Array];
  return pipe.areas.reduce((sum, area, i) => {
    const speed = momentum[i]! / density[i]!,
      heat = ((gamma - 1) * (energy[i]! / density[i]! - 0.5 * speed * speed)) / gas,
      brakes = (0.5 * 0.03 * Math.abs(speed)) / Math.sqrt((4 * area) / Math.PI);
    return sum + area * slice * brakes * density[i]! * cpOf({ gas, gamma }) * (heat - wall);
  }, 0);
}

test.each([
  ['none', { liftOff: 'none' }],
  ['into the air', { liftOff: 'air' }],
  ['back to the compressor', { liftOff: 'back' }],
  ['back into a closed airbox', { liftOff: 'back', airbox: true }],
] as const)(
  'a lift with a valve that leads %s makes and loses no energy in wheel, tank and throttle',
  (_, own) => {
    const gas = { gas: 287, gamma: 1.4 },
      cp = cpOf(gas),
      line = createGasLine(pipes, undefined, gas, { kind: 'turbo', sizes, swept: 5e-4 });
    line.reshape(line.shape, built(own));
    const { boost, before, behind, flows, air } = line,
      rooms = { side: () => ({ pressure: 2e4, heat: 320, ...gas, share: 0 }), moves: () => undefined },
      joules = () => behind.stores() + boost!.save().energy + 0.5 * sizes.inertia * boost!.state.speed ** 2,
      step = 2e-5,
      // What the cooler takes would have to be worked out by the code under test: it is off here.
      cooler = boosting as { cools: number },
      { cools } = cooler;
    cooler.cools = 0;
    try {
      boost!.set.limit = 1e5;
      boost!.state.speed = 24000;
      const first = joules();
      let came = 0;
      for (let k = 0; k < 0.5 / step; k++) {
        const { speed } = boost!.state,
          tank = boost!.side(),
          walls = walled(behind, pipes.slice.intake, gas.gas, gas.gamma, air.heat);
        line.step(step, { throttle: (k * step < 0.1 ? 1 : gasLine.shut) * pipes.throttle, intake: 2e-4, exhaust: 0 }, rooms); // prettier-ignore
        came += step * (before.flows.power - (own.liftOff === 'air' ? flows.vent * cp * tank.heat : 0) - behind.flows.power - walls - speed * (sizes.bearings.rest + sizes.bearings.by * speed)); // prettier-ignore
      }
      expect(Math.abs(joules() - first - came)).toBeLessThan(2e-4 * first);
    } finally {
      cooler.cools = cools;
    }
  },
);

test('scroll, turbine and a wastegate’s own pipe pass on all the energy that the header brings', () => {
  const line = lineOf({ gatePipe: true }),
    { boost, after, tail } = line,
    [pipe, scroll] = [line.gated!, line.scroll!],
    { burnt, walls } = gasLine,
    rooms = { side: () => ({ pressure: 2.5e5, heat: 1100, ...burnt, share: 1 }), moves: () => undefined },
    joules = () => tail.stores() + pipe.stores() + scroll.held.energy,
    step = 2e-5;
  // (The tank empties itself through the shut engine's wheel; only the shaft's gain is asked of it.)
  boost!.set.limit = 1e4;
  boost!.load({ ...boost!.save(), energy: 1.6 * boost!.save().energy, speed: 12000, opens: 1, limit: 1e4 });
  let came = 0,
    through = 0,
    turned = 0;
  const first = joules(),
    { drives } = boost!;
  // What the turbine says that it takes, as it is asked.
  boost!.drives = (seconds, ...rest) => {
    const was = drives(seconds, ...rest);
    turned += seconds * was.power;
    return was;
  };
  for (let k = 0; k < 0.06 / step; k++) {
    const lost = walled(tail, pipes.slice.exhaust, burnt.gas, burnt.gamma, walls) + walled(pipe, 2 * pipes.slice.exhaust, burnt.gas, burnt.gamma, walls); // prettier-ignore
    line.step(step, { throttle: 0, intake: 0, exhaust: 2e-4 }, rooms);
    came += step * (after.flows.power - lost - tail.flows.power - pipe.flows.power);
    through += step * after.flows.power;
  }
  expect(turned).toBeGreaterThan(5);
  expect(Math.abs(joules() - first - came + turned)).toBeLessThan(0.01 * through);
});

test('the scroll has the volume that is drawn: it grows with wheels, housing and pipe, and keeps its gas as it does', () => {
  const [line, large] = [lineOf({}), lineOf({ wheels: 1.5, nozzle: 1.2 })],
    wheel = sizes.turbine.wheel / 2,
    pipe = pipes.exhaust.bore / 2,
    { ring, narrow } = scrollOf(wheel, pipe, 1);
  // Summed up round the shaft, section by section: both halves from the wide one to the narrow one.
  let room = 0;
  for (let k = 0; k < 1000; k++) {
    const r = pipe + ((k + 0.5) / 1000) * (narrow - pipe);
    room += 2 * Math.PI * r * r * (ring + r) * (Math.PI / 1000);
  }
  expect(Math.abs(line.scroll!.volume / room - 1)).toBeLessThan(1e-4);
  expect(large.scroll!.volume).toBeGreaterThan(1.2 * line.scroll!.volume);
  const { pressure, heat } = line.scroll!.side();
  line.reshape({ ...line.shape, width: 1.5 }, built({}));
  expect(line.scroll!.volume).toBeGreaterThan(1.5 * room);
  expect(line.scroll!.side().pressure).toBeCloseTo(pressure, 3);
  expect(line.scroll!.side().heat).toBeCloseTo(heat, 6);
});

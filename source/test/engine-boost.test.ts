import { expect, test } from 'vite-plus/test';

import { compressorAt } from '../model/engine-boost';
import { machines, wankel } from '../model/engine-machine';
import { createGasLine, gasLine } from '../model/gas-line';
import {
  createPetrolRun,
  petrolChannels,
  petrolSettings,
  type PetrolRun,
  type PetrolSettings,
} from '../model/petrol-run';
import { engineChosen, petrolSettingsOf, wankelChosen } from '../model/petrol-scene';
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

test('at full throttle the small turbo engine turns its extra air into torque, and its turbine stays whole', () => {
  const held = (own: Partial<PetrolSettings>) => on(pulls(own, 1).run, 9),
    none = held({}),
    begins = held({ boost: 'turbo', boostLimit: 0.8 }),
    most = held({ boost: 'turbo', boostLimit: 1.2 });
  // Cooled only to the air that the engine has warmed, its charge knocked so soon that it gained 1.18.
  expect(begins.reading.torque).toBeGreaterThan(1.24 * none.reading.torque);
  expect(begins.boost!.bar).toBeGreaterThan(0.7);
  // At the full limit the late fire would leave 1120 °C before the turbine: the controller takes boost back.
  expect(most.boost!.short).toBe('heat');
  expect(most.reading.exhaustHeat - 273).toBeLessThan(1075);
  expect(most.reading.torque).toBeGreaterThan(0.95 * begins.reading.torque);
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

/** How often what the run tells of the compressor's flow turns from forwards to backwards in so many s. */
function turnsBack(run: PetrolRun, seconds: number) {
  let back = 0,
    was = 0;
  run.heard();
  for (let k = 0; k < 30 * seconds; k++) {
    run.advance(1 / 30);
    for (const flow of run.heard()!.boost!.flow) {
      back += Number(flow < 0 && was >= 0);
      was = flow;
    }
  }
  return back;
}

test.each([
  ['small', { speed: 3000 }],
  ['Wankel', { rotary: true as const, flywheel: wankel.flywheel, boostLimit: 0.4, speed: 4000 }],
])(
  'the %s’s compressor flutters after the throttle shuts on boost, and not at steady full throttle',
  (_, own) => {
    const { run, settings } = pulls({ boost: 'turbo', ...own }, 1);
    on(run, 2);
    expect(turnsBack(run, 1)).toBe(0);
    run.set(settings);
    // Slower than tank and passage would ring by themselves (34 and 25 Hz), as it takes time to empty and fill the tank.
    const back = turnsBack(run, 1);
    expect(back).toBeGreaterThan(5);
    expect(back).toBeLessThan(30);
  },
);

test('the compressor follows Garrett’s map of the GT0632SZ, and its curve tops where that map’s surge line is', () => {
  const wheel = { inducer: 0.02263, hub: 0.0078, exducer: 0.032, tip: 0.00195 },
    at = (rpm: number, pounds: number) =>
      compressorAt(wheel, (rpm * Math.PI) / 30, (pounds * 0.4536) / 60, 1.18, 298, 1005, 1.4).ratio;
  // rpm, then lb/min and the ratio, read from the map: on the surge line, in the middle and far right.
  for (const [rpm, ...points] of [
    [140e3, [1.1, 1.327], [1.7, 1.31], [2.93, 1.235]],
    [180e3, [1.5, 1.557], [2.45, 1.532], [4.28, 1.363]],
    [220e3, [1.92, 1.85], [3.75, 1.822], [5.6, 1.55]],
  ] as const) {
    for (const [pounds, ratio] of points) {
      expect(Math.abs(at(rpm, pounds) / ratio - 1)).toBeLessThan(0.04);
    }
    const surge = points[0][0];
    expect(at(rpm, 1.1 * surge)).toBeGreaterThan(at(rpm, 0.6 * surge));
    expect(at(rpm, 1.1 * surge)).toBeGreaterThan(at(rpm, 1.8 * surge));
  }
});

test('while the compressor flutters, gas is neither made nor lost between mouth and engine', () => {
  const { pipes, boost: sizes } = machines.small,
    line = createGasLine(pipes, undefined, undefined, { kind: 'turbo', sizes, swept: 5e-4 }),
    { boost, before, behind, flows } = line,
    rooms = {
      side: () => ({ pressure: 9e4, heat: 320, gas: 287, gamma: 1.4, share: 0 }),
      moves: () => undefined,
    },
    kilos = () =>
      [before, behind].reduce(
        (sum, { density, areas }) =>
          sum + areas.reduce((part, area, i) => part + density[i]! * area * pipes.slice.intake, 0),
        boost!.holds(),
      ),
    step = 1e-4;
  let came = 0,
    back = 0,
    was = 0;
  const run = (seconds: number, throttle: number) => {
    for (let k = 0; k < seconds / step; k++) {
      line.step(step, { throttle, intake: 2e-4, exhaust: 0 }, rooms);
      came += step * (flows.mouth - flows.intake);
      back += Number(boost!.state.flow < 0 && was >= 0);
      was = boost!.state.flow;
    }
  };
  boost!.set.limit = 1e5;
  boost!.state.speed = 24000;
  const first = kilos();
  run(0.1, pipes.throttle);
  expect(back).toBe(0);
  // As the app's throttle shuts: it leaks a little.
  run(0.4, gasLine.shut * pipes.throttle);
  expect(back).toBeGreaterThan(3);
  expect(Math.abs(kilos() - first - came)).toBeLessThan(1e-6 * first);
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

test('the Wankel takes its own turbo’s limit along, and no belt; another engine begins with its own', () => {
  const rotor: Record<string, number> = { ...wankelChosen(), brake: 0 },
    boosted = { ...rotor, boost: 1 };
  expect(rotor.boost_limit).toBe(0.4);
  expect(petrolSettingsOf(boosted).boost).toBe('turbo');
  expect(petrolSettingsOf({ ...rotor, boost: 2 }).boost).toBe('none');
  expect(petrolSettingsOf({ ...boosted, boost_limit: 1.2 }).boostLimit).toBe(0.7);
  const back = { ...boosted, boost_limit: 0.55, ...engineChosen(boosted, { machine: 'small' }) };
  expect(petrolSettingsOf(back).boostLimit).toBe(0.8);
});

test('with a turbo the Wankel holds its boost and pulls harder, and eases it where it still knocks', () => {
  const own = { rotary: true as const, flywheel: wankel.flywheel, speed: 5000 },
    held = (more: Partial<PetrolSettings>, seconds: number) => {
      const { run } = pulls({ ...own, ...more }, 1);
      on(run, seconds);
      return run;
    },
    [most, begins] = wankel.boost.limits.petrol.turbo!,
    none = held({}, 1).moment,
    run = held({ boost: 'turbo', boostLimit: begins }, 4),
    turbo = run.moment;
  expect(none.boost).toBeUndefined();
  expect(Math.abs(turbo.boost!.bar - begins)).toBeLessThan(0.06);
  expect(turbo.boost!.gate).toBeGreaterThan(0);
  expect(turbo.reading.torque).toBeGreaterThan(1.2 * none.reading.torque);
  // None of its gas is made or lost: as much goes in through the compressor as passes the throttle and leaves through the
  // turbine. (The line has the petrol as part of the air from the mouth on.)
  const { samples } = run.take()!,
    mean = (name: 'charge' | 'throttle' | 'turbine') => {
      let sum = 0;
      for (let at = petrolChannels.indexOf(name); at < samples.length; at += petrolChannels.length) {
        sum += samples[at]!;
      }
      return sum / (samples.length / petrolChannels.length);
    };
  expect(Math.abs(mean('charge') / mean('throttle') - 1)).toBeLessThan(0.05);
  expect(Math.abs(mean('turbine') / mean('charge') - 1)).toBeLessThan(0.05);
  // More than such petrol stands.
  const eased = held({ boost: 'turbo', boostLimit: most, octane: 85 }, 9).moment.boost!;
  expect(eased.eased).toBeGreaterThan(0.1);
  expect(eased.short).toBe('knock');
});

import { describe, expect, test } from 'vite-plus/test';

import { hotBulb, sizesOf } from '../model/engine-machine';
import { exhaustStart } from '../model/exhaust-line';
import { createHotBulbEngine } from '../model/hot-bulb-engine';
import { createPetrolRun, petrolSettings, type PetrolSettings } from '../model/petrol-run';

/** The engine at a speed and dose with its bulb held at this heat, run until it repeats itself. */
function held(speed: number, fuel: number, bulb: number, cycles = 10) {
  const engine = createHotBulbEngine({ speed, fuel }, bulb);
  const turn = () => {
    engine.bulb.heat = bulb;
    return engine.run();
  };
  for (let k = 0; k < cycles; k++) {
    turn();
  }
  return { engine, turn };
}

function bench(backwards = false) {
  let settings: PetrolSettings = {
    ...petrolSettings,
    flywheel: hotBulb.flywheel,
    load: 0,
    bulb: { lamp: true, backwards },
  };
  const run = createPetrolRun(settings);
  return {
    run,
    set(next: Partial<PetrolSettings>) {
      settings = { ...settings, ...next };
      run.set(settings);
    },
    on(seconds: number) {
      for (let k = 0; k < Math.round(30 * seconds); k++) {
        run.advance(1 / 30);
      }
      return run.moment;
    },
  };
}
/** Lamp on for so long, then the flywheel rocked until it runs. */
function started(lamp = 30, backwards = false) {
  const one = bench(backwards);
  one.on(lamp);
  one.run.order('crank');
  one.on(25);
  return one;
}

describe('the two-stroke with a hot bulb', () => {
  test('gives its rated torque at its rated speed, and the crankcase fills it', () => {
    // 28 kW at 630 rpm on 326 g of gas oil a kWh: 240 mg a stroke.
    const { turn } = held(630, 240, 950),
      result = turn();
    expect(result.torque).toBeGreaterThan(400);
    expect(result.torque).toBeLessThan(450);
    expect(result.consumption).toBeGreaterThan(300);
    expect(result.consumption).toBeLessThan(360);
    // Published hot bulb and crankcase figures: 20 to 25 bar above the air's, a delivery ratio of 0.5 to 0.8.
    expect(result.peak.bar).toBeGreaterThan(20);
    expect(result.peak.bar).toBeLessThan(27);
    expect(result.delivery).toBeGreaterThan(0.5);
    expect(result.delivery).toBeLessThan(0.85);
    // The crankcase squeezes its air by its two volumes.
    expect(result.crankcase.most).toBeCloseTo(1.013 * hotBulb.crankcase.ratio ** 1.38, 0);
  });

  test('scavenges like perfect mixing: the more air comes through, the more of it is lost', () => {
    const { trapping, ratio } = held(630, 300, 950).turn(),
      mixed = (1 - Math.exp(-ratio)) / ratio;
    expect(Math.abs(trapping - mixed)).toBeLessThan(0.05);
  });

  test('loses neither gas nor energy', () => {
    const { engine, turn } = held(630, 250, 900, 30),
      rooms = [engine.gas, engine.bulb.gas, engine.crankcase],
      holds = () => rooms.reduce((sum, { mass }) => sum + mass, 0),
      energy = () => rooms.reduce((sum, room) => sum + room.energy, 0);
    let mass = -holds(),
      stored = -energy(),
      drawn = 0,
      out = 0,
      came = 0,
      given = 0;
    for (let k = 0; k < 5; k++) {
      const r = turn();
      drawn += r.drawn;
      out += r.out;
      given += r.paid;
      came += r.gained + r.came - r.exhausted - r.walls - r.bulb - r.work;
    }
    mass += holds();
    stored += energy();
    expect(Math.abs(drawn + given / 4.25e7 - out - mass) / drawn).toBeLessThan(0.002);
    expect(Math.abs(came - stored) / given).toBeLessThan(0.005);
  });

  test('lights only on a hot bulb, which its fire keeps hot under load and not at idle', () => {
    expect(held(630, 250, 300).turn().released).toBe(0);
    const warmer = (speed: number, fuel: number) => {
      const { engine, turn } = held(speed, fuel, 850);
      turn();
      return engine.bulb.heat - 850;
    };
    expect(warmer(630, 300)).toBeGreaterThan(0);
    expect(warmer(350, 60)).toBeLessThan(0);
  });

  test('an open exhaust flushes it with cold air, and under load its fire still keeps the bulb hot', () => {
    const engine = createHotBulbEngine({ speed: 640, fuel: 200 }, 820);
    engine.line.reshape({ ...exhaustStart, silencer: 'open', tail: 0.4 });
    let least = Infinity;
    for (let k = 0; k < 500; k++) {
      least = Math.min(least, engine.run().torque);
    }
    // With one gas for cylinder and bulb it did not light at all from here.
    expect(least).toBeGreaterThan(200);
    expect(engine.bulb.heat).toBeGreaterThan(800);
    expect(engine.run().delivery).toBeGreaterThan(1);
  });

  test('a cold bulb does not start', () => {
    const one = bench();
    one.set({ bulb: { lamp: false, backwards: false } });
    one.run.order('crank');
    expect(one.on(60)).toMatchObject({ state: 'off', ended: 'no start' });
  });

  test('starts after the blowlamp, the way that is wished, from a bulb that is hot enough and no more', () => {
    for (const backwards of [false, true]) {
      expect(started(24, backwards).run.moment).toMatchObject({ state: 'running', bulb: { backwards } });
    }
  });

  test('turns round when fuel comes back as it all but stands, and not when it still runs fast', () => {
    const thrown = (below: number) => {
      const one = started(24),
        before = one.run.moment.bulb!.backwards;
      one.set({ idleOwn: true, throttle: 0, load: 50, bulb: { lamp: false, backwards: false } });
      while (one.run.moment.rpm > below) {
        one.on(1 / 30);
      }
      one.set({ throttle: 0.7 });
      const after = one.on(5);
      return { state: after.state, turned: after.bulb!.backwards !== before };
    };
    // Surest from about 75 rpm: from nearer a stand only some throws turn it.
    expect(thrown(75)).toEqual({ state: 'running', turned: true });
    expect(thrown(200)).toEqual({ state: 'running', turned: false });
  });

  test('a stroke sweeps 10.3 litres', () => {
    expect(sizesOf(hotBulb).swept * 1000).toBeCloseTo(10.338, 2);
  });
});

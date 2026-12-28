import { expect, test } from 'vite-plus/test';

import { leverOf, pistonAt, turnCrank } from '../model/engine-crank';
import { createEngineGas, wallPressure } from '../model/engine-gas';
import { boilingAt, createSteamCylinder, gearAt, soaks, steamDensity } from '../model/steam-engine';

const air = 1.4;
/** Air at 1 bar whose sound runs a cell a second, before a piston at the right. */
const cylinder = (length: number, beyond = 0) =>
  createEngineGas({
    columns: length + beyond + 1,
    rows: 4,
    gamma: air,
    passage: () => false,
    rooms: [{ from: 0, to: 4, left: 0, right: length }],
    mouths: [],
    density: air,
    pressure: 1,
  });

test('gas squeezed slowly to an eighth and let go keeps p V^1.4, its mass and its energy', () => {
  const gas = cylinder(24),
    before = gas.total(),
    half = 660;
  let work = 0,
    most = 0;
  for (let t = 0; t < 2 * half;) {
    const dt = Math.min(gas.pace(), 2 * half - t + 1e-6),
      was = gas.rooms[0].right;
    t += dt;
    const right = 24 - 10.5 * (1 - Math.cos((Math.PI * t) / half));
    gas.step(dt, [{ left: 0, right }]);
    work += gas.pushes[0].right * (right - was);
    const { energy, volume } = gas.total();
    most = Math.max(most, (0.4 * energy) / volume);
  }
  const { mass, energy } = gas.total();
  expect(most / 8 ** air).toBeCloseTo(1, 2);
  expect(mass / before.mass).toBeCloseTo(1, 5);
  expect((energy + work) / before.energy).toBeCloseTo(1, 4);
});

test.each([0.5, -0.5])('a piston at %f times the speed of sound feels its shock or its fan', (speed) => {
  const gas = cylinder(80, 16);
  let push = 0,
    seconds = 0;
  for (let t = 0; t < 30;) {
    const dt = gas.pace();
    t += dt;
    gas.step(dt, [{ left: 0, right: gas.rooms[0].right - speed * dt }]);
    if (t > 15) {
      push += (gas.pushes[0].right / 4) * dt;
      seconds += dt;
    }
  }
  expect(push / seconds).toBeCloseTo(wallPressure(air, 1, speed, air), 2);
});

test('steam boils and weighs as in the steam tables', () => {
  expect(boilingAt(1.01325)).toBeCloseTo(100, 1);
  expect(boilingAt(6)).toBeCloseTo(158.8, 1);
  expect(1 / steamDensity(4)).toBeCloseTo(0.4625, 2);
});

/** A cylinder, coarse and with slow sound so that a turn takes no time, whose crank goes round once a second for so many turns. */
const turned = (turns: number, walls: boolean, leverAt: (angle: number) => number) => {
  const from = 0.6,
    to = from + 2 * Math.PI * turns,
    engine = createSteamCylinder({ fineness: 1, sound: 60, walls, slips: walls, angle: from }),
    held = engine.holds(),
    { mass } = engine.gas.total();
  let lever = 1;
  for (let n = 1, angle = from; angle < to; n++) {
    const dt = Math.min(engine.gas.pace(), (to - angle) / (2 * Math.PI) + 1e-9);
    angle += 2 * Math.PI * dt;
    lever += Math.max(-2 * dt, Math.min(2 * dt, leverAt(angle) - lever));
    engine.step(dt, angle, lever, { pressure: 4.5, open: 1 });
    if (n % soaks === 0) {
      engine.rest(soaks * dt, 2 * Math.PI);
    }
  }
  return {
    ...engine.sums,
    gained: engine.holds() - held,
    came: (engine.gas.total().mass - mass) * engine.kilogram,
  };
};
test('all heat of the steam is found again: in work, in the exhaust, in the metal and in the engine', () => {
  // Whole turns, as the air outside pushes on the rod.
  const { heatIn, heatOut, heatSlipped, work, valve, metal, gained } = turned(2, true, () => 1);
  expect(work).toBeGreaterThan(5000);
  expect((heatOut + heatSlipped + work + valve + metal + gained) / heatIn).toBeCloseTo(1, 4);
});
test('the lever thrown over in mid-stroke loses no steam and turns the push round', () => {
  const { came, steam, out, work } = turned(2, false, (angle) => (angle > 2 ? -1 : 1));
  expect(came).toBeCloseTo(steam - out, 5);
  expect(work).toBeLessThan(0);
});

test('it takes as much steam for its work as the engine that Dixwell measured', () => {
  // 8 by 24 inches, 60.4 turns a minute, shut off at 0.44 of the stroke: 12.7 hp, and 42.2 pounds of steam for each in an
  // hour (Peabody, table XXV). His valve shut at once, so the lever is moved to where the valve follows his.
  const setup = { fineness: 1, sound: 100, walls: true, slips: true, angle: 0.1 },
    between = (x: number, a: number, b: number, from: number, to: number) =>
      from + (to - from) * Math.max(0, Math.min(1, (x - a) / (b - a))),
    asked = (angle: number) => {
      const turn = angle % (2 * Math.PI),
        t = turn % Math.PI,
        at =
          t < 1.43
            ? between(t, 0, 0.25, 1.5, 3.3)
            : t < 2.75
              ? between(t, 1.43, 1.55, 3.3, 1.3)
              : between(t, 2.75, Math.PI, 1.3, -1.5);
      return turn < Math.PI ? at : -at;
    },
    { valveAt } = createSteamCylinder(setup),
    lever = (angle: number, last: number) => {
      const none = valveAt(angle, 0),
        reach = valveAt(angle, 1) - none;
      return Math.abs(reach) > 0.02 ? (asked(angle) - none) / reach : last;
    },
    speed = 2 * Math.PI * 1.0067;
  let angle = setup.angle,
    at = lever(angle, 1);
  const { gas, metal, sums, step, rest } = createSteamCylinder(setup, undefined, at),
    turn = (until: number) => {
      const { steam, work } = sums;
      for (let n = 1; angle < until; n++) {
        const dt = gas.pace();
        angle += speed * dt;
        at = lever(angle, at);
        step(dt, angle, at, { pressure: 4.48, open: 3.3 });
        if (n % soaks === 0) {
          rest(soaks * dt, speed);
        }
      }
      return { steam: (sums.steam - steam) / 0.4536, work: (sums.work - work) / 2.6845e6 };
    };
  // About as warm as the metal gets in the end; the first turn fills the engine.
  metal.fill(128);
  turn(2 * Math.PI + 0.1);
  const { steam, work } = turn(4 * Math.PI + 0.1);
  expect(steam / work / 42.2).toBeCloseTo(1, 1);
  expect((work * 3600 * 1.0067) / 12.7).toBeGreaterThan(0.88);
});

test('the piston lends the wheel its speed and gives it back', () => {
  const crank = {
      angle: 0.3,
      speed: 20,
      radius: 0.3,
      rod: 1.2,
      inertia: 5,
      slides: 40,
      rings: 0,
      bearings: 0,
      sticks: 1,
    },
    moves = () => (crank.inertia + crank.slides * leverOf(crank, crank.angle) ** 2) * crank.speed ** 2,
    before = moves();
  let slowest = Infinity;
  for (let k = 0; k < 20000; k++) {
    crank.angle += crank.speed * 5e-5;
    turnCrank(crank, [0], 0, 5e-5);
    slowest = Math.min(slowest, crank.speed);
  }
  expect(slowest).toBeLessThan(17);
  expect(moves() / before).toBeCloseTo(1, 2);
});

test('the lever sets how early the valve shuts, and never when it opens', () => {
  const rod = { radius: 12, rod: 48 },
    at = (angle: number, lever: number) => gearAt(angle, lever, rod.rod).valve,
    /** The part of the stroke to the right after which the valve is back at its lap, 4/3. */
    shuts = (lever: number) => {
      let angle = 0.1;
      while (at(angle, lever) > 4 / 3) {
        angle += 0.01;
      }
      return pistonAt(rod, angle) / 24;
    };
  for (const lever of [-1, -0.3, 0.5, 1]) {
    expect(at(0, lever)).toBeCloseTo(1.5, 5);
    expect(at(Math.PI, lever)).toBeCloseTo(-1.5, 5);
  }
  expect(shuts(1)).toBeGreaterThan(0.8);
  expect(shuts(0.25)).toBeLessThan(0.3);
});

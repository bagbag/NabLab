import { expect, test } from 'vite-plus/test';

import { createPiston, pistonStep, readPiston, stepPiston, type Piston } from '../model/piston';
import { glassTemperature, pistonAsked, pistonSceneParts } from '../model/piston-scene';
import { followPiston, startPiston } from '../runtime/grid-solvers/piston';

type Surroundings = Parameters<typeof stepPiston>[2];

/** Runs for `time` τ and returns the means over its second half. */
function run(piston: Piston, time: number, speed = 0, surroundings?: Surroundings) {
  const steps = Math.round(time / pistonStep),
    sum = { temperature: 0, energy: 0, liquid: 0, pressure: 0 };
  let count = 0;
  for (let k = 0; k < steps; k++) {
    stepPiston(piston, speed, surroundings);
    if (k > steps / 2 && k % 5 === 0) {
      const now = readPiston(piston);
      for (const key of ['temperature', 'energy', 'liquid', 'pressure'] as const) {
        sum[key] += now[key];
      }
      count++;
    }
  }
  return {
    temperature: sum.temperature / count,
    energy: sum.energy / count,
    liquid: sum.liquid / count,
    pressure: sum.pressure / count,
  };
}

test('vapour has the published pressure, the same on the piston as from all atoms', () => {
  // Midya and Das 2017 (arXiv 1609.04647), figure 2a: 0.00694 at temperature 0.35 and density 0.03.
  const glass = { temperature: 0.35, rate: 0.1 },
    piston = createPiston({ count: 300, height: 100, length: 100, temperature: 0.35 });
  run(piston, 200, 0, { glass });
  piston.push = 0;
  const { pressure } = run(piston, 400, 0, { glass });
  expect(pressure / 0.00694).toBeGreaterThan(0.85);
  expect(pressure / 0.00694).toBeLessThan(1.15);
  expect(piston.push / (2 * piston.height * 400) / pressure).toBeGreaterThan(0.8);
  expect(piston.push / (2 * piston.height * 400) / pressure).toBeLessThan(1.2);
});

test('pulling insulated liquid cools it, and its energy falls by the work', () => {
  const piston = createPiston({ count: 400, height: 36, length: 22, temperature: 0.55, block: true }),
    before = run(piston, 60),
    start = readPiston(piston).energy,
    work = piston.work;
  run(piston, 100, 0.5);
  const after = run(piston, 60);
  expect(before.temperature - after.temperature).toBeGreaterThan(0.03);
  expect(piston.work).toBeLessThan(work);
  expect(Math.abs(readPiston(piston).energy - start - (piston.work - work) / piston.count)).toBeLessThan(
    0.005,
  );
});

test('between cool panes a push turns vapour into liquid, and a pull between warm ones boils it', () => {
  const piston = createPiston({ count: 300, height: 34, length: 135, temperature: 0.42 }),
    vapour = run(piston, 60, 0, { glass: { temperature: 0.42, rate: 0.1 } }),
    cool = { glass: { temperature: 0.38, rate: 0.1 } };
  run(piston, 200, -0.5, cool);
  const liquid = run(piston, 200, 0, cool);
  expect(vapour.liquid).toBeLessThan(0.15);
  expect(liquid.liquid).toBeGreaterThan(0.5);
  // Condensing gives off heat.
  expect(piston.heat / piston.count).toBeLessThan(-0.7);
  const warm = { glass: { temperature: 0.5, rate: 0.1 } };
  run(piston, 200, 0.5, warm);
  expect(run(piston, 200, 0, warm).liquid).toBeLessThan(0.2);
});

test('the piston follows the hand, and stops where the atoms push back too hard', () => {
  const { grid } = pistonSceneParts('piston-boiling').grid,
    asked = (stroke: number) => ({ ...grid, params: { ...grid.params, stroke, held: 1 } });
  // Atoms as a spring, heard three pictures late.
  const press = (length: number) => 0.12 * (30 / length) ** 6;
  let piston = startPiston(asked(1));
  const heard = [0, 0, 0],
    run = (stroke: number, pictures: number) => {
      for (let k = 0; k < pictures; k++) {
        heard.push(press(piston.length));
        piston = followPiston(piston, asked(stroke), 1 / 60, {
          pressure: heard.shift()!,
          temperature: 0.4,
          liquid: 0,
          heat: 0,
        });
      }
    };
  run(0.5, 300);
  expect(piston.length).toBeCloseTo(pistonAsked(asked(0.5)), 1);
  run(0, 600);
  expect(piston.length).toBeGreaterThan(27);
  expect(piston.length).toBeLessThan(33);
  expect(Math.abs(piston.speed)).toBeLessThan(0.02);
});

test('nobody holding it, the piston waits, then goes where the atoms or the air outside push it', () => {
  const { grid } = pistonSceneParts('piston-boiling').grid,
    after = (pressure: number, seconds: number) => {
      let piston = startPiston(grid);
      for (let k = 0; k < 60 * seconds; k++) {
        piston = followPiston(piston, grid, 1 / 60, { pressure, temperature: 0.4, liquid: 0, heat: 0 });
      }
      return piston.length - pistonAsked(grid);
    };
  expect(after(0.04, 1)).toBe(0);
  expect(after(0.04, 3)).toBeGreaterThan(20);
  expect(after(0.01, 4)).toBeLessThan(-10);
  // The friction of its rings holds it against little.
  expect(after(0.02, 4)).toBe(0);
});

test('the heater warms the glass and the cooler cools it only from under it', () => {
  const { grid } = pistonSceneParts('piston-boiling').grid,
    at = (places: Readonly<Record<string, number>>) =>
      glassTemperature({ ...grid, params: { ...grid.params, ...places } });
  expect(at({})).toBe(grid.params.temperature);
  expect(at({ heater: 40 })).toBeGreaterThan(0.45);
  expect(at({ cooler: 40 })).toBeLessThan(0.37);
});

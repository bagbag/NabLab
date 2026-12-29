import { expect, test } from 'vite-plus/test';

import { glassTemperature, pistonAsked, pistonSceneParts } from '../model/piston-scene';
import { followPiston, startPiston } from '../runtime/grid-solvers/piston';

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

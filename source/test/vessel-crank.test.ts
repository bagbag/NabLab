import { expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../model/grid-field';
import { followCrank, startCrank, turnAndBack } from '../runtime/grid-solvers/vessel';

const settings = (params: Readonly<Record<string, number>>) => {
  const base = defaultGridDefinition('vessel');
  return { ...base, params: { ...base.params, ...params } };
};

test('a bowl stands still until it is set off on one turn out and back, or a hand asks for something else', () => {
  const alone = settings({});
  let crank = startCrank(alone);
  const run = (seconds: number, asked = alone) => {
    for (let k = 0; k < Math.round(seconds * 60); k++) {
      crank = followCrank(crank, asked, 1 / 60);
    }
    return crank.turns;
  };
  expect(run(3)).toBe(0);
  crank = turnAndBack(crank);
  expect(run(5.5)).toBeCloseTo(1, 2);
  expect(run(7)).toBeCloseTo(0, 3);
  expect(run(5)).toBeCloseTo(0, 6);
  crank = turnAndBack(crank);
  run(2);
  const asked = settings({ turns: -0.5 });
  expect(run(2, asked)).toBeCloseTo(-0.5, 3);
  expect(run(12, asked)).toBeCloseTo(-0.5, 6);
  // From where it stands.
  crank = turnAndBack(crank);
  expect(run(5.5, asked)).toBeCloseTo(0.5, 2);
  expect(run(8, asked)).toBeCloseTo(-0.5, 3);
});

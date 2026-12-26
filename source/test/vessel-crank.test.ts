import { expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../model/grid-field';
import { followCrank, startCrank } from '../runtime/grid-solvers/vessel';

const settings = (params: Readonly<Record<string, number>>) => {
  const base = defaultGridDefinition('vessel');
  return { ...base, params: { ...base.params, ...params } };
};

test('a bowl opens with one turn out and back, until a hand asks for something else', () => {
  const alone = settings({ opening: 1 });
  let crank = startCrank(alone);
  const run = (seconds: number, asked = alone) => {
    for (let k = 0; k < Math.round(seconds * 60); k++) {
      crank = followCrank(crank, asked, 1 / 60);
    }
    return crank.turns;
  };
  expect(run(5.5)).toBeCloseTo(1, 2);
  expect(run(7)).toBeCloseTo(0, 3);
  expect(run(5)).toBeCloseTo(0, 6);
  crank = startCrank(alone);
  run(2);
  expect(run(2, settings({ opening: 1, turns: -0.5 }))).toBeCloseTo(-0.5, 3);
  expect(run(12, settings({ opening: 1, turns: -0.5 }))).toBeCloseTo(-0.5, 6);
});

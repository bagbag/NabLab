import { expect, test } from 'vite-plus/test';

import { planePicks } from '../app/field-family-editors';
import { orientationFromAngles } from '../model/complex-field';

test('the XY, XZ and YZ picks turn the atom to the screen exactly as the old slice planes did', () => {
  const axes = (label: string) => {
    const pick = planePicks.find((item) => item.label === label)!;
    return orientationFromAngles({
      tilt: (pick.tilt * Math.PI) / 180,
      turn: (pick.turn * Math.PI) / 180,
      spin: 0,
    });
  };
  expect(axes('XY')).toEqual([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]);
  expect(axes('XZ')).toEqual([
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ]);
  expect(axes('YZ')).toEqual([
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
  ]);
});

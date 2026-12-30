import { expect, test } from 'vite-plus/test';

import { coreShown, shownMetres } from '../model/core-shown';
import { assemblies, depthsAt, groupAt } from '../model/reactor-nodes';
import { plantFields, reactorState, rodAssemblies, setPlant, stateHeights } from '../model/reactor-state';

test('assemblies run row by row, in the rows the picture lays them out in', () => {
  const rows = [7, 11, 13, 13, 15, 15, 15, 15, 15, 15, 15, 13, 13, 11, 7];
  expect(assemblies.map(({ x, y }) => [x, y])).toEqual(
    rows.flatMap((count, y) => Array.from({ length: count }, (_, k) => [k + (15 - count) / 2, y])),
  );
  // The middle one belongs to the group that steers, its diagonal neighbours at two to the next.
  expect([groupAt(7, 7), groupAt(9, 9), groupAt(9, 7), groupAt(13, 11), groupAt(8, 7)]).toEqual([
    0, 1, 2, 3, -1,
  ]);
});

test('rods, blue light, dry boxes and the water level come out of a state', () => {
  const state = reactorState(),
    depths = depthsAt(0.4);
  rodAssemblies.forEach((k, n) => (state.rods[n] = 1 - depths[assemblies[k].group]));
  state.boxes.power.fill(2);
  state.boxes.glow.fill(0.25);
  state.boxes.steam.fill(1);
  const values = Object.fromEntries(plantFields.map((name) => [name, 0])) as Parameters<typeof setPlant>[1];
  setPlant(state.block, { ...values, covered: 0.5 });
  const shown = coreShown(state);
  shown.depths.forEach((depth, group) => expect(depth).toBeCloseTo(depths[group], 6));
  expect(shown.fission[0]).toBe(0.5);
  const column = (values: Float32Array) => [values[stateHeights / 2 - 1], values[stateHeights / 2]];
  expect(column(shown.dry)).toEqual([0, 1]);
  expect(column(shown.steam)).toEqual([1, 0]);
  expect(shown.level).toBeCloseTo((shownMetres.from + shownMetres.to) / 2, 5);
  setPlant(state.block, { ...values, covered: 1, above: 1 });
  expect(coreShown(state).level).toBe(shownMetres.full);
});

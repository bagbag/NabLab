import { expect, test } from 'vite-plus/test';

import { houseLayout } from '../model/house-scene';
import { unitStreams } from '../model/house-unit';

test('what one stream of a ventilation unit gains, the other loses, and more air brings back less of it', () => {
  // 120 m³ an hour carry 40.2 W per K, so plates of 270 W per K bring back 270 / 310.2 of the heat.
  const usual = unitStreams(120, true, 0, 20);
  expect(usual.share).toBeCloseTo(0.87, 2);
  expect(usual.supply).toBeCloseTo(17.4, 1);
  expect(usual.exhaust).toBeCloseTo(2.6, 1);
  expect(usual.window).toBeCloseTo(804, 0);
  expect(usual.lost).toBeCloseTo(104, 0);
  for (const [fan, outside, extract] of [
    [60, -10, 21],
    [300, 32, 24],
  ]) {
    const { supply, exhaust } = unitStreams(fan, true, outside, extract);
    expect(supply + exhaust).toBeCloseTo(outside + extract);
  }
  expect(unitStreams(300, true, 0, 20).share).toBeLessThan(usual.share);
  expect(unitStreams(120, false, 0, 20)).toMatchObject({ supply: 0, exhaust: 20, lost: usual.window });
});

test('the unit draws in as much air as it blows out, indoors and outside', () => {
  const { living, bedroom, kitchen, bath, intake, exhaust } = houseLayout.unit.ports;
  const area = ([left, right, from, to]: readonly number[]) => (right - left) * (to - from);
  expect(area(living) + area(bedroom)).toBeCloseTo(area(kitchen) + area(bath));
  expect(area(intake)).toBeCloseTo(area(living) + area(bedroom));
  expect(area(exhaust)).toBeCloseTo(area(intake));
});

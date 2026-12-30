import { expect, test } from 'vite-plus/test';

import { boilingPressure, createPlant, plantLaw } from '../model/power-plant';

const law = plantLaw;
/** At full power, all balances at rest. */
const full = () => {
  const plant = createPlant();
  plant.advance(1200, 1);
  return plant;
};

test('water boils at the pressures of the steam tables', () => {
  expect(boilingPressure(100)).toBeCloseTo(1.014, 2);
  expect(boilingPressure(285.83)).toBeCloseTo(70, 0);
  expect(boilingPressure(344.8)).toBeCloseTo(155, 0);
});

test('at full power it has the numbers of a real plant, and a third of the heat is light', () => {
  const at = full().reading;
  expect(at.hot).toBeGreaterThan(320);
  expect(at.hot).toBeLessThan(329);
  expect(at.hot - at.cold).toBeCloseTo((law.heat * at.heat) / law.loopCarries, 0);
  expect(at.pressure).toBeGreaterThan(62);
  expect(at.pressure).toBeLessThan(72);
  expect(at.steam).toBeGreaterThan(2000);
  expect(at.steam).toBeLessThan(2200);
  expect(at.speed).toBeCloseTo(1, 2);
  expect(at.supplied).toBeGreaterThan(1270);
  // What comes in leaves as current, as warm river water and by the shaft's friction.
  expect((at.supplied + law.drag + at.carriedAway) / (law.heat * at.heat)).toBeCloseTo(1, 1);
});

test('the light comes later than the power', () => {
  const plant = createPlant();
  let half = 0;
  for (; plant.reading.supplied < 650 && half < 100; half += 0.5) {
    plant.advance(0.5, 1);
  }
  expect(half).toBeGreaterThan(8);
  expect(half).toBeLessThan(30);
});

test('with too little heat parts of the city go dark, but the grid keeps its beat', () => {
  const plant = full();
  let slowest = 1;
  for (let n = 0; n < 600; n++) {
    plant.advance(1, 0.6);
    slowest = Math.min(slowest, plant.reading.speed);
  }
  expect(slowest).toBeGreaterThan(law.shedsAt);
  expect(plant.reading.supplied / 1300).toBeGreaterThan(0.5);
  expect(plant.reading.supplied / 1300).toBeLessThan(0.68);
});

test('too much heat goes past the turbine into the condenser', () => {
  const plant = full();
  plant.advance(600, 1.15);
  expect(plant.reading.supplied).toBeCloseTo(1300, 0);
  expect(plant.reading.dumped).toBeGreaterThan(200);
  expect(plant.reading.pressure).toBeLessThan(law.dumpsAt + 4);
});

test('after a shutdown it is dark at once, the turbine runs on for minutes and the fission products go on heating', () => {
  const plant = full(),
    wigner = (t: number) => 0.066 * (t ** -0.2 - (t + 1200) ** -0.2);
  plant.advance(2, 0, true);
  expect(plant.reading.supplied).toBe(0);
  plant.advance(58, 0, true);
  expect(plant.reading.speed).toBeGreaterThan(0.9);
  expect(plant.reading.heat / wigner(60)).toBeGreaterThan(0.8);
  expect(plant.reading.heat / wigner(60)).toBeLessThan(1.25);
  plant.advance(840, 0, true);
  expect(plant.reading.speed).toBeLessThan(0.7);
  expect(plant.reading.heat / wigner(900)).toBeGreaterThan(0.8);
  expect(plant.reading.heat / wigner(900)).toBeLessThan(1.25);
  expect(plant.reading.dumped).toBeGreaterThan(3);
});

import { expect, test } from 'vite-plus/test';

import { malletSlope, usualMalletSetup } from '../model/mallet';
import { createMalletBoiler, waterCells } from '../model/mallet-boiler';
import { boilingAt, steamDensity } from '../model/steam-facts';
import { saturated, steamAt } from '../model/steam-state';

const off = (value: number, right: number) => Math.abs(value / right - 1);

test('steam is as heavy and as warm as in the steam tables', () => {
  // bar, °C at which it boils, m³/kg, kJ/kg of water and of steam.
  for (const [bar, celsius, room, water, dry] of [
    [1, 99.6, 1.694, 417, 2675],
    [5, 151.8, 0.3749, 640, 2748],
    [15, 198.3, 0.1318, 845, 2791],
  ]) {
    const its = saturated(bar * 1e5);
    expect(off(its.celsius, celsius)).toBeLessThan(0.003);
    expect(off(its.density * room, 1)).toBeLessThan(0.02);
    expect(off(its.water, water * 1e3)).toBeLessThan(0.02);
    expect(off(its.steam, dry * 1e3)).toBeLessThan(0.006);
  }
  expect(boilingAt(1.01325)).toBeCloseTo(100, 1);
  expect(boilingAt(6)).toBeCloseTo(158.8, 1);
  expect(1 / steamDensity(4)).toBeCloseTo(0.4625, 2);
  // Superheated: 0.1635 m³/kg at 15.5 bar and 300 °C.
  expect(off(steamAt(15.5e5, 300) * 0.1635, 1)).toBeLessThan(0.01);
});

test('the water in the boiler keeps its room and comes to rest level on a slope', () => {
  const boiler = createMalletBoiler(usualMalletSetup),
    hands = { damper: 0, blower: 0, injector: 0, whistle: 0, stoker: 0 },
    none = { mass: 0, heat: 0, loops: 0 };
  let most = 0;
  for (let k = 0; k < 4000; k++) {
    boiler.run(0.0101, hands, none, 0, 0.045);
    most = Math.max(most, boiler.waves[0]);
  }
  // 12.1 m from end to end; up the hill it stands higher at the back.
  const far = (12.14 * (waterCells - 1)) / waterCells;
  expect(boiler.waves[0] - boiler.waves[waterCells - 1]).toBeCloseTo(0.045 * far, 2);
  expect(most).toBeGreaterThan(boiler.waves[0] + 0.05);
});

test('the hill climbs by 4.7 in 100', () => {
  expect(malletSlope(300)).toBeCloseTo(0.047, 6);
});

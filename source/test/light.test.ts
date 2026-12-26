import { expect, test } from 'vite-plus/test';

import { shapeDistance } from '../fields/shape-field';
import { defaultGridDefinition } from '../model/grid-field';
import { glassIndex, lampSpectrum, lightClock, lightSamples, lightTones } from '../model/light';

test('all colours of the lamp together are white, and one alone keeps its hue', () => {
  for (const channel of [0, 1, 2]) {
    expect(lightTones.reduce((sum, { rgb }) => sum + rgb[channel], 0)).toBeCloseTo(1, 9);
  }
  expect(lampSpectrum(550, 400)).toEqual(lightTones.map(() => 1));
  const lit = lampSpectrum(lightTones[3].nm, 0);
  expect(lit.map((value, k) => value > 0 && k).filter((k) => k !== false)).toEqual([3]);
});

test('the samples of one period tell the colours apart', () => {
  // Harmonics whose sum or difference is a multiple of the sample count would share a bin.
  for (const a of lightTones) {
    for (const b of lightTones) {
      expect((a.harmonic + b.harmonic) % lightSamples).not.toBe(0);
      expect(a === b || (a.harmonic - b.harmonic) % lightSamples !== 0).toBe(true);
    }
  }
  const definition = defaultGridDefinition('light'),
    { nu, slices, stride } = lightClock(definition);
  expect(slices).toBe(stride * lightSamples);
  // Fifteen waves of 700 nm light pass in one period.
  expect(nu * slices).toBeCloseTo((15 * definition.params.wavelength * definition.size * 700) / 589, 9);
});

test('glass has its index at the sodium line and bends blue more', () => {
  const crown = { index: 1.52, dispersion: 0.6 };
  expect(glassIndex(crown, 589)).toBeCloseTo(1.52, 12);
  expect(glassIndex(crown, 450)).toBeGreaterThan(glassIndex(crown, 540));
  expect(glassIndex(crown, 540)).toBeGreaterThan(glassIndex(crown, 650));
  expect(glassIndex({ index: 1.52, dispersion: 0 }, 450)).toBeCloseTo(1.52, 12);
});

test('a triangle and a lens give the distance to their outline', () => {
  expect(shapeDistance('triangle', 1, 0, 1.5)).toBeCloseTo(-0.5, 12);
  expect(shapeDistance('triangle', 1, 0, -2)).toBeCloseTo(-1, 12);
  // Half way down, the sides are half as far apart as at the base.
  expect(shapeDistance('triangle', 1, 0.5, 0)).toBeCloseTo(0, 12);
  expect(shapeDistance('triangle', 1, 0, 0.8)).toBeCloseTo(0.2, 12);
  for (const [x, y] of [
    [0.3, 0],
    [-0.3, 0],
    [0, 1],
    [0, -1],
  ]) {
    expect(shapeDistance('lens', 0.3, x, y)).toBeCloseTo(0, 12);
    expect(shapeDistance('lens', 1 / 0.3, y / 0.3, x / 0.3)).toBeCloseTo(0, 12);
  }
  expect(shapeDistance('lens', 0.3, 0, 0)).toBeCloseTo(0.3, 12);
  expect(shapeDistance('lens', 0.3, 0, 2)).toBeCloseTo(-1, 12);
});

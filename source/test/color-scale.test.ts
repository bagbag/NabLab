import { expect, test } from 'vite-plus/test';

import { colorScale } from '../app/color-scale';
import { createLook, passLook, patchLook, type LookPatch } from '../looks';
import type { FieldRef } from '../model/field-output';
import { fieldPalette } from '../palettes';

const scalar: FieldRef = { object: 'field', output: 'value' };
const look = (id: string, changes: LookPatch = {}, subject: FieldRef = scalar) =>
  passLook(patchLook(createLook(id), { frame: { legend: true }, ...changes }), subject).look;
const rgb = (rgba: Uint8ClampedArray, i: number) =>
  `rgb(${rgba[i * 4]} ${rgba[i * 4 + 1]} ${rgba[i * 4 + 2]})`;

test('a heatmap scale starts and ends on the palette colors and reads the range the picture uses', () => {
  const { rgba } = fieldPalette('viridis');
  const fixed = colorScale(
    look('color-field', { scale: { colorRange: 'fixed', fixedBounds: { min: -2, max: 6 } } }),
    scalar,
    { min: 0, max: 1 },
    { min: 0, max: 1 },
  )!;
  expect(fixed.labels).toEqual(['-2', '6']);
  expect(fixed.gradient.split(')')[0] + ')').toBe(rgb(rgba, 0));
  expect(fixed.gradient.endsWith(rgb(rgba, 255))).toBe(true);
  // Fit field follows the observed range (Auto); Follow threshold follows the effective one.
  expect(colorScale(look('color-field'), scalar, { min: 0, max: 1 }, { min: 3, max: 4.5 })!.labels).toEqual([
    '3',
    '4.5',
  ]);
  expect(
    colorScale(
      look('color-field', { scale: { colorRange: 'threshold' } }),
      scalar,
      { min: 0, max: 1 },
      { min: 3, max: 4 },
    )!.labels,
  ).toEqual(['0', '1']);
});

test('the bar brightens with Brightness and is unchanged at 1', () => {
  const bar = (changes: LookPatch = {}) =>
    colorScale(look('color-field', changes), scalar, { min: 0, max: 1 }, { min: 0, max: 1 })!;
  const first = (gradient: string) => gradient.split(')')[0].slice(4).split(' ').map(Number);
  expect(bar({ effects: { brightness: { value: 1 } } }).gradient).toBe(bar().gradient);
  // Viridis starts on (68 1 84).
  const [r, g, b] = first(bar({ effects: { brightness: { value: 2 } } }).gradient);
  expect(r).toBeGreaterThan(68);
  expect(g).toBeGreaterThan(1);
  expect(b).toBeGreaterThan(84);
  expect(first(bar({ effects: { brightness: { value: 0 } } }).gradient)).toEqual([0, 0, 0]);
  // Yellow end, clamped like the picture.
  expect(bar({ effects: { brightness: { value: 3 } } }).gradient).toMatch(/rgb\(255 255 \d+\)$/);
});

test('phase and direction get a closed cycle; solid, source colors and an unchecked box get none', () => {
  for (const id of ['wave-phase', 'slope']) {
    const cycle = colorScale(look(id), scalar, { min: 0, max: 1 }, undefined)!;
    expect(cycle.labels).toEqual(['0', 'π', '2π']);
    const colors = cycle.gradient.split(',');
    expect(colors[0]).toBe(colors[colors.length - 1]);
  }
  for (const id of ['filled', 'source-colors']) {
    expect(colorScale(look(id), scalar, { min: 0, max: 1 }, undefined)).toBeUndefined();
  }
  expect(
    colorScale(look('color-field', { frame: { legend: undefined } }), scalar, { min: 0, max: 1 }, undefined),
  ).toBeUndefined();
});

test('Twilight with Color boost has no bar instead of throwing; the view rejects that pair itself', () => {
  const boosted = look('color-field', { scale: { palette: 'twilight', boost: 0.5 } });
  expect(colorScale(boosted, scalar, { min: 0, max: 1 }, { min: 0, max: 1 })).toBeUndefined();
});

test('a narrow range far from zero keeps its digits and float noise near zero still reads 0', () => {
  const labels = (min: number, max: number) =>
    colorScale(
      look('color-field', { scale: { colorRange: 'fixed', fixedBounds: { min, max } } }),
      scalar,
      undefined,
      undefined,
    )!.labels;
  expect(labels(100.2, 100.4)).toEqual(['100.2', '100.4']);
  expect(labels(1e-17, 1)).toEqual(['0', '1']);
  expect(labels(-2, 6)).toEqual(['-2', '6']);
});

test('a complex output colored by phase gets the cyclic scale', () => {
  const complex: FieldRef = { object: 'field', output: 'amplitude' };
  const phase = look(
    'color-field',
    { layers: { field: { draw: 'cyclic', quantity: { from: 'view', derive: [{ op: 'phase' }] } } } },
    complex,
  );
  expect(colorScale(phase, complex, undefined, undefined)!.labels).toEqual(['0', 'π', '2π']);
});

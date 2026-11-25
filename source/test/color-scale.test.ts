import { expect, test } from 'vite-plus/test';

import { colorScales } from '../app/color-scale';
import { createLook, patchLook, type Look, type LookPatch } from '../looks';
import { fieldRefKey, type FieldRef } from '../model/field-output';
import { fieldPalette } from '../palettes';

type Range = { min: number; max: number };
/** The first legend bar, every quantity taking `effective` and `fitted`. */
const colorScale = (view: Look, output: FieldRef, effective: Range | undefined, fitted: Range | undefined) =>
  colorScales(
    view,
    output,
    () => ({ ...(effective ? { effective } : {}), ...(fitted ? { fitted } : {}) }),
    () => 'quantity',
  )[0];

const scalar: FieldRef = { object: 'field', output: 'value' };
const look = (id: string, changes: LookPatch = {}) =>
  patchLook(createLook(id), { frame: { legend: true }, ...changes });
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
  const phase = look('color-field', {
    layers: { field: { draw: 'cyclic', quantity: { from: 'view', derive: [{ op: 'phase' }] } } },
  });
  expect(colorScale(phase, complex, undefined, undefined)!.labels).toEqual(['0', 'π', '2π']);
  expect(
    colorScales(
      phase,
      complex,
      () => ({}),
      () => 'phase',
      () => 'No steady emitter to lock onto: this grid has no phase to show.',
    ),
  ).toEqual([]);
});

test('an informational output note leaves a valid phase legend visible', () => {
  const complex: FieldRef = { object: 'field', output: 'amplitude' },
    phase = look('color-field', {
      layers: { field: { draw: 'cyclic', quantity: { from: 'view', derive: [{ op: 'phase' }] } } },
    });
  expect(
    colorScales(
      phase,
      complex,
      () => ({}),
      () => 'phase',
      () => null,
    ).map(({ label }) => label),
  ).toEqual(['phase']);
});

test('a Flow drawing its speed and levels on another output stacks one named bar per scale on its own range', () => {
  const flow: FieldRef = { object: 'grid', output: 'velocity', meaning: 'velocity' },
    pressure: FieldRef = { object: 'grid', kind: 'scalar', output: 'named', name: 'pressure' },
    speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;
  const wind: Look = {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'contours', quantity: pressure, levels: {} },
    ],
    scales: [
      { quantity: speed, palette: 'magma' },
      { quantity: pressure, palette: 'berlin' },
    ],
    frame: { legend: true },
  };
  const ranges = new Map([
    [fieldRefKey({ ...flow, derive: [{ op: 'magnitude' }] }), { min: 0, max: 2 }],
    [fieldRefKey(pressure), { min: -1, max: 3 }],
  ]);
  const bars = colorScales(
    wind,
    flow,
    (ref) => ({ effective: ranges.get(fieldRefKey(ref))! }),
    (quantity) => (quantity && 'from' in quantity ? 'speed' : 'pressure'),
  );
  expect(bars.map((bar) => [bar.label, bar.labels])).toEqual([
    ['speed', ['0', '2']],
    ['pressure', ['-1', '3']],
  ]);
  // White levels on the Field's own quantity share its bar.
  expect(
    colorScales(
      { ...wind, layers: [wind.layers[0], { kind: 'contours', levels: {} }] },
      flow,
      () => ({ effective: { min: 0, max: 2 } }),
      () => '',
    ),
  ).toHaveLength(1);
});

test('reverse and log mapping reach the bar as the picture reads them', () => {
  const { rgba } = fieldPalette('viridis');
  const bar = (changes: LookPatch['scale']) =>
    colorScale(look('color-field', { scale: changes }), scalar, { min: 1, max: 1000 }, undefined)!;
  const reversed = bar({ reversed: true }).gradient;
  expect(reversed.startsWith(rgb(rgba, 255))).toBe(true);
  expect(reversed.endsWith(rgb(rgba, 0))).toBe(true);
  // Log over 1..1000: the middle stop (500.5) sits near the top, not at the middle colour.
  const stops = (gradient: string) => gradient.split(/,(?=rgb)/);
  const linear = stops(bar({}).gradient),
    log = stops(bar({ mapping: 'log' }).gradient);
  const middle = Math.floor(linear.length / 2);
  expect(log[middle]).not.toBe(linear[middle]);
  expect(log[0]).toBe(linear[0]);
  expect(log[log.length - 1]).toBe(linear[linear.length - 1]);
});

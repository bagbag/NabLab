import { expect, test } from 'vite-plus/test';

import { kymographColorScale, writeKymographAngleColor } from '../app/kymograph-scale';
import { viewQuantity, type Look } from '../looks';
import type { FieldRef } from '../model/field-output';
import { fieldPalette } from '../palettes';

const subject: FieldRef = { object: 'field', output: 'value' },
  alternate: FieldRef = { object: 'field', kind: 'scalar', output: 'named', name: 'pressure' },
  look: Look = {
    layers: [
      { kind: 'field', draw: 'palette', quantity: viewQuantity },
      { kind: 'contours', quantity: alternate, levels: {} },
    ],
    scales: [
      { quantity: viewQuantity, palette: 'magma', colorRange: 'fixed', fixedBounds: { min: 0, max: 2 } },
      { quantity: alternate, palette: 'berlin', colorRange: 'fixed', fixedBounds: { min: -3, max: 8 } },
    ],
  };

test('kymograph uses the exact alternate reading scale, and the field palette when it has no colored layer', () => {
  const view = { subject, look };
  expect(kymographColorScale(view, alternate, { min: -10, max: 10 })).toMatchObject({
    palette: 'berlin',
    min: -3,
    max: 8,
  });
  expect(
    kymographColorScale(
      view,
      { object: 'field', output: 'velocity', derive: [{ op: 'magnitude' }] },
      {
        min: -1,
        max: 1,
      },
    ),
  ).toMatchObject({
    palette: 'magma',
    min: 0,
    max: 2,
  });
});

test('angular history uses shader-aligned periodic Twilight colors, independent of scalar scales', () => {
  const view = { subject, look },
    phase: FieldRef = { object: 'wave', output: 'amplitude', derive: [{ op: 'phase' }] },
    palette = fieldPalette('twilight').rgba,
    color = (angle: number) => {
      const rgba = new Uint8ClampedArray(4);
      writeKymographAngleColor(angle, palette, rgba, 0);
      return Array.from(rgba.slice(0, 3));
    };
  expect(kymographColorScale(view, phase, { min: 7, max: 8 })).toEqual({
    palette: 'twilight',
    angular: true,
  });
  expect(color(0)).toEqual([palette[0]!, palette[1]!, palette[2]!]);
  expect(color(Math.PI)).toEqual(color(-Math.PI));
  expect(color(2 * Math.PI)).toEqual(color(0));
  expect(color(Math.PI / 2)).toEqual([
    Math.round(palette[63 * 4]! * 0.25 + palette[64 * 4]! * 0.75),
    Math.round(palette[63 * 4 + 1]! * 0.25 + palette[64 * 4 + 1]! * 0.75),
    Math.round(palette[63 * 4 + 2]! * 0.25 + palette[64 * 4 + 2]! * 0.75),
  ]);
});

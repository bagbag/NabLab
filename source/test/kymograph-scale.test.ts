import { expect, test } from 'vite-plus/test';

import { kymographColorScale } from '../app/kymograph-scale';
import { viewQuantity, type Look } from '../looks';
import type { FieldRef } from '../model/field-output';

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

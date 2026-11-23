import { expect, test } from 'vite-plus/test';

import { createLook, offsetRingLook, offsetRingSettings, passLook, patchLook } from '../looks';
import { sceneLookReference } from '../model/field-scenes';

const subject = { object: 'field', output: 'value' } as const;
const pass = (look: ReturnType<typeof createLook>) => passLook(look, subject).look;

test('offset rings are off unless the Look turns them on, and absent settings take their defaults', () => {
  const look = createLook('outline', sceneLookReference('dipole'));
  expect(offsetRingLook(pass(look))).toBeUndefined();
  expect(offsetRingLook(pass(patchLook(look, { layers: { contours: { rings: { count: 7 } } } })))).toEqual({
    spacing: offsetRingSettings.spacing.value,
    count: 7,
    width: offsetRingSettings.width.value,
    glow: offsetRingSettings.glow.value,
  });
});

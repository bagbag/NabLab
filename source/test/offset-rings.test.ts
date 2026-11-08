import { expect, test } from 'vite-plus/test';

import { createLook, offsetRingLook, offsetRingSettings } from '../looks';
import { createScene } from '../scenes';

test('offset rings are off unless the Look turns them on, and absent settings take their defaults', () => {
  const look = createLook('outline', createScene('dipole'));
  expect(offsetRingLook(look)).toBeUndefined();
  expect(offsetRingLook({ ...look, offsetRings: true, offsetRingCount: 7 })).toEqual({
    spacing: offsetRingSettings.spacing.value,
    count: 7,
    width: offsetRingSettings.width.value,
    glow: offsetRingSettings.glow.value,
  });
});

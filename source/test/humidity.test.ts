import { expect, test } from 'vite-plus/test';

import { relativeHumidity, saturation } from '../model/humidity';

test('damp winter air is dry once it is warm, and a sultry day wets what is cool', () => {
  const winter = 0.8 * saturation(0);
  expect(winter).toBeCloseTo(3, 0);
  expect(relativeHumidity(winter, 21)).toBeCloseTo(0.2, 1);
  expect(saturation(20)).toBeCloseTo(14.7, 1);
  // The dew point of 30 °C at 70 % is just under 24 °C.
  const sultry = 0.7 * saturation(30);
  expect(sultry).toBeGreaterThan(saturation(23.5));
  expect(sultry).toBeLessThan(saturation(24.5));
  expect(relativeHumidity(sultry, 20)).toBe(1);
});

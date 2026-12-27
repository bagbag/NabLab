import { expect, test } from 'vite-plus/test';

import { cityCrane, cityMost, cityOutlines, cityStreets, streetWidth } from '../model/city-block';

test('every street holds its buildings apart, with room for the ball and the mast of the sling', () => {
  for (const [street, { plans, crane = 0, sling }] of cityStreets.entries()) {
    const houses = cityOutlines(street, 0),
      ball = cityCrane.x + crane,
      low = cityCrane.y - cityCrane.chain - cityCrane.radius;
    expect(plans.length).toBeLessThanOrEqual(cityMost);
    houses.forEach(({ left, width, height }, k) => {
      expect(left).toBeGreaterThanOrEqual(k ? houses[k - 1].left + houses[k - 1].width : 0);
      expect(left + width).toBeLessThanOrEqual(streetWidth({ street, ground: 0 }));
      // Only the tall building it is there for stands nearer, 4 m from it.
      if (height > low) {
        expect(left > ball ? left - ball : ball - left - width).toBeGreaterThanOrEqual(left > ball ? 10 : 4);
      }
    });
    expect(Number.isInteger(sling)).toBe(true);
  }
});

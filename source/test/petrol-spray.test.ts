import { describe, expect, test } from 'vitest';

import { sprayedBetween } from '../model/petrol-playback';

const degree = Math.PI / 180;

describe('what an injector has sprayed between two pictures', () => {
  /** As a cycle is kept: 8 from the cycle before until the exhaust opens at 140 degrees, this one's 10 from 440 on, and
   * after 540, the seam, the old 8 again. */
  const left = (angle: number) => {
      const at = angle / degree;
      return at < 140 ? 8 : at < 440 ? 0 : at < 441 ? 7 : at < 541 ? 10 : 8;
    },
    over = (from: number, to: number) => sprayedBetween(left, from * degree, to * degree);

  test('the whole dose over an injection, however far the pictures lie apart', () => {
    expect(over(430, 460)).toBeCloseTo(10);
    expect(over(200, 500)).toBeCloseTo(10);
  });
  test('all of an injection that lasts a third of a turn, picture by picture', () => {
    const long = (angle: number) => Math.min(1, Math.max(0, angle / degree - 440) / 90) * 10;
    let gone = 0;
    for (let at = 430; at < 535; at += 7) {
      gone += sprayedBetween(long, at * degree, (at + 7) * degree);
    }
    expect(gone).toBeCloseTo(10);
  });
  test('nothing at the seam, after the exhaust has opened, or as the angle goes back', () => {
    expect(over(530, 550)).toBe(0);
    expect(over(130, 150)).toBe(0);
    expect(over(450, 445)).toBe(0);
  });
});

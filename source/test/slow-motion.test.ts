import { expect, test } from 'vite-plus/test';

import { SlowMotion } from '../model/slow-motion';

/** Plays `seconds` where a picture takes `drawn`, and `worked` more for each second of the scene; the last second's pictures and speed. */
function play(slow: SlowMotion, seconds: number, drawn: number, worked: number) {
  let time = 0,
    last = 1 / 60,
    pictures = 0,
    scene = 0;
  while (time < seconds) {
    const step = slow.covers(Math.min(0.1, last));
    last = Math.max(1 / 60, drawn + worked * step);
    time += last;
    slow.picture(last);
    if (time > seconds - 1) {
      pictures++;
      scene += step;
    }
  }
  return { pictures, scene };
}

test('time slows down where a picture would take too long, and comes back', () => {
  const slow = new SlowMotion();
  expect(play(slow, 3, 0.008, 0.3).scene).toBeCloseTo(1, 1);
  const heavy = play(slow, 3, 0.008, 2);
  expect(heavy.pictures).toBeGreaterThan(27);
  expect(heavy.scene).toBeGreaterThan(0.3);
  expect(heavy.scene).toBeLessThan(0.6);
  expect(play(slow, 4, 0.008, 0.3).scene).toBeCloseTo(1, 1);
});

test('a scene keeps its speed where slower time brings no more pictures', () => {
  const slow = new SlowMotion();
  expect(play(slow, 5, 1 / 20, 0).scene).toBeGreaterThan(0.94);
});

test('a browser that shows only 30 pictures a second keeps its speed', () => {
  const slow = new SlowMotion();
  expect(play(slow, 5, 1 / 30, 0).scene).toBeCloseTo(1, 1);
});

test('one stall does not slow a scene down for long', () => {
  const slow = new SlowMotion();
  play(slow, 2, 0.008, 0.1);
  slow.picture(0.3);
  expect(play(slow, 2, 0.008, 0.1).scene).toBeCloseTo(1, 1);
});

// The steady tones: a source that passes a listener is heard higher as it comes and lower as it goes.
import { expect, test } from 'vite-plus/test';

import type { EmitterProducer } from '../model/complex-field';
import { emitterDopplerField } from '../model/emitter';
import { lately, passingTone, tone } from '../model/tone-sound';

const source: EmitterProducer = {
    kind: 'emitter',
    waveform: { kind: 'steady' },
    frequency: 4,
    amplitude: [0.2, 0],
    phaseRate: 0,
    start: 0,
    detail: 16,
  },
  listener = [0, 0] as const;

test.for([
  { way: 'comes nearer', x: -0.6, side: -1 },
  { way: 'goes away', x: 0.6, side: 1 },
])('a source that $way is heard as fast as its waves turn there', ({ x, side }) => {
  const speed = 0.1,
    past = (later: number) =>
      Array.from({ length: 600 }, (_, k) => ({
        age: k / 60,
        x: x + speed * (later - k / 60),
        y: 0.1,
      })),
    { turns, side: from } = passingTone(source, past(0), listener, 30),
    later = 0.01,
    phase = (at: number) => {
      const [re, im] = emitterDopplerField(source, past(at), ...listener, 30 + at);
      return Math.atan2(im, re);
    },
    turned = Math.abs(Math.asin(Math.sin(phase(later) - phase(0)))) / (2 * Math.PI * later);
  expect(turns).toBeCloseTo(turned, 1);
  expect(Math.sign(turns - source.frequency)).toBe(-side);
  expect(Math.sign(from)).toBe(side);
});

test('a wave is heard as strong as it was in its last turn, and not once it has passed', () => {
  const fades = 1,
    // As fields/grid-wave.wgsl keeps it: a steady wave of strength 1 that ends at 6 s.
    kept = (until: number) => {
      const readings = [];
      let push = 0;
      for (let k = 0; k <= 100 * until; k++) {
        const time = k / 100;
        push += ((time < 6 ? 2 * Math.sin(Math.PI * time) ** 2 : 0) - push) * -Math.expm1(-0.01 / fades);
        if (k % 18 === 0) {
          readings.push({ time, push });
        }
      }
      return readings;
    };
  expect(lately([], 2, fades)).toBe(0);
  expect(lately(kept(5), 2, fades)).toBeGreaterThan(0.8);
  expect(lately(kept(5), 2, fades)).toBeLessThan(1.2);
  expect(lately(kept(8.5), 2, fades)).toBeLessThan(0.1);
});

test('no tone comes near the limit of the page, and a high one is softer', () => {
  // The loudest volume is 2.04 times the usual one, and over 0.3 the limit bends a tone.
  expect(2.04 * tone('a', 200, 100).level).toBeLessThan(0.3);
  expect(tone('a', 3000, 1).level).toBeLessThan(0.5 * tone('a', 300, 1).level);
  expect(tone('a', 300, 0).level).toBe(0);
});

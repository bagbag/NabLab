import { expect, test } from 'vite-plus/test';

import { radarPulse, radarTrace } from '../model/radar';

const slice = 0.08,
  room = 1600;
/** What the emitters feel of an echo from far away in the direction `from`, `distance` waves off, `height` times as high. */
function felt(pulse: ReturnType<typeof radarPulse>, distance: number, height: number, from = pulse.aim) {
  const voltages = new Float32Array(room * pulse.emitters.length),
    mean = pulse.emitters.reduce((sum, { delay }) => sum + delay, 0) / pulse.emitters.length;
  pulse.emitters.forEach(({ place }, k) => {
    for (let s = 0; s < room; s++) {
      const t = s * slice - 2 * distance - mean + place * Math.sin(from);
      voltages[k * room + s] =
        t > 0 && t < pulse.length
          ? height *
            Math.sin((Math.PI * t) / pulse.length) ** 2 *
            Math.sin(2 * Math.PI * (t - pulse.length / 2))
          : 0;
    }
  });
  return voltages;
}

test('an echo stands at its distance with its strength, whichever way the beam looks', () => {
  for (const aim of [0, 0.5, -1]) {
    const pulse = radarPulse(12, 5, aim),
      { echo } = radarTrace(felt(pulse, 33.3, 0.1), room, room, slice, pulse);
    expect(echo!.distance).toBeCloseTo(33.3, 1);
    expect(echo!.level).toBeCloseTo(-20, 0);
  }
});

test('what comes from beside the beam is far weaker, and an echo counts only once it is all in', () => {
  const pulse = radarPulse(12, 5, 0),
    straight = radarTrace(felt(pulse, 30, 0.1), room, room, slice, pulse),
    beside = radarTrace(felt(pulse, 30, 0.1, 0.5), room, room, slice, pulse);
  expect(beside.echo?.level ?? -100).toBeLessThan(straight.echo!.level - 12);
  expect(radarTrace(felt(pulse, 30, 0.1), room, Math.round(61 / slice), slice, pulse).echo).toBeUndefined();
  expect(radarTrace(new Float32Array(room * 12), room, 0, slice, pulse).echo).toBeUndefined();
});

import { expect, test } from 'vite-plus/test';

import { brightestEcho, createGlow, glowMap } from '../model/harbour-glow';
import { radarPulse, radarTrace } from '../model/radar';

const slice = 0.08,
  room = 1600;
/** What the emitters feel when a small thing at a place throws the pulse back, `height` times as high as it was sent. */
function felt(pulse: ReturnType<typeof radarPulse>, x: number, y: number, height: number) {
  const { emitters, length } = pulse,
    voltages = new Float32Array(room * emitters.length);
  for (const { place: from, delay } of emitters) {
    emitters.forEach(({ place }, k) => {
      const late = delay + Math.hypot(x - from, y) + Math.hypot(x - place, y);
      for (let s = Math.ceil(late / slice); s < (late + length) / slice; s++) {
        const t = s * slice - late;
        voltages[k * room + s] +=
          (height / emitters.length) *
          Math.sin((Math.PI * t) / length) ** 2 *
          Math.sin(2 * Math.PI * (t - length / 2));
      }
    });
  }
  return voltages;
}
const at = (cells: Float32Array, x: number, y: number) =>
  cells[
    2 *
      (Math.round((y - glowMap.y) * glowMap.fine) * glowMap.across +
        Math.round((x - glowMap.x) * glowMap.fine))
  ];
function brightest(cells: Float32Array) {
  let best = 0;
  for (let k = 0; k < cells.length; k += 2) {
    best = cells[k] > cells[best] ? k : best;
  }
  const k = best / 2;
  return {
    x: glowMap.x + (k % glowMap.across) / glowMap.fine,
    y: glowMap.y + Math.floor(k / glowMap.across) / glowMap.fine,
    bright: cells[best],
  };
}

const [x, y] = [15, 26],
  pulse = radarPulse(16, 5, Math.atan2(x, y)),
  voltages = felt(pulse, x, y, 0.05);

test('the fog glows where the echo came from, and only there', () => {
  const glow = createGlow();
  expect(glow.listen(pulse, room, slice)(voltages, room, 3)).toBe(true);
  const { cells } = glow,
    best = brightest(cells);
  expect(Math.hypot(best.x - x, best.y - y)).toBeLessThan(1.2);
  expect(best.bright).toBeGreaterThan(0.3);
  expect(at(cells, x * 0.7, y * 0.7)).toBe(0);
  expect(at(cells, -x, y)).toBe(0);
});

test('the reading names the echo that glows most, not a stronger one near by', () => {
  const ahead = radarPulse(16, 5, 0),
    near = felt(ahead, 0, 25, 0.05),
    both = felt(ahead, 0, 50, 0.03).map((voltage, k) => voltage + near[k]),
    trace = radarTrace(both, room, room, slice, ahead);
  expect(trace.echo!.distance).toBeCloseTo(25, 0);
  expect(brightestEcho(trace, ahead)!.distance).toBeCloseTo(50, 0);
  expect(
    brightestEcho(radarTrace(new Float32Array(both.length), room, room, slice, ahead), ahead),
  ).toBeUndefined();
});

test('heard piece by piece it is the same light, and it comes with the echo', () => {
  const whole = createGlow(),
    pieces = createGlow(),
    hear = pieces.listen(pulse, room, slice);
  whole.listen(pulse, room, slice)(voltages, room, 1);
  const early = Math.floor((2 * Math.hypot(x, y)) / slice);
  for (let heard = 100; heard <= early; heard += 100) {
    hear(voltages, heard, 1);
  }
  expect(brightest(pieces.cells).bright).toBe(0);
  for (let heard = early; heard < room; heard += 37) {
    hear(voltages, heard, 1);
  }
  hear(voltages, room, 1);
  let most = 0;
  whole.cells.forEach((value, k) => {
    most = Math.max(most, k % 2 ? 0 : Math.abs(value - pieces.cells[k]));
  });
  expect(most).toBeLessThan(1e-6);
});

test('a later pulse into the same direction puts the light out where nothing answers any more', () => {
  const glow = createGlow();
  glow.listen(pulse, room, slice)(voltages, room, 1);
  glow.listen(pulse, room, slice)(new Float32Array(voltages.length), room, 2);
  expect(at(glow.cells, x, y)).toBeLessThan(0.02);
});

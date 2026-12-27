import { expect, test } from 'vite-plus/test';

import { gridCellTransform } from '../model/grid-field';
import { antennaUp, approach, hissOf, radarPulse, radarTrace } from '../model/radar';
import { radarScene } from '../model/radar-scene';
import { seededStream } from '../runtime/grid-solvers/quantum-detector';
import { middle } from '../runtime/grid-solvers/radar';

const slice = 0.08,
  room = 1600;
/** What the emitters feel of an echo from far away in the direction `from`, `distance` waves off, `height` times as high. */
function felt(
  pulse: ReturnType<typeof radarPulse>,
  distance: number,
  height: number,
  from = pulse.aim,
  higher = 0,
) {
  const voltages = new Float32Array(room * pulse.emitters.length),
    mean = pulse.emitters.reduce((sum, { delay }) => sum + delay, 0) / pulse.emitters.length;
  pulse.emitters.forEach(({ place }, k) => {
    for (let s = 0; s < room; s++) {
      const t = s * slice - 2 * distance - mean + place * Math.sin(from);
      voltages[k * room + s] =
        t > 0 && t < pulse.length
          ? height *
            Math.sin((Math.PI * t) / pulse.length) ** 2 *
            Math.sin(2 * Math.PI * (1 + higher) * (t - pulse.length / 2))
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

test('a long pulse tells how high its echo sounds, a short one does not', () => {
  for (const shift of [-0.1, 0.03, 0.12]) {
    const pulse = radarPulse(12, 10, 0),
      { echo } = radarTrace(felt(pulse, 30, 0.1, 0, shift), room, room, slice, pulse);
    // The antenna's own lowering of 0.6 % is taken off, and these voltages have none.
    expect(echo!.tone!.shift).toBeCloseTo(shift + 0.0062, 2);
  }
  expect(approach((2 * 0.05) / (1 - 0.05))).toBeCloseTo(0.05);
  const short = radarPulse(12, 5, 0);
  expect(radarTrace(felt(short, 30, 0.1), room, room, slice, short).echo!.tone).toBeUndefined();
});

test('noise of a strength leaves that much in a trace, and is no echo', () => {
  const pulse = radarPulse(12, 5, 0),
    strength = hissOf(-30, pulse, slice),
    chance = seededStream(3),
    noise = Float32Array.from(
      { length: room * 12 },
      () => strength * Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance()),
    ),
    { levels, deafTo, step, echo } = radarTrace(noise, room, room, slice, pulse),
    power = Array.from(levels.subarray(Math.ceil(deafTo / step)), (level) => 10 ** (level / 10));
  expect(10 * Math.log10(power.reduce((sum, one) => sum + one, 0) / power.length)).toBeCloseTo(-30, -0.5);
  expect(echo).toBeUndefined();
});

test('the row stands in the cells where the scene draws it', () => {
  const { grid: air } = radarScene('grid-radar'),
    [a, b, c, d, e, f] = gridCellTransform(air, air.frame),
    { x, y } = air.frame,
    { extent, params } = air.grid,
    row = y + (extent.height / 2 - antennaUp * params.wavelength) * air.frame.size,
    [column, line] = middle(air.grid, 0);
  expect(column).toBeCloseTo(a * x + b * row + c, 6);
  expect(line).toBeCloseTo(d * x + e * row + f, 6);
});

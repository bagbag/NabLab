import { expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../model/grid-field';
import { glassIndex, rayColors, type Glass, type LightColor } from '../model/light';
import { lightStripFloats, refract, traceLight, type LightPiece, type RayLamp } from '../model/light-rays';
import { hiddenWave, type HiddenWave } from '../runtime/grid-rays';

const degrees = Math.PI / 180;
/** A thin beam of one colour through the origin, `angle` degrees below the way right. */
function aimed(angle: number, nm: number): RayLamp {
  const rotation = angle * degrees,
    color: LightColor = { nm, rgb: [1, 1, 1] };
  return {
    frame: { x: -Math.cos(rotation), y: -Math.sin(rotation), size: 1e-4, rotation },
    brightness: 1,
    focus: 0,
    colors: [color],
  };
}
/** Every strip as its middle ray: where it starts, its angle in degrees and its power. */
function rays(pieces: readonly LightPiece[], lamp: RayLamp) {
  const { strips, count } = traceLight(pieces, lamp);
  return Array.from({ length: count }, (_, i) => {
    const [ax, ay, bx, by, cx, cy, dx, dy, power] = strips.subarray(i * lightStripFloats);
    return {
      x: (ax + bx) / 2,
      angle: Math.atan2(cy + dy - ay - by, cx + dx - ax - bx) / degrees,
      leaves: Math.hypot(cx - ax, cy - ay) > 5,
      power,
    };
  });
}
const glass: Glass = { index: 1.55, dispersion: 1 };

test('a face reflects by Fresnel, more towards grazing, and all of it past the critical angle', () => {
  // The field across the picture at 30 degrees into n = 1.5.
  expect(refract(0.5, 1, 1.5)!.reflected).toBeCloseTo(0.0578, 4);
  expect(refract(0, 1, 1.5)!.reflected).toBeCloseTo(0.04, 12);
  expect(refract(Math.sin(42 * degrees), 1.5, 1)).toBeNull();
  expect(refract(Math.sin(41 * degrees), 1.5, 1)).not.toBeNull();
});

test('a prism sends each colour where its index says, blue furthest', () => {
  const apex = 46 * degrees,
    incidence = 45 * degrees;
  const leaving = (nm: number) => {
    const n = glassIndex(glass, nm),
      prism: LightPiece = {
        glass,
        shape: 'triangle',
        aspect: 2 * Math.tan(apex / 2),
        // Its left face passes through the origin.
        frame: { x: 0.25 * Math.tan(apex / 2), y: 0, size: 0.25, rotation: 0 },
      };
    const strongest = rays([prism], aimed(23 - 45, nm))
      .filter(({ x, leaves }) => leaves && x > 0.1)
      .reduce((a, b) => (b.power > a.power ? b : a));
    const inside = Math.asin(Math.sin(incidence) / n);
    expect(strongest.angle).toBeCloseTo(Math.asin(n * Math.sin(apex - inside)) / degrees - 23, 1);
    return strongest.angle;
  };
  const [red, green, blue] = [650, 540, 450].map(leaving);
  expect(green).toBeGreaterThan(red + 2);
  expect(blue).toBeGreaterThan(green + 4);
});

test('the raindrop sends its rainbow back 42 degrees from the sunlight, red outside', () => {
  const water: Glass = { index: 1.333, dispersion: 0.07 };
  const back = (nm: number) => {
    // Descartes' ray, where the returning light bunches up: in, one inner reflection, out.
    const n = glassIndex(water, nm),
      incidence = Math.acos(Math.sqrt((n * n - 1) / 3)),
      expected = (4 * Math.asin(Math.sin(incidence) / n) - 2 * incidence) / degrees,
      drop: LightPiece = {
        glass: water,
        shape: 'circle',
        aspect: 1,
        frame: { x: 0, y: 0.2 * Math.sin(incidence), size: 0.2, rotation: 0 },
      };
    const angles = rays([drop], aimed(0, nm))
      .filter(({ leaves }) => leaves)
      .map(({ angle }) => Math.abs(180 - Math.abs(angle) - expected));
    expect(Math.min(...angles)).toBeLessThan(0.1);
    return expected;
  };
  expect(back(650)).toBeCloseTo(42.4, 0);
  expect(back(430)).toBeLessThan(back(650) - 1);
});

test('a mirror turns the whole beam, and white light stays white until glass parts it', () => {
  const lamp = { ...aimed(0, 550), colors: rayColors(550, 400) },
    mirror: LightPiece = {
      shape: 'box',
      aspect: 0.1,
      frame: { x: 0, y: 0, size: 0.1, rotation: -45 * degrees },
    };
  const [there, away] = rays([mirror], lamp);
  expect(Math.abs(away.angle)).toBeCloseTo(90, 3);
  expect(away.power).toBeCloseTo(there.power, 9);
  const { strips } = traceLight([mirror], lamp);
  expect(strips[9] / strips[8]).toBeCloseTo(1, 6);
  expect(strips[10] / strips[8]).toBeCloseTo(1, 6);
});

test('the colours of a hair-thin white beam meet edge to edge behind a prism', () => {
  const prism: LightPiece = {
    glass,
    shape: 'triangle',
    aspect: 0.85,
    frame: { x: 0, y: 0, size: 0.25, rotation: 0 },
  };
  const lamp: RayLamp = {
    frame: { x: -0.5, y: 0.05, size: 0.002, rotation: -17 * degrees },
    brightness: 1,
    focus: 0,
    colors: rayColors(550, 400),
  };
  const { strips, count } = traceLight([prism], lamp),
    far = 0.8,
    spans: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const [ax, ay, bx, by, cx, cy, dx, dy] = strips.subarray(i * lightStripFloats);
    if (Math.hypot(cx - ax, cy - ay) > 5 && ax > 0.02) {
      const low = ay + ((cy - ay) * (far - ax)) / (cx - ax),
        high = by + ((dy - by) * (far - bx)) / (dx - bx);
      spans.push([Math.min(low, high), Math.max(low, high)]);
    }
  }
  spans.sort(([a], [b]) => a - b);
  let reached = spans[0][1],
    gaps = 0;
  for (const [low, high] of spans) {
    gaps += Number(low > reached + 1e-5);
    reached = Math.max(reached, high);
  }
  expect(spans.length).toBeGreaterThan(25);
  // The one gap parts the rainbow from the light that was reflected inside first.
  expect(gaps).toBeLessThanOrEqual(1);
});

test('the wave under full rays waits while something moves, then settles and stops', () => {
  const grid = defaultGridDefinition('light');
  let wave: HiddenWave | undefined;
  /** Scene seconds of wave in `seconds` at 60 frames a second, with the light traced anew every frame or once. */
  const run = (seconds: number, moving: boolean) => {
    let light = traceLight([], aimed(0, 550)),
      total = 0;
    for (let frame = 0; frame < seconds * 60; frame++) {
      light = moving ? traceLight([], aimed(0, 550)) : light;
      const next = hiddenWave(wave, light, grid, 1 / 60);
      wave = next.wave;
      total += next.stepped;
    }
    return total;
  };
  expect(run(2, true)).toBe(0);
  // The wave tests give moved glass 2 s to settle.
  expect(run(10, false)).toBeGreaterThan(3);
  expect(wave && hiddenWave(wave, wave.light, grid, 1 / 60).stepped).toBe(0);
  // A drag starts it over.
  expect(run(2, true)).toBe(0);
  expect(run(10, false)).toBeGreaterThan(3);
});

import { expect, test } from 'vite-plus/test';

import type { FieldDocument } from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { flybySystem, planFlyby, setFlybySpeed } from '../model/flyby';

const { document, workspace } = createFieldScene('gravity-slingshot'),
  lap = workspace.playback.loop!;
const planetGoing = (speed: number): FieldDocument =>
  applyFieldEdits(document, setFlybySpeed(flybySystem(document.root)!, speed)).document;

test('the planet sees the probe leave as fast as it came, while in the picture it leaves over 3 times as fast', () => {
  const { points, after, crashes } = planFlyby(document, lap)!,
    [before] = points;
  expect(crashes).toBe(false);
  // Equally far from the planet, so its pull has given back what it took.
  expect(after!.distance).toBe(before.distance);
  expect(Math.abs(after!.relative / before.relative - 1)).toBeLessThan(0.01);
  expect(after!.speed / before.speed).toBeGreaterThan(3);
  // Not bound to the planet: it would get away from it for good.
  const mass = flybySystem(document.root)!.planet.gain;
  expect(before.relative ** 2 / 2 - (0.02 * mass) / before.distance).toBeGreaterThan(0);
});

test('the gain is the planet’s motion: a still planet gives none, a faster one more', () => {
  const gain = (speed: number) => {
    const { points, after } = planFlyby(planetGoing(speed), lap)!;
    // The planet sees the same pass at any speed of its own.
    expect(points[0].relative).toBeCloseTo(planFlyby(document, lap)!.points[0].relative, 9);
    return after!.speed - points[0].speed;
  };
  expect(Math.abs(gain(0))).toBeLessThan(0.002);
  expect(gain(0.075)).toBeGreaterThan(0.05);
  expect(gain(0.15)).toBeGreaterThan(gain(0.075) + 0.05);
});

test('at every planet speed of the card the flight stays in the picture, from the start until it is as far off again', () => {
  // The part of a 16:9 picture that is clear of card and bars, in heights from its middle.
  const high = 1.27 / workspace.camera.zoom;
  for (const speed of [0, 0.05, 0.1, 0.15, 0.2]) {
    const { points, after } = planFlyby(planetGoing(speed), lap)!;
    expect(after!.time).toBeLessThan(lap - 0.5);
    for (const { x, y } of points.filter(({ time }) => time <= after!.time).map(({ probe }) => probe)) {
      expect(Math.abs(x - 0.5) / high, `${speed}`).toBeLessThan(0.6);
      expect(Math.abs(y - 0.5) / high, `${speed}`).toBeLessThan(0.41);
    }
  }
});

test('an aim at the planet is told as a crash', () => {
  const [{ probe, planet }] = planFlyby(document, lap)!.points,
    aim = { x: 2 * (planet.x - probe.x), y: 2 * (planet.y - probe.y) };
  expect(planFlyby(planetGoing(0), lap, aim)!.crashes).toBe(true);
});

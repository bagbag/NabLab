import { expect, test } from 'vite-plus/test';

import { blastWave } from '../model/blast-sound';
import type { FieldDocument } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { blastGround, blastMicrophone } from '../model/gas-blast-scene';
import { houseRoom } from '../model/microphone';
import { microphoneMove, microphoneOf } from '../model/microphone-object';
import type { AirPicture } from '../runtime/air-pictures';
import { createBlastListener } from '../runtime/blast-charges';

const wall = [0.9, blastGround - 0.075, 0.015, 0.075] as const,
  house = [1.13, blastGround - 0.056, 0.09, 0.056] as const,
  air = {
    things: [wall, house, [0.8, 0, 0, 0]],
    ground: blastGround,
    pressure: 0.056,
    density: 1,
  } as unknown as AirPicture,
  charge = { at: 0, x: 0.27, y: blastGround - 0.2, radius: 0.055 };
const heard = (from?: Readonly<{ x: number; y: number }>) => {
  const [{ at, of }] = createBlastListener()([charge], air, from);
  return { at, ...(of.kind === 'blast' ? of.blast : { metres: 0, side: 0, size: 0 }) };
};

test('at the place where the microphone starts a blast sounds as it did at the house', () => {
  const { at, metres, side, size, nearer, over } = heard(blastMicrophone);
  expect(at).toBeCloseTo(1.8375496694004525, 9);
  expect(metres).toBeCloseTo(44.03359313973668, 9);
  expect(side).toBe(-0.6);
  expect(size).toBeCloseTo(3.9325, 9);
  expect(over).toBe(0);
  expect(nearer).toBe(1);
  expect(houseRoom(blastMicrophone, house)).toBeUndefined();
});

test('farther away a blast comes later, softer and from its side, and behind the house duller', () => {
  const start = heard(),
    near = heard({ x: 0.6, y: blastGround - 0.05 }),
    left = heard({ x: -0.2, y: blastGround - 0.05 }),
    behind = heard({ x: 1.25, y: blastGround - 0.02 }),
    highs = (over: number) => {
      const wave = blastWave({ metres: 50, side: 0, size: 4, over }, 24000, 0.2);
      return wave.slice(1).reduce((sum, value, i) => sum + (value - wave[i]) ** 2, 0);
    };
  expect(near.at).toBeLessThan(start.at);
  expect(near.metres).toBeLessThan(start.metres);
  expect(near.nearer).toBeGreaterThan(1);
  expect(behind.nearer).toBeLessThan(1);
  expect(left.side).toBeGreaterThan(0);
  expect(behind.at).toBeGreaterThan(start.at);
  expect(behind.over).toBeGreaterThan(1);
  expect(highs(behind.over!)).toBeLessThan(0.1 * highs(0));
  expect(houseRoom({ x: 1.13, y: blastGround - 0.06 }, house)).toBeDefined();
});

test('a microphone stays above the land and on its way, and the rest goes where it is dragged', () => {
  const scene = (id: Parameters<typeof createFieldScene>[0]) => {
    const { root }: FieldDocument = createFieldScene(id).document,
      { id: microphone, frame } = microphoneOf(root)!;
    return {
      root,
      to: (x: number, y: number) => {
        const move = microphoneMove(root, microphone, { x: x - frame.x, y: y - frame.y });
        return [frame.x + move.x, frame.y + move.y];
      },
      stays: microphoneMove(root, microphone, { x: 0, y: 0 }),
    };
  };
  for (const id of [
    'thunder-valley',
    'grid-growth-lightning',
    'grid-gas-blast-wave',
    'grid-gas-sonic-boom',
    'city-collapse',
  ] as const) {
    const { root, to, stays } = scene(id);
    expect(Math.abs(stays.x) + Math.abs(stays.y)).toBeLessThan(1e-9);
    expect(to(0.4, 5)[1]).toBeLessThan(1.2);
    expect(microphoneMove(root, root.children[0].id, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
  }
  // On the mountain, not in it.
  expect(scene('thunder-valley').to(0.5 + 1560 / 2000, 0.8)[1]).toBeLessThan(0.45);
  // Past the jet's town only up and down.
  expect(scene('grid-gas-sonic-boom').to(0.9, 0.7)[0]).toBe(0.5);
});

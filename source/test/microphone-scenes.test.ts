import { expect, test } from 'vite-plus/test';

import { blastWave } from '../model/blast-sound';
import type { FieldDocument } from '../model/field-document';
import { createFieldScene } from '../model/field-scenes';
import { blastGround, blastMicrophone } from '../model/gas-blast-scene';
import { heardShare, houseRoom, placeInCity } from '../model/microphone';
import { microphoneLabel, microphoneMove, microphoneOf, microphonePlaced } from '../model/microphone-object';
import type { AirPicture } from '../runtime/air-pictures';
import { createBlastListener } from '../runtime/blast-charges';
import { cityRumble } from '../runtime/city-sounds';
import { outsideOf } from '../runtime/peak-gauges';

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
    'city-big',
    'city-ground',
    'city-quake',
    'bridge-trucks',
    'save-the-tower',
    'tree-storm',
    'water-beach',
    'water-island',
    'grid-fluid-campfire',
  ] as const) {
    const { root, to, stays } = scene(id);
    expect(Math.abs(stays.x) + Math.abs(stays.y)).toBeLessThan(1e-9);
    expect(to(0.4, 5)[1]).toBeLessThan(1.2);
    expect(microphoneMove(root, root.children[0].id, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
  }
  // On the sand of the beach, past the edge of the unit field.
  const [sand] = scene('water-beach').to(1.2, 0.5);
  expect(sand).toBeCloseTo(1.2, 9);
  // On the mountain, not in it.
  expect(scene('thunder-valley').to(0.5 + 1560 / 2000, 0.8)[1]).toBeLessThan(0.45);
  // Past the jet's town only up and down.
  expect(scene('grid-gas-sonic-boom').to(0.9, 0.7)[0]).toBe(0.5);
});

test('in every city the microphone starts where the street always was heard from', () => {
  for (const id of ['city-collapse', 'city-big', 'city-ground', 'city-quake'] as const) {
    const { root }: FieldDocument = createFieldScene(id).document,
      grid = root.children.find(({ appearance }) => appearance === 'city-block')!,
      { frame } = microphoneOf(root)!;
    if (grid.kind !== 'grid') {
      throw Error('no city');
    }
    expect(placeInCity(frame, grid)).toBeUndefined();
    // High over the street it hangs in the air there.
    expect(placeInCity({ x: frame.x, y: 0.5 }, grid)).toMatchObject({ away: 4 });
    // Dragged to the bottom, it is as far off as it gets.
    const move = microphoneMove(root, microphoneOf(root)!.id, { x: 0, y: 5 });
    expect(placeInCity({ x: frame.x, y: frame.y + move.y }, grid)!.away).toBeCloseTo(250, 6);
  }
});

test('the bridge and the towers are first heard from afar, and from close by over their line', () => {
  for (const [id, first, near, up] of [
    ['bridge-trucks', '100 m', 'At the bridge', 0.5],
    ['save-the-tower', '70 m', 'In the street', 0.6],
  ] as const) {
    const { root }: FieldDocument = createFieldScene(id).document,
      start = microphonePlaced(root)!,
      floor = microphoneMove(root, microphoneOf(root)!.id, { x: 0, y: 5 });
    expect(microphoneLabel(root, start)).toBe(first);
    expect(microphoneLabel(root, { x: start.x, y: up })).toBe(near);
    expect(microphoneLabel(root, { x: start.x, y: start.y + floor.y })).toBe('250 m');
  }
});

test('where a microphone starts all is heard as without one, and elsewhere what is nearer is heard more', () => {
  const start = { x: 0.5, y: 0.5 };
  for (const from of [start, { x: 1.1, y: 0.2 }, { x: -0.3, y: 0.9 }]) {
    expect(heardShare(from, start, start, 0.08)).toBe(1);
  }
  const shore = { x: 1.1, y: 0.5 };
  expect(heardShare(shore, { x: 1, y: 0.5 }, start, 0.08)).toBeGreaterThan(4);
  expect(heardShare(shore, { x: -0.3, y: 0.5 }, start, 0.08)).toBeLessThan(0.5);
});

test('the ground rumbles softer farther off, and as ever where the microphone starts', () => {
  const [start] = cityRumble([1, 1]),
    [far] = cityRumble([1, 1], { x: 0, y: 2, away: 250 }),
    [near] = cityRumble([1, 1], { x: 0, y: 2, away: 20 });
  expect(far.level).toBeLessThan(start.level);
  expect(near.level).toBeGreaterThan(start.level);
});

test('in a house of the town one hears what reaches the nearest side of it', () => {
  const houses = [[0.5, 0.5, 0.2, 0.1] as const];
  expect(outsideOf({ x: 0.5, y: 0.45 }, houses)!.y).toBeLessThan(0.4);
  expect(outsideOf({ x: 0.69, y: 0.5 }, houses)!.x).toBeGreaterThan(0.7);
  expect(outsideOf({ x: 0.2, y: 0.5 }, houses)).toBeUndefined();
});

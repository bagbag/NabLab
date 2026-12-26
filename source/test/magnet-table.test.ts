import { describe, expect, it } from 'vite-plus/test';

import type { FieldDocument, FieldGroupDefinition } from '../model/field-document';
import { brakeTrack, magnetTable } from '../model/magnet-scenes';
import {
  barMagnetField,
  dropMagnets,
  magnetPieces,
  magnetsAtRest,
  slideMagnets,
  type MagnetFall,
  type MagnetPiece,
} from '../runtime/magnet-table';

const piece = (id: string, x: number, y: number, rotation = 0, kind: MagnetPiece['kind'] = 'magnet') =>
  ({ id, kind, x, y, rotation, halfX: 0.34, halfY: 0.085, strength: 1 }) satisfies MagnetPiece;

function letGo(pieces: MagnetPiece[], seconds: number, held: readonly string[] = []) {
  const motion = magnetsAtRest();
  for (let t = 0; t < seconds; t += 1 / 120) {
    slideMagnets(pieces, motion, held, 1.86, 1 / 120);
  }
  return motion.speeds.size;
}

describe('magnet table', () => {
  it('gives the known field on the axis of a bar, out of its north end', () => {
    for (const d of [0.02, 0.1, 0.5]) {
      const [along, across] = barMagnetField(piece('a', 0, 0), 0.34 + d, 0);
      expect(along).toBeCloseTo((Math.atan(0.085 / d) - Math.atan(0.085 / (d + 0.68))) / Math.PI, 6);
      expect(across).toBeCloseTo(0, 9);
    }
  });

  it('snaps two magnets together end to end, and they then lie still', () => {
    const [a, b] = [piece('a', -0.45, 0, 0.3), piece('b', 0.45, 0.05, -0.2)];
    letGo([a, b], 3);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(0.68, 1);
    expect(Math.abs(a.rotation - b.rotation)).toBeLessThan(0.1);
    const before = [a, b].map((item) => ({ ...item }));
    letGo([a, b], 1);
    expect([a, b]).toEqual(before);
  });

  it('pushes like poles apart, turns one round, and holds what is far away', () => {
    const [a, b] = [piece('a', -0.4, 0), piece('b', 0.4, 0.02, Math.PI)];
    const far = piece('c', 0, 0.85);
    expect(letGo([a, b], 4, ['a'])).toBe(0);
    expect(a).toEqual(piece('a', -0.4, 0));
    expect(Math.cos(b.rotation) > 0 || b.x > 0.6).toBe(true);
    letGo([far, piece('d', 1.4, -0.8)], 1);
    expect(far).toEqual(piece('c', 0, 0.85));
  });

  it('comes to rest as a jammed heap of the strongest magnets', () => {
    const heap = Array.from({ length: 12 }, (_, k) => ({
      ...piece(`${k}`, -1.2 + 0.58 * (k % 5), -0.75 + 0.5 * Math.floor(k / 5), 1.7 * k),
      strength: 2,
    }));
    expect(letGo(heap, 6)).toBe(0);
  });

  it('never goes through iron or off the sheet', () => {
    const [a, iron, b] = [piece('a', -0.5, 0), piece('i', 0.27, 0, Math.PI / 2, 'bar'), piece('b', 0.9, 0)];
    letGo([a, iron, b], 3, ['b']);
    expect(iron).toEqual(piece('i', 0.27, 0, Math.PI / 2, 'bar'));
    expect(a.x + 0.34).toBeLessThan(0.27);
    const edge = piece('e', 1.8, 0.9);
    letGo([edge, piece('f', 1.2, 0.5, Math.PI)], 3);
    expect(Math.abs(edge.x)).toBeLessThan(1.86);
    expect(Math.abs(edge.y)).toBeLessThan(1);
  });
});

describe('magnetic brake', () => {
  const { objects, grid } = magnetTable('magnet-brake'),
    group = objects[1] as FieldGroupDefinition,
    root = { ...group, id: 'root', children: [grid, group] },
    frames = new Map([grid, ...group.children].map(({ id, frame }) => [id, frame])),
    pieces = () => magnetPieces({ root } as unknown as FieldDocument, grid, frames);
  /** Lets the scene's magnets fall, some of them left out, in frames of the given lengths, over and over. */
  const race = (
    lengths: readonly number[],
    only = ['magnet-a', 'magnet-b', 'magnet-c'],
    conductivity = 9,
    strength = 1,
    longest = 8,
  ) => {
    const falling = pieces()
        .filter(({ id, kind }) => kind !== 'magnet' || only.includes(id))
        .map((piece) => ({
          ...piece,
          strength: piece.strength * (piece.kind === 'magnet' ? strength : conductivity / 9),
        })),
      falls = new Map<string, MagnetFall>(),
      halfWay = new Map<string, number>();
    for (let k = 0, t = 0; t < longest; t += lengths[k++ % lengths.length]) {
      dropMagnets(falling, falls, [], lengths[k % lengths.length]);
      for (const { id, y } of falling) {
        if (y > 0.3 && !halfWay.has(id) && falls.has(id)) {
          halfWay.set(id, falls.get(id)!.speed);
        }
      }
    }
    return {
      watch: only.map((id) => falls.get(id)!.seconds),
      speed: only.map((id) => halfWay.get(id)!),
      landed: only.every((id) => falls.get(id)!.landed && falls.get(id)!.speed === 0),
    };
  };

  it('falls freely beside plastic and at the exact steady speed of endless plates beside metal', () => {
    const height = brakeTrack.floor - 0.13 - brakeTrack.start;
    expect(race([1 / 60], ['magnet-a']).watch[0]).toBeCloseTo(Math.sqrt(height / 2), 3);
    expect(Math.abs(race([1 / 60], ['magnet-b']).speed[0] / 0.429 - 1)).toBeLessThan(0.03);
    expect(Math.abs(race([1 / 60], ['magnet-c']).speed[0] / 0.27 - 1)).toBeLessThan(0.03);
  });

  it('gives the same race however long the frames take', () => {
    const usual = race([1 / 60]);
    expect(usual.landed).toBe(true);
    for (const lengths of [
      [1 / 10],
      [1 / 20],
      [1 / 30],
      [1 / 120],
      [1 / 240],
      [1 / 240, 1 / 12, 1 / 60, 1 / 25, 1 / 200, 1 / 15],
    ]) {
      race(lengths).watch.forEach((seconds, k) =>
        expect(Math.abs(seconds / usual.watch[k] - 1)).toBeLessThan(0.01),
      );
    }
  });

  it('keeps the order and the times at the ends of its sliders', () => {
    for (const [conductivity, strength] of [
      [18, 1.5],
      [18, 0.5],
      [2.25, 1.5],
      [2.25, 0.5],
    ]) {
      const all = ['magnet-a', 'magnet-b', 'magnet-c'],
        [slow, fast] = [1 / 10, 1 / 240].map((frame) => race([frame], all, conductivity, strength, 30));
      expect(slow.landed && fast.landed).toBe(true);
      expect(slow.watch).toEqual([...slow.watch].toSorted((a, b) => a - b));
      expect(slow.watch[2]).toBeGreaterThan(1.05 * slow.watch[0]);
      slow.watch.forEach((seconds, k) => expect(Math.abs(seconds / fast.watch[k] - 1)).toBeLessThan(0.02));
    }
  });

  it('is braked the less the further a strip is turned away', () => {
    const time = (turn: number) => {
      const falling = pieces()
          .filter(({ id, x, kind }) => id === 'magnet-c' || (kind === 'copper' && x < 1.1))
          .map((piece) => (piece.kind === 'copper' ? { ...piece, rotation: piece.rotation + turn } : piece)),
        falls = new Map<string, MagnetFall>();
      for (let t = 0; t < 8; t += 1 / 60) {
        dropMagnets(falling, falls, [], 1 / 60);
      }
      return falls.get('magnet-c')!.seconds;
    };
    expect(time(Math.PI)).toBeCloseTo(time(0), 6);
    expect(time(Math.PI / 2)).toBeLessThan(0.8 * time(0));
  });

  it('is timed anew from where the hand or an edit while paused puts a magnet', () => {
    const falling = pieces(),
      magnet = falling.find(({ id }) => id === 'magnet-a')!,
      falls = new Map<string, MagnetFall>();
    dropMagnets(falling, falls, [], 2);
    expect(falls.get('magnet-a')).toMatchObject({ landed: true });
    magnet.y = 0;
    dropMagnets(falling, falls, ['magnet-a'], 1 / 60);
    expect(magnet.y).toBe(0);
    expect(falls.get('magnet-a')).toMatchObject({ speed: 0, seconds: 0, landed: false });
    dropMagnets(falling, falls, [], 2);
    magnet.y = 0;
    dropMagnets(falling, falls, [], 1 / 60);
    expect(falls.get('magnet-a')!.landed).toBe(false);
    expect(falls.get('magnet-a')!.seconds).toBeCloseTo(1 / 60, 9);
  });
});

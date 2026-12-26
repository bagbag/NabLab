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
  it('counts the magnets first, so that one added last feels the currents too', () => {
    const { objects, grid } = magnetTable('magnet-brake'),
      pieces = objects[1] as FieldGroupDefinition,
      group = { ...pieces, children: [...pieces.children.slice(1), pieces.children[0]] },
      root = { ...pieces, id: 'root', children: [grid, group] },
      frames = new Map([grid, ...group.children].map(({ id, frame }) => [id, frame]));
    const kinds = magnetPieces({ root } as unknown as FieldDocument, grid, frames).map(({ kind }) => kind);
    expect(kinds.slice(0, 4)).toEqual(['magnet', 'magnet', 'magnet', 'plastic']);
  });

  const lane = (): MagnetPiece => ({ ...piece('a', 0, 0, -Math.PI / 2), halfX: 0.13, halfY: 0.09 });
  const drag = 10,
    /** What a metal does whose push grows with speed: 4 / `drag` table units a second in the end. */
    push = (speed: number) => [{ x: 0, y: -(3.18e-3 / 4) * drag * speed, speed: { x: 0, y: speed } }];

  it('drops from the start line once the currents are known, and stops the watch at the floor', () => {
    const magnet = lane(),
      falls = new Map<string, MagnetFall>();
    dropMagnets([magnet], falls, [], undefined, 0.5);
    expect(magnet.y).toBe(brakeTrack.start);
    for (let t = 0; t < 3; t += 1 / 60) {
      dropMagnets([magnet], falls, [], [], 1 / 60);
    }
    const height = brakeTrack.floor - 0.13 - brakeTrack.start;
    expect(magnet.y).toBeCloseTo(brakeTrack.floor - 0.13, 9);
    expect(falls.get('a')).toMatchObject({ landed: true, speed: 0 });
    expect(falls.get('a')!.seconds).toBeCloseTo(Math.sqrt((2 * height) / 4), 2);
    // Moved up while the scene was paused, it falls and is timed anew.
    magnet.y = 0;
    dropMagnets([magnet], falls, [], [], 1 / 60);
    expect(falls.get('a')!.landed).toBe(false);
    expect(falls.get('a')!.seconds).toBeCloseTo(1 / 60, 9);
  });

  it('reaches a steady speed though the push comes late, and starts anew from the hand', () => {
    const magnet = lane(),
      falls = new Map<string, MagnetFall>(),
      late = [0, 0, 0];
    for (let k = 0; k < 40; k++) {
      dropMagnets([magnet], falls, [], push(late.shift()!), 1 / 60);
      late.push(falls.get('a')!.speed);
    }
    expect(falls.get('a')!.speed).toBeCloseTo(4 / drag, 1);
    dropMagnets([magnet], falls, ['a'], push(1), 1 / 60);
    expect(falls.get('a')).toMatchObject({ speed: 0, seconds: 0, landed: false });
  });
});

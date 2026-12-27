import { describe, expect, it } from 'vite-plus/test';

import type { FieldDocument, FieldGroupDefinition } from '../model/field-document';
import { brakeTrack, magnetTable } from '../model/magnet-scenes';
import { barMagnetField, ironOf, ironPulls, push } from '../runtime/magnet-forces';
import {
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
    slideMagnets(pieces, motion, { fixed: held, halfWidth: 1.86 }, 1 / 120);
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

  it('knocks once as two magnets jump together, and not as they lie', () => {
    const magnets = [piece('a', -0.45, 0, 0.3), piece('b', 0.45, 0.05, -0.2)],
      motion = magnetsAtRest(),
      hits = Array.from({ length: 360 }, () =>
        slideMagnets(magnets, motion, { halfWidth: 1.86 }, 1 / 120),
      ).flat();
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThan(4);
    expect(hits[0].on).toBe('magnet');
    expect(hits[0].energy).toBeGreaterThan(0.3);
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

  it('never goes through wood that is held, or off the sheet', () => {
    const [a, iron, b] = [piece('a', -0.5, 0), piece('i', 0.27, 0, Math.PI / 2, 'bar'), piece('b', 0.9, 0)];
    letGo([a, iron, b], 3, ['b', 'i']);
    expect(iron).toEqual(piece('i', 0.27, 0, Math.PI / 2, 'bar'));
    expect(a.x + 0.34).toBeLessThan(0.27);
    const edge = piece('e', 1.8, 0.9);
    letGo([edge, piece('f', 1.2, 0.5, Math.PI)], 3);
    expect(Math.abs(edge.x)).toBeLessThan(1.86);
    expect(Math.abs(edge.y)).toBeLessThan(1);
  });
});

describe('iron on the magnet table', () => {
  const permeability = 100,
    chi = (permeability - 1) / (permeability + 1);
  const bar = (id: string, x: number, y: number, rotation = 0): MagnetPiece => ({
    ...piece(id, x, y, rotation, 'bar'),
    halfX: 0.3,
    halfY: 0.06,
  });
  const disc = (id: string, x: number, y: number, radius: number): MagnetPiece => ({
    ...piece(id, x, y, 0, 'disc'),
    halfX: radius,
    halfY: radius,
  });
  /** Lets the pieces go, and moves one by hand: `way` is where the hand is, in x. */
  const play = (
    pieces: MagnetPiece[],
    seconds: number,
    held?: string,
    way: (seconds: number) => number = () => 0,
    mu = permeability,
    motion = magnetsAtRest(),
  ) => {
    const inHand = pieces.find(({ id }) => id === held);
    for (let k = 0; k < seconds * 60; k++) {
      if (inHand) {
        inHand.x += way((k + 1) / 60) - way(k / 60);
      }
      slideMagnets(pieces, motion, { held: held ? [held] : [], halfWidth: 1.6, permeability: mu }, 1 / 60);
    }
    return motion;
  };

  it('is pulled as the circle theorem says, near and far, and pulls back as hard', () => {
    const radius = 0.15;
    for (const gap of [0.05, 0.1, 0.3, 0.6]) {
      const magnet = piece('m', radius + gap + 0.34, 0.04, Math.PI),
        [iron, other] = ironPulls([disc('d', 0, 0, radius)], [magnet], permeability, new Map());
      // Every pole of the magnet has an image in the circle and the opposite one at its middle.
      const poles = [1, -1].flatMap((end) =>
        Array.from({ length: 100 }, (_, k) => ({
          x: magnet.x - end * 0.34,
          y: 0.04 + 0.085 * ((2 * k + 1) / 100 - 1),
          pole: (end * 0.17) / 100,
        })),
      );
      let exact = 0;
      for (const at of poles) {
        for (const { x, y, pole } of poles) {
          const s = radius ** 2 / (x * x + y * y);
          for (const [u, v, image] of [
            [s * x - at.x, s * y - at.y, -chi * pole],
            [-at.x, -at.y, chi * pole],
          ]) {
            exact += (push * at.pole * image * u) / (2 * Math.PI * (u * u + v * v));
          }
        }
      }
      expect(iron.x / exact).toBeGreaterThan(0.92);
      expect(iron.x / exact).toBeLessThan(1.02);
      expect(Math.abs(iron.turn)).toBeLessThan(1e-3 * iron.x);
      expect(iron.x + other.x).toBeCloseTo(0, 9);
      expect(iron.y + other.y).toBeCloseTo(0, 9);
    }
  });

  it('turns into the field as an ellipse does', () => {
    // So big and so far that its field is even over the iron.
    const magnet = { ...piece('m', -40, 0), halfX: 20, halfY: 30 },
      [field] = barMagnetField(magnet, 0, 0),
      [a, b] = [0.25, 0.05];
    for (const angle of [0.35, 0.8, 1.2]) {
      const iron = { ...bar('e', 0, 0, angle), halfX: a, halfY: b },
        points = Array.from(
          { length: 48 },
          (_, k) => [a * Math.cos((k * Math.PI) / 24), b * Math.sin((k * Math.PI) / 24)] as const,
        ),
        shape = ['bar', a, b, permeability].join(' '),
        memory = new Map([['e', ironOf(shape, points, permeability)]]),
        along = (axis: number, other: number) =>
          (permeability - 1) / (1 + (other / (axis + other)) * (permeability - 1));
      const exact =
        push * Math.PI * a * b * field ** 2 * Math.cos(angle) * Math.sin(angle) * (along(b, a) - along(a, b));
      expect(ironPulls([iron], [magnet], permeability, memory)[0].turn / exact).toBeCloseTo(1, 1);
    }
  });

  it('jumps to a magnet along the line of symmetry and then lies still', () => {
    const [magnet, iron] = [piece('m', 0.74, 0), bar('b', 0, 0)];
    const motion = play([magnet, iron], 1.5);
    expect(magnet.x - iron.x).toBeCloseTo(0.64, 2);
    // The lighter one comes further.
    expect(0.74 - magnet.x).toBeGreaterThan(0.01);
    expect(iron.x).toBeGreaterThan(2 * (0.74 - magnet.x));
    for (const { y, rotation } of [magnet, iron]) {
      expect(Math.abs(y)).toBeLessThan(1e-4);
      expect(Math.abs(rotation)).toBeLessThan(1e-3);
    }
    expect(motion.resting).not.toBe('');
  });

  it('never moves without a magnet near, nor as wood', () => {
    const alone = [
        bar('a', 0, 0, 0.4),
        bar('b', 0.6, 0.4, 1),
        disc('d', -0.5, 0.1, 0.12),
        piece('m', 1.2, -0.6),
      ],
      wood = [bar('a', 0, 0), piece('m', 0.65, 0)];
    for (const [pieces, mu] of [
      [alone, permeability],
      [wood, 1],
    ] as const) {
      const before = pieces.map((item) => ({ ...item }));
      play([...pieces], 2, undefined, undefined, mu);
      expect(pieces).toEqual(before);
    }
  });

  it('does not budge at first when pulled off by hand, then comes off and leaves the magnet where it was', () => {
    for (const other of [bar('b', 0, 0), piece('b', -0.04, 0)]) {
      const pieces = [piece('m', 0.64, 0), other];
      const motion = play(pieces, 0.5);
      const [magnet, from] = [pieces[0].x, other.x];
      let budged = 0;
      play(
        pieces,
        1,
        'b',
        (t) => {
          budged ||= from - other.x > 0.02 ? t : 0;
          return -0.4 * Math.min(1, t / 0.8);
        },
        permeability,
        motion,
      );
      expect(budged).toBeGreaterThan(0.1);
      expect(from - other.x).toBeCloseTo(0.4, 2);
      expect(pieces[0].x).toBeCloseTo(magnet, 3);
    }
  });

  it('goes along with a magnet that the hand drags', () => {
    const [magnet, iron] = [piece('m', 0.64, 0), bar('b', 0, 0)];
    const motion = play([magnet, iron], 0.5);
    play([magnet, iron], 1, 'm', (t) => 0.4 * Math.min(1, t / 0.8), permeability, motion);
    expect(magnet.x).toBeCloseTo(1.04, 2);
    expect(magnet.x - iron.x).toBeCloseTo(0.64, 2);
  });

  it('lies still while the first magnet of the scene swings', () => {
    const { objects, grid } = magnetTable('magnet-table'),
      root = { ...objects[1], id: 'root', children: [...objects] } as FieldGroupDefinition,
      frames = new Map(
        [grid, ...(objects[1] as FieldGroupDefinition).children].map(({ id, frame }) => [id, frame]),
      ),
      pieces = magnetPieces({ root } as unknown as FieldDocument, grid, frames),
      iron = pieces.find(({ kind }) => kind === 'bar')!,
      before = { ...iron };
    for (let turn = 0; turn < 1.95; turn += 0.1) {
      const swung = pieces.map((item) => ({
        ...item,
        rotation: item.rotation - (item.id === 'magnet-a' ? turn : 0),
      }));
      slideMagnets(swung, magnetsAtRest(), { fixed: ['magnet-a'], halfWidth: 1.6, permeability }, 0.1);
      expect(swung[pieces.indexOf(iron)]).toEqual(before);
    }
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

  it('knocks on the floor once for each magnet, the harder the less it was braked', () => {
    const falling = pieces(),
      falls = new Map<string, MagnetFall>(),
      hits = Array.from({ length: 480 }, () => dropMagnets(falling, falls, [], 1 / 60)).flat(),
      first = brakeTrack.lanes.map((x) => hits.find((hit) => Math.abs(hit.x - x) < 0.01)!.energy);
    expect(first).toEqual([...first].toSorted((a, b) => b - a));
    // A fall without a brake: its whole height.
    expect(first[0]).toBeCloseTo(4 * (brakeTrack.floor - 0.13 - brakeTrack.start), 0);
    expect(hits.length).toBeLessThan(7);
    expect(hits.every(({ on }) => on === 'floor')).toBe(true);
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

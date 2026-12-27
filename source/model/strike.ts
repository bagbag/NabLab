/** Strikes over the valley of thunder-scene.ts: a grown bolt brought to a place, and the channels that feed it in the cloud. */
import { cloudBase, type BoltPiece } from './bolt';
import { draws } from './sound-tools';
import { landHeight, rockDepth, type Mountain } from './thunder-scene';

/** Pieces in metres from the picture's middle and above the ground; `after` is when they light, in seconds from the flash, `inside`
 * whether they run in the cloud. */
export type StrikePiece = BoltPiece & Readonly<{ after: number; inside: boolean }>;
export type Strike = Readonly<{
  pieces: readonly StrikePiece[];
  /** Charges that run down the main channel one after the other: seconds from the flash, and energy. */
  strokes: readonly (readonly [after: number, energy: number])[];
}>;
type Point = readonly [x: number, y: number];

/** No main channel comes nearer to the house, in metres. */
export const nearest = 60;
/** Metres above the ground from which on a click means the cloud. */
export const cloudFrom = 1300;
/** Where channels in the cloud run, in metres above the ground. */
const cloudRoom = [cloudBase + 20, 2150] as const;

/** Moves and turns pieces; `ways` keeps the branches of several bolts apart. */
const moved = (
  pieces: readonly BoltPiece[],
  to: (at: Point) => Point,
  more: (piece: BoltPiece) => Partial<StrikePiece> = () => ({}),
): StrikePiece[] =>
  pieces.map((piece) => ({
    ...piece,
    after: 0,
    inside: false,
    ...more(piece),
    from: to(piece.from),
    to: to(piece.to),
  }));

/**
 * A grown bolt laid into the cloud, from `at` to one `side`, as wide as `stretch` times it was high. Its branches light one
 * after the other, as the charge of new parts of the cloud flows off (0 to 0.8 s after the flash).
 */
function laid(
  bolt: readonly BoltPiece[],
  at: Point,
  side: number,
  stretch: number,
  random: () => number,
): StrikePiece[] {
  const root = bolt[0].from,
    lights = new Map([[0, 0]]),
    [low, high] = cloudRoom,
    floor = Math.min(low, at[1]),
    level = low + (high - low) * (0.25 + 0.5 * random());
  return moved(
    // Twigs are lost in the cloud, to eye and ear.
    bolt.filter(({ energy, way }) => !way || energy > 0.11),
    ([x, y]) => {
      const along = stretch * (cloudBase - y),
        rise = Math.min(1, along / 700),
        ease = rise * rise * (3 - 2 * rise),
        up = at[1] + ease * (level - at[1]) + 0.7 * (x - root[0]) - floor,
        over = Math.abs(up) % (2 * (high - floor));
      return [
        at[0] + side * along,
        // It turns back where the cloud ends; held there, it would run dead straight.
        floor + Math.min(over, 2 * (high - floor) - over),
      ];
    },
    ({ way, energy }) => {
      if (!lights.has(way)) {
        lights.set(way, 0.8 * random() ** 2);
      }
      return { inside: true, after: lights.get(way)!, energy: way ? energy : 0.7 };
    },
  );
}

/**
 * Three to five strokes are usual and one in five flashes has only one, with 60 ms between them (Rakov, Uman and
 * Thottappillil, J. Geophys. Res. 99, 10745, 1994).
 */
function strokes(random: () => number): Strike['strokes'] {
  const list: (readonly [number, number])[] = [[0, 1]];
  for (let left = random() < 0.2 ? 0 : Math.floor(1 + 5 * random()); left > 0; left--) {
    list.push([list.at(-1)![0] + 0.06 * 2 ** (2 * random() - 1), 0.2 + 0.5 * random()]);
  }
  return list;
}

/** A strike from the cloud through a place, on to the land below it. Three bolts go into it. */
export function groundStrike(
  [bolt, ...fed]: readonly (readonly BoltPiece[])[],
  [x, y]: Point,
  mountains: readonly Mountain[],
  house: number,
  seed: number,
): Strike {
  const random = draws(seed).even,
    flip = random() < 0.5 ? -1 : 1,
    height = Math.max(y, landHeight(mountains, x)),
    main = bolt.filter(({ way }) => !way);
  const crossed = main.find(({ to }) => to[1] <= height) ?? main.at(-1)!,
    share = Math.min(1, (crossed.from[1] - height) / (crossed.from[1] - crossed.to[1] || 1));
  let shift = x - flip * (crossed.from[0] + Math.max(0, share) * (crossed.to[0] - crossed.from[0]));
  const foot = main.at(-1)!.to[0] * flip + shift - house;
  // Beside the house, not into it.
  if (Math.abs(foot) < nearest) {
    shift += (foot < 0 ? -nearest : nearest) - foot;
  }
  const lands = new Set<number>();
  const own = moved(bolt, ([u, v]) => [flip * u + shift, v]).filter(({ from, to, way }) => {
    // A branch ends where it meets the land.
    if (!lands.has(way) && rockDepth(mountains, ...from) >= 0 && to[1] < cloudBase - 50) {
      lands.add(way);
    }
    return !lands.has(way);
  });
  const end = own.findLast(({ way }) => !way)!.to[0];
  // Before the stroke lands, the ground around it reaches up with short channels of its own.
  const ways: BoltPiece[][] = [];
  bolt.forEach((piece) => (ways[piece.way] ??= []).push(piece));
  const twigs = ways
    .filter((pieces) => pieces.length > 1 && pieces.length < 5)
    .slice(0, 40)
    .flatMap((pieces) => {
      const at = end + 500 * (random() - 0.5),
        [u, v] = pieces[0].from,
        up = landHeight(mountains, at),
        // They come up only just before the bolt lands.
        light = { energy: 0.03 + 0.05 * random(), after: -0.004 * random(), born: 0.95 };
      return moved(
        pieces,
        ([a, b]) => [at + 0.5 * (a - u), up + 0.6 * Math.abs(b - v)],
        () => light,
      );
    });
  const top = own[0].from;
  return {
    pieces: [
      ...own,
      ...twigs,
      ...fed.flatMap((next, k) => laid(next, top, k % 2 ? 1 : -1, 1 + 1.3 * random(), random)),
    ],
    strokes: strokes(random),
  };
}

/** Metres from a place to the nearest strong channel, whose thunder comes first. */
export const strikeDistance = (strike: Strike, [x, y]: Point): number =>
  Math.min(
    ...strike.pieces
      .filter(({ energy }) => energy > 0.3)
      .map(({ from: [a, b], to: [c, d] }) => Math.hypot((a + c) / 2 - x, (b + d) / 2 - y)),
  );

/** A strike inside and between the clouds, to both sides of a place. Two bolts go into it. */
export function cloudStrike(bolts: readonly (readonly BoltPiece[])[], [x, y]: Point, seed: number): Strike {
  const random = draws(seed).even;
  return {
    pieces: bolts.flatMap((bolt, k) =>
      laid(bolt, [x, Math.max(cloudFrom, y)], k % 2 ? 1 : -1, 0.8 + 1.1 * random(), random),
    ),
    strokes: [[0, 1]],
  };
}

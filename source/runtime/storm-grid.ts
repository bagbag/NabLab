import type { BoltPiece } from '../model/bolt';
import type { SceneSounding, ThunderRecipe } from '../model/scene-hearing';
import { cloudFrom, cloudStrike, groundStrike, type Strike } from '../model/strike';
import { echoPoints, type EchoPoint } from '../model/thunder-echo';
import {
  thunderGround,
  thunderMetres,
  thunderPlaces,
  thunderX,
  type Mountain,
  type ThunderPlaces,
} from '../model/thunder-scene';
import type { GridAdapter } from './grid-webgpu';

/** Strikes that the picture shows at once; one more takes the place of the oldest. */
export const shownStrikes = 4;
/** Seconds that a bolt grows down before it flashes. In nature that takes a hundredth of a second. */
export const leaderSeconds = 0.15;
/** Strikes that may sound at once, and seconds after which the last of one has died away. */
const heardStrikes = 8;
export const heardSeconds = 40;
/** Bolts kept ready: a series of three to the ground takes nine. */
const ready = 9;

/** A strike as it runs; its sound starts at its flash. */
export type RunningStrike = Readonly<{
  slot: number;
  /** The first of its series, struck where the click asked. */
  first: boolean;
  sound: SceneSounding<ThunderRecipe>;
  /** Where its light sits: metres right of the picture's middle and above the ground. */
  light: readonly [x: number, y: number];
  /** Where its lowest light sits, in the same metres. */
  foot: readonly [x: number, y: number];
  /** 16 points along its main channel in those metres, two in each: its front is what this sends out. */
  channel: readonly (readonly [x: number, y: number, x2: number, y2: number])[];
  /** The point of those that a second line starts with, 0 for none. */
  leap: number;
  /** Where the mountains, as its thunder found them, send it back from (`model/thunder-echo.ts`). */
  echo: readonly EchoPoint[];
}>;
export type StormPicture = Readonly<{
  since: number;
  strikes: readonly RunningStrike[];
  /** Where things stand now: the land for the strikes to come, the microphone for those that sound too. */
  look(mountains: readonly Mountain[], listener: ThunderPlaces['listener']): void;
}>;

/** What a click or the storm asks for: its place and the bolts that go into it, so that it can come again. */
type Aim = Readonly<{
  /** Seconds after the first of its series. */
  after: number;
  seed: number;
  bolts: readonly (readonly BoltPiece[])[];
  /** Metres right of the picture's middle and above the ground. */
  at: readonly [x: number, y: number];
}>;

const chance = () => Math.floor(2 ** 32 * Math.random());
/** Even in the logarithm. */
const between = (low: number, high: number) => low * (high / low) ** Math.random();
const inCloud = ([, y]: Aim['at']) => y > cloudFrom;

/**
 * The grid of a valley under thunderclouds: its strikes run on the grid that solves the sound (`grid-solvers/sound.ts`),
 * one after the other or at once. Nothing strikes until a click, `again` or the setting `storm` asks for it.
 */
export function withStorm(grid: GridAdapter): GridAdapter {
  const stock: (readonly BoltPiece[])[] = [],
    wanted: Aim['at'][] = [],
    /** What the grid still gets of the running strikes, and when. */
    due: Readonly<{ at: number; items: readonly number[] }>[] = [];
  let worker: Worker | undefined,
    growing = 0,
    last: readonly Aim[] = [],
    planned: (Aim & Readonly<{ start: number }>)[] = [],
    strikes: RunningStrike[] = [],
    count = 0,
    next = 0,
    mountains: readonly Mountain[] = [],
    listener: ThunderPlaces['listener'] = [0, 0];
  /** By its bolts, the last sound of a strike, which holds until something has moved. */
  const sounds = new WeakMap<Aim['bolts'], ThunderRecipe>();
  const grow = () => {
    if (!worker) {
      worker = new Worker(new URL('./bolt-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<readonly BoltPiece[]>) => {
        growing--;
        stock.push(data);
      };
    }
    for (; stock.length + growing < ready; growing++) {
      worker.postMessage(chance());
    }
  };
  const needs = (at: Aim['at']) => (inCloud(at) ? 2 : 3);
  /**
   * A strike at a place, and to the ground by chance more within a second; undefined until enough bolts are grown. One in
   * the clouds stays alone: it already runs to both sides.
   */
  const series = (at: Aim['at']): Aim[] | undefined => {
    const places = [at];
    for (let more = inCloud(at) ? 0 : seriesOf(Math.random()) - 1; more > 0; more--) {
      const side = Math.random() < 0.5 ? -1 : 1,
        far = at[0] + side * between(300, 1800);
      places.push([
        Math.abs(far) > 1700 ? at[0] - Math.sign(far) * between(300, 1200) : far,
        Math.random() < 0.3 ? 1600 + 200 * Math.random() : 200,
      ]);
    }
    if (stock.length < places.reduce((sum, place) => sum + needs(place), 0)) {
      return undefined;
    }
    let after = 0;
    return places.map((place, k) => {
      after += k && 0.1 + 0.4 * Math.random();
      return { after, seed: chance(), bolts: stock.splice(0, needs(place)), at: place };
    });
  };
  const start = (aims: readonly Aim[]) => {
    last = aims;
    planned.push(...aims.map((aim) => ({ ...aim, start: grid.since + aim.after })));
  };
  const strikeNow = (aim: Aim) => {
    const { at, bolts, seed } = aim,
      strike = inCloud(at)
        ? cloudStrike(bolts, at, seed)
        : groundStrike(bolts, at, mountains, listener[0], seed),
      places = thunderPlaces(strike, mountains, listener),
      before = sounds.get(bolts),
      of =
        before && JSON.stringify(before.places) === JSON.stringify(places)
          ? before
          : ({ kind: 'thunder', places } as const),
      slot = count++ % shownStrikes,
      main = mainChannel(strike),
      flash = grid.since + leaderSeconds;
    sounds.set(bolts, of);
    strikes = [
      ...strikes.slice(1 - heardStrikes),
      {
        slot,
        first: !aim.after,
        sound: { at: flash, of, same: aim },
        light: inCloud(at) ? at : [strike.pieces[0].from[0], 1560],
        foot: inCloud(at) ? at : strike.pieces.findLast(({ way, inside }) => !way && !inside)!.to,
        ...main,
        echo: echoPoints(mountains, main.channel),
      },
    ];
    due.push(
      { at: -1, items: strikeItems(strike.pieces, slot, 'marks') },
      ...pushes(strike).map(({ after, pieces }, k) => ({
        at: flash + after,
        items: strikeItems(pieces, slot, k ? 'pushes' : 'flashes'),
      })),
    );
    due.sort((a, b) => a.at - b.at);
  };
  const preparePokes: GridAdapter['preparePokes'] = (pokes) => {
    const places = pokes.map(({ x, y }) => [thunderX(x), (thunderGround - y) * thunderMetres] as const);
    return () => void wanted.push(...places);
  };
  grow();
  return Object.create(
    grid,
    Object.getOwnPropertyDescriptors({
      get storm(): StormPicture {
        return {
          since: grid.since,
          strikes,
          look: (land, [x, y]) => {
            mountains = land;
            if (x === listener[0] && y === listener[1]) {
              return;
            }
            listener = [x, y];
            strikes = strikes.map((strike) => {
              const { sound } = strike,
                places = { ...sound.of.places, listener };
              return { ...strike, sound: { ...sound, of: { kind: 'thunder', places } } };
            });
          },
        };
      },
      preparePokes,
      poke(...[pokes, world]: Parameters<GridAdapter['poke']>) {
        preparePokes(pokes, world)();
      },
      trigger(event: string) {
        if (event === 'again' && last.length) {
          start(last);
        } else if (event === 'again') {
          wanted.push([-100, 600]);
        }
      },
      restart(sceneTime: number) {
        wanted.length = due.length = next = 0;
        planned = [];
        strikes = [];
        grid.restart(sceneTime);
      },
      advance(...[seconds, ...rest]: Parameters<GridAdapter['advance']>) {
        const { since, definition } = grid;
        if (!definition.params.storm) {
          next = 0;
        } else if (!next) {
          next = since + between(0.3, 2);
        } else if (since >= next) {
          next = since + between(3, 20);
          wanted.push([
            3000 * (Math.random() - 0.5),
            Math.random() < cloudShare ? 1550 + 250 * Math.random() : 300,
          ]);
        }
        const aims = wanted.length ? series(wanted[0]) : undefined;
        if (aims) {
          wanted.shift();
          start(aims);
        }
        grow();
        const now = planned.filter((aim) => aim.start <= since);
        planned = planned.filter((aim) => aim.start > since);
        now.forEach(strikeNow);
        if (strikes.some(({ sound }) => since - sound.at > heardSeconds)) {
          strikes = strikes.filter(({ sound }) => since - sound.at <= heardSeconds);
        }
        // One a frame, since each may fill the buffer.
        if (due.length && due[0].at <= since) {
          grid.poke([{ x: 0, y: 0, amplitude: 1, items: due.shift()!.items }], {
            x: 0,
            y: 0,
            size: 1,
            rotation: 0,
          });
        }
        return grid.advance(seconds, ...rest);
      },
      dispose() {
        worker?.terminate();
        grid.dispose();
      },
    }),
  ) as GridAdapter;
}

/** Of the flashes in a storm, how many stay in the clouds (Boccippio et al., Mon. Weather Rev. 129, 108, 2001). */
const cloudShare = 0.75;
/**
 * How many places a flash to the ground hits, for an even draw: up to half of them hit two or more, 1.6 on average
 * (Rakov, http://www.rakov.ece.ufl.edu/review1995.htm).
 */
const seriesOf = (draw: number) => (draw < 0.5 ? 1 : draw < 0.88 ? 2 : 3);

type Piece = Strike['pieces'][number];
/**
 * 16 points that keep the main channel's bends. In the clouds three channels leave one place: two make one line, the third
 * another, and `leap` is the point it starts with. 0 where there is one line.
 */
export function mainChannel({ pieces }: Strike): Pick<RunningStrike, 'channel' | 'leap'> {
  const down = pieces.filter(({ way, inside }) => !way && !inside),
    runs: (readonly [number, number])[][] = [];
  (down.length ? down : pieces.filter(({ way }) => !way)).forEach(({ from, to }) => {
    const end = runs.at(-1)?.at(-1);
    if (!end || Math.hypot(from[0] - end[0], from[1] - end[1]) > 1) {
      runs.push([from]);
    }
    runs.at(-1)!.push(to);
  });
  const [one, two = [], three = []] = runs,
    line = two.length ? [...one.toReversed(), ...two] : one,
    points = [...line, ...three],
    kept = [0, line.length - 1, ...(three.length ? [line.length, points.length - 1] : [])];
  // Always the one farthest off the lines so far.
  while (kept.length < 16) {
    let most = -1,
      next = 0;
    for (let k = 1; k < kept.length; k++) {
      const [ax, ay] = points[kept[k - 1]],
        [bx, by] = points[kept[k]],
        long = Math.hypot(bx - ax, by - ay) || 1;
      for (let i = kept[k - 1] + 1; i < kept[k]; i++) {
        const off = Math.abs((points[i][0] - ax) * (by - ay) - (points[i][1] - ay) * (bx - ax)) / long;
        if (off > most) {
          most = off;
          next = i;
        }
      }
    }
    // A channel of fewer points repeats its end.
    kept.push(most < 0 ? points.length - 1 : next);
    kept.sort((a, b) => a - b);
  }
  return {
    channel: Array.from(
      { length: 8 },
      (_, k) => [...points[kept[2 * k]], ...points[kept[2 * k + 1]]] as const,
    ),
    leap: three.length ? kept.indexOf(line.length) : 0,
  };
}
/** Which pieces push the air together: the channel's at the flash and at every later stroke, a cloud's as they light. */
function pushes({ pieces, strokes }: Strike) {
  const groups = new Map<number, Piece[]>([[0, []]]);
  pieces.forEach((piece) => {
    const at = Math.round(10 * Math.max(0, piece.after)) / 10;
    groups.set(at, [...(groups.get(at) ?? []), piece]);
  });
  const main = pieces.filter(({ way, after }) => !way && !after);
  return [
    ...[...groups].map(([after, group]) => ({ after, pieces: group })),
    ...strokes.slice(1).map(([after, energy]) => ({
      after,
      pieces: main.map((piece) => ({ ...piece, energy: Math.sqrt(energy) * piece.energy })),
    })),
  ].sort((a, b) => a.after - b.after);
}

const inGroup = 8;
/** Items the grid takes at once, four floats each. */
export const strikeRoom = 4095;
/**
 * The pieces for `sound_poke` (fields/grid-sound.wgsl): what they do and to which strike's marks, then groups of 8 under
 * the box that holds them.
 */
export function strikeItems(
  pieces: readonly Piece[],
  slot: number,
  what: 'pushes' | 'flashes' | 'marks',
): readonly number[] {
  const groups = Array.from(
    {
      length: Math.min(Math.floor((strikeRoom - 1) / (1 + 2 * inGroup)), Math.ceil(pieces.length / inGroup)),
    },
    (_, k) => {
      const own = pieces.slice(inGroup * k, inGroup * (k + 1)),
        ends = own.flatMap(({ from, to }) => [from, to]),
        xs = ends.map(([x]) => x),
        ys = ends.map(([, y]) => y);
      return [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
        ...Array.from({ length: inGroup }, (__, i) => own[i] ?? own.at(-1)!).flatMap((piece, i) => [
          ...piece.from,
          ...piece.to,
          // A repeat that fills the group must not push twice.
          i < own.length ? piece.energy ** 2 : 0,
          ...lightOf(piece),
          0,
        ]),
      ];
    },
  );
  return [['pushes', 'flashes', 'marks'].indexOf(what), slot, groups.length, 0, ...groups.flat()];
}
/** How the picture lights a piece, 0 to 2 a channel in the cloud, 3 to 6 a branch, 7 the main one; and when, in eighths. */
function lightOf({ energy, way, inside, after, born }: Piece): readonly [level: number, when: number] {
  const over = (steps: readonly number[]) => steps.filter((least) => energy >= least).length;
  return [
    inside ? over([0.2, 0.5]) : way ? 3 + over([0.08, 0.16, 0.3]) : 7,
    Math.min(7, Math.floor(8 * (inside ? after / 0.8 : born))),
  ];
}

/** Light of a strike `age` seconds after its flash, about 1 at the flash: each stroke's own, dying away. */
export function flashOf({ strokes, pieces }: Strike, age: number): number {
  if (age < 0) {
    return 0;
  }
  // One soft light for eyes that asked for calm.
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return 0.35 * Math.min(1, age / 0.2) * Math.exp(-3.5 * age);
  }
  const lit = new Map(strokes);
  pieces.forEach(({ inside, after, energy }) => {
    if (inside && energy > 0.3) {
      lit.set(after, energy);
    }
  });
  return [...lit].reduce(
    (sum, [after, energy]) => sum + (age >= after ? energy * Math.exp(-9 * (age - after)) : 0),
    0.4 * Math.exp(-3.5 * age),
  );
}

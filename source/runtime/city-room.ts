import { cityKinds } from '../model/city-block';
import { frontOf, type MicrophonePlace, type Room } from '../model/microphone';
import type { CityPicture } from './city-grid';
import type { GridAdapter } from './grid-webgpu';
import { readWords } from './read-words';
import type { WebGpuContext } from './webgpu-context';

/** The front of a room in metres. */
const wide = 5,
  tall = 3.5;
/** Metres that a piece is off its place in the front at which it no longer closes it. */
const gone = 1;
/** Metres that a front as a whole leans or sinks at which its room begins to be left behind, and is. */
const leaves = [2, 4] as const;
/** Words of a piece, and the bit that says it is no more (fields/city.wgsl). */
const words = 8,
  goneBit = 128;
/** Scene seconds between two looks. */
const lookSeconds = 0.06;

/** The words of these pieces, those of neighbours together. */
function runsOf(pieces: readonly number[]) {
  const runs: { word: number; count: number }[] = [];
  for (const i of pieces) {
    const last = runs.at(-1);
    if (last && last.word + last.count === words * i) {
      last.count += words;
    } else {
      runs.push({ word: words * i, count: words });
    }
  }
  return runs;
}

const median = (values: readonly number[]) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** What of a front stands: `stands` by the pieces in it, of which it has `area` square metres. */
function roomOf(
  { kind, side }: CityPicture['block'],
  pieces: readonly number[],
  stands: (k: number) => boolean,
  area: number,
): Room {
  const left = { glass: 0, panel: 0, wall: 0 };
  let frame = 0,
    framed = 0,
    built = 0;
  pieces.forEach((i, k) => {
    const of = frontOf(cityKinds[kind[i]]),
      share = side ** 2 / area,
      own = stands(k) ? share : 0;
    built += share;
    left[of] += own;
    if (of === 'wall') {
      frame += own;
      framed += share;
    }
  });
  const shut = left.glass + left.panel + left.wall,
    over = Math.max(1, shut);
  return {
    glass: left.glass / over,
    panel: left.panel / over,
    wall: left.wall / over,
    open: Math.max(0, 1 - shut),
    // A bare frame is hardly a room.
    room: framed && Math.min(1, built) * (frame / framed),
  };
}

/** The room round a microphone in the city: what of its front still stands is read back now and then. */
export function createCityRoom(context: WebGpuContext) {
  let of:
      | {
          block: CityPicture['block'];
          house: CityPicture['buildings'][number];
          key: string;
          pieces: readonly number[];
          area: number;
        }
      | undefined,
    room: Room | undefined,
    asked = -Infinity,
    pending = false;
  return (
    grid: GridAdapter,
    { block, buildings, street, width }: CityPicture,
    place: MicrophonePlace | undefined,
  ) => {
    const { since } = grid,
      x = place && place.x + width / 2,
      house =
        place &&
        place.away < 5 &&
        buildings.find(({ left, right, height }) => x! > left && x! < right && place.y < height);
    if (!house) {
      of = room = undefined;
      return undefined;
    }
    const key = `${place.x} ${place.y}`;
    if (of?.key !== key || of.block !== block || since < asked) {
      const from = Math.max(house.left, Math.min(house.right - wide, x! - wide / 2)),
        to = Math.min(house.right, from + wide),
        // The pieces are counted from the rock, the soil under the street.
        low = street + Math.max(0, Math.min(house.height - tall, place.y - tall / 2)),
        high = Math.min(street + house.height, low + tall),
        pieces: number[] = [];
      for (let i = 0; i < block.gas; i++) {
        if (
          block.x[i] > from &&
          block.x[i] < to &&
          block.y[i] > low &&
          block.y[i] < high &&
          !block.fixed[i]
        ) {
          pieces.push(i);
        }
      }
      const area = (to - from) * (high - low);
      if (of && of.house !== house) {
        room = undefined;
      }
      of = { block, house, key, pieces, area };
      // Until it is read, as it was built or as the room before.
      room = room ?? roomOf(block, pieces, () => true, area);
      asked = -Infinity;
    }
    if (!pending && of.pieces.length && since - asked >= lookSeconds) {
      const now = of;
      asked = since;
      pending = true;
      readWords(context, grid.inspect().current, runsOf(now.pieces))
        .then((read) => {
          // While it is dragged the last room read will do, if it is still in the same house.
          if (of?.house !== now.house) {
            return;
          }
          const whole = new Int32Array(read.buffer),
            // How far each is from where it was built, or nothing for one that is no more.
            moved = now.pieces.map((i, k) => {
              const at = k * words,
                metre = whole[at + 6];
              return whole[at + 7] & goneBit
                ? undefined
                : [((metre << 16) >> 16) + read[at] - block.x[i], (metre >> 16) + read[at + 1] - block.y[i]];
            }),
            frame = moved.filter((_, k) => frontOf(cityKinds[block.kind[now.pieces[k]]]) === 'wall'),
            // A front that leans has not lost its panes.
            [x, y] = [0, 1].map((axis) => median(frame.flatMap((by) => by?.[axis] ?? []))),
            left = Math.max(0, Math.min(1, (leaves[1] - Math.hypot(x, y)) / (leaves[1] - leaves[0]))),
            seen = roomOf(
              block,
              now.pieces,
              (k) => !!moved[k] && Math.hypot(moved[k][0] - x, moved[k][1] - y) < gone,
              now.area,
            );
          room = { ...seen, room: seen.room * left };
        })
        .catch(() => {
          // The room stays as it was last seen.
        })
        .finally(() => (pending = false));
    }
    return room;
  };
}

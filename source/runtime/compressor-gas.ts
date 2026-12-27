import type { CompressorKind } from '../model/heat-pump';
import { gasPlaces, metalOf, near, pipes, type Body } from './compressor-metal';

/**
 * The gas from the cold coil's pipe through the compressor to the warm coil's, as particles that push each other apart
 * by their pressure and are pushed by the moving metal: nothing else moves them. Each carries a few parcels of the loop,
 * by their numbers there. Lengths are the machine's units from the compressor's middle, densities particles to a square
 * unit.
 */
const { suction, pressed } = gasPlaces;
const lengthOf = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);
/** A smooth hill about a particle, 1 wide and with a volume of 1, and how steep it is, over the distance. */
const hill = (q: number) => (7 / Math.PI) * (1 - q) ** 4 * (4 * q + 1);
/** By the distance from a wall: how much of the hill lies behind it, and how hard gas as dense there would push. */
const fine = 64;
const behindWall = new Float64Array(fine + 2),
  wallPush = new Float64Array(fine + 2);
for (let k = 0; k <= fine; k++) {
  const d = k / fine,
    reach = Math.sqrt(1 - d * d);
  for (let n = 0; n < 100; n++) {
    wallPush[k] += (2 * reach * hill(Math.min(1, Math.hypot(d, (reach * (n + 0.5)) / 100)))) / 100;
  }
}
for (let k = fine - 1; k >= 0; k--) {
  behindWall[k] = behindWall[k + 1] + (wallPush[k] + wallPush[k + 1]) / 2 / fine;
}

export type CompressorGas = ReturnType<typeof createCompressorGas>;
/** Times as dense as squeezed gas: up from there a particle's reach shrinks no more. In narrow gaps it only seems denser. */
const densest = 2.5;
/** The most parcels that one carries. */
export const mostCarried = 16;

export function createCompressorGas(kind: CompressorKind, most: number, random: () => number = Math.random) {
  const metal = metalOf(kind);
  const x = new Float64Array(most),
    y = new Float64Array(most),
    vx = new Float64Array(most),
    vy = new Float64Array(most),
    /** Its speed over the last twentieth of a second: waves that only shake it are not in there. */
    paceX = new Float64Array(most),
    paceY = new Float64Array(most),
    ax = new Float64Array(most),
    ay = new Float64Array(most),
    dense = new Float64Array(most),
    summed = new Float64Array(most),
    /** How dense it is where it is, with the room at the walls that no middle of a particle comes to. */
    own = new Float64Array(most),
    reach = new Float64Array(most),
    thin = new Float64Array(most),
    /** 0 as dense as in the pipe it comes by, 1 as in the one it leaves by, on a logarithmic scale. */
    squeezed = new Float64Array(most),
    /** The parcels that it carries, and how many. */
    id = new Int32Array(mostCarried * most),
    carries = new Uint8Array(most),
    place = new Uint8Array(most),
    next = new Int32Array(most);
  const mostPairs = 24 * most,
    pairA = new Int32Array(mostPairs),
    pairB = new Int32Array(mostPairs);
  const span = 17,
    left = pipes.mouth - span,
    top = -pipes.high - 40,
    right = pipes.x + 50,
    across = Math.ceil((right - left) / span) + 1,
    down = Math.ceil((pipes.low + 40 - top) / span) + 1,
    heads = new Int32Array(across * down + 2),
    order = new Int32Array(most),
    spare = new Float64Array(most),
    spareId = new Int32Array(mostCarried * most);
  const cellOf = (i: number) =>
    Math.max(0, Math.min(down - 1, Math.floor((y[i] - top) / span))) * across +
    Math.max(0, Math.min(across - 1, Math.floor((x[i] - left) / span)));
  const there = new Float64Array(5),
    means = new Float64Array(5),
    sums = new Float64Array(10);
  const ends = new Float64Array(4),
    scale: number[] = [];
  let count = 0,
    pressing = 0,
    aboard = 0,
    /** How dense gas comes in, and how fast. */
    normal = 0.04,
    streams = 100,
    crowded = 0,
    leaving = 0;

  const add = (
    which: readonly number[],
    px: number,
    py: number,
    speed: number,
    where: number,
    tight: number,
  ) => {
    if (count === most) {
      return false;
    }
    x[count] = px;
    y[count] = py;
    vx[count] = paceX[count] = speed;
    vy[count] = paceY[count] = 0;
    id.set(which, mostCarried * count);
    carries[count] = which.length;
    aboard += which.length;
    place[count] = where;
    squeezed[count] = where === pressed ? 1 : 0;
    dense[count] = own[count] = tight;
    count++;
    return true;
  };
  const drop = (i: number) => {
    aboard -= carries[i];
    count--;
    for (const list of [x, y, vx, vy, paceX, paceY, dense, own, squeezed, carries, place]) {
      list[i] = list[count];
    }
    id.copyWithin(mostCarried * i, mostCarried * count, mostCarried * (count + 1));
  };

  /** What the walls hide of a particle's surroundings, and their push. */
  const walled = new Float64Array(3);
  /** A wall at this distance, gas being pushed along (nx, ny). */
  function byWall(distance: number, nx: number, ny: number, h: number) {
    const k = (Math.max(0, distance) / h) * fine,
      n = Math.floor(k),
      f = k - n,
      push = (wallPush[n] + f * (wallPush[n + 1] - wallPush[n])) / h;
    walled[0] += behindWall[n] + f * (behindWall[n + 1] - behindWall[n]);
    walled[1] += push * nx;
    walled[2] += push * ny;
  }

  const body: Body = { x: 0, y: 0, vx: 0, vy: 0, place: 0, oldY: 0 };
  let reaches = 1;
  /** The nearest wall that it feels, how far and which way off. */
  let wall = Infinity,
    wallX = 0,
    wallY = 0,
    /** No particle's middle comes near metal: between two walls they lie closer than they fill the gap. */
    gap = Infinity;
  const feel = (distance: number, nx: number, ny: number) => {
    if (distance >= reaches) {
      return;
    }
    byWall(distance, nx, ny, reaches);
    if (wallX * nx + wallY * ny < -0.5) {
      gap = Math.min(gap, wall + distance);
    }
    if (distance < wall) {
      wall = distance;
      wallX = nx;
      wallY = ny;
    }
  };
  let pairs = 0;
  /** Finds who is near whom, a little further than they reach: it holds for a few steps. */
  function meet(usual: number, tight: number) {
    const widest = Math.min(span / 1.12, 2.2 / Math.sqrt(usual)),
      // In a narrow channel it would take the walls for ever denser gas.
      least = 2.2 / Math.sqrt(densest * tight * usual);
    // In the order of where they are, so that neighbours lie side by side in memory too.
    heads.fill(0);
    for (let i = 0; i < count; i++) {
      next[i] = cellOf(i);
      heads[next[i] + 1]++;
    }
    for (let cell = 0; cell < across * down; cell++) {
      heads[cell + 1] += heads[cell];
    }
    for (let i = 0; i < count; i++) {
      order[heads[next[i]]++] = i;
    }
    for (let cell = across * down; cell > 0; cell--) {
      heads[cell] = heads[cell - 1];
    }
    heads[0] = 0;
    for (let i = 0; i < count; i++) {
      for (let n = 0; n < carries[order[i]]; n++) {
        spareId[mostCarried * i + n] = id[mostCarried * order[i] + n];
      }
    }
    id.set(spareId.subarray(0, mostCarried * count));
    for (const list of [x, y, vx, vy, paceX, paceY, dense, own, squeezed, carries, place]) {
      for (let i = 0; i < count; i++) {
        spare[i] = list[order[i]];
      }
      for (let i = 0; i < count; i++) {
        list[i] = spare[i];
      }
    }
    for (let i = 0; i < count; i++) {
      reach[i] = Math.max(least, Math.min(widest, 2.2 / Math.sqrt(dense[i])));
    }
    pairs = 0;
    for (let row = 0; row < down; row++) {
      for (let column = 0; column < across; column++) {
        const cell = row * across + column;
        for (let i = heads[cell]; i < heads[cell + 1]; i++) {
          const px = x[i],
            py = y[i],
            own = reach[i];
          // The rest of its own cell and the next one, then the three below.
          for (let n = 0; n < 2; n++) {
            const from = n ? (row + 1 < down ? heads[cell + across - +(column > 0)] : 0) : i + 1,
              to = n
                ? row + 1 < down
                  ? heads[cell + across + 1 + +(column + 1 < across)]
                  : 0
                : heads[cell + 1 + +(column + 1 < across)];
            for (let j = from; j < to; j++) {
              const dx = px - x[j],
                dy = py - y[j],
                h = 0.56 * (own + reach[j]);
              if (dx * dx + dy * dy < h * h && pairs < mostPairs) {
                pairA[pairs] = i;
                pairB[pairs++] = j;
              }
            }
          }
        }
      }
    }
  }
  function step(turn: number, turns: number, dt: number, sound: number) {
    metal.set(turn, turns / dt);
    const firm = sound * sound,
      thick = 0.4 * sound;
    for (let i = 0; i < count; i++) {
      summed[i] = 7 / Math.PI / (reach[i] * reach[i]);
      ax[i] = ay[i] = 0;
      thin[i] = 1 / dense[i];
    }
    // Pushes by how dense it was a step ago, and sums up how dense it is now.
    for (let n = 0; n < pairs; n++) {
      const i = pairA[n],
        j = pairB[n],
        // The tip of a narrow gap puts several at the same point.
        dx = x[i] - x[j] || 0.01,
        dy = y[i] - y[j],
        h = 0.5 * (reach[i] + reach[j]),
        far = dx * dx + dy * dy;
      if (far >= h * h || (place[i] !== place[j] && metal.parted(place[i], place[j]))) {
        continue;
      }
      const r = Math.sqrt(far) + 1e-3,
        q = r / h,
        rest = 1 - q,
        thrice = rest * rest * rest,
        each = 1 / (h * h),
        w = 2.228169 * thrice * rest * (4 * q + 1) * each,
        parting = ((vx[i] - vx[j]) * dx + (vy[i] - vy[j]) * dy) / r,
        // Two at one spot are pushed as hard as at a quarter of their reach, where it is hardest: they would stay a pair.
        steep = q > 0.25 ? q * thrice : 0.10546875,
        push = (44.56338 * steep * each * (thin[i] + thin[j]) * (firm - thick * parting)) / (h * r),
        px = push * dx,
        py = push * dy;
      summed[i] += w;
      summed[j] += w;
      ax[i] += px;
      ay[i] += py;
      ax[j] -= px;
      ay[j] -= py;
    }
    for (let i = 0; i < count; i++) {
      walled[0] = walled[1] = walled[2] = 0;
      reaches = reach[i];
      body.x = x[i];
      body.y = y[i];
      body.place = place[i];
      wall = gap = Infinity;
      wallX = wallY = 0;
      metal.feel(body, feel);
      dense[i] = summed[i] / (1 - Math.min(0.75, walled[0]));
      own[i] = dense[i] * (gap < Infinity ? Math.max(0.2, 1 - (2 * near) / gap) : 1);
      ax[i] += 2 * firm * walled[1];
      ay[i] += 2 * firm * walled[2];
    }
    metal.set((turn + turns) % 1, turns / dt);
    // It comes to rest with the machine.
    const slows = 1 - (turns ? 1.5 : 8) * dt;
    for (let i = 0; i < count; i++) {
      body.x = x[i];
      body.y = body.oldY = y[i];
      body.vx = (vx[i] + ax[i] * dt) * slows;
      body.vy = (vy[i] + ay[i] * dt) * slows;
      body.place = place[i];
      metal.drive?.(body, dt);
      const fast = lengthOf(body.vx, body.vy);
      if (fast > sound) {
        body.vx *= sound / fast;
        body.vy *= sound / fast;
      }
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      metal.keep(body);
      x[i] = body.x;
      y[i] = body.y;
      vx[i] = body.vx;
      vy[i] = body.vy;
      place[i] = body.place;
    }
  }

  return {
    x,
    y,
    paceX,
    paceY,
    id,
    carries,
    place,
    dense,
    squeezed,
    /** How far the room is squeezed that the metal makes smaller. */
    pressing: () => pressing,
    count: () => count,
    /** How dense gas comes in. */
    usual: () => normal,
    /** Where the one with this number is in the lists, or -1. */
    find(which: number) {
      for (let i = 0; i < count; i++) {
        for (let n = 0; n < carries[i]; n++) {
          if (id[mostCarried * i + n] === which) {
            return i;
          }
        }
      }
      return -1;
    },
    /** How many parcels are in it. */
    carried: () => aboard,
    /** Lets all of them go. */
    empty(left: (which: number) => void) {
      for (let i = 0; i < count; i++) {
        for (let n = 0; n < carries[i]; n++) {
          left(id[mostCarried * i + n]);
        }
      }
      count = aboard = 0;
    },
    /** Square units that a turn takes in, and how far the inlet and the outlet stand open. */
    metal,
    room: metal.room,
    open: metal.open,
    /** Fills the pipes and the chamber evenly; `name` gives each its parcels or none. */
    fill(turn: number, usual: number, tight: number, name: () => readonly number[]) {
      metal.set(turn, 0);
      for (const hot of [false, true]) {
        const much = hot ? usual * tight : usual,
          grid = 1 / Math.sqrt(much);
        for (let py = top; py < pipes.low + 30; py += grid) {
          for (let px = left; px < right; px += grid) {
            const there = metal.placeAt(px, py);
            if (there === undefined || (there === pressed) !== hot) {
              continue;
            }
            const which = name();
            if (!which.length) {
              return;
            }
            add(which, px, py, 0, there, much);
          }
        }
      }
    },
    /** One comes from the cold coil with its parcels, `down` from the pipe's middle or where there is room; false if there is none for more. */
    enter(which: readonly number[], down = 0, along = 0) {
      let best = 0,
        widest = -1;
      for (let k = 0; k < 6 && widest < 25; k++) {
        const free = pipes.halfLow - 2,
          py = pipes.low + (k ? (2 * random() - 1) * free : Math.max(-free, Math.min(free, down)));
        let clear = 1e9;
        for (let i = 0; i < count; i++) {
          if (x[i] < pipes.mouth + 12 && place[i] === suction) {
            clear = Math.min(clear, (x[i] - pipes.mouth - 2) ** 2 + (y[i] - py) ** 2);
          }
        }
        if (clear > widest) {
          widest = clear;
          best = py;
        }
      }
      return add(which, pipes.mouth + near + random() * along, best, streams, suction, normal);
    },
    /**
     * The metal turns from `turn` by `turns`. The gas comes as dense as `usual` and is pressed until it is `tight` times
     * denser; `flow` parcels a second go on into the warm coil, more or fewer as the pipe is too full or too empty.
     */
    advance(
      turn: number,
      turns: number,
      seconds: number,
      { usual, tight, flow }: Readonly<{ usual: number; tight: number; flow: number }>,
      left: (which: number, down: number) => void,
    ) {
      const each = Math.max(1, aboard / Math.max(1, count));
      normal = usual;
      streams = flow / each / (usual * 2 * pipes.halfLow);
      // As stiff as it has to be to fill its rooms evenly while the metal moves, and in as many steps as that takes. Where
      // liquid is drawn it is crowded: softer then, for the work's sake.
      const crowd = Math.min(Math.max(usual * tight, crowded), densest * tight * usual),
        sound =
          metal.stiff *
          Math.max(700, (950 * (turns / seconds)) / 0.75) *
          Math.min(1, Math.sqrt(0.055 / crowd)),
        steps = Math.max(1, Math.ceil((sound * seconds * Math.sqrt(crowd)) / 0.66)),
        dt = seconds / steps;
      for (let k = 0; k < steps; k++) {
        const now = (turn + (k * turns) / steps) % 1;
        there.fill(0);
        sums.fill(0);
        for (let i = 0; i < count; i++) {
          const where = Math.min(4, place[i]);
          there[where]++;
          // Of a pipe only what is near the compressor.
          if ((where !== suction && where !== pressed) || Math.abs(y[i]) < 130) {
            sums[where] += dense[i];
            sums[5 + where]++;
          }
        }
        crowded = 0;
        for (let where = 0; where < 5; where++) {
          const many = sums[5 + where];
          means[where] = many ? sums[where] / many : where === pressed ? usual * tight : usual;
          if (many > 12) {
            crowded = Math.max(crowded, means[where]);
          }
        }
        metal.set(now, turns / seconds);
        metal.flaps({ flow: flow / each, usual, sound, count: there, dense: means }, dt);
        if (k % 3 === 0) {
          meet(usual, tight);
        }
        step(now, turns / steps, dt, sound);
      }
      let last = 0,
        tail = 0;
      for (let i = 0; i < count; i++) {
        if (place[i] === pressed && x[i] < pipes.x - pipes.corner) {
          tail += dense[i];
          last++;
        }
        if ((place[i] === suction || place[i] === pressed) && Math.abs(y[i]) > 80) {
          ends[place[i] === suction ? 0 : 1] += own[i];
          ends[place[i] === suction ? 2 : 3]++;
        }
      }
      // The two pipes are the ends of the scale: what the model says there holds.
      for (const k of [0, 1]) {
        if (ends[2 + k]) {
          const now = Math.log(ends[k] / ends[2 + k]);
          scale[k] = scale[k] === undefined ? now : scale[k] + (now - scale[k]) * Math.min(1, 2 * seconds);
        }
      }
      ends.fill(0);
      const [from = Math.log(usual), to = from + Math.log(tight)] = scale,
        eased = Math.min(1, 12 * seconds);
      let sum = 0,
        many = 0;
      for (let i = 0; i < count; i++) {
        paceX[i] += (vx[i] - paceX[i]) * Math.min(1, 20 * seconds);
        paceY[i] += (vy[i] - paceY[i]) * Math.min(1, 20 * seconds);
        squeezed[i] += ((Math.log(own[i]) - from) / Math.max(0.2, to - from) - squeezed[i]) * eased;
        if (place[i] === metal.squeezes) {
          sum += squeezed[i];
          many++;
        }
      }
      if (many) {
        pressing = sum / many;
      }
      const fullness = last ? tail / last / (usual * tight) : 0;
      // A coil takes them as evenly as the pipe lets it: a third more or less than usual to fill or empty it.
      leaving = Math.min(
        2 * mostCarried,
        leaving + seconds * (flow * Math.min(1.35, fullness ** 2) + 60 * Math.max(0, fullness - 1.15)),
      );
      while (leaving >= 1) {
        let first = -1;
        for (let i = 0; i < count; i++) {
          if (place[i] === pressed && x[i] < pipes.mouth + 12 && (first < 0 || x[i] < x[first])) {
            first = i;
          }
        }
        if (first < 0) {
          break;
        }
        leaving -= carries[first];
        for (let n = 0; n < carries[first]; n++) {
          left(id[mostCarried * first + n], y[first] + pipes.high);
        }
        drop(first);
      }
    },
  };
}

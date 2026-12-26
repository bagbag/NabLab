import { seededStream } from './grid-solvers/quantum-detector';

/**
 * A sheet of heavy nuclei and the neutrons in it, on the CPU. A neutron flies straight, so all there is to work out is
 * where each flight ends, once when it begins; the graphics card moves the picture on from that. Lengths are world units
 * from the grid's top left corner, times scene seconds since Restart.
 */
export type ChainSettings = Readonly<{
  width: number;
  height: number;
  /** Nuclei per square world unit. */
  density: number;
  /** The sheet's sides as a share of `width` and `height`. */
  sheet: number;
  /** Which share of the nuclei swallows neutrons. */
  absorbers: number;
}>;

/** The most nuclei per square unit; placed one after the other without touching, more would not find room. */
export const chainDensest = 1050;
/** A nucleus as neutrons see it and as it is drawn, in world units, and how fast a neutron flies. */
export const nucleusRadius = 0.0095,
  neutronSpeed = 0.5;
/** What a heavy nucleus does with a neutron that hits it: it splits, or else the neutron bounces off. */
const splitting = 0.5;
/** Two or three neutrons come out, equally often. */
export const neutronsPerSplit = 2.5;
const step = 1 / 240,
  /** Seconds without a neutron until the split nuclei are replaced, and how long they take to appear. */
  rest = 1.6,
  regrow = 0.7,
  /** How long a neutron that left the sheet is still drawn. */
  farewell = 0.9;
/** A reaction starts in slow motion, or nobody could follow it, and runs at full speed once this many neutrons flew. */
const slowest = 0.3,
  unhurried = 8,
  hurried = 60;

/** Floats per nucleus: x, y, when it split (or `whole`), the fragments' direction, when it appeared, what it is, when a neutron last bounced off or stuck, 1 if the reaction started here. */
export const nucleusFloats = 8,
  /** Floats per neutron: x, y and velocity at the start of its flight, when it starts and ends, how it ends, unused. */
  neutronFloats = 8;
const whole = 1e9;
export const nucleusKind = { heavy: 0, absorber: 1 } as const;
const edge = -1,
  away = -2;

type Nuclei = Readonly<{
  count: number;
  data: Float32Array<ArrayBuffer>;
  /** The sheet's sides: left, top, right, bottom. */
  bounds: readonly [number, number, number, number];
  columns: number;
  rows: number;
  starts: Uint32Array;
  items: Uint32Array;
}>;

const cell = 0.03;

/** Places for nuclei in the order they fill the sheet, so a denser sheet keeps those it had. */
let places: { key: string; points: Float32Array } | undefined;
function placesFor(width: number, height: number): Float32Array {
  const key = `${width} ${height}`;
  if (places?.key === key) {
    return places.points;
  }
  const count = Math.floor(chainDensest * width * height),
    apart = 2.3 * nucleusRadius,
    random = seededStream(7),
    across = Math.ceil(width / apart),
    down = Math.ceil(height / apart),
    taken = new Map<number, number[]>(),
    points = new Float32Array(2 * count);
  for (let k = 0; k < count;) {
    const x = nucleusRadius + random() * (width - 2 * nucleusRadius),
      y = nucleusRadius + random() * (height - 2 * nucleusRadius),
      i = Math.floor(x / apart),
      j = Math.floor(y / apart);
    let free = true;
    for (let b = Math.max(0, j - 1); free && b <= Math.min(down, j + 1); b++) {
      for (let a = Math.max(0, i - 1); free && a <= Math.min(across, i + 1); a++) {
        free = !taken
          .get(b * (across + 1) + a)
          ?.some((n) => Math.hypot(points[2 * n] - x, points[2 * n + 1] - y) < apart);
      }
    }
    if (free) {
      points.set([x, y], 2 * k);
      const at = j * (across + 1) + i,
        list = taken.get(at);
      if (list) {
        list.push(k);
      } else {
        taken.set(at, [k]);
      }
      k++;
    }
  }
  places = { key, points };
  return points;
}

function layNuclei({ width, height, density, sheet, absorbers }: ChainSettings): Nuclei {
  const points = placesFor(width, height),
    bounds = [
      (width * (1 - sheet)) / 2,
      (height * (1 - sheet)) / 2,
      (width * (1 + sheet)) / 2,
      (height * (1 + sheet)) / 2,
    ] as const,
    random = seededStream(11),
    most = Math.min(points.length / 2, Math.round(density * width * height)),
    data = new Float32Array(nucleusFloats * most),
    r = nucleusRadius;
  let count = 0;
  for (let k = 0; k < most; k++) {
    const x = points[2 * k],
      y = points[2 * k + 1],
      swallows = random() < absorbers;
    if (x - r >= bounds[0] && y - r >= bounds[1] && x + r <= bounds[2] && y + r <= bounds[3]) {
      data.set([x, y, whole, 0, -10, swallows ? 1 : 0, -10, 0], nucleusFloats * count++);
    }
  }
  const columns = Math.ceil(width / cell),
    rows = Math.ceil(height / cell),
    starts = new Uint32Array(columns * rows + 1);
  const cells = (k: number, visit: (at: number) => void) => {
    const x = data[nucleusFloats * k],
      y = data[nucleusFloats * k + 1];
    for (let j = Math.floor((y - r) / cell); j <= Math.min(rows - 1, Math.floor((y + r) / cell)); j++) {
      for (let i = Math.floor((x - r) / cell); i <= Math.min(columns - 1, Math.floor((x + r) / cell)); i++) {
        visit(j * columns + i);
      }
    }
  };
  for (let k = 0; k < count; k++) {
    cells(k, (at) => starts[at + 1]++);
  }
  for (let at = 0; at < columns * rows; at++) {
    starts[at + 1] += starts[at];
  }
  const items = new Uint32Array(starts[columns * rows]),
    next = starts.slice();
  for (let k = 0; k < count; k++) {
    cells(k, (at) => {
      items[next[at]++] = k;
    });
  }
  return { count, data: data.slice(0, nucleusFloats * count), bounds, columns, rows, starts, items };
}

/** Where a flight from a point inside the sheet ends: how far, and on which nucleus or at the edge. */
const flight = { distance: 0, target: edge };
function cast(nuclei: Nuclei, x: number, y: number, dx: number, dy: number, leaving: number): void {
  const { data, bounds, columns, rows, starts, items } = nuclei,
    toX = dx > 0 ? (bounds[2] - x) / dx : dx < 0 ? (bounds[0] - x) / dx : Infinity,
    toY = dy > 0 ? (bounds[3] - y) / dy : dy < 0 ? (bounds[1] - y) / dy : Infinity,
    out = Math.max(0, Math.min(toX, toY)),
    stepX = dx > 0 ? 1 : -1,
    stepY = dy > 0 ? 1 : -1,
    acrossX = cell / Math.abs(dx),
    acrossY = cell / Math.abs(dy),
    rr = nucleusRadius * nucleusRadius;
  let i = Math.max(0, Math.min(columns - 1, Math.floor(x / cell))),
    j = Math.max(0, Math.min(rows - 1, Math.floor(y / cell))),
    nextX = dx === 0 ? Infinity : ((i + (dx > 0 ? 1 : 0)) * cell - x) / dx,
    nextY = dy === 0 ? Infinity : ((j + (dy > 0 ? 1 : 0)) * cell - y) / dy,
    best = out,
    target = edge;
  for (;;) {
    const at = j * columns + i;
    for (let n = starts[at]; n < starts[at + 1]; n++) {
      const k = items[n],
        o = nucleusFloats * k;
      if (k === leaving || data[o + 2] !== whole) {
        continue;
      }
      const ax = data[o] - x,
        ay = data[o + 1] - y,
        along = ax * dx + ay * dy,
        off = ax * ax + ay * ay - along * along;
      if (along > 0 && off < rr) {
        const distance = Math.max(0, along - Math.sqrt(rr - off));
        if (distance < best) {
          best = distance;
          target = k;
        }
      }
    }
    const leave = Math.min(nextX, nextY);
    if (leave >= best) {
      break;
    }
    if (nextX < nextY) {
      i += stepX;
      nextX += acrossX;
    } else {
      j += stepY;
      nextY += acrossY;
    }
    if (i < 0 || j < 0 || i >= columns || j >= rows) {
      break;
    }
  }
  flight.distance = best;
  flight.target = target;
}

/**
 * Neutrons a generation makes for each of its own on a sheet nobody has used, generation after generation without using
 * nuclei up. `endless` joins the sheet's opposite edges, so that nothing leaves. The first few settle where in the sheet
 * the neutrons are. Whether a nucleus splits or swallows is drawn at each hit: fixed, the neutrons would gather where
 * absorbers happen to be few, which a real reaction uses up.
 */
export function createFreshSheetEstimate(settings: ChainSettings, population = 800, endless = false) {
  const nuclei = layNuclei(settings),
    random = seededStream(23),
    settling = 4,
    [left, top, right, bottom] = nuclei.bounds;
  let born: number[] = [],
    generations = 0,
    parents = 0,
    children = 0;
  for (let n = 0; n < population; n++) {
    born.push(left + random() * (right - left), top + random() * (bottom - top), -1);
  }
  return {
    get k(): number | undefined {
      return parents ? children / parents : undefined;
    },
    get parents() {
      return parents;
    },
    generation(): void {
      const next: number[] = [];
      for (let n = 0; n < population; n++) {
        // The next generation is drawn from all that were born, so the population stays.
        const pick = generations === 0 ? n : Math.floor(random() * (born.length / 3));
        let x = born[3 * pick],
          y = born[3 * pick + 1],
          leaving = born[3 * pick + 2];
        for (;;) {
          const angle = 2 * Math.PI * random();
          let dx = Math.cos(angle),
            dy = Math.sin(angle);
          for (;;) {
            cast(nuclei, x, y, dx, dy, leaving);
            x += flight.distance * dx;
            y += flight.distance * dy;
            if (flight.target !== edge || !endless) {
              break;
            }
            leaving = -1;
            const e = 1e-9;
            x = x <= left + e ? right - e : x >= right - e ? left + e : x;
            y = y <= top + e ? bottom - e : y >= bottom - e ? top + e : y;
          }
          leaving = flight.target;
          if (leaving === edge || random() < settings.absorbers) {
            break;
          }
          if (random() < splitting) {
            const out = random() < neutronsPerSplit - 2 ? 3 : 2;
            for (let c = 0; c < out; c++) {
              next.push(x, y, leaving);
            }
            break;
          }
        }
      }
      if (generations++ >= settling) {
        parents += population;
        children += next.length / 3;
      }
      if (next.length) {
        born = next;
      }
    },
  };
}

export type ChainReadout = Readonly<{
  /** New neutrons for each one that ended, over the last moment; undefined while too few ended. */
  k: number | undefined;
  /** The same, worked out for the sheet with all its nuclei. */
  fresh: number | undefined;
  /** Neutrons in each generation of the latest reaction. */
  generations: readonly number[];
  live: number;
  split: number;
  heavy: number;
}>;

export type ChainPicture = Readonly<{
  time: number;
  nuclei: Float32Array<ArrayBuffer>;
  nucleusCount: number;
  /** Rises whenever `nuclei` changed. */
  revision: number;
  neutrons: Float32Array<ArrayBuffer>;
  neutronCount: number;
  bounds: readonly [number, number, number, number];
}>;

/** A measured k takes the neutrons that ended in the last `moment` seconds, or the newest `enough` if those are fewer. */
const moment = 0.8,
  enough = 40,
  bucket = 0.05;

const enlarged = <T extends Float32Array | Int32Array>(to: T, old: T): T => {
  to.set(old);
  return to;
};

export function createChainReaction(
  settings: ChainSettings,
  /** Nodes per unit, columns and rows of the heat the splits leave. */
  heatGrid: Readonly<{ size: number; nx: number; ny: number }>,
  /** With this one the first reaction on the scene's own sheet catches. */
  seed = 1,
) {
  const { nx, ny, size } = heatGrid;
  let nuclei: Nuclei,
    estimate: ReturnType<typeof createFreshSheetEstimate>,
    random: () => number,
    heat = new Float32Array(nx * ny),
    spare = new Float32Array(nx * ny),
    room = 1024,
    neutrons = new Float32Array(neutronFloats * room),
    targets = new Int32Array(room),
    ages = new Int32Array(room),
    count = 0,
    live = 0,
    time = 0,
    owed = 0,
    revision = 0,
    split = 0,
    heavy = 0,
    /** Whether the user has started a neutron: then a changed sheet gets one too, at `launch`. */
    going = false,
    /** When the last neutron ended. */
    quiet = 0,
    launch = Infinity,
    /** Neutrons of the reaction so far. */
    begun = 0,
    /** Neutrons of each generation so far. */
    started: number[] = [],
    /** Neutrons that ended and that were born, by twentieths of a second, the newest last. */
    lately: { until: number; ended: number; born: number }[] = [];

  const add = (x: number, y: number, dx: number, dy: number, from: number, generation: number) => {
    if (count === room) {
      room *= 2;
      neutrons = enlarged(new Float32Array(neutronFloats * room), neutrons);
      targets = enlarged(new Int32Array(room), targets);
      ages = enlarged(new Int32Array(room), ages);
    }
    const n = count++;
    ages[n] = generation;
    neutrons.set([x, y, dx * neutronSpeed, dy * neutronSpeed, from, from, 0, 0], neutronFloats * n);
    live++;
    begun++;
    started[generation] = (started[generation] ?? 0) + 1;
    return n;
  };
  const fly = (n: number, leaving: number) => {
    const o = neutronFloats * n;
    cast(
      nuclei,
      neutrons[o],
      neutrons[o + 1],
      neutrons[o + 2] / neutronSpeed,
      neutrons[o + 3] / neutronSpeed,
      leaving,
    );
    targets[n] = flight.target;
    neutrons[o + 5] = neutrons[o + 4] + flight.distance / neutronSpeed;
  };
  const drop = (n: number) => {
    const last = --count;
    if (n !== last) {
      neutrons.copyWithin(neutronFloats * n, neutronFloats * last, neutronFloats * (last + 1));
      targets[n] = targets[last];
      ages[n] = ages[last];
    }
  };
  const ended = (generation: number, born: number) => {
    // The one that set it off was bound to split.
    if (generation > 0) {
      if (!lately.length || lately.at(-1)!.until < time) {
        lately.push({ until: time + bucket, ended: 0, born: 0 });
        if (lately.length > 400) {
          lately.shift();
        }
      }
      const last = lately.at(-1)!;
      last.ended++;
      last.born += born;
    }
    if (--live === 0) {
      quiet = time;
    }
  };
  /** Replaces the split nuclei; the new ones appear within `within` seconds. */
  const renew = (within: number) => {
    for (let o = 0; o < nuclei.data.length; o += nucleusFloats) {
      if (nuclei.data[o + 2] !== whole) {
        nuclei.data[o + 2] = whole;
        nuclei.data[o + 4] = time + within * random();
        nuclei.data[o + 7] = 0;
      }
    }
    // Few nuclei gone, the last reactions tell as much about this sheet as the next will.
    if (split > heavy / 10) {
      lately = [];
    }
    split = 0;
    started = [];
    revision++;
  };
  const fire = (x: number, y: number): boolean => {
    // Burnt out, there would be nothing left to start.
    if (live === 0 && split > heavy / 2) {
      renew(regrow / 4);
    }
    let nearest = -1,
      best = Infinity;
    for (let k = 0; k < nuclei.count; k++) {
      const o = nucleusFloats * k;
      if (nuclei.data[o + 2] === whole && nuclei.data[o + 5] === nucleusKind.heavy) {
        const distance = Math.hypot(nuclei.data[o] - x, nuclei.data[o + 1] - y);
        if (distance < best) {
          best = distance;
          nearest = k;
        }
      }
    }
    if (nearest < 0) {
      return false;
    }
    if (live === 0) {
      started = [];
      begun = 0;
    }
    const o = nucleusFloats * nearest,
      reach = Math.max(best, 1e-6),
      n = add(x, y, (nuclei.data[o] - x) / reach, (nuclei.data[o + 1] - y) / reach, time, 0);
    // The one that sets it off always hits and splits; k counts from its neutrons on.
    targets[n] = nearest;
    neutrons[neutronFloats * n + 5] = time + Math.max(0, best - nucleusRadius) / neutronSpeed;
    return true;
  };
  const arrive = (n: number) => {
    const o = neutronFloats * n,
      target = targets[n],
      at = neutrons[o + 5],
      flown = at - neutrons[o + 4],
      x = neutrons[o] + neutrons[o + 2] * flown,
      y = neutrons[o + 1] + neutrons[o + 3] * flown,
      generation = ages[n];
    if (target === away) {
      drop(n);
      return;
    }
    if (target === edge) {
      targets[n] = away;
      neutrons[o + 6] = 1;
      neutrons[o + 4] = at;
      neutrons[o] = x;
      neutrons[o + 1] = y;
      neutrons[o + 5] = at + farewell;
      ended(generation, 0);
      return;
    }
    const t = nucleusFloats * target,
      { data } = nuclei;
    if (data[t + 2] !== whole) {
      // Another neutron was there first: on it flies.
      neutrons[o] = x;
      neutrons[o + 1] = y;
      neutrons[o + 4] = at;
      fly(n, target);
      return;
    }
    if (data[t + 5] === nucleusKind.absorber) {
      data[t + 6] = at;
      revision++;
      drop(n);
      ended(generation, 0);
      return;
    }
    if (generation > 0 && random() >= splitting) {
      const angle = 2 * Math.PI * random();
      data[t + 6] = at;
      revision++;
      neutrons.set([x, y, neutronSpeed * Math.cos(angle), neutronSpeed * Math.sin(angle), at], o);
      fly(n, target);
      return;
    }
    data[t + 2] = at;
    data[t + 3] = 2 * Math.PI * random();
    data[t + 7] = generation === 0 ? 1 : 0;
    revision++;
    split++;
    const node =
      Math.min(ny - 1, Math.floor(data[t + 1] * size)) * nx + Math.min(nx - 1, Math.floor(data[t] * size));
    heat[node] += 1;
    drop(n);
    // The new ones first, or the reaction would look dead for a moment.
    const out = random() < neutronsPerSplit - 2 ? 3 : 2;
    for (let c = 0; c < out; c++) {
      const angle = 2 * Math.PI * random();
      fly(add(data[t], data[t + 1], Math.cos(angle), Math.sin(angle), at, generation + 1), target);
    }
    ended(generation, out);
  };
  /** Spreads and cools the heat over one step of 1/60 s. */
  const spread = () => {
    for (let j = 0; j < ny; j++) {
      const up = j > 0 ? -nx : 0,
        down = j < ny - 1 ? nx : 0;
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i,
          here = heat[c],
          around =
            heat[i > 0 ? c - 1 : c] + heat[i < nx - 1 ? c + 1 : c] + heat[c + up] + heat[c + down] - 4 * here;
        spare[c] = 0.99 * (here + 0.12 * around);
      }
    }
    [heat, spare] = [spare, heat];
  };
  const lay = (next: ChainSettings) => {
    nuclei = layNuclei(next);
    heavy = 0;
    for (let k = 0; k < nuclei.count; k++) {
      heavy += nuclei.data[nucleusFloats * k + 5] === nucleusKind.heavy ? 1 : 0;
    }
    count = live = split = 0;
    heat.fill(0);
    started = [];
    lately = [];
    quiet = time;
    launch = Infinity;
    revision++;
  };
  const restart = () => {
    random = seededStream(seed);
    time = owed = ticks = 0;
    going = false;
    lay(settings);
  };
  let ticks = 0;
  /** With a first value at once, which a dragged slider then shows at every step. */
  const estimated = () => {
    const next = createFreshSheetEstimate(settings);
    while (next.k === undefined) {
      next.generation();
    }
    return next;
  };
  estimate = estimated();
  restart();
  return {
    restart,
    change(next: ChainSettings): void {
      if (JSON.stringify(next) === JSON.stringify(settings)) {
        return;
      }
      settings = next;
      estimate = estimated();
      lay(next);
      launch = going ? time + 0.25 : Infinity;
    },
    /** A neutron in the middle of the sheet. */
    start(): void {
      going = true;
      launch = time;
    },
    fire(x: number, y: number): void {
      going = true;
      fire(x, y);
    },
    advance(seconds: number): void {
      // A few generations a frame, so that a dragged slider does not stutter.
      if (estimate.parents < 40_000) {
        estimate.generation();
      }
      const pace =
        live === 0
          ? 1
          : slowest + (1 - slowest) * Math.min(1, Math.max(0, (begun - unhurried) / (hurried - unhurried)));
      owed += pace * seconds;
      while (owed >= step) {
        owed -= step;
        time += step;
        if (time >= launch) {
          const [left, top, right, bottom] = nuclei.bounds;
          launch = Infinity;
          fire((left + right) / 2, (top + bottom) / 2);
        }
        // Those born on the way join at the end and are looked at too; one that ends gives its place to the last.
        for (let n = 0; n < count;) {
          if (neutrons[neutronFloats * n + 5] > time) {
            n++;
          } else {
            arrive(n);
          }
        }
        if (live === 0 && split > 0 && time > quiet + rest) {
          renew(regrow);
        }
        if (++ticks % 4 === 0) {
          spread();
        }
      }
    },
    get heat() {
      return heat;
    },
    get picture(): ChainPicture {
      return {
        time: time + owed,
        nuclei: nuclei.data,
        nucleusCount: nuclei.count,
        revision,
        neutrons,
        neutronCount: count,
        bounds: nuclei.bounds,
      };
    },
    readout(): ChainReadout {
      let gone = 0,
        born = 0;
      for (let n = lately.length - 1; n >= 0 && (gone < enough || lately[n].until > time - moment); n--) {
        gone += lately[n].ended;
        born += lately[n].born;
      }
      return {
        k: gone >= enough ? born / gone : undefined,
        fresh: estimate.k,
        generations: started.slice(1),
        live,
        split,
        heavy,
      };
    },
  };
}
export type ChainReaction = ReturnType<typeof createChainReaction>;

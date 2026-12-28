/**
 * What a blast does to the house of Blast wave, from the pressure and the wind that the simulation has at its walls and over
 * its roof. The gas does not feel it: for the simulation the house stays whole and shut. Lengths are metres, times are real
 * seconds and pressures kPa over the calm air.
 */

/** The larger panes, of ordinary 4 mm float glass, each held along its four edges. */
const pane = { wide: 0.427, high: 0.8, thick: 0.004 } as const,
  glass = { stiff: 70e9, squeeze: 0.22, dense: 2500 } as const;
/**
 * The stress at which float glass breaks under so short a push, about 80 MPa (Smith in Cormie, Mays and Smith, Blast Effects
 * on Buildings, 2009). Scratches make every pane its own: from 55 to 105 here, in steady loads they lie 30 to 120 apart.
 */
const breaking = { least: 55, most: 105 } as const;
/** The greatest bending stress of a plate held so, 1.87 times as long as wide, in loads times (wide / thick)² (Roark). */
const bending = 0.583;
/** The steady push a pane bears for each MPa, the time of one swing, and how fast it moves for each of its breaking bends a second. */
const bears = (1e3 * (pane.thick / pane.wide) ** 2) / bending,
  bend = (glass.stiff * pane.thick ** 3) / (12 * (1 - glass.squeeze ** 2)),
  swing =
    (2 * Math.PI) /
    (Math.PI ** 2 * (pane.wide ** -2 + pane.high ** -2) * Math.sqrt(bend / (glass.dense * pane.thick)));
/** Its share of damping, and the pieces' mass for each square metre. */
const damping = 0.04,
  heavy = glass.dense * pane.thick;
/** How long the air still drives the pieces of a broken pane before it flows round them. */
const drives = 0.004;

/**
 * A tile lifts where the air over it pulls harder than this, spread from tile to tile: tables name 3 to 5 kPa for the first
 * tiles that come loose (Mercx, Weerheijm and Verhagen, IChemE Symposium Series 124, 1991).
 */
const holds = { least: 3, most: 5 } as const;
/** Of a tiled roof, kg a square metre, and what the wind does to a tile, 0.6 of the air's density over it. */
const tiled = 45,
  drag = 0.72 / tiled;

/** Rows of tiles on each slope whose air is read, from the eaves up. */
export const roofRows = 5;
export type WallAir = Readonly<{ low: number; high: number }>;
/** The air over a row of tiles: its push, and its wind in m/s to the right and up. */
export type RoofAir = Readonly<{ push: number; right: number; up: number }>;
/** On the left wall and on the right one, by storey, and over each slope from the eaves up. */
export type HouseAir = Readonly<{
  walls: readonly [WallAir, WallAir];
  roof: readonly [readonly RoofAir[], readonly RoofAir[]];
}>;

/** Where a window is: in the front, or in the left or the right wall. */
type Side = 'front' | 'left' | 'right';
/** The windows in the order the shader has them (`house_pane` in fields/blast-house.wgsl): the front has a door in its middle. */
export const houseWindows: readonly Readonly<{ side: Side; high: boolean; across: number }>[] = [
  ...[-1, 1].map((across) => ({ side: 'front', high: false, across }) as const),
  ...[-1, 0, 1].map((across) => ({ side: 'front', high: true, across }) as const),
  { side: 'front', high: true, across: 0 },
  ...(['left', 'right'] as const).flatMap((side) =>
    [false, true].flatMap((high) => [0, 1, 2, 3].map((across) => ({ side, high, across }))),
  ),
];

/** `at`: the scene time it broke or lifted at, undefined while whole. Speeds are m/s; a pane's is into the house. */
export type HouseDamage = Readonly<{
  windows: readonly Readonly<{ at?: number; speed: number }>[];
  /** The left slope's rows from the eaves up, then the right one's: which share of the tiles is off, and how they flew. */
  roof: readonly Readonly<{ at?: number; share: number; right: number; up: number }>[];
}>;

/** Fixed numbers from 0 to 1 that lie well apart. */
const chance = (k: number) => (0.5 + k * 0.618034) % 1;

/**
 * The push on a window. The gas has no cells before the front, which the wave runs along: that feels the passing wave, about
 * half of what the wall facing it throws back, and by the far wall what is there.
 */
function pushOn({ side, high, across }: (typeof houseWindows)[number], { walls }: HouseAir): number {
  const [left, right] = walls.map((wall) => (high ? wall.high : wall.low));
  if (side !== 'front') {
    return side === 'left' ? left : right;
  }
  const along = 0.5 + 0.3 * across,
    facing = Math.abs(left) >= Math.abs(right);
  return left * (1 - along) * (facing ? 0.5 : 1) + right * along * (facing ? 1 : 0.5);
}

/** Follows the panes and the tiles of a house that is whole at first. */
export function createHouseDamage() {
  const panes = houseWindows.map((_, k) => ({
      /** How far it is bent, 1 where it breaks, and how fast. */
      bent: 0,
      faster: 0,
      strength: bears * (breaking.least + (breaking.most - breaking.least) * chance(k)),
      at: undefined as number | undefined,
      broke: 0,
      speed: 0,
    })),
    rows = Array.from({ length: 2 * roofRows }, () => ({
      at: undefined as number | undefined,
      share: 0,
      right: 0,
      up: 0,
      done: false,
    }));
  let real = 0,
    before: HouseAir | undefined;
  return {
    /** The air at the house has gone on by `seconds`; `at` is the scene's time now. */
    step(air: HouseAir, seconds: number, at: number) {
      const steps = Math.max(1, Math.ceil(seconds / 5e-4)),
        dt = seconds / steps,
        rate = (2 * Math.PI) / swing;
      panes.forEach((it, k) => {
        const from = before ? pushOn(houseWindows[k], before) : 0,
          to = pushOn(houseWindows[k], air);
        for (let n = 1; n <= steps; n++) {
          const push = from + ((to - from) * n) / steps,
            now = real + n * dt;
          if (it.at === undefined) {
            it.faster += (rate * rate * (push / it.strength - it.bent) - 2 * damping * rate * it.faster) * dt;
            it.bent += it.faster * dt;
            if (Math.abs(it.bent) >= 1) {
              it.at = at;
              it.broke = now;
              // The middle bends by about twice its thickness before it breaks.
              it.speed = it.faster * 2 * pane.thick;
            }
          } else if (now - it.broke < drives) {
            it.speed += ((1e3 * push) / heavy) * dt;
          }
        }
      });
      air.roof.flat().forEach(({ push, right, up }, k) => {
        const it = rows[k],
          pull = -push;
        if (pull > holds.least) {
          it.at ??= at;
          it.share = Math.max(it.share, Math.min(1, (pull - holds.least) / (holds.most - holds.least)));
        }
        if (it.at === undefined || it.done) {
          return;
        }
        if (pull <= 0) {
          it.done = true;
          return;
        }
        // Off the slope, which rises at 45 degrees, and along with the wind.
        const lift = (1e3 * Math.max(0, pull - holds.least) * seconds) / tiled,
          wind = drag * Math.hypot(right, up) * seconds;
        it.right += lift * Math.SQRT1_2 * (k < roofRows ? -1 : 1) + wind * right;
        it.up += lift * Math.SQRT1_2 + wind * up;
      });
      real += seconds;
      before = air;
    },
    get damage(): HouseDamage {
      return {
        windows: panes.map(({ at, speed }) => ({ at, speed })),
        roof: rows.map(({ at, share, right, up }) => ({ at, share, right, up })),
      };
    },
  };
}

export type HouseLosses = ReturnType<typeof houseLosses>;
/** How many windows are broken, in each wall and in all, and what share of the tiles is off. */
export function houseLosses({ windows, roof }: HouseDamage) {
  const count = (side?: Side) =>
    windows.filter(({ at }, k) => at !== undefined && (!side || houseWindows[k].side === side)).length;
  return {
    broken: count(),
    of: windows.length,
    sides: { left: count('left'), front: count('front'), right: count('right') },
    tiles: roof.reduce((sum, { share }) => sum + share, 0) / roof.length,
  };
}

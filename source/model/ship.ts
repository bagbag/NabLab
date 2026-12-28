import {
  block,
  floatingBody,
  floatingGravity,
  slabsAlong,
  waterDensity,
  type FloatingBody,
  type Slab,
} from './floating';

/**
 * A small freighter cut lengthwise beside a quay. The solver's length is `metres` real ones, so its seconds are
 * √`metres` real ones: water and falling things keep their true pace at that size. Places are in solver lengths from
 * the tank's upper left corner, y down. The slice the solver sees is one length deep; a ship is `beam` metres wide.
 */
export const shipScale = { metres: 5, beam: 5 } as const;
/** Tonnes for the solver's kilograms. */
export const shipTonnes = (mass: number) => (mass * shipScale.metres ** 2 * shipScale.beam) / 1000;
/** The tank reaches past the picture on the right, where the swell is made. */
export const shipView = { width: 9.1, height: 3.78, cell: 0.014, level: 2.35 } as const;
/** What the panels must not cover: from the stock to the bow, from the crane to the sea bed. */
export const shipClear = { left: 1.57, right: 7.55, top: -0.37, bottom: 3.83 } as const;
export const shipQuay = { width: 2.5, top: 1.95 } as const;

/**
 * Her outline from the stern's top along the keel to the bow's, and what is built into it, in her own frame: x from the
 * stern, y up from the keel is negative. Fields/field-ship.wgsl draws from the same numbers.
 */
export const shipHull = {
  outline: [
    [0, -0.8],
    [0.1, -0.34],
    [0.42, 0],
    [4.28, 0],
    [4.66, -0.36],
    [4.86, -0.92],
  ],
  /** The plates' thickness, three cells and more to keep the water out: so her weight is set, not worked out. */
  plate: 0.042,
  /** The hold lies between two bulkheads, open above, with a rail towards the wheelhouse: what comes over the bow runs in. */
  aft: 1.05,
  fore: 3.85,
  rail: -0.76,
  /** The decks before and behind it, and up to where the bulkheads reach while their doors stand open. */
  deckAft: -0.66,
  deckFore: -0.68,
  doorAft: -0.4,
  doorFore: -0.4,
  middle: 2.45,
  /** The wheelhouse, a closed block: middle and half its size. */
  house: [0.56, -0.9, 0.3, 0.22],
  hole: [3.05, 3.23],
  /** Set: weight, its middle and how hard she is to turn. */
  mass: 1000,
  centre: [2.357, -0.32],
  inertia: 1850,
  stern: 2.6,
} as const;
export const crateSize = 0.38;
/** Tonnes on the crates, and what makes the light ones float and the heavy ones sink. */
export const crateTonnes = { light: 10, heavy: 25 } as const;
export type Crate = keyof typeof crateTonnes;
export const shipThings = ['quay', 'hull', 'light', 'heavy'] as const;
export type ShipThing = (typeof shipThings)[number];
/** A body with what it is; the quay does not move. */
export type ShipBody = Readonly<{ body: FloatingBody; thing: ShipThing; still?: true }>;

/** Her walls about her middle of mass, always as many: a wall that is not there has no length. */
export function hullWalls(hole: boolean, bulkheads: boolean): readonly Slab[] {
  const { outline, plate, aft, fore, rail, deckAft, deckFore, doorAft, doorFore, middle, house, centre } =
      shipHull,
    wall = (x0: number, y0: number, x1: number, y1: number) =>
      slabsAlong(
        [
          [x0, y0],
          [x1, y1],
        ],
        plate,
      )[0],
    none: Slab = [centre[0], centre[1], 0, 0, 0],
    [stern, heel, keel, forefoot, chin, bow] = outline,
    [from, to] = hole ? shipHull.hole : [middle, middle];
  return [
    wall(...stern, ...heel),
    wall(...heel, ...keel),
    wall(...keel, from - plate / 2, 0),
    wall(to + plate / 2, 0, ...forefoot),
    wall(...forefoot, ...chin),
    wall(...chin, ...bow),
    wall(0.06, deckAft, aft, deckAft),
    wall(fore, deckFore, 4.74, deckFore),
    wall(aft, 0, aft, doorAft),
    wall(aft, deckAft, aft, rail),
    wall(fore, 0, fore, doorFore),
    [...house, 0] as Slab,
    bulkheads ? wall(aft, doorAft, aft, deckAft) : none,
    bulkheads ? wall(fore, doorFore, fore, deckFore) : none,
    bulkheads ? wall(middle, 0, middle, rail) : none,
  ].map(([x, y, long, thick, turn]) => [x - centre[0], y - centre[1], long, thick, turn] as const);
}
/** How far a place in her frame is outside her outline; negative inside, whose top is open. */
export function outsideHull(x: number, y: number) {
  return Math.max(
    ...shipHull.outline.slice(1).map(([bx, by], i) => {
      const [ax, ay] = shipHull.outline[i];
      return ((x - ax) * (ay - by) + (y - ay) * (bx - ax)) / Math.hypot(bx - ax, by - ay);
    }),
  );
}
/** How deep she floats empty, near enough to start from. */
const draught = 0.227;
export function shipHullBody(hole: boolean, bulkheads: boolean): FloatingBody {
  const { mass, inertia, centre, stern } = shipHull,
    slabs = hullWalls(hole, bulkheads);
  return {
    ...floatingBody(slabs, 1),
    slabs,
    density: mass,
    mass,
    inertia,
    x: stern + centre[0],
    y: shipView.level + draught + centre[1],
  };
}
/** The quay, the ship and the crates on the quay. */
export function shipBodies(hole: boolean, bulkheads: boolean): readonly ShipBody[] {
  const { width, top } = shipQuay,
    { height } = shipView,
    // From the bottom up, beside the scene's card in a small window.
    rows = ['heavy light', 'light heavy', 'heavy light', 'light heavy'];
  return [
    { thing: 'quay', still: true, body: block(width / 2, (top + height) / 2, width, height - top, 2400) },
    { thing: 'hull', body: shipHullBody(hole, bulkheads) },
    ...rows.flatMap((row, j) =>
      row.split(' ').map((name, i) => {
        const thing = name as Crate,
          density = crateTonnes[thing] / shipTonnes(1) / crateSize ** 2;
        return {
          thing,
          body: block(
            1.81 + i * (crateSize + 0.01),
            top - crateSize * (j + 0.5),
            crateSize,
            crateSize,
            density,
          ),
        };
      }),
    ),
  ];
}
/** Where there is water at the start. */
export const shipWater = (x: number, y: number) => {
  const { stern } = shipHull,
    { level } = shipView;
  return y > level && x > shipQuay.width && outsideHull(x - stern, y - level - draught) > 0;
};

/** Where a body is and what it weighs, as the scene reads it. */
export type ShipPlace = Readonly<{ thing: ShipThing; x: number; y: number; turn: number; mass: number }>;
/** `awash`: the calm sea would stand over one end of her hold; `sunk`: over both. */
export type ShipState = 'floats' | 'awash' | 'sunk';
/** Real seconds of storm that a load has to last, and how far she may lie down by one end in the mean of a swell. */
export const stormLasts = 45;
export const mostTrim = 2;
/** The swell's beat in solver seconds: a wave about as long as she is, so it pitches her near her own beat. */
export const shipSwell = 1.75;
/** Open water between her bow and the wave maker, where the sea's height is taken. */
export const shipGauge = { from: 7.62, to: 8.18 } as const;

/** Where a place is in a body's own frame. */
function inFrame({ x, y, turn }: Pick<ShipPlace, 'x' | 'y' | 'turn'>, px: number, py: number) {
  const c = Math.cos(turn),
    s = Math.sin(turn);
  return [c * (px - x) + s * (py - y), c * (py - y) - s * (px - x)] as const;
}
export const isCrate = ({ thing }: Pick<ShipPlace, 'thing'>) => thing === 'light' || thing === 'heavy';
export const onCrate = (place: ShipPlace, px: number, py: number) =>
  isCrate(place) && inFrame(place, px, py).every((away) => Math.abs(away) <= crateSize / 2);

/** Whether a crate lies in the hold. */
function aboard(hull: ShipPlace, place: ShipPlace) {
  const { aft, fore, rail, centre } = shipHull,
    [a, d] = inFrame(hull, place.x, place.y),
    x = a + centre[0],
    y = d + centre[1];
  return isCrate(place) && x > aft && x < fore && y < 0 && y > rail - crateSize;
}
/** How long the arrow of a force is drawn, in lengths for each solver kilogram: 1.8 m for 100 t. */
export const forceScale = 0.36 / (100 / shipTonnes(1));
/** Solver kilograms and where they act. */
export type ShipForce = Readonly<{ x: number; y: number; mass: number }>;
/**
 * The water's push on her and on what lies in her, as a weight it would carry, on the line it acts on. `lift` and
 * `moment` are what the solver felt on each body (newtons upwards, and about the body's middle). How deep it starts is
 * an estimate: half the depth that such a weight needs.
 */
export function shipLift(
  places: readonly ShipPlace[],
  held: number | undefined,
  felt: (k: number) => Readonly<{ lift: number; moment: number }>,
): ShipForce {
  const hull = places.find(({ thing }) => thing === 'hull')!;
  let push = 0,
    turn = 0;
  places.forEach((place, k) => {
    if (place === hull || (k !== held && aboard(hull, place))) {
      const { lift, moment } = felt(k);
      push += lift;
      turn += lift * place.x + moment;
    }
  });
  const mass = push / floatingGravity,
    { outline, centre } = shipHull;
  return {
    x: push > 1 ? Math.min(hull.x + 2.5, Math.max(hull.x - 2.5, turn / push)) : hull.x,
    y: hull.y - centre[1] - Math.max(0, mass) / waterDensity / 2 / (outline[3][0] + 0.02),
    mass,
  };
}

/**
 * What lies in the hold, her weight with it and its middle, how far she leans in degrees, by the bow above 0, and how
 * she fares.
 */
export function shipLoad(places: readonly ShipPlace[], held: number | undefined) {
  const hull = places.find(({ thing }) => thing === 'hull')!,
    { aft, fore, rail, deckFore, centre } = shipHull,
    weight = { x: hull.x * hull.mass, y: hull.y * hull.mass, mass: hull.mass };
  let load = 0;
  places.forEach((place, k) => {
    if (k !== held && aboard(hull, place)) {
      load += place.mass;
      weight.mass += place.mass;
      weight.x += place.x * place.mass;
      weight.y += place.y * place.mass;
    }
  });
  const middle: ShipForce = {
    x: weight.x / weight.mass,
    y: weight.y / weight.mass,
    mass: weight.mass,
  };
  // The sea stands higher by what the load displaces, spread over the open water.
  const sea = shipView.level - load / waterDensity / (shipView.width - shipQuay.width),
    under = (
      [
        [aft, rail],
        [fore, deckFore],
      ] as const
    ).filter(
      ([x, y]) =>
        hull.y + (x - centre[0]) * Math.sin(hull.turn) + (y - centre[1]) * Math.cos(hull.turn) > sea,
    ).length,
    state: ShipState = (['floats', 'awash', 'sunk'] as const)[under];
  return { load, weight: middle, lean: (hull.turn * 180) / Math.PI, state };
}

/**
 * The crane: a trolley on the arm of a portal over the stock, and a rope whose end carries a crate by the middle of its lid. It moves at a crane's
 * pace, so the crate swings by itself (fields/ship.wgsl, `rope`). Speeds and pulls are chosen.
 */
export const shipCrane = {
  arm: -0.25,
  legs: [1.56, 2.45],
  least: 0.2,
  most: 3.9,
  from: 1.7,
  to: 6.3,
} as const;
export type Crane = {
  x: number;
  speed: number;
  /** From the arm to the hook. */
  length: number;
  /** The crate it is after, and whether the hook has it. */
  crate: number | undefined;
  holds: boolean;
};
export const restingCrane = (): Crane => ({ x: 2.2, speed: 0, length: 0.5, crate: undefined, holds: false });
/** Moves on by a slice: `lid` is where the crate is held, `goal` where the hand wants that place. */
export function stepCrane(
  crane: Crane,
  goal: readonly [number, number],
  lid: readonly [number, number] | undefined,
  dt: number,
) {
  const { arm, least, most, from, to } = shipCrane,
    clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value)),
    seeks = !crane.holds && lid,
    [x, y] = seeks ? lid : crane.holds ? goal : [crane.x, arm + least],
    // An empty hook is quick.
    [fast, pull, hoist] = crane.holds ? [2.6, 5, 2] : [7, 40, 6],
    wanted = clamp((clamp(x, from, to) - crane.x) * 5, -fast, fast);
  crane.speed += clamp(wanted - crane.speed, -pull * dt, pull * dt);
  crane.x += crane.speed * dt;
  crane.length += clamp(clamp(y - arm, least, most) - crane.length, -hoist * dt, hoist * dt);
  if (seeks && Math.abs(crane.x - x) < 0.04 && Math.abs(arm + crane.length - y) < 0.04) {
    crane.holds = true;
  }
}

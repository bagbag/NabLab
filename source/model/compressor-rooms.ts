import { otherCompressors, type HeatPumpReading } from './heat-pump';
import { cutaway } from './heat-pump-scene';

/**
 * What moves in a compressor and where its gas is, by its turn from the start on: the picture's metal
 * (fields/field-heat-pump.wgsl) and the specks of gas in it (runtime/heat-pump-flow.ts) both follow from here. The
 * model gives the gas at the inlet and at the outlet; between them it is as dense as the room it is in makes it.
 * Lengths are the compressor's own, from its middle; `spot` puts them into the machine.
 */
const { x, y, scale, chamber, piston } = cutaway.compressor;
const full = 2 * Math.PI;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** A crank and the cylinder to the right of it, from the housing's middle; `head` is where the cylinder ends. */
export const cylinder = { crank: -58, throw: 26, rod: 78, crown: 14, head: 64, half: 46 } as const;
/** Two spirals, each wound off a circle of radius `base` between these angles; one circles in the other without turning. */
export const spirals = { base: 5.4, wall: 7, first: 2.95, last: 16.5 } as const;
const circling = Math.PI * spirals.base - spirals.wall;
/** The wheel's eye and rim, how far its blades lean back, and the housing round it that widens to the outlet. */
export const wheel = { eye: 17, rim: 58, blades: 9, lean: 0.9, housing: [79, 97], outlet: -0.7 } as const;

export type RoomGas = ReturnType<typeof roomGas>;
/** The gas before and behind the compressor, and how much denser it leaves. */
export function roomGas({ evaporator, condenser, discharge, suctionDensity, compressor }: HeatPumpReading) {
  const tight = Math.max(1.001, discharge.density / suctionDensity);
  return {
    kind: compressor,
    low: evaporator.pressure,
    high: Math.max(evaporator.pressure, condenser.pressure),
    suction: evaporator.pipes.compressor.temperature,
    discharge: discharge.temperature,
    tight,
  };
}
/** `seen` is below 1 where it comes from a pipe or goes into one, and behind the machine. */
export type Spot = Readonly<{ x: number; y: number; squeezed: number; seen: number }>;
/** A place in the machine, for one given from the compressor's middle in its own measure. */
export const spot = (right: number, down: number, squeezed: number, seen = 1): Spot => ({
  x: x + scale * right,
  y: y + scale * down,
  squeezed,
  seen,
});
/** Of the way from the low pressure to the high one, on a logarithmic scale, for gas so much denser than at the inlet. */
const way = ({ tight }: RoomGas, dense: number) =>
  clamp(Math.log(Math.max(1, dense)) / Math.log(tight), 0, 1);
/** Where in 0 to 1 something that only rises comes to `target`. */
function reaches(rises: (at: number) => number, target: number) {
  let [low, high] = [0, 1];
  for (let k = 0; k < 14; k++) {
    const middle = (low + high) / 2;
    if (rises(middle) < target) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

type Point = readonly [number, number];
/** Where the pipes' own gas ends (runtime/heat-pump-flow.ts): between there and the rooms it is the compressor's. */
const pipeAt = (cutaway.compressor.pipe - x) / scale,
  pipeEnd = 100;
/** How far gas goes in a turn between a pipe and a room. */
const rushes = 700;
export const lengthOf = (route: readonly Point[]) =>
  route.slice(1).reduce((sum, [px, py], k) => sum + Math.hypot(px - route[k][0], py - route[k][1]), 0);
const mix = (from: Point, to: Point, part: number): Point => [
  from[0] + part * (to[0] - from[0]),
  from[1] + part * (to[1] - from[1]),
];
/** Gas `far` along its way in or out, a line with corners. `across` is its place in the pipe. */
export function onWay(route: readonly Point[], far: number, out: boolean, across: number, behind: boolean) {
  const long = lengthOf(route),
    // How far from the pipe.
    off = out ? long - far : far,
    wide = ((out ? cutaway.pipe.high : cutaway.pipe.low) - 5) / scale;
  let left = far,
    k = 1;
  while (k < route.length - 1 && left > lengthOf(route.slice(k - 1, k + 1))) {
    left -= lengthOf(route.slice(k - 1, k + 1));
    k++;
  }
  const [px, py] = mix(
    route[k - 1],
    route[k],
    clamp(left / Math.max(1e-6, lengthOf(route.slice(k - 1, k + 1))), 0, 1),
  );
  return spot(
    // As wide as the pipe there, and gathered towards the room.
    px + (2 * across - 1) * (7 + (wide - 7) * clamp(1 - off / 60, 0, 1)),
    py,
    +out,
    // The pipe's own gas fades there.
    clamp(off / 30, 0, 1) * (behind ? 0.55 : 1),
  );
}

/**
 * How gas that takes this `part` of a turn's room goes through a compressor: when it comes into a room and out of it, in
 * turns from the start of the one that draws it, where it is between, and its ways from and to the pipes.
 */
type Passage = Readonly<{
  enters: number;
  leaves: number;
  /** Undefined where the metal leaves no room. */
  at: (turn: number) => Readonly<{ place: Point; squeezed: number }> | undefined;
  from: readonly Point[];
  to: readonly Point[];
}>;

/** The share of a rolling piston's chamber between where it touches the wall and this part of a round from there on. */
const share = (round: number) => round - Math.sin(full * round) / full;
/** Where the rolling piston's chamber opens to its pipes, below its vane and above. */
const mouth = (side: 1 | -1): Point => [
  0.92 * chamber * Math.cos(0.32),
  side * 0.92 * chamber * Math.sin(0.32),
];
/**
 * The rolling piston parts the chamber in two rooms with its vane. Gas fills the one behind it for a turn and is
 * squeezed ahead of it in the next, until its pressure lifts the outlet's flap. What came in first leaves first.
 */
function rolling(part: number, across: number, gas: RoomGas): Passage {
  const enters = reaches(share, part),
    leaves = 1 + reaches(share, 1 - (1 - part) / gas.tight);
  return {
    enters,
    leaves,
    at: (since) => {
      const ahead = since >= 1,
        turn = since % 1,
        behind = share(turn),
        dense = Math.min(gas.tight, 1 / Math.max(1e-3, 1 - behind)),
        left = Math.max(1e-3, Math.min(1, (1 - behind) * dense)),
        away = full * reaches(share, ahead ? ((1 - part) * (1 - behind)) / left : part),
        angle = full * turn + (ahead ? away : -away),
        eccentric = chamber - piston,
        inner = eccentric * Math.cos(away) + Math.sqrt(piston ** 2 - (eccentric * Math.sin(away)) ** 2),
        out = inner + (0.12 + 0.76 * across) * (chamber - inner),
        place: Point = [out * Math.cos(angle), out * Math.sin(angle)];
      return {
        // It spreads from the inlet and gathers at the outlet.
        place: ahead
          ? mix(mouth(-1), place, clamp((leaves - since) / 0.08, 0, 1))
          : mix(mouth(1), place, clamp((since - enters) / 0.12, 0, 1)),
        squeezed: ahead ? way(gas, dense) : 0,
      };
    },
    from: [[pipeAt, pipeEnd], mouth(1)],
    to: [mouth(-1), [pipeAt, -pipeEnd]],
  };
}

/** The piston's crown at a turn, from the housing's middle; it is nearest to the head at 0. */
export function crownAt(turn: number) {
  const angle = full * turn,
    { crank, throw: arm, rod, crown } = cylinder;
  return crank + arm * Math.cos(angle) + Math.sqrt(rod ** 2 - (arm * Math.sin(angle)) ** 2) + crown;
}
/** The cylinder at a turn: what is left of its room, and what its flaps do. */
export function cylinderAt(turn: number, gas: RoomGas) {
  const { dead } = otherCompressors.piston,
    nearest = crownAt(0),
    room = dead + (nearest - crownAt(turn)) / (nearest - crownAt(0.5)),
    // The gas that stayed expands first, then new gas comes in.
    stayed = dead * gas.tight;
  if (turn < 0.5) {
    const dense = Math.max(1, stayed / room);
    return {
      dense,
      came: clamp((room - stayed) / (1 + dead - stayed), 0, 1),
      left: 1,
      inlet: dense <= 1,
      outlet: false,
    };
  }
  const dense = Math.min(gas.tight, (1 + dead) / room);
  return {
    dense,
    came: 1,
    left: clamp((room * dense - stayed) / (1 + dead - stayed), 0, 1),
    inlet: false,
    outlet: dense >= gas.tight,
  };
}
/** The turn at which the piston on its way back has left this much room. */
const opensTo = (room: number) => {
  const nearest = crownAt(0);
  return (
    0.5 *
    reaches(
      (half) => otherCompressors.piston.dead + (nearest - crownAt(half / 2)) / (nearest - crownAt(0.5)),
      room,
    )
  );
};
function pistonGas(part: number, across: number, gas: RoomGas): Passage {
  const { dead } = otherCompressors.piston,
    stayed = dead * gas.tight,
    room = stayed + part * Math.max(0, 1 + dead - stayed),
    enters = opensTo(room),
    leaves = 1 - opensTo(room / gas.tight),
    { head, half } = cylinder,
    // It comes in at the lower flap and goes to the upper one.
    [inlet, outlet] = [1, -1].map((side): Point => [head - 3, 24 * side]);
  return {
    enters,
    leaves,
    at: (turn) => {
      const crown = crownAt(turn),
        place: Point = [crown + 3 + (head - crown - 6) * ((part * 61.8) % 1), (2 * across - 1) * (half - 4)];
      return {
        place: mix(
          outlet,
          mix(inlet, place, clamp((turn - enters) / 0.1, 0, 1)),
          clamp((leaves - turn) / 0.05, 0, 1),
        ),
        squeezed: way(gas, cylinderAt(turn, gas).dense),
      };
    },
    from: [[pipeAt, pipeEnd], [head + 20, 42], inlet],
    to: [outlet, [head + 20, -42], [pipeAt, -pipeEnd]],
  };
}
/** The turn at which the outlet's flap lifts and gas leaves in a gush; 1 where it leaves evenly, as from a scroll or a wheel. */
export const flapLifts = (gas: RoomGas) =>
  gas.kind === 'rolling'
    ? reaches(share, 1 - 1 / gas.tight)
    : gas.kind === 'piston'
      ? 1 - opensTo((1 + otherCompressors.piston.dead) / gas.tight)
      : 1;

/** The angle that the circling spiral has come to: its rooms move inwards. */
export const circledTo = (turns: number) => -full * (turns % 1);
/** How far gas in a pocket about this angle of the spiral is squeezed: not at all while the pocket is open outside, and all at once when it opens to the middle. */
function pocketDensity(middle: number) {
  const { first, last } = spirals;
  return middle + Math.PI > last ? 1 : middle - Math.PI < first ? Infinity : (last - Math.PI) / middle;
}
/** Gas in a scroll, half of it on each side of the standing spiral. In its pocket it winds inwards by a round each turn. */
function scrollGas(part: number, across: number, gas: RoomGas): Passage {
  const { base, wall, first, last } = spirals,
    outside = part < 0.5,
    enters = (2 * part) % 1,
    start = Math.atan2(pipeEnd, pipeAt),
    end = Math.atan2(-Math.cos(last), Math.sin(last));
  return {
    enters,
    leaves: enters + (last - first) / full,
    at: (turn) => {
      const at = last - full * (turn - enters),
        circled = circledTo(turn),
        [sin, cos] = [Math.sin(at), Math.cos(at)],
        along = sin * Math.cos(circled) - cos * Math.sin(circled),
        gap = circling * (outside ? 1 + along : 1 - along),
        out = (outside ? 1 : -1) * (wall / 2 + gap * (0.15 + 0.7 * across)),
        right = base * (cos + at * sin) + out * sin,
        down = base * (sin - at * cos) - out * cos,
        // The chamber's wall holds it in.
        held = Math.min(1, (chamber - 4) / Math.hypot(right, down)),
        touch = circled + (outside ? -0.5 : 0.5) * Math.PI,
        middle = touch + full * (Math.floor((at - touch) / full) + 0.5);
      return gap < 3
        ? undefined
        : { place: [held * right, held * down], squeezed: way(gas, pocketDensity(middle)) };
    },
    // Along the wall to the standing spiral's end, where both sides are open.
    from: [
      [pipeAt, pipeEnd],
      ...[0, 0.25, 0.5, 0.75, 1].map((k): Point => {
        const angle = start + k * (end - start);
        return [(chamber - 5) * Math.cos(angle), (chamber - 5) * Math.sin(angle)];
      }),
    ],
    // From the middle to the outlet behind the spirals.
    to: [
      [0, 0],
      [pipeAt, -66],
      [pipeAt, -pipeEnd],
    ],
  };
}
/** The turbo wheel's gas comes into its eye from behind it, and leaves where the housing is widest. Between, it has no rooms: runtime/heat-pump-flow.ts moves it. */
export const wheelWays = {
  from: [
    [pipeAt, pipeEnd],
    [pipeAt, 66],
    [0, 0],
  ],
  to: [
    [pipeAt, -58],
    [pipeAt, -pipeEnd],
  ],
} as const satisfies Record<string, readonly Point[]>;

const passageOf = (part: number, across: number, gas: RoomGas) =>
  (gas.kind === 'piston' ? pistonGas : gas.kind === 'scroll' ? scrollGas : rolling)(part, across, gas);
function placeOn({ enters, leaves, at, from, to }: Passage, turn: number, across: number, gas: RoomGas) {
  if (turn < enters) {
    const far = lengthOf(from) - (enters - turn) * rushes;
    return far < 0 ? 'waits' : onWay(from, far, false, across, false);
  }
  if (turn < leaves) {
    const here = at(turn);
    return here && spot(...here.place, here.squeezed);
  }
  const far = (turn - leaves) * rushes;
  return far > lengthOf(to) ? 'out' : onWay(to, far, true, across, gas.kind === 'scroll');
}
/** A spot, and how far gas there goes in a turn. */
export type MovingSpot = Spot & Readonly<{ wayX: number; wayY: number }>;
/** Every place at which gas that takes this `part` of a turn's room, 0 to 1, is now between the two pipes. */
export function roomSpots(part: number, across: number, turns: number, gas: RoomGas): readonly MovingSpot[] {
  const passage = passageOf(part, across, gas),
    ago = 0.01,
    spots: MovingSpot[] = [];
  for (
    let start = Math.ceil(turns - passage.leaves - lengthOf(passage.to) / rushes);
    start <= turns - passage.enters + lengthOf(passage.from) / rushes;
    start++
  ) {
    const [now, then] = [turns, turns - ago].map((at) => placeOn(passage, at - start, across, gas));
    if (typeof now === 'object') {
      const from = typeof then === 'object' ? then : now;
      spots.push({ ...now, wayX: (now.x - from.x) / ago, wayY: (now.y - from.y) / ago });
    }
  }
  return spots;
}

/** Where gas is that came to the compressor's pipe when it had made `since` turns: not in yet, at a spot, or out again. */
export function passage(since: number, turns: number, gas: RoomGas): Spot | 'waits' | 'out' {
  const way = passageOf(0.3, 0.5, gas),
    first = Math.ceil(since - way.enters + lengthOf(way.from) / rushes);
  return placeOn(way, turns - first, 0.5, gas) ?? 'waits';
}

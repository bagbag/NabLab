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
export type Spot = Readonly<{ x: number; y: number; squeezed: number }>;
/** A place in the machine, for one given from the compressor's middle in its own measure. */
export const spot = (right: number, down: number, squeezed: number): Spot => ({
  x: x + scale * right,
  y: y + scale * down,
  squeezed,
});
/** Of the way from the low pressure to the high one, on a logarithmic scale, for gas so much denser than at the inlet. */
const way = ({ tight }: RoomGas, dense: number) =>
  clamp(Math.log(Math.max(1, dense)) / Math.log(tight), 0, 1);

/** The share of a rolling piston's chamber between where it touches the wall and this angle from there on. */
const share = (angle: number) => (angle - Math.sin(angle)) / full;
function angleOf(part: number) {
  let [low, high] = [0, full];
  for (let k = 0; k < 12; k++) {
    const middle = (low + high) / 2;
    if (share(middle) < part) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}
/**
 * The rolling piston parts the chamber in two rooms with its vane. Gas fills the one behind it for a turn and is
 * squeezed ahead of it in the next, until its pressure lifts the outlet's flap. What came in first leaves first.
 */
function rolling(part: number, across: number, turn: number, ahead: boolean, gas: RoomGas): Spot | undefined {
  const behind = share(full * turn),
    dense = Math.min(gas.tight, 1 / Math.max(1e-3, 1 - behind)),
    left = Math.min(1, (1 - behind) * dense);
  if (ahead ? part <= 1 - left : part >= behind) {
    return;
  }
  const away = angleOf(ahead ? ((1 - part) * (1 - behind)) / left : part),
    angle = full * turn + (ahead ? away : -away),
    eccentric = chamber - piston,
    inner = eccentric * Math.cos(away) + Math.sqrt(piston ** 2 - (eccentric * Math.sin(away)) ** 2),
    out = inner + (0.12 + 0.76 * across) * (chamber - inner);
  return spot(out * Math.cos(angle), out * Math.sin(angle), ahead ? way(gas, dense) : 0);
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
function pistonGas(part: number, across: number, turn: number, gas: RoomGas): Spot | undefined {
  const { dense, came, left } = cylinderAt(turn, gas);
  if (part >= came || part > left) {
    return;
  }
  const { head, half } = cylinder,
    crown = crownAt(turn),
    deep = (part * 61.8) % 1,
    // It comes in at the lower flap and goes to the upper one.
    fresh = turn < 0.5 ? clamp((came - part) / 0.2, 0, 1) : 1,
    leaving = turn < 0.5 ? 0 : clamp(1 - (left - part) / 0.12, 0, 1) * (left < 1 ? 1 : 0),
    spreadX = crown + 3 + (head - crown - 6) * deep,
    spreadY = (2 * across - 1) * (half - 4),
    from = head - 3 + (spreadX - head + 3) * fresh,
    height = 24 + (spreadY - 24) * fresh;
  return spot(from + (head - 3 - from) * leaving, height + (-24 - height) * leaving, way(gas, dense));
}

/** The angle that the circling spiral has come to: its rooms move inwards. */
export const circledTo = (turns: number) => -full * (turns % 1);
/** How far gas in a pocket about this angle of the spiral is squeezed: not at all while the pocket is open outside, and all at once when it opens to the middle. */
function pocketDensity(middle: number) {
  const { first, last } = spirals;
  return middle + Math.PI > last ? 1 : middle - Math.PI < first ? Infinity : (last - Math.PI) / middle;
}
/** Gas in a scroll: `outside` of the standing spiral or inside of it, at an angle `middle` of its pocket and `part` along it. */
function scrollGas(
  turns: number,
  outside: boolean,
  middle: number,
  part: number,
  across: number,
  gas: RoomGas,
): Spot | undefined {
  const { base, wall, first, last } = spirals,
    at = middle + full * (part - 0.5);
  if (at > last || at < first) {
    return;
  }
  const circled = circledTo(turns),
    [sin, cos] = [Math.sin(at), Math.cos(at)],
    along = sin * Math.cos(circled) - cos * Math.sin(circled),
    gap = circling * (outside ? 1 + along : 1 - along),
    out = (outside ? 1 : -1) * (wall / 2 + gap * (0.15 + 0.7 * across));
  if (
    gap < 3 ||
    Math.hypot(base * (cos + at * sin) + out * sin, base * (sin - at * cos) - out * cos) > chamber - 3
  ) {
    return;
  }
  return spot(
    base * (cos + at * sin) + out * sin,
    base * (sin - at * cos) - out * cos,
    way(gas, pocketDensity(middle)),
  );
}
/** The middle of a side's pocket, `inward` pockets from the outermost whole one. */
const pocketAt = (turns: number, outside: boolean, inward: number) => {
  const touch = circledTo(turns) + (outside ? -0.5 : 0.5) * Math.PI,
    outermost = Math.floor((spirals.last - touch) / full);
  return touch + full * (outermost - inward) + Math.PI;
};

/** Every place at which gas that comes in as this `part` of a turn's is now, 0 to 1. The turbo wheel's gas has no rooms (runtime/heat-pump-flow.ts). */
export function roomSpots(part: number, across: number, turns: number, gas: RoomGas): readonly Spot[] {
  const turn = turns % 1,
    spots =
      gas.kind === 'rolling'
        ? [rolling(part, across, turn, false, gas), rolling(part, across, turn, true, gas)]
        : gas.kind === 'piston'
          ? [pistonGas(part, across, turn, gas)]
          : gas.kind === 'scroll'
            ? [0, 1, 2, 3].map((inward) =>
                // Half of it goes along each side.
                scrollGas(
                  turns,
                  part < 0.5,
                  pocketAt(turns, part < 0.5, inward),
                  (2 * part) % 1,
                  across,
                  gas,
                ),
              )
            : [];
  return spots.filter((spot) => spot !== undefined);
}

/** Where gas is that came to the inlet when the compressor had made `since` turns: not in yet, at a spot, or out again. */
export function passage(since: number, turns: number, gas: RoomGas): Spot | 'waits' | 'out' {
  const part = 0.3;
  if (gas.kind === 'scroll') {
    const now = pocketAt(turns, true, 0),
      // Its pocket winds inwards by a full turn each turn.
      middle = spirals.last - 0.4 - full * (turns - since),
      nearest = now + full * Math.round((middle - now) / full);
    return nearest < spirals.first
      ? 'out'
      : (scrollGas(turns, true, nearest, 0.5, 0.5, gas) ?? (turns - since > 1 ? 'out' : 'waits'));
  }
  const enters =
      gas.kind === 'rolling'
        ? angleOf(part) / full
        : [...Array(50).keys()].map((k) => k / 100).find((turn) => cylinderAt(turn, gas).came > part)!,
    first = Math.ceil(since - enters),
    turn = turns - first;
  if (turn < enters) {
    return 'waits';
  }
  return (
    (gas.kind === 'rolling'
      ? turn < 2 && rolling(part, 0.5, turn % 1, turn >= 1, gas)
      : turn < 1 && pistonGas(part, 0.5, turn, gas)) || 'out'
  );
}

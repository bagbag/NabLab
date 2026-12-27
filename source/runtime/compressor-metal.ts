import { chamberAt, crownAt, cylinder, grooveDepth, spirals, wheel } from '../model/compressor-rooms';
import { heatPumpMachine, type CompressorKind } from '../model/heat-pump';
import { cupAt, cutaway } from '../model/heat-pump-scene';

/**
 * The rooms of each compressor and its two pipes: where gas can be when the metal stands at a turn. How the metal pushes
 * it is the graphics chip's part (fields/compressor-gas.wgsl), with the numbers from here. Lengths are the machine's
 * units from the compressor's middle, y downwards.
 */
const { compressor: at, fourWay, pipe, separator } = cutaway;
const full = 2 * Math.PI;
/** How near to metal the middle of a particle comes. */
export const near = 1.4;
/**
 * The pipes. The one the gas comes by begins at `mouth` in the separator, open upwards, runs down at `back` and round
 * below to `x`. The one it leaves by goes up at `x` into the four-way valve's chamber, and ends a little way up in the
 * port to a coil.
 */
export const pipes = {
  x: at.pipe - at.x,
  back: separator.open - at.x,
  mouth: separator.bottom - heatPumpMachine.separator.opening * (separator.bottom - separator.top) - at.y,
  turns: separator.turns - at.y,
  halfLow: pipe.bent - 3,
  halfHigh: pipe.high - 4,
  /** In the piston's housing the gas needs more room than in the bent pipe to get round the head's edge. */
  halfPiston: pipe.low - 4,
  /** From its middle to the outside of the bent pipe's wall. */
  bentWall: pipe.bent + 3,
} as const;
/** The liquid separator: the gas comes in at `inlet` through its roof. */
export const vessel = {
  left: separator.left - at.x,
  right: separator.right - at.x,
  top: separator.top - at.y,
  bottom: separator.bottom - at.y,
  inlet: fourWay.back - at.x,
} as const;
/** How high the liquid stands in it that fills this share of it. The gas always keeps a little room below the roof. */
export const surfaceIn = (level: number) =>
  vessel.bottom - Math.min(0.88, level) * (vessel.bottom - vessel.top);
const bend = (pipes.back - pipes.x) / 2,
  /** Between its two pipes. */
  halfway = pipes.x + bend;
/** The four-way valve's chamber, its ports and the cup that slides in it. */
export const valveRoom = {
  left: fourWay.left - at.x,
  right: fourWay.right - at.x,
  top: fourWay.top - at.y,
  bottom: fourWay.bottom - at.y,
  half: fourWay.port,
  /** So far up in a port the gas has left. */
  ends: fourWay.top - at.y - 16,
  cup: fourWay.cup.half,
  low: fourWay.top + fourWay.cup.deep - at.y,
} as const;
/** The cup's middle for where the valve's slider stands, from the compressor's as all places here. */
export const cupIn = (slider: number) => cupAt(slider) - at.x;
/** The port that is open to the squeezed gas, for where the cup's middle is. */
export const openPort = (cup: number) => (cup > vessel.inlet ? pipes.x : fourWay.lower - at.x);
const chamber = at.scale * at.chamber,
  roller = at.scale * at.piston,
  arm = chamber - roller;

/** Where a particle is: in the pipe it came by, in a room of the compressor or in the pipe it leaves by. From `pocket` on each of a scroll's pockets counts for itself; `all` are how many there can be, in fours as the chip lays them out. Before all of them it is in the separator. */
export const gasPlaces = {
  suction: 0,
  behind: 1,
  ahead: 2,
  pressed: 3,
  pocket: 4,
  all: 24,
  separator: 50,
} as const;
const { suction, behind, ahead, pressed, pocket } = gasPlaces;

/** Whether a place lies in one of the pipes, in the separator or in the four-way valve, past the compressor. Without a `surface` of liquid both pipes run straight. */
function pipeAt(x: number, y: number, cup: number, surface: number | undefined) {
  if (surface === undefined) {
    const half = y > 0 ? pipes.halfLow : pipes.halfHigh;
    return Math.abs(x - pipes.x) < half - near && y < pipes.turns - near && y > valveRoom.ends + near
      ? y > 0
        ? suction
        : pressed
      : undefined;
  }
  const low = pipes.halfLow - near;
  if (x > halfway || y > 0) {
    const off =
      y > pipes.turns
        ? Math.hypot(x - halfway, y - pipes.turns) - bend
        : x - (x > halfway ? pipes.back : pipes.x);
    if (Math.abs(off) < low && (x < halfway || y > pipes.mouth + near)) {
      return suction;
    }
  }
  if (y > vessel.top + near) {
    // To the right of the pipe that goes up, over the liquid and round the bent pipe's open end.
    const beside = pipes.bentWall + near;
    return x > pipes.x + beside &&
      x < vessel.right - near &&
      y < surface - near &&
      (y < pipes.mouth - near || x > pipes.back + beside)
      ? gasPlaces.separator
      : undefined;
  }
  const { left, right, top, bottom, half, ends, low: under } = valveRoom,
    inRoom =
      y > bottom
        ? y < 0 && Math.abs(x - pipes.x) < pipes.halfHigh - near
        : y < top
          ? y > ends + near && Math.abs(x - openPort(cup)) < half - near
          : x > left + near &&
            x < right - near &&
            y > top + near &&
            (y < bottom - near || Math.abs(x - pipes.x) < pipes.halfHigh - near) &&
            (Math.abs(x - cup) > valveRoom.cup + near || y > under + near);
  return inRoom ? pressed : undefined;
}

/** Square units in a rolling piston's chamber. */
const chamberRoom = Math.PI * (chamber ** 2 - roller ** 2);
/** Room between the roller and the wall, so far round from where they touch. */
const gapAt = (away: number) =>
  chamber - arm * Math.cos(away) - Math.sqrt(roller ** 2 - (arm * Math.sin(away)) ** 2);
/** From here on a particle fits between the roller and the wall. */
let [low, fits] = [0, Math.PI];
for (let k = 0; k < 30; k++) {
  const middle = (low + fits) / 2;
  [low, fits] = gapAt(middle) < 2 * near ? [middle, fits] : [low, middle];
}
/** Angles of the pipes' edges on the chamber's wall, from the vane. */
const edges = (half: number) =>
  [pipes.x + half, pipes.x - half].map((x) => Math.acos(Math.min(1, x / chamber)));
const vane = at.scale * 6,
  roundAt = (x: number, y: number) => (Math.atan2(y, x) + full) % full;

const bore = at.scale * cylinder.half,
  head = at.scale * cylinder.head,
  plate = at.scale * (cylinder.head + 8),
  /** Behind the head each pipe widens to a room, between a wall in the middle and one at the pipe. */
  shelf = at.scale * (cylinder.half + 10),
  between = at.scale * 4,
  endsAt = chamber + 3;

const base = at.scale * spirals.base,
  thick = at.scale * spirals.wall,
  circles = Math.PI * base - thick,
  wide = at.scale * chamberAt.scroll;
/** Between which walls of the two spirals a place lies: how far outside the standing one's middle line, and in which pocket. */
function liesIn(x: number, y: number, turn: number) {
  const { first, last } = spirals,
    is = (winds: number) => winds >= first && winds <= last,
    wound = Math.sqrt(Math.max(0, (x * x + y * y) / (base * base) - 1)),
    off = Math.atan2(y, x) + Math.atan(wound) - wound,
    rest = off - full * Math.round(off / full),
    winds = wound + rest - (rest > 0 ? full : 0),
    out = -base * rest + (rest > 0 ? full * base : 0),
    gap = circles * (1 + Math.sin(winds + full * turn)),
    there = is(winds + Math.PI),
    inner = there && out > gap + thick,
    beyond = !there && out > full * base - thick / 2 - near && is(winds + full),
    low = inner ? gap + 1.5 * thick : thick / 2,
    high = inner || beyond ? full * base - thick / 2 : thick / 2 + gap,
    lowThere = inner || is(winds),
    highThere = inner ? is(winds + full) : there || beyond,
    own = inner ? winds + full : winds,
    touch = -full * turn + (inner ? 0.5 : -0.5) * Math.PI,
    number = Math.floor((own - touch) / full),
    // Both of a pair close and open at once: the inner one lies half a turn further out along the standing spiral.
    middle = touch + full * (number + (inner ? 0 : 0.5)),
    outside = winds + Math.PI > last || (!(lowThere && highThere) && own > (first + last) / 2);
  return {
    free: !(lowThere && out < low + near) && !(highThere && out > high - near),
    place:
      !outside && (middle - Math.PI < first || !lowThere || !highThere)
        ? ahead
        : outside || middle + full > last
          ? behind
          : pocket + 2 * (number + 4) + +inner,
  };
}

const [eye, rim, hub] = [wheel.eye, wheel.rim, 8].map((r) => at.scale * r),
  housing = wheel.housing.map((r) => at.scale * r);

export type CompressorRooms = Readonly<{
  /** Square units that a turn takes in. */
  room: number;
  /**
   * How stiff its gas is drawn. The softer, the nearer its metal comes to the speed of sound in it, and the further its
   * pressure runs over the line while it is pushed out.
   */
  stiff: number;
  /** Where gas can be there, in the compressor itself; undefined in metal. */
  inside: (x: number, y: number, turn: number) => number | undefined;
  /** How far out from the middle its pipes begin. */
  wall: number;
}>;
const kinds: Readonly<Record<CompressorKind, CompressorRooms>> = {
  rolling: {
    room: chamberRoom,
    stiff: 1.6,
    wall: chamber,
    inside: (x, y, turn) =>
      Math.hypot(x - arm * Math.cos(full * turn), y - arm * Math.sin(full * turn)) > roller + near &&
      !(x > 0 && Math.abs(y) < vane + near)
        ? roundAt(x, y) > full * turn
          ? ahead
          : behind
        : undefined,
  },
  piston: {
    // In the dead space no gas stays: it is as narrow as a particle.
    room: 2 * bore * at.scale * (cylinder.head - crownAt(0.5)),
    stiff: 2,
    wall: endsAt,
    inside(x, y, turn) {
      const down = Math.abs(y),
        half = y > 0 ? pipes.halfPiston : pipes.halfHigh;
      if (x > at.scale * crownAt(turn) + near && x < head - near && down < bore - near) {
        return behind;
      }
      return x < Math.max(pipes.x + half, Math.sqrt(Math.max(0, chamber ** 2 - y * y))) - near &&
        (down > shelf + near ? x > pipes.x - half + near : x > plate + near && down > between + near)
        ? y > 0
          ? suction
          : pressed
        : undefined;
    },
  },
  scroll: {
    // Two pockets of a turn, as they close: by how far along the spirals the middle of both lies.
    room: 2 * (spirals.last - 1.5 * Math.PI) * full * base * circles,
    stiff: 1.5,
    wall: wide,
    inside(x, y, turn) {
      const { free, place } = liesIn(x, y, turn);
      return free ? place : undefined;
    },
  },
  turbo: {
    room: Math.PI * (at.scale * 88) ** 2 - Math.PI * rim ** 2,
    stiff: 1,
    wall: chamber,
    inside(x, y) {
      const part = (wheel.outlet - Math.atan2(y, x)) / full,
        r = Math.hypot(x, y);
      return r > hub + near && r < housing[0] + (part - Math.floor(part)) * (housing[1] - housing[0]) - near
        ? behind
        : undefined;
    },
  },
};
export const roomsOf = (kind: CompressorKind) => kinds[kind];
/** Square units between the roller and the wall from where they touch to this angle on. */
function roomTo(angle: number) {
  const across = arm * Math.sin(angle);
  return (
    ((chamber ** 2 - roller ** 2) * angle -
      0.5 * arm ** 2 * Math.sin(2 * angle) -
      across * Math.sqrt(roller ** 2 - across ** 2) -
      roller ** 2 * Math.asin(across / roller)) /
    2
  );
}
export type WorkingRoom = Readonly<{
  /** The places whose gas is in it. */
  places: readonly number[];
  /** What is left of its room, 1 when it closes. */
  room: number;
  /** Drawn turns since it began to take gas in, or a scroll's since it closed. */
  since: number;
}>;
/** The rooms that take gas in and squeeze it, as the metal stands. A turbo has none. */
export function workingRooms(kind: CompressorKind, turn: number): readonly WorkingRoom[] {
  switch (kind) {
    case 'rolling': {
      const room = roomTo(full * turn) / chamberRoom;
      return [
        { places: [behind], room, since: turn },
        { places: [ahead], room: 1 - room, since: 1 + turn },
      ];
    }
    case 'piston':
      return [
        {
          places: [behind],
          room: (cylinder.head - crownAt(turn)) / (cylinder.head - crownAt(0.5)),
          since: turn,
        },
      ];
    case 'scroll': {
      // By how far along the spirals the middle of a pair of pockets lies.
      const { first, last } = spirals,
        closes = last - full,
        opens = first + Math.PI,
        rooms: WorkingRoom[] = [];
      for (let number = 4; number > -4; number--) {
        const middle = full * (number + 0.25 - turn);
        if (middle <= closes && middle > opens - full) {
          const place = pocket + 2 * (number + 4);
          rooms.push({
            places: middle > opens ? [place, place + 1] : [ahead],
            // The inner one lies half a turn further out.
            room: (middle + Math.PI / 2) / (closes + Math.PI / 2),
            since: (closes - middle) / full,
          });
        }
      }
      return rooms;
    }
    case 'turbo':
      return [];
  }
}
/** Where gas can be there; undefined in metal. */
export function placeAt(
  kind: CompressorKind,
  x: number,
  y: number,
  turn: number,
  cup: number,
  surface: number | undefined,
) {
  const { wall, inside } = kinds[kind],
    // The piston's rooms end at a height, the others all round.
    out = kind === 'piston' ? Math.abs(y) : Math.hypot(x, y);
  return out > wall + (kind === 'piston' ? 0 : near)
    ? pipeAt(x, y, cup, surface)
    : kind === 'piston' || out < wall - near
      ? inside(x, y, turn)
      : undefined;
}

const long = Math.hypot(pipes.x, 66 * at.scale),
  scaled = (...values: readonly number[]) => values.map((value) => at.scale * value);
const numbers: Readonly<Record<string, number | readonly number[]>> = {
  NEAR_METAL: near,
  PIPE_X: pipes.x,
  MOUTH: pipes.mouth,
  BACK_X: pipes.back,
  TURNS: [halfway, pipes.turns],
  BEND: bend,
  // Left, right, top, bottom.
  VALVE: [valveRoom.left, valveRoom.right, valveRoom.top, valveRoom.bottom],
  VALVE_PORT: valveRoom.half,
  VALVE_ENDS: valveRoom.ends,
  LOWER_X: openPort(-Infinity),
  // Its left, right, top and bottom; where the gas comes in, and the outside of the bent pipe's wall.
  VESSEL_BOX: [vessel.left, vessel.right, vessel.top, vessel.bottom],
  INLET_X: vessel.inlet,
  BENT_WALL: pipes.bentWall,
  CUP: [valveRoom.cup, valveRoom.low],
  HALF_LOW: pipes.halfLow,
  HALF_HIGH: pipes.halfHigh,
  HALF_PISTON: pipes.halfPiston,
  MIDDLE_AT: [at.x, at.y],
  // The pipe behind the machine: which way it goes, how far up or down, half its width.
  DUCT: [pipes.x / long, (66 * at.scale) / long],
  DUCT_OUT: 66 * at.scale,
  DUCT_HALF: 13 * at.scale,
  CHAMBER: chamber,
  ROLLER: roller,
  ARM: arm,
  VANE: vane,
  FITS: fits,
  IN_EDGES: edges(pipes.halfLow),
  OUT_EDGES: edges(pipes.halfHigh),
  // It leads from the outlet to the vane and lets the last gas out; what it holds stays behind.
  GROOVE: at.scale * grooveDepth,
  CRANK: at.scale * (cylinder.crank + cylinder.crown),
  THROW: at.scale * cylinder.throw,
  ROD: at.scale * cylinder.rod,
  BORE: bore,
  HEAD: head,
  PLATE: plate,
  PORT: scaled(...cylinder.port),
  SHELF: shelf,
  BETWEEN: between,
  ENDS_AT: endsAt,
  SPIRAL: [spirals.first, spirals.last],
  BASE: base,
  THICK: thick,
  CIRCLES: circles,
  WIDE: wide,
  SCROLL_PORT: at.scale * spirals.port,
  SCROLL_FITS: Math.acos(1 - (2 * near) / circles),
  EYE: eye,
  RIM: rim,
  HUB: hub,
  LEAN: wheel.lean,
  HOUSING: housing,
  WHEEL_OUTLET: wheel.outlet,
  OPENS: 50 * at.scale,
};
const plain = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
/** The same rooms for the graphics chip. */
export const metalWgsl = Object.entries(numbers)
  .map(([name, value]) =>
    typeof value === 'number'
      ? `const ${name} = ${plain(value)};`
      : `const ${name} = vec${value.length}f(${value.map(plain).join(', ')});`,
  )
  .join('\n');

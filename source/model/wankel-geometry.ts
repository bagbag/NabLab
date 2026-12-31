/**
 * The Wankel's room: a housing in the shape of a two-lobed epitrochoid, a three-cornered rotor in it that turns once
 * while the shaft turns three times, and between each flank and the housing a chamber. Angles of the shaft in radians,
 * 0 where a chamber is smallest at the plug's side; the chamber's cycle is 6 pi. Metres.
 */
import { wankel } from './engine-machine';

const { PI, cos, sin, sqrt, min, max } = Math,
  { eccentricity: e, radius: R, width: b, compression, flank } = wankel,
  /** Places along the chord from the trailing apex to the leading one, and angles of the shaft that are tabulated. */
  along = 40,
  turns = 180;

/** The housing at this angle of the trochoid; the long axis is x. */
export const housing = (a: number) => [e * cos(3 * a) + R * cos(a), e * sin(3 * a) + R * sin(a)] as const;

/** m³ that a chamber sweeps, and what is left in it at its smallest. */
export const swept = 3 * sqrt(3) * e * R * b,
  least = swept / (compression - 1);
export const wankelVolume = (angle: number) => least + 0.5 * swept * (1 - cos((2 * angle) / 3));
/** m³ a radian: also the torque that a pascal in the chamber gives. */
export const wankelLever = (angle: number) => (swept / 3) * sin((2 * angle) / 3);

/** The middle of the chamber whose shaft angle this is, as the trochoid's angle; it reaches a sixth of a turn each way. */
export const chamberMiddle = (angle: number) => PI / 2 + angle / 3;

export type Shape = Readonly<{
  /** m from apex to apex. */
  chord: number;
  /** m between flank and housing at `along` + 1 places from the trailing apex on, recess included. */
  gap: Float64Array;
  /** m² of the walls: the two sides, the housing and the flank. */
  walls: number;
  /** Of the chord, where the plug is, seen from the trailing apex. */
  plug: number;
}>;

function shapeAt(angle: number): Shape {
  const middle = chamberMiddle(angle),
    from = housing(middle - PI / 3),
    to = housing(middle + PI / 3),
    chord = Math.hypot(to[0] - from[0], to[1] - from[1]),
    tx = (to[0] - from[0]) / chord,
    ty = (to[1] - from[1]) / chord,
    /** The housing's arc by the chord: along it, and out from it. */
    arc = Array.from({ length: 241 }, (_, i) => {
      const [x, y] = housing(middle - PI / 3 + ((2 * PI) / 3) * (i / 240)),
        dx = x - from[0],
        dy = y - from[1];
      return [dx * tx + dy * ty, dx * ty - dy * tx] as const;
    }),
    round = (chord * chord) / 4 / (2 * flank.rise) + flank.rise / 2,
    face = (u: number) => sqrt(round * round - (u - chord / 2) ** 2) - (round - flank.rise),
    gap = new Float64Array(along + 1);
  let long = 0,
    k = 1;
  for (let i = 0; i < arc.length; i++) {
    long += i ? Math.hypot(arc[i]![0] - arc[i - 1]![0], arc[i]![1] - arc[i - 1]![1]) : 0;
  }
  for (let n = 1; n < along; n++) {
    const u = (chord * n) / along;
    while (k < arc.length - 1 && arc[k]![0] < u) {
      k++;
    }
    const [u0, v0] = arc[k - 1]!,
      [u1, v1] = arc[k]!;
    gap[n] = max(0, v0 + ((v1 - v0) * (u - u0)) / (u1 - u0) - face(u));
  }
  // What the flat flank leaves short of the room is in its recess, rounded off along it.
  const room = (gap.reduce((all, one) => all + one, 0) * chord) / along,
    [a, z] = flank.recess,
    deep = max(0, wankelVolume(angle) / b - room) / (((z - a) * chord * 2) / PI);
  for (let n = 1; n < along; n++) {
    const at = (n / along - a) / (z - a);
    gap[n] = gap[n]! + (at > 0 && at < 1 ? deep * sin(PI * at) : 0);
  }
  const sides = (2 * wankelVolume(angle)) / b,
    plug = housing((wankel.plug * PI) / 180),
    seen = ((plug[0] - from[0]) * tx + (plug[1] - from[1]) * ty) / chord;
  return { chord, gap, walls: sides + b * (long + chord), plug: min(0.95, max(0.05, seen)) };
}

/** The chamber comes round to the same shape, the other way up, after half its cycle. */
const shapes = Array.from({ length: turns }, (_, i) => shapeAt((3 * PI * i) / turns));
export const shapeOf = (angle: number) =>
  shapes[((Math.round((angle * turns) / (3 * PI)) % turns) + turns) % turns]!;

/** m² of a port that the chamber has: what its two apexes span of it, and no more than the gap that the flank leaves
 * over it, which near the top is a sliver. */
export function portArea(angle: number, port: Readonly<{ at: number; half: number; area: number }>) {
  const share = portShare(angle, port);
  if (!share) {
    return 0;
  }
  const { gap } = shapeOf(angle),
    /** Where along the chord the port lies, by the trochoid's angle. */
    off = (((((port.at * PI) / 180 - chamberMiddle(angle) + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI,
    place = min(0.95, max(0.05, 0.5 + (off * 3) / (2 * PI)));
  return min(share * port.area, b * gap[Math.round(place * along)]!);
}

/** How much of a port the chamber has, 0 to 1: its two apexes stand to both sides of what they span. */
export function portShare(angle: number, port: Readonly<{ at: number; half: number }>) {
  const middle = chamberMiddle(angle),
    half = (port.half * PI) / 180,
    /** The port's middle from the chamber's, the short way round the housing. */
    off = (((((port.at * PI) / 180 - middle + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI;
  return max(0, min(off + half, PI / 3) - max(off - half, -PI / 3)) / (2 * half);
}

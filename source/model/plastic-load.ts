import { plasticView } from './plastic';

/**
 * The weights that hang on the hook of the Force lab, and what falls when it tears. Lengths are cells and places cells
 * from the picture's lower left corner, as in model/plastic.ts; seconds are real ones.
 */
const { nx, width } = plasticView,
  perMetre = (1000 * nx) / width,
  gravity = 9.81;
export const hangingWeights = {
  /** kg of each brass disc: 46 mm across and 3.5 mm high. */
  each: 0.05,
  most: 6,
  /** Where the bench is that things stand on. */
  bench: -150,
  /** The hanger from the top of its ring: down to the lowest disc, and its foot. Half as wide as a disc, and its ring. */
  hanger: { discs: 246, foot: 252, disc: 98, ring: 14 },
  /** How high a disc is. */
  high: 15,
  /** The ring's top over the spot that carries it. */
  above: 14,
  /** Where the hanger stands while a hand holds the hook, and the discs that wait. */
  stands: 200,
  waits: 800,
} as const;
const { each, bench, hanger, high } = hangingWeights,
  /** Set: seconds in which a weight is let go of, so that it does not fall into the hook. */
  ease = 0.35,
  /** Set: the swing a new weight brings, how fast it fades, and the draught that keeps a little of it. */
  kick = 0.07,
  fade = 1.2,
  draught = 0.006,
  /** From the ring to the middle of the discs, in metres. */
  length = 220 / perMetre;

/** The weight on the hook: it swings as a pendulum, and its string's pull is the load. */
export function hangingLoad() {
  let mass = 0,
    asked = 0,
    turn = 0,
    spin = 0;
  return {
    get turn() {
      return turn;
    },
    /** Takes everything off. */
    clear() {
      mass = asked = turn = spin = 0;
    },
    /** `count` discs hang there, for so many seconds more. */
    advance(seconds: number, count: number) {
      if (count !== asked) {
        turn += count > asked ? kick : 0;
        asked = count;
      }
      const wanted = each * count;
      mass =
        mass < wanted
          ? Math.min(wanted, mass + (seconds * each) / ease)
          : Math.max(wanted, mass - (seconds * each) / ease);
      const steps = Math.ceil(seconds * 500);
      for (let k = 0; k < steps; k++) {
        const by = seconds / steps,
          rate = Math.hypot(turn, spin / Math.sqrt(gravity / length)) > draught ? 1 / fade : 0;
        spin -= by * ((gravity / length) * Math.sin(turn) + 2 * rate * spin);
        turn += by * spin;
      }
    },
    /** N to the right and up. */
    pull(): readonly [number, number] {
      const force = mass * (gravity * Math.cos(turn) + length * spin * spin);
      return [force * Math.sin(turn), -force * Math.cos(turn)];
    },
  };
}

type Point = Readonly<{ x: number; y: number }>;
/** Where a thing that fell is: its middle, and how far it has turned. */
export type Fallen = Readonly<{ x: number; y: number; turn: number; from: Point }>;

/** The corners of the smallest box without dents round these places. */
export function outline(places: readonly Point[]): readonly Point[] {
  const sorted = places.toSorted((a, b) => a.x - b.x || a.y - b.y),
    half = (of: readonly Point[]) => {
      const kept: Point[] = [];
      for (const p of of) {
        for (let n = kept.length; n > 1; n--) {
          const [a, b] = [kept[n - 2], kept[n - 1]];
          if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) {
            break;
          }
          kept.pop();
        }
        kept.push(p);
      }
      return kept.slice(0, -1);
    };
  return [...half(sorted), ...half(sorted.toReversed())];
}

/** A stiff thing that falls on the bench, bounces and tips over, from the places it is made of. */
export function falling(places: readonly Point[], turning = 0) {
  const from = {
      x: places.reduce((sum, { x }) => sum + x, 0) / places.length,
      y: places.reduce((sum, { y }) => sum + y, 0) / places.length,
    },
    /** The square of how far its mass lies from its middle. */
    wide = places.reduce((sum, { x, y }) => sum + (x - from.x) ** 2 + (y - from.y) ** 2, 0) / places.length,
    corners = outline(places).map(({ x, y }) => ({ x: x - from.x, y: y - from.y })),
    /** Set: how much of a blow comes back, and how little it slides. */
    bounce = 0.3,
    rough = 0.5,
    /** Set: how fast it stops rolling to and fro, a second. */
    calms = 3,
    fall = gravity * perMetre,
    step = 1 / 2000;
  let { x, y } = from,
    turn = 0,
    right = 0,
    up = 0,
    spin = turning,
    still = 0,
    rest = 0;
  return {
    get now(): Fallen {
      return { x, y, turn, from };
    },
    /** The hardest blow on the bench in these seconds, in metres a second. */
    advance(seconds: number) {
      let blow = 0;
      for (rest += seconds; rest >= step && still < 0.2; rest -= step) {
        up -= fall * step;
        x += right * step;
        y += up * step;
        turn += spin * step;
        const [c, s] = [Math.cos(turn), Math.sin(turn)];
        let deepest = 0,
          left = Infinity,
          farRight = -Infinity;
        for (const corner of corners) {
          const rx = c * corner.x - s * corner.y,
            ry = s * corner.x + c * corner.y,
            deep = bench - (y + ry);
          if (deep <= 0) {
            continue;
          }
          deepest = Math.max(deepest, deep);
          left = Math.min(left, rx);
          farRight = Math.max(farRight, rx);
          const down = up + spin * rx;
          if (down >= 0) {
            continue;
          }
          const hard = -down / perMetre;
          blow = Math.max(blow, hard);
          const push = (-(1 + (hard > 0.15 ? bounce : 0)) * down) / (1 + (rx * rx) / wide),
            along = -(right - spin * ry) / (1 + (ry * ry) / wide),
            drag = Math.max(-rough * push, Math.min(rough * push, along));
          up += push;
          right += drag;
          spin += (rx * push - ry * drag) / wide;
        }
        y += deepest;
        // It lies where the bench carries it on both sides of its middle, or right under it.
        const lies = left < 2 && farRight > -2,
          slow = Math.hypot(right, up, spin * Math.sqrt(wide)) < 0.03 * perMetre;
        spin *= farRight > -Infinity ? 1 - calms * step : 1;
        still = lies && slow ? still + step : lies ? 0 : still;
      }
      return blow;
    },
  };
}
export type Falling = ReturnType<typeof falling>;

/** The hanger with its discs as it hangs from a ring whose top is there, turned by `turn`. */
export function hangerPlaces(top: Point, turn: number, count: number): readonly Point[] {
  const stack = hanger.discs - high * count,
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    at = (x: number, y: number) => ({ x: top.x + c * x - s * y, y: top.y + s * x + c * y }),
    row = (y: number, half: number) => [-1, -0.5, 0, 0.5, 1].map((k) => at(k * half, y));
  // The discs weigh the most, so the middle of these places lies in them.
  return [
    ...row(-hanger.foot, hanger.disc),
    ...row(-hanger.discs, hanger.disc),
    ...row(-stack, hanger.disc),
    at(0, 0),
  ];
}

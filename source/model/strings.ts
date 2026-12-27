/**
 * Two steel strings side by side over one bridge on a box, plucked or bowed by hand. The swing that is drawn is
 * the swing that is heard: the bridge moves with the strings' pull and pushes the air.
 *
 * Each string is a row of points with tension, bending stiffness and losses that grow with the frequency (Bilbao,
 * "Numerical Sound Synthesis", 2009, ch. 7). Only neighbours act on each other. What it ought to do: Woodhouse et al., Acta
 * Acustica 98 (2012) 475 for string and box; Schelleng, JASA 53 (1973) 26 for the bow.
 */

/** Steps a second, one for each sample one hears. Up to 3.5 kHz a tone is then within 3 cents of a real stiff string's. */
export const stringRate = 48000;

/**
 * The G string of a cello with a steel core, as measured (Mansour, Woodhouse and Scavone, Acta Acustica 102 (2016) 1082,
 * table I). A new guitar string loses 30 times less in its bending, and a bow only makes it screech.
 */
export const steelString = {
  /** Metres from the nut to the bridge. */
  long: 0.69,
  /** Kilograms a metre. */
  heavy: 7.4e-3,
  /** Bending stiffness, N m². */
  stiff: 1.88e-4,
  /**
   * Loss of every tone, 1/s, of its curve, m²/s, and of the curve's own curve, m⁴/s: together within a fifth of the
   * measured losses from the tone itself to its 40th overtone.
   */
  still: 0.06,
  bends: 7.4e-4,
  kinks: 5.4e-8,
} as const;

/** Hertz a string can be tuned to at most: its points lie as close as this pitch allows. */
export const highestPitch = 150;

/**
 * How the box gives way at the bridge. **Set**, not worked out: the air in the hole, two bendings of the top and what is
 * left of it. `q` is how sharp each is, `mass` in kilograms. None lies on a tone of the open strings: a string that swings
 * as the box does loses its swing to it at once and cannot be bowed, the wolf note of a cello.
 */
const box = [
  { hertz: 85, q: 20, mass: 2 },
  { hertz: 176, q: 20, mass: 0.5 },
  { hertz: 415, q: 25, mass: 0.6 },
  { hertz: 760, q: 25, mass: 0.6 },
] as const;
/** Hertz below which a box so small pushes little air: a ball of 0.2 m radius (Woodhouse et al. 2012, eq. 6). */
const boxSends = 250;

/**
 * Rosin: how hard it grips at rest and when it slides fast; the slip, in m/s, that halves the difference. Near the curve
 * measured in steady sliding (0.4 exp(-v/0.01) + 0.45 exp(-v/0.1) + 0.35, eq. 9 in part 2 of Mansour et al. 2016, 1094).
 */
export const rosin = { rest: 1.2, slides: 0.35, slip: 0.02 } as const;

/** What a hand does to a string, at a share of its length from the nut. */
export type StringHand = Readonly<{ string: 0 | 1; at: number }> &
  (
    | Readonly<{ does: 'pull'; /** Metres. */ to: number }>
    /** A finger that only touches, as for harmonics. */
    | Readonly<{ does: 'touch' }>
    | Readonly<{ does: 'bow'; /** m/s */ speed: number; /** N */ force: number }>
  );

/** Pull and drag of the hand that plucks, N/m and N s/m; a touching finger only drags. **Set.** */
const plucks = { spring: 2e4, drag: 4 } as const;
const touches = 1.5;

const seconds = 1 / stringRate;

function createString() {
  const { long, heavy, stiff } = steelString,
    top = (2 * long * highestPitch) ** 2 * seconds ** 2,
    // The closest points that stay stable, with room for the stiffness that `tune` adds.
    closest = Math.sqrt((top + Math.sqrt(top ** 2 + (16 * 1.6 * stiff * seconds ** 2) / heavy)) / 2),
    points = Math.floor(long / closest),
    step = long / points;
  return {
    points,
    step,
    now: new Float64Array(points + 1),
    before: new Float64Array(points + 1),
    /** Newtons. */
    tension: 0,
    /** Bending as the points need it. */
    bending: 0,
    /** Whether the bow holds the string. */
    sticks: false,
  };
}
type String = ReturnType<typeof createString>;
/** Points of a string, its two ends among them. */
export const stringPoints = createString().now.length;

/** Turns the peg. */
function tune(string: String, hertz: number) {
  const speed = 2 * steelString.long * hertz,
    { step } = string;
  string.tension = steelString.heavy * speed ** 2;
  // Points in a row carry short waves too slowly, as if the string were less stiff: that much is added.
  string.bending =
    steelString.stiff + (string.tension * step ** 2 * (1 - ((speed * seconds) / step) ** 2)) / 12;
}

export function createStrings(hertz: readonly [number, number]) {
  const strings = [createString(), createString()] as const,
    body = box.map((mode) => ({ ...mode, now: 0, before: 0 }));
  let bridge = 0,
    sent = 0,
    next = strings.map(({ now }) => now.slice());
  strings.forEach((string, k) => tune(string, hertz[k]));

  /** Moves a string by one step and gives its pull on the bridge, N. */
  function move(k: 0 | 1, hands: readonly StringHand[]) {
    const string = strings[k],
      { now, before, step, points, tension, bending } = string,
      { heavy, still, bends, kinks } = steelString,
      to = next[k],
      loss = still * seconds,
      pull = (tension * seconds ** 2) / (heavy * step ** 2),
      bend = (bending * seconds ** 2) / (heavy * step ** 4),
      fade = (2 * bends * seconds) / step ** 2,
      dull = (2 * kinks * seconds) / step ** 4,
      share = 1 / (1 + loss);
    // Beyond both ends the string goes on mirrored: it is held there, but free to turn.
    let left = 0,
      here = now[0] - 2 * now[1] + now[2],
      leftWent = 0,
      went = here - (before[0] - 2 * before[1] + before[2]);
    for (let i = 1; i < points; i++) {
      const ends = i + 1 === points,
        right = ends ? 0 : now[i] - 2 * now[i + 1] + now[i + 2],
        goes = ends ? 0 : right - (before[i] - 2 * before[i + 1] + before[i + 2]);
      to[i] =
        share *
        (2 * now[i] -
          (1 - loss) * before[i] +
          pull * here -
          bend * (left - 2 * here + right) +
          fade * went -
          dull * (leftWent - 2 * went + goes));
      left = here;
      here = right;
      leftWent = went;
      went = goes;
    }
    // What a newton at one point moves it in one step.
    const gives = (share * seconds ** 2) / (heavy * step);
    for (const hand of hands) {
      if (hand.string !== k) {
        continue;
      }
      const i = Math.min(points - 1, Math.max(1, Math.round(hand.at * points)));
      if (hand.does === 'bow') {
        // By the newest step alone: over two steps a held point could still flutter from one to the next.
        const free = (to[i] - now[i]) / seconds - hand.speed;
        to[i] += gives * drag(string, free, gives / seconds, hand.force);
      } else {
        const spring = hand.does === 'pull' ? plucks.spring : 0,
          rubs = hand.does === 'pull' ? plucks.drag : touches,
          goal = hand.does === 'pull' ? hand.to : 0;
        to[i] =
          (to[i] + gives * (spring * (goal - before[i] / 2) + (rubs * before[i]) / (2 * seconds))) /
          (1 + gives * (spring / 2 + rubs / (2 * seconds)));
      }
    }
    if (!hands.some((hand) => hand.string === k && hand.does === 'bow')) {
      string.sticks = false;
    }
    const end = now[points] - now[points - 1];
    return (
      (-tension * end) / step -
      (steelString.stiff * (now[points] - 2 * now[points - 1] + now[points - 2])) / step ** 3
    );
  }

  return {
    strings,
    tune: (k: 0 | 1, pitch: number) => tune(strings[k], pitch),
    /** All that moves, in one row: from it `load` goes on exactly as here. */
    save: () =>
      Float64Array.of(
        ...strings.flatMap(({ sticks, now, before }) => [Number(sticks), ...now, ...before]),
        ...body.flatMap(({ now, before }) => [now, before]),
        bridge,
        sent,
      ),
    load(state: Float64Array) {
      let at = 0;
      for (const string of strings) {
        string.sticks = state[at++] > 0;
        for (const line of [string.now, string.before]) {
          line.set(state.subarray(at, at + line.length));
          at += line.length;
        }
      }
      for (const mode of body) {
        mode.now = state[at++];
        mode.before = state[at++];
      }
      bridge = state[at];
      sent = state[at + 1];
    },
    /** One step in time. Gives the sound pressure one hears, in pascals at a metre but for the strength of the box, which is set. */
    step(hands: readonly StringHand[]) {
      const force = move(0, hands) + move(1, hands);
      let moved = 0;
      for (const mode of body) {
        const turn = 2 * Math.PI * mode.hertz * seconds,
          loss = turn / (2 * mode.q),
          to =
            ((2 - turn ** 2) * mode.now - (1 - loss) * mode.before + (force * seconds ** 2) / mode.mass) /
            (1 + loss);
        mode.before = mode.now;
        mode.now = to;
        moved += to;
      }
      const speed = (moved - bridge) / seconds,
        rolls = Math.exp(-2 * Math.PI * boxSends * seconds);
      bridge = moved;
      strings.forEach((string, k) => {
        const spare = string.before;
        next[k][string.points] = bridge;
        string.before = string.now;
        string.now = next[k];
        next[k] = spare;
      });
      sent += (1 - rolls) * (speed - sent);
      return speed - sent;
    },
  };
}

/**
 * The force of the bow on the string, N: `free` is how fast the string would run past the bow without it, `yields` how much
 * faster a newton makes it. It holds as long as the rosin can, and once it slides it slides on until that is no longer possible.
 */
function drag(string: String, free: number, yields: number, press: number) {
  const holds = -free / yields,
    { rest, slides, slip } = rosin,
    way = Math.sign(free),
    fast = Math.abs(free),
    // slide = fast - yields * press * (slides + (rest - slides) * slip / (slip + slide)), the faster of its two answers.
    half = (fast - yields * press * slides - slip) / 2,
    under = half ** 2 + slip * (fast - yields * press * rest),
    slide = half + Math.sqrt(Math.max(0, under));
  if (Math.abs(holds) <= rest * press && (string.sticks || under < 0 || slide <= 0)) {
    string.sticks = true;
    return holds;
  }
  string.sticks = false;
  return -way * press * (slides + ((rest - slides) * slip) / (slip + Math.max(0, slide)));
}

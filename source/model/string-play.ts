/** The hands on two strings, and when one looks at what swings too fast to see. */
import { createStrings, stringPoints, stringRate, type StringHand } from './strings';

/** What the hands do now, and how the strings are tuned. */
export type StringOrders = Readonly<{
  hertz: readonly [number, number];
  /** The hand's pull: metres aside, at a share of the length from the nut. */
  pull?: Readonly<{ string: 0 | 1; at: number; to: number }>;
  /** The bow, in m/s across the string. */
  bow?: Readonly<{ string: 0 | 1; at: number; speed: number }>;
  /** Where a finger lies across both strings, 0 for none. */
  finger: number;
  /** How hard the bow is pressed: 1 for a clear tone. */
  press: number;
  /** How many times slower the strings swing than real ones. */
  slower: number;
}>;

/**
 * Newtons for a bow of 1 m/s at the bridge's distance 1: the force that keeps a clear tone grows with the speed and falls
 * with the distance (Schelleng). Of 108 starts from rest, at 0.08 to 0.3 m/s and a twelfth to a fifth from the bridge, 94
 * came to a tone that repeats within half a second; most that did not were fast and a twelfth away. With half as much more
 * it scratches, with half it slips several times a swing.
 */
const presses = 1.05;
/** Newtons that a bow at rest weighs on the string. */
const lies = 0.2;
/** Seconds in which a hand follows what is asked of it: an arm has weight, and the pointer moves in steps. */
const follows = 0.04;
/** Steps after which the hands are moved on. */
const handSteps = 16;

/** Looks that make up one swing of the picture. */
const looksEach = 48;
/** The eye takes so many pictures a second. */
const eyes = 60;
/** Swings a second that an eye still follows without a lamp. */
const seen = 3;

/**
 * Seconds of the string between two looks at it. Too fast to see, it is lit as by a flashing lamp: each look is a true
 * moment of the swing, a little further on in a later one. `pace` is how fast its time runs.
 */
export function lookApart(hertz: number, pace: number): number {
  const apart = pace / eyes;
  return pace * hertz < seen
    ? apart
    : (Math.max(0, Math.ceil(apart * hertz - 1 / looksEach)) + 1 / looksEach) / hertz;
}

/**
 * Strings that hands play, one step at a time. It runs beside the sound while that plays (`app/strings-worklet.ts`), and in
 * the picture's own time while it does not (`runtime/strings-grid.ts`), but only ever in one place.
 */
export function createStringPlay(first: StringOrders) {
  const strings = createStrings(first.hertz);
  let orders = first,
    // The string that was touched last: the lamp keeps its time, and the other one drifts past it.
    lit: 0 | 1 = 0,
    speed = 0,
    to = 0,
    left = 0,
    steps = 0,
    hands: readonly StringHand[] = [];
  return {
    save: strings.save,
    load(state: Float64Array) {
      strings.load(state);
      speed = to = left = steps = 0;
    },
    order(next: StringOrders) {
      next.hertz.forEach((hertz, k) => {
        if (hertz !== orders.hertz[k]) {
          strings.tune(k as 0 | 1, hertz);
        }
      });
      if (!next.pull !== !orders.pull || !next.bow !== !orders.bow) {
        steps = 0;
      }
      orders = next;
      lit = (next.pull ?? next.bow)?.string ?? lit;
    },
    /** How fast the strings' time runs where the scene's runs at `scene`. A pull is not slowed: the hand is not either. */
    pace: (scene: number) => (orders.pull ? scene : scene / orders.slower),
    /**
     * One step; gives the pressure one hears. `look` is called with the state when it is time to look, `pace` as above.
     */
    step(pace: number, look: (state: Float64Array) => void) {
      if (steps++ % handSteps === 0) {
        const { pull, bow, finger, press } = orders,
          share = handSteps / (follows * stringRate);
        speed = bow ? speed + (bow.speed - speed) * share : 0;
        to = pull ? to + (pull.to - to) * share : 0;
        hands = [
          ...(pull ? [{ ...pull, does: 'pull', to } as const] : []),
          ...(bow
            ? [
                {
                  ...bow,
                  does: 'bow',
                  speed,
                  force: Math.max(lies, (presses * press * Math.abs(speed)) / Math.max(0.04, 1 - bow.at)),
                } as const,
              ]
            : []),
          ...(finger
            ? ([0, 1] as const).map((string) => ({ string, at: finger, does: 'touch' }) as const)
            : []),
        ];
      }
      const heard = strings.step(hands);
      left -= 1 / stringRate;
      if (left <= 0) {
        left = Math.max(0, left + lookApart(orders.hertz[lit], pace));
        look(strings.save());
      }
      return heard;
    },
  };
}
export type StringPlay = ReturnType<typeof createStringPlay>;

/**
 * The one state of the strings, for whoever steps it. The picture owns it and lends it to the sound: `turn` counts the
 * times it was taken back or changed, and what an older turn brings is refused.
 */
export type StringLoan = Readonly<{
  turn: number;
  orders: StringOrders;
  state: Float64Array;
  /** Takes the state at a look; `turn` is the one it was lent in. */
  bring: (turn: number, state: Float64Array) => void;
  /** The sound ends or pauses: the picture swings them itself again. */
  takeBack: () => void;
}>;

/** Where each string's points lie in a saved state, from the nut to the bridge. */
export function swingOf(state: Float64Array, string: 0 | 1): Float64Array {
  const row = 1 + 2 * stringPoints;
  return state.subarray(string * row + 1, string * row + 1 + stringPoints);
}

/** Tones and moments of a swing that go into `reachOf`. */
const tones = 24,
  moments = 48;
const shapes = Array.from({ length: tones }, (_, n) =>
  Float64Array.from({ length: stringPoints }, (_, i) =>
    Math.sin(((n + 1) * Math.PI * i) / (stringPoints - 1)),
  ),
);

/**
 * How far each point of a string gets in its present swing, from where the string is and how fast: each tone goes on as a
 * sine, and the furthest of all moments counts. Still points show at once, however few pictures the swing had.
 */
export function reachOf(state: Float64Array, string: 0 | 1, hertz: number): Float32Array {
  const now = swingOf(state, string),
    from = now.byteOffset / 8 + stringPoints,
    before = state.subarray(from, from + stringPoints),
    parts = shapes.map((shape, n) => {
      let at = 0,
        moves = 0;
      for (let i = 0; i < stringPoints; i++) {
        at += shape[i] * now[i];
        moves += shape[i] * (now[i] - before[i]);
      }
      const share = 2 / (stringPoints - 1);
      return [share * at, (share * moves * stringRate) / (2 * Math.PI * hertz * (n + 1))] as const;
    }),
    reach = new Float32Array(stringPoints);
  for (let k = 0; k < moments; k++) {
    const weights = parts.map(([at, moves], n) => {
      const turn = (2 * Math.PI * (n + 1) * k) / moments;
      return at * Math.cos(turn) + moves * Math.sin(turn);
    });
    for (let i = 0; i < stringPoints; i++) {
      let aside = 0;
      for (let n = 0; n < tones; n++) {
        aside += weights[n] * shapes[n][i];
      }
      reach[i] = Math.max(reach[i], Math.abs(aside));
    }
  }
  return reach;
}

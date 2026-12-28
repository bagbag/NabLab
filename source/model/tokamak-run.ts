import { createTokamak, shells, stepSeconds, tileLayers, type Ring } from './tokamak';
import { driveFor, machine, mostPush, ringCurrent, spark, steer } from './tokamak-scene';

/** What the user asks of the machine now. */
export type TokamakWish = Readonly<{
  /** Ampere round the ring, and W of heating. */
  current: number;
  watts: number;
  /** The machine steers wherever no hand does. */
  steers: boolean;
  /** How far the hand is ahead of the place where it took the ring, in metres outwards and upwards. */
  hand?: Ring | undefined;
}>;
/** A moment of the run, all that is drawn and read. */
export type TokamakMoment = Readonly<{
  phase: 'cold' | 'burning' | 'out';
  /** Seconds that this ring has lasted, and the longest since the scene opened that the machine never steered. */
  held: number;
  longest: number;
  /** Middle of the ring, metres. */
  r: number;
  z: number;
  /** Shares of the flux on the model's grid, 0 in the middle and 1 on the last closed surface. */
  flux: Float32Array;
  crossing: Ring | undefined;
  contact: Ring;
  /** W on the wall itself, W to wall and divertor, and W of light. */
  touching: number;
  lost: number;
  light: number;
  /** Million °C in the middle, and in each shell. */
  hottest: number;
  heat: Float32Array;
  /** °C of each patch's face. */
  tiles: Float32Array;
  current: number;
  watts: number;
  safety: number;
  tall: number;
  /** Mega-ampere of the pair of coils inside the vessel, the upper and the lower. */
  pair: readonly [number, number];
  /** Seconds, million °C and metres above the middle, ten times a second: the last minute. */
  past: Float32Array;
}>;
const /** Million °C that a keV is. */
  degrees = 11.6045,
  /** Set: mega-ampere that the hand pulls with for each metre it is ahead of the ring. */
  grip = 0.25,
  kept = 600;

/** The machine as it is run: started, steered, and gone out. */
export function createTokamakRun() {
  const tokamak = createTokamak(machine);
  let state: ReturnType<typeof tokamak.start> | undefined,
    time = 0,
    longest = 0,
    steered = false,
    owed = 0,
    pair: readonly [number, number] = [0, 0],
    watts = 0,
    past: number[] = [],
    /** Where the ring was over the last tenth of a second, and when the hand took it. */
    places: Ring[] = [],
    took: Ring | undefined;
  const step = (wish: TokamakWish) => {
    const { r, z, current, seen } = state!,
      before = places.shift()!,
      over = places.length * stepSeconds + stepSeconds;
    places.push({ r, z });
    let pull = { out: 0, up: 0 };
    if (wish.hand) {
      took ??= { r, z };
      const held = (value: number) => Math.max(-mostPush, Math.min(mostPush, grip * value));
      pull = { out: held(took.r + wish.hand.r - r), up: held(took.z + wish.hand.z - z) };
    } else {
      took = undefined;
      if (wish.steers) {
        pull = steer({ r, z }, { r: (r - before.r) / over, z: (z - before.z) / over }, current);
      }
    }
    pair = seen.out ? [0, 0] : [pull.out + pull.up, pull.out - pull.up];
    watts = seen.out ? 0 : wish.watts;
    tokamak.step(state!, driveFor({ current: wish.current, watts: wish.watts, ...pull }, current));
    if (!seen.out) {
      time += stepSeconds;
      steered ||= wish.steers;
      longest = steered ? longest : Math.max(longest, time);
      if (time * 10 >= (past.length ? past[past.length - 3] * 10 + 1 : 0)) {
        past.push(time, state!.heat[0] * degrees, state!.z);
        past = past.slice(-3 * kept);
      }
    }
  };
  return {
    patches: tokamak.patches,
    start() {
      const place = spark.place,
        { coils } = driveFor({ current: ringCurrent.least, watts: 0, out: 0, up: 0 }, ringCurrent.least);
      state = tokamak.start(place, ringCurrent.least, coils, spark.warmth);
      time = owed = 0;
      pair = [0, 0];
      past = [];
      places = Array.from({ length: 7 }, () => ({ r: state!.r, z: state!.z }));
      took = undefined;
      steered = false;
    },
    clear() {
      state = undefined;
      time = owed = 0;
      pair = [0, 0];
      watts = 0;
      past = [];
    },
    advance(seconds: number, wish: TokamakWish) {
      if (!state) {
        return;
      }
      owed += seconds;
      for (; owed >= stepSeconds - 1e-9; owed -= stepSeconds) {
        step(wish);
      }
    },
    moment(): TokamakMoment {
      const cold = !state,
        seen = state?.seen,
        depth = seen ? seen.middle - seen.edge : 1;
      return {
        phase: cold ? 'cold' : seen!.out ? 'out' : 'burning',
        held: time,
        longest,
        r: state?.r ?? spark.place.r,
        z: state?.z ?? spark.place.z,
        flux: state
          ? Float32Array.from(state.flux, (value) => (seen!.middle - value) / depth)
          : new Float32Array(65 * 129).fill(9),
        crossing: seen?.crossing,
        contact: seen?.contact ?? spark.place,
        touching: seen?.touching ?? 0,
        lost: seen?.lost ?? 0,
        light: seen?.light ?? 0,
        hottest: cold || seen!.out ? 0 : state!.heat[0] * degrees,
        heat: Float32Array.from({ length: shells }, (_, k) =>
          cold || seen!.out ? 0 : state!.heat[k] * degrees,
        ),
        tiles: Float32Array.from(tokamak.patches, (_, k) => state?.tiles[k * tileLayers] ?? 100),
        current: cold || seen!.out ? 0 : state!.current,
        watts,
        safety: seen?.safety ?? 0,
        tall: seen?.tall ?? 1,
        pair,
        past: Float32Array.from(past),
      };
    },
  };
}

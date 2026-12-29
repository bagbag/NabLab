import { locoGear } from './loco-gear';
import { locoSizes } from './loco-sizes';
import { malletMarks } from './mallet';
import { malletBoiler } from './mallet-boiler';
import type { SceneSounding } from './scene-hearing';
import { draws } from './sound-tools';
import { steadyBeds, type Steady } from './steady-sound';
/**
 * What the locomotive sounds like, from the solver's numbers. Each exhaust beat is a sound of its own, placed where a
 * unit's valve opens as its own crank turns: in compound only the front unit beats up the chimney, in boost both, and where
 * one slips it runs through the other's beats. What goes on (cylinder cocks, safety valve, blower, fire, brake, slipping wheels) are
 * beds of noise, and the whistle is three tones.
 */
import type { SteamState } from './steam-scene';
import { steamUnits, type SteamUnit } from './steam-view';
import type { Ears } from './surroundings';
import { tone, type Tone } from './tone-sound';

/** One beat up the chimney: the seconds to the next one that it is made for, and which of several alike. */
export type Chuff = Readonly<{ spacing: number; seed: number }>;

/** Seconds of silence before a beat in its sound: it starts with a picture's frame, and its start must not be lost. */
export const chuffLead = 0.06;
/** How far to the side things stand in the picture: the chimney in front, the cylinders under it, the cab behind. */
const sides = { chimney: 0.65, cylinders: 0.5, fire: -0.35, brakes: -0.3, wagons: -0.85 } as const;
/**
 * The jet spreads as it leaves the chimney, so each ear hears it in part as its own: the shares, in amplitude, of the
 * one jet and of each ear's own. The column below it is the same at both ears.
 */
const spread = { one: 0.7, own: 0.71 };
/**
 * How a beat is voiced: its rise as a part of the spacing and at most in seconds, and how much of the hiss there is over
 * the body of the jet. A crisper beat rises sooner and hisses more: `{ rise: 0.14, most: 0.03, hiss: 0.7 }`.
 */
const softVoice = { rise: 0.22, most: 0.055, hiss: 0.3 };
/** How much of a beat is the column at 100 and at 230 Hz, beside the jet: as full as the recordings' middle. */
const weight = { deep: 1.25, low: 1.2 };
/** The mean strength of a beat while it lasts. */
const beatStrength = 0.095;

/**
 * The shape of a beat, in seconds: the port opens in a part of the way to the next one, and the cylinder then empties,
 * slower and yet for a smaller part of the way the slower the engine goes. Set to lie among what recordings of engines
 * at work show between 0.1 and 0.6 s from beat to beat: half as loud as at its strongest for 0.7 to 0.3 of that.
 */
function shape(spacing: number, { rise, most } = softVoice) {
  // Pulling away, the port opens so slowly that each beat swells.
  const rises = Math.min(most, rise * spacing) + 0.13 * Math.max(0, spacing - 0.25),
    half = 0.135 * (spacing / 0.3) ** 0.65,
    empties = Math.max(0.02, (half - rises / 2) / Math.LN2);
  return { rises, empties, lasts: rises + 4 * empties };
}

/** Noise through one filter: a band around `hertz`, or all that lies above it. */
function filtered(wave: Float64Array, hertz: number, q: number, rate: number, above = false) {
  const w = (2 * Math.PI * hertz) / rate,
    alpha = Math.sin(w) / (2 * q),
    edge = (1 + Math.cos(w)) / 2,
    [b0, b1, b2] = above ? [edge, -2 * edge, edge] : [alpha, 0, -alpha],
    [a1, a2] = [-2 * Math.cos(w), 1 - alpha],
    out = new Float64Array(wave.length);
  for (let i = 0; i < wave.length; i++) {
    out[i] =
      (b0 * wave[i] +
        b1 * (wave[i - 1] ?? 0) +
        b2 * (wave[i - 2] ?? 0) -
        a1 * (out[i - 1] ?? 0) -
        a2 * (out[i - 2] ?? 0)) /
      (1 + alpha);
  }
  return out;
}
/** A wave with what lies above `hertz` damped, gently: 6 dB an octave. */
function damped(wave: Float64Array, hertz: number, rate: number) {
  const keep = Math.exp((-2 * Math.PI * hertz) / rate);
  let held = 0;
  return wave.map((v) => (held = keep * held + (1 - keep) * v));
}
const strength = (wave: Float64Array) => Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);

/** How strong the three filtered noises of a jet are together, each of strength 1. */
const jetStrength = 1.3;

/**
 * A jet of steam up the chimney: broad noise that follows the flow, bright while it is strong and duller as it dies, and
 * under it the gas column in chimney and smokebox, which the same flow drives.
 */
export function chuffSound({ spacing, seed }: Chuff, rate: number, voice = softVoice): Ears {
  const { rises, empties, lasts } = shape(spacing, voice),
    n = Math.round(lasts * rate),
    chance = draws(31 + seed),
    white = Float64Array.from({ length: n }, () => chance.bell()),
    unit = (wave: Float64Array) => {
      const loud = strength(wave);
      return wave.map((v) => v / loud);
    },
    body = unit(filtered(white, 560, 0.6, rate)),
    hiss = unit(filtered(white, 1900, 0.8, rate)),
    // The chimney and smokebox ring a little with it, at the same pitches at any speed.
    pipe = unit(filtered(white, 430, 6, rate)),
    box = unit(filtered(white, 270, 6, rate)),
    // The column is heavy: broad and damped, so it has weight and no pitch.
    deep = unit(filtered(white, 100, 0.9, rate)),
    low = unit(filtered(white, 230, 0.8, rate)),
    // A slow beat has little speed to hiss with.
    hisses = voice.hiss * (1 - 0.5 * Math.max(0, Math.min(1, (spacing - 0.25) / 0.7))),
    // Each ear's own part of the jet, nothing of it low.
    owns = [0, 1].map(() => {
      const noise = Float64Array.from({ length: n }, () => chance.bell());
      return unit(filtered(filtered(noise, 500, 0.6, rate), 280, 0.7, rate, true));
    }),
    waves = [new Float64Array(n), new Float64Array(n)],
    // The column, the same at both ears, kept below where the ears tell sides apart by it.
    column = damped(
      damped(
        deep.map((v, i) => weight.deep * v + weight.low * low[i]),
        300,
        rate,
      ),
      600,
      rate,
    );
  // A jet is rough: its strength flutters some forty times a second.
  let flutter = 0;
  const slow = Math.exp((-2 * Math.PI * 40) / rate);
  for (let i = 0; i < n; i++) {
    const t = i / rate,
      flow = t < rises ? Math.sin((Math.PI * t) / (2 * rises)) ** 2 : Math.exp(-(t - rises) / empties),
      fade = Math.min(1, (n - i) / (0.2 * n));
    flutter = slow * flutter + (1 - slow) * chance.bell();
    const jet = body[i] + 0.75 * pipe[i] + hisses * flow * hiss[i],
      ring = 0.7 * box[i];
    waves.forEach((wave, k) => {
      // Only the jet has a side: what lies deep comes from all of the engine.
      const near = 1 + (k ? 0.35 : -0.35) * sides.chimney;
      wave[i] =
        flow *
        fade *
        ((1 + 3 * flutter) * near * (spread.one * jet + spread.own * jetStrength * owns[k][i]) +
          column[i] +
          ring);
    });
  }
  // Steam that leaves a wide chimney has little high in it.
  const clean = waves.map((wave) => filtered(damped(wave, 2200, rate), 55, 0.7, rate, true)),
    // As loud as other beats over the part in which it is heard.
    heardFor = Math.round((rises + empties) * rate),
    loud =
      beatStrength / Math.hypot(...clean.map((wave) => strength(wave.subarray(0, heardFor)) * Math.SQRT1_2)),
    lead = Math.round(chuffLead * rate),
    ear = (wave: Float64Array) => {
      const heard = new Float32Array(lead + n);
      wave.forEach((v, i) => (heard[lead + i] = loud * v));
      return heard;
    };
  return [ear(clean[0]), ear(clean[1])];
}

/** The beats there are, by the seconds to the next one: each worked out once. */
const spacings = [0.06, 0.085, 0.12, 0.17, 0.24, 0.34, 0.48, 0.68, 0.96],
  alike = 6,
  bank = spacings.map((spacing) =>
    Array.from({ length: alike }, (_, seed) => ({ kind: 'chuff', of: { spacing, seed } }) as const),
  );
/** Listed for good, so that all are ready before the engine sets off. */
const ready: readonly SceneSounding[] = bank.flat().map((of) => ({ at: Infinity, of }));
const chosen = (spacing: number, seed: number) =>
  bank[
    Math.max(
      0,
      spacings.findLastIndex((mark) => mark <= spacing * 1.19),
    )
  ][seed % alike];

const turn = 2 * Math.PI,
  scanned = 72;

/**
 * Crank angles at which a unit's near cylinder lets steam out, for both its ends, turning the way `way` says: where the
 * valve goes through its middle. The far cylinder does the same a quarter turn earlier.
 */
export function valveEvents(unit: SteamUnit, gear: number, way: 1 | -1) {
  const middle = locoSizes[unit].cylinder - locoSizes.gear.lever,
    valve = (step: number) => locoGear(unit, (way * step * turn) / scanned, gear).valvePin[0] - middle,
    out: { angle: number; end: 0 | 1 }[] = [];
  let was = valve(0);
  for (let step = 1; step <= scanned; step++) {
    const now = valve(step);
    if (was > 0 !== now > 0) {
      const angle = (way * (step - 1 + was / (was - now)) * turn) / scanned;
      out.push({ angle: ((angle % turn) + turn) % turn, end: was > 0 ? 0 : 1 });
    }
    was = now;
  }
  return out;
}

/** Scene seconds ahead for which beats are placed: longer than the lead and the way to the loudspeaker. */
const ahead = 0.22;
/** Radians a second below which no beat is told apart. */
const creeps = 0.25;

/** Set: kg a second at the nozzle that make a beat as hard as they come. */
const hardest = 16;
/** kN that a unit's piston lets go as its valve opens, from what the indicator wrote just before. */
function letsGo({ reading, indicators }: SteamState, u: number, angle: number, end: number, way: 1 | -1) {
  const at = Math.floor((angle / turn) * malletMarks) - 2 * way,
    bar =
      indicators[u][2 * ((at + malletMarks) % malletMarks) + end] ||
      0.6 * reading[`${steamUnits[u]}_chest_bar`];
  return Math.max(0, bar - reading.pipe) * locoSizes[steamUnits[u]].bore ** 2;
}

/** What goes on, each always in its place. */
export function locoSteady({ reading }: SteamState, angle = reading.rear_angle): readonly (Steady | Tone)[] {
  const { safety, blower, draught, bar, fire, brake, speed, whistle } = reading,
    blows = whistle * Math.min(1, Math.max(0, bar - 1.013) / 12),
    lifted = Math.min(1, safety / malletBoiler.blows),
    // What the cocks and the relief valves blow swells and fades with the pistons, twice a turn.
    ends = steamUnits.flatMap((unit) =>
      (['head', 'crank', 'far_head', 'far_crank'] as const).map((end) => reading[`${unit}_${end}_blows`]),
    ),
    blown = Math.min(1, 0.5 * ends.reduce((sum, one) => sum + one, 0)) * (0.75 + 0.25 * Math.cos(2 * angle)),
    // Wheels that spin roar, thinner and higher the faster, each unit's at its own place.
    races = [reading.rear_slip, reading.front_slip].map((slip) =>
      Math.max(0, Math.min(1, (Math.abs(slip) - 0.6) / 5)),
    ),
    grinds = brake * Math.min(1, Math.abs(speed) / 3),
    rolls = Math.min(1, Math.abs(speed) / 7);
  return [
    { of: steadyBeds.roar, level: 0.55 * lifted + 0.08 * blower, side: 0 },
    { of: steadyBeds.foam, level: 0.4 * lifted + 0.12 * blows, side: 0.05 },
    { of: steadyBeds.wind, level: 0.3 * blower, side: sides.chimney },
    // High out of the cocks, and low where it rolls out into the air.
    { of: steadyBeds.foam, level: 0.11 * blown, side: sides.cylinders },
    { of: steadyBeds.wind, level: 0.28 * blown, side: sides.cylinders },
    // The train on its rails: the engine's weight under it, and the wagons that follow.
    { of: steadyBeds.tread, level: 0.14 * rolls, side: 0 },
    { of: steadyBeds.wind, level: 0.09 * rolls, side: sides.wagons, pace: 1.3 },
    { of: steadyBeds.rush, level: 0.55 * races[0], side: -0.05, pace: 0.8 + 0.7 * races[0] },
    { of: steadyBeds.rush, level: 0.55 * races[1], side: 0.45, pace: 0.95 + 0.7 * races[1] },
    // The fire and the boiler at rest.
    {
      of: steadyBeds.fire,
      level: fire > 400 ? 0.06 + 0.12 * Math.min(1, 0.3 * draught) : 0,
      side: sides.fire,
    },
    { of: steadyBeds.sizzle, level: 0.05 * Math.max(0, Math.min(1, (bar - 1.013) / 11)), side: sides.fire },
    // Blocks that grind on the wheels, lower as they slow.
    { of: steadyBeds.grains, level: 0.2 * grinds, side: sides.brakes, pace: 0.45 + 0.02 * Math.abs(speed) },
    { of: steadyBeds.sand, level: 0.3 * grinds, side: sides.brakes, pace: 0.4 + 0.02 * Math.abs(speed) },
    // A bell with three chambers: they sing together, a little higher the harder the steam blows.
    ...[440, 554, 659].map((hertz) => tone(`whistle ${hertz}`, hertz * (0.94 + 0.06 * blows), 0.7 * blows)),
  ];
}

/** The beats of one unit: its crank is carried on from the last reading by its turning, and each is placed once, by its angle. */
function createUnitBeats(u: number) {
  const unit = steamUnits[u];
  let last: SteamState['reading'] | undefined,
    /** Scene seconds at the last reading, its angle counted through all turns, and how fast its turning changes. */
    start = 0,
    angle = 0,
    gains = 0,
    /** Up to which angle, in the way it turns, the beats are placed. */
    placed: number | undefined,
    way: 1 | -1 = 1,
    // Not the same of those alike as the other unit's.
    count = 3 * u,
    events: Readonly<{ gear: number; of: ReturnType<typeof valveEvents> }> | undefined;
  return (since: number, state: SteamState, late: number): SceneSounding[] => {
    const { reading } = state;
    if (last && (reading.time < last.time || since < start)) {
      last = placed = undefined;
      gains = 0;
    }
    if (reading !== last && reading.time > 0) {
      const turning = reading[`${unit}_turning`],
        passed = last ? reading.time - last.time : 0;
      angle = reading[`${unit}_angle`];
      if (passed > 0) {
        gains = Math.max(-30, Math.min(30, (turning - last![`${unit}_turning`]) / passed));
      }
      start = since - late;
      last = reading;
    }
    const turning = last?.[`${unit}_turning`] ?? 0,
      // The rear unit's steam goes on to the front one, unless in boost.
      beats = !!last && Math.abs(turning) >= creeps && (unit === 'front' || !!last.boost);
    if (!last || !beats) {
      placed = undefined;
      return [];
    }
    const next = turning < 0 ? -1 : 1,
      gear = last[`${unit}_gear`];
    if (next !== way) {
      way = next;
      placed = events = undefined;
    }
    if (events?.gear !== gear) {
      events = { gear, of: valveEvents(unit, gear, way) };
    }
    const speed = Math.abs(turning),
      rises = gains * way,
      from = angle * way,
      /** How far the crank is this long after the reading, in the way it turns; it never turns back. */
      reached = (after: number) => {
        const t = rises < 0 ? Math.min(after, speed / -rises) : after;
        return from + speed * t + (rises * t * t) / 2;
      },
      /** And when it is there. */
      when = (at: number) => {
        const rest = speed * speed + 2 * rises * (at - from);
        return (2 * (at - from)) / (speed + Math.sqrt(Math.max(0, rest)));
      },
      until = reached(since + ahead - start),
      present = reached(since - start),
      // After a pause in the readings, what is past stays past. The first beat may be due within the eighth of a
      // turn that keeps two apart.
      done = placed !== undefined && present - placed < turn ? placed : present - turn / 16,
      rate = (4 * speed) / turn,
      lets = events.of.map(({ angle: mark, end }) => letsGo(state, u, mark, end, way)),
      most = Math.max(1e-3, ...lets),
      coming = events.of
        .flatMap(({ angle: mark, end }, k) =>
          [0, 1].map((cylinder) => {
            const at = way * mark - (way * cylinder * turn) / 4,
              /** The first time it comes after what is placed, at least an eighth turn on. */
              first = at + turn * Math.ceil((done + turn / 16 - at) / turn);
            return { at: first, end, cylinder, share: lets[k] / most };
          }),
        )
        .sort((a, b) => a.at - b.at),
      more: SceneSounding[] = [];
    placed = done;
    for (const { at, end, cylinder, share } of coming) {
      // Two are never closer than an eighth of a turn: what shifts with the lever is not struck twice.
      if (at > until || at < placed + turn / 16) {
        continue;
      }
      placed = at;
      const moment = start + when(at);
      // One that has just passed, as the first of all may, is struck at once.
      if (moment < since - 0.1) {
        continue;
      }
      // As hard as the steam came out of the nozzle a turn ago, the weaker end of the cylinder the less.
      const hard = Math.min(1, last.strongest / hardest) * share,
        // Pulling away, the piston pushes the steam out gently and each beat comes out quite differently.
        slow = Math.max(0, Math.min(1, (5 - rate) / 3.5)),
        uneven = (end ? 0.12 : 0) + (cylinder ? 0.06 : 0) + 0.08 * Math.sin(2.4 * count),
        // The side with the rod has less steam to let out, and no two of the four sound quite alike.
        gain =
          hard ** 0.65 *
          (end ? 0.86 : 1) *
          (cylinder ? 0.93 : 1) *
          (1 - slow * uneven) *
          (1 + 0.14 * Math.sin(1.7 * count)) *
          Math.min(1, rate / 3) ** 0.35 *
          (1 / (1 + (rate / 22) ** 2));
      if (gain > 0.02) {
        // A short admission lets out less and is done sooner.
        const spacing = (0.75 + 0.25 * hard) / rate;
        more.push({ at: Math.max(moment, since) - chuffLead, of: chosen(spacing, count++), gain });
      }
    }
    return more;
  };
}

/** The engine as heard, picture by picture at `since` scene seconds; the reading is `late` seconds old. */
export function createLocoListener() {
  let sounds: readonly SceneSounding[] = [],
    shown = 0,
    units = [0, 1].map(createUnitBeats);
  return (since: number, state: SteamState, late = 0) => {
    if (since < shown) {
      sounds = [];
      units = [0, 1].map(createUnitBeats);
    }
    shown = since;
    const more = units.flatMap((beats) => beats(since, state, late)),
      over = ({ at, of }: SceneSounding) =>
        of.kind === 'chuff' && since > at + chuffLead + shape(of.of.spacing).lasts + 0.1;
    if (more.length || sounds.some(over)) {
      sounds = [...sounds.filter((one) => !over(one)), ...more];
    }
    return { sounds: [...ready, ...sounds], steady: locoSteady(state) };
  };
}

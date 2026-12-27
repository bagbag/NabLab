/**
 * A steel bridge under a truck as two ears hear it: beams that groan while they bend for good, bang when they tear and
 * ring with their own tones, and what falls on rock and into the river.
 */
import { murmur, loudness } from './blast-sound';
import type { MicrophonePlace } from './microphone';
import { echoMetres, nearer, streetMetres } from './rubble-sound';
import type { SceneSounding } from './scene-hearing';
import { draws, once, put, type Draws } from './sound-tools';
import { openLand, soundPlace, soundSpeed, type Ears, type Send } from './surroundings';
import { plunge } from './water-sound';

/**
 * A beam that bends for good, tears, or strikes the ground or the water, the truck that strikes them, or an axle that
 * rolls onto the next beam.
 */
export type BridgeKnock = Readonly<{
  kind: 'bend' | 'tear' | 'beam' | 'splash' | 'truck' | 'axle';
  /** Metres from the left end of the road, and joules set free or brought along. */
  x: number;
  energy: number;
  /** Metres of the beam that rings with it. */
  length: number;
}>;
/** What happened within a tenth of a second, each `after` so many seconds. */
export type BridgeMoment = Readonly<{
  listener: MicrophonePlace;
  knocks: readonly (BridgeKnock & Readonly<{ after: number }>)[];
  seed: number;
  /** How loud it is, 1 as at the bridge. */
  loud?: number;
}>;

/** Where one listens at first, in metres: along the road from its left end, up from it, and before the picture. */
export const bridgeListener: MicrophonePlace = { x: 16, y: 2, away: 100 };
const heardSeconds = 3.5;

/** Metres a second at which steel carries a bend, times how far an I-beam's steel lies from its middle. */
const bending = 517;
/** A beam's own tones, its ends free: the deep ones follow from its length, the high ones are those of its thin plates. */
function ring(length: number, seconds: number, tilt: number, rate: number, chance: Draws) {
  const wave = new Float64Array(Math.round(seconds * rate)),
    tone = (f: number, gain: number, fade: number) => {
      const turn = (2 * Math.PI * f) / rate,
        start = 2 * Math.PI * chance.even(),
        less = Math.exp(-1 / (fade * rate));
      let left = gain;
      for (let i = 0; i < wave.length && Math.abs(left) > 1e-4; i++, left *= less) {
        wave[i] += left * Math.sin(turn * i + start);
      }
    };
  for (let n = 1; n < 24; n++) {
    const f = (Math.PI / 8) * (2 * n + 1) ** 2 * (bending / length ** 2);
    if (f > 55 && f < 3000) {
      // Bolts and rust take the ring out of it: about 25 swings.
      tone(f, chance.between(0.5, 1) * (f / 300) ** -tilt, Math.min(0.16, 25 / (Math.PI * f)));
    }
  }
  for (let n = 0; n < 16; n++) {
    const f = chance.log(500, 5000);
    tone(f, 0.6 * chance.bell() * (f / 300) ** -tilt, chance.log(0.008, 0.03));
  }
  return wave;
}

/** A burst of noise, strongest near `peak` hertz, over within `fade` seconds. */
function burst(peak: number, fade: number, soft: number, rate: number, chance: Draws) {
  return murmur(Math.ceil(7 * fade * rate), rate, peak, chance).map(
    (v, i) => v * (1 - Math.exp(-i / (soft * rate))) * Math.exp(-i / (fade * rate)),
  );
}

/** Joules of a usual tear. */
const usual = 2e4;
function sound({ kind, energy, length }: BridgeKnock, rate: number, chance: Draws): Float64Array {
  // Half of every difference in decibels.
  const loud = Math.min(1.25, (energy / usual) ** 0.25),
    wave = new Float64Array(Math.round(1.4 * rate)),
    add = (part: Float64Array, gain: number, at = 0) => put(wave, part, at * rate, gain * loud);
  switch (kind) {
    case 'tear':
      add(burst(2600, 0.005, 5e-5, rate, chance), 1.8);
      add(burst(700, 0.02, 3e-4, rate, chance), 1.3);
      add(burst(110, 0.06, 0.002, rate, chance), 0.9);
      add(ring(length, 0.7, 0.2, rate, chance), 0.18);
      break;
    case 'beam':
      add(burst(260, 0.03, 8e-4, rate, chance), 0.7);
      add(burst(90, 0.06, 0.003, rate, chance), 0.6);
      add(ring(length, 0.6, 0.5, rate, chance), 0.12);
      break;
    case 'truck':
      add(burst(75, 0.11, 0.004, rate, chance), 0.6);
      add(burst(320, 0.07, 0.002, rate, chance), 0.5);
      add(burst(1500, 0.05, 0.002, rate, chance), 0.22);
      add(ring(3, 0.5, 0.4, rate, chance), 0.1);
      break;
    case 'splash':
      add(plunge(energy, rate, chance), 0.3);
      break;
    case 'axle':
      add(burst(85, 0.035, 0.004, rate, chance), 0.24);
      add(burst(420, 0.012, 0.002, rate, chance), 0.07);
      break;
    case 'bend':
      // Steel gives in small jerks, each at another place of the beam and so with other tones; between them it grates.
      for (let at = 0, k = 4 + 6 * chance.even(); k > 0; k--, at += chance.log(0.012, 0.05)) {
        const part = length * chance.between(0.45, 1);
        add(ring(part, 0.16, 0.1, rate, chance), 0.05 * chance.log(0.3, 1), at);
        add(burst(chance.log(450, 1500), 0.015, 0.002, rate, chance), 0.16 * chance.log(0.3, 1), at);
      }
  }
  return wave;
}

/** Makes the sounds of a bridge, `rate` samples a second. `whole` is false for one without its echoes. */
export function bridgeSounds(rate: number) {
  const placeAt = once((metres: number) => soundPlace(openLand, [0, 2, metres], heardSeconds, 1.8, rate));
  return (
    { knocks, seed, listener, loud = 1 }: BridgeMoment,
    soon: boolean,
  ): { ears: Ears; whole: boolean } => {
    const chance = draws(seed),
      nearest = nearestKnock(listener, knocks);
    return placeAt(echoMetres(nearest, bridgeListener.away))((send: Send) => {
      for (const knock of knocks) {
        const metres = streetMetres(listener, knock.x);
        send(
          sound(knock, rate, chance),
          // Wider than it is, as the picture is.
          Math.max(-0.8, Math.min(0.8, (4 * (knock.x - listener.x)) / metres)),
          (knock.after + (metres - nearest) / soundSpeed) * rate,
          0.25 * loudness * loud * nearer(metres, bridgeListener.away),
        );
      }
    }, soon);
  };
}
/** Metres from a place to the nearest of several knocks, from which the first is heard. */
export const nearestKnock = (from: MicrophonePlace, knocks: readonly Readonly<{ x: number }>[]) =>
  Math.min(...knocks.map(({ x }) => streetMetres(from, x)));

/** Scene seconds that are gathered into one sound, and those in which it is worked out for one who listens close by. */
const gathers = 0.1;
const workSeconds = 0.12;
/** Of what comes together only the loudest are heard. */
const most = 5;
/** Joules a gathering below which nothing is heard. */
const quiet = { bend: 150, tear: 0, beam: 300, splash: 300, truck: 300, axle: 1000 } as const;

/** What a listener on the bank hears, in scene seconds since the Restart. Slow motion spreads the knocks out, but each keeps its tone. */
export function createBridgeListener() {
  let sounds: readonly SceneSounding[] = [],
    run: object | undefined,
    first = 0,
    waiting: BridgeMoment['knocks'][number][] = [],
    seed = 0;
  return (
    /** One bridge, another object after each start, and what could be heard since the last look, by how long ago it was. */
    bridge: object,
    fresh: readonly (BridgeKnock & Readonly<{ ago: number }>)[],
    since: number,
    /** Where one listens now. */
    listener: MicrophonePlace,
  ): readonly SceneSounding[] => {
    if (bridge !== run) {
      run = bridge;
      sounds = [];
      waiting = [];
    }
    for (const { ago, ...knock } of fresh) {
      const at = since - ago;
      if (!waiting.length) {
        first = at;
      }
      const wide = knock.kind === 'splash' ? 9 : 2,
        same = waiting.findIndex(({ kind, x }) => kind === knock.kind && Math.abs(x - knock.x) < wide);
      if (same < 0) {
        waiting.push({ ...knock, after: Math.max(0, at - first) });
      } else {
        const known = waiting[same];
        waiting[same] = { ...known, energy: known.energy + knock.energy };
      }
    }
    const done = waiting.length > 0 && since - first >= gathers;
    if (done || sounds.some(({ at }) => since - at > heardSeconds)) {
      sounds = sounds.filter(({ at }) => since - at <= heardSeconds);
    }
    if (done) {
      const knocks = waiting
        .filter(({ kind, energy }) => energy > quiet[kind])
        .toSorted((a, b) => b.energy - a.energy)
        .slice(0, most);
      waiting = [];
      if (knocks.length) {
        sounds = [
          ...sounds,
          {
            at: Math.max(first + nearestKnock(listener, knocks) / soundSpeed, since + workSeconds),
            of: { kind: 'bridge', of: { listener, knocks, seed: ++seed } },
          },
        ];
      }
    }
    return sounds;
  };
}

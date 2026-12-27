/** Hard pieces that knock together on a table, as heard from half a metre: a short click of the pieces and the table's dull answer. */
import type { SceneSounding } from './scene-hearing';
import { draws } from './sound-tools';
import type { Ears } from './surroundings';

/** What a magnet knocks against. */
export type KnockedOn = 'magnet' | 'iron' | 'wood' | 'floor';
export type Knock = Readonly<{
  on: KnockedOn;
  /** The energy lost in it, of a magnet's weight in table units a second squared. */
  energy: number;
  /** -1 is the left end of the table, 1 the right. */
  side: number;
  seed: number;
  /** How much louder it is than from the usual place. */
  loud?: number;
}>;
/** When it happened, on the clock of what moves the pieces. */
export type KnockAt = Omit<Knock, 'seed'> & Readonly<{ at: number }>;

/** How long the two touch in milliseconds, how much of the pieces' own ringing is heard, and how much of the table. */
const kinds: Readonly<Record<KnockedOn, readonly [touch: number, ring: number, table: number]>> = {
  magnet: [0.08, 2, 0.5],
  iron: [0.1, 1.7, 0.55],
  wood: [0.35, 0.2, 0.9],
  floor: [0.28, 0.5, 1.3],
};
const seconds = 0.26,
  /** Silence before the knock in its sound: a frame or two may pass before it plays, and it swells up first. */
  lead = 0.06,
  /** The energy of a magnet that jumps to another one. */
  usual = 1.5;

export function knockSound({ on, energy, side, seed, loud: louder = 1 }: Knock, rate: number): Ears {
  const [touch, ring, table] = kinds[on],
    chance = draws(seed),
    n = Math.round((seconds - lead) * rate),
    start = Math.round(lead * rate),
    wave = new Float64Array(n),
    // A harder knock is shorter, and so brighter.
    pulse = (touch / 1000) * Math.max(0.6, Math.min(1.8, (usual / Math.max(energy, 1e-3)) ** 0.1)),
    tone = (f: number, fade: number, gain: number) => {
      // What a push of this length still excites.
      const reached = gain / (1 + (2 * f * pulse) ** 2);
      for (let i = 0; i < n; i++) {
        const t = i / rate;
        wave[i] +=
          reached * Math.sin(2 * Math.PI * f * t) * (1 - Math.exp(-t / (0.3 * pulse))) * Math.exp(-t / fade);
      }
    };
  // The push itself, then short bars that ring high and briefly, as they lie on something, and the wood under them.
  for (let i = 0; i < 2 * pulse * rate; i++) {
    wave[i] += 0.8 * ring * Math.sin((Math.PI * i) / (pulse * rate));
  }
  for (let k = 0; k < 5; k++) {
    tone(Math.min(0.42 * rate, chance.log(3800, 10500)), chance.log(0.0015, 0.005), 0.5 * ring);
  }
  for (let k = 0; k < 11; k++) {
    const f = chance.log(180, 2600);
    tone(f, chance.log(0.006, 0.018) * (400 / f) ** 0.4, 0.3 * table);
  }
  const most = wave.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0),
    loud = ((louder * 0.42) / most) * Math.min(1.25, (energy / usual) ** 0.4),
    ear = (sign: number) => {
      const heard = new Float32Array(start + n);
      wave.forEach((v, i) => {
        heard[start + i] = loud * v * (1 + 0.35 * sign * side) * Math.min(1, (n - i) / 200);
      });
      return heard;
    };
  return [ear(-1), ear(1)];
}

/** Scene seconds from a knock to the start of its sound. */
const workSeconds = 0.02;
/** The knocks as sounds of the scene; `clock` is that of the knocks at `since` seconds after the Restart. */
export function createKnockListener() {
  let sounds: readonly SceneSounding[] = [],
    last = -Infinity,
    seed = 0;
  return (since: number, clock: number, knocks: readonly KnockAt[]): readonly SceneSounding[] => {
    if (clock < last) {
      sounds = [];
      last = -Infinity;
    }
    const fresh = knocks
      .filter(({ at }) => at > last)
      .map(({ at, ...knock }) => ({
        at: since - (clock - at) + workSeconds,
        of: { kind: 'knock', of: { ...knock, seed: ++seed } } as const,
      }));
    last = clock;
    if (fresh.length || sounds.some(({ at }) => since > at + seconds)) {
      sounds = [...sounds.filter(({ at }) => since <= at + seconds), ...fresh];
    }
    return sounds;
  };
}

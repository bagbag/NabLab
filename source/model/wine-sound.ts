/** What someone at the table with a wine glass hears: a fingernail on its rim and how it rings on, the loudspeaker, the break and the shards. */
import { createGlassListener, glassStrips, type GlassTorn } from './glass-sound';
import { knocks } from './rubble-sound';
import type { SceneSounding, SoundRecipe } from './scene-hearing';
import { draws, once, put } from './sound-tools';
import type { Ears } from './surroundings';
import { tone } from './tone-sound';

/** A tap on a glass that rings at these tones, each for so many seconds, or a shard that lands, 0 to 1 hard. */
export type WineSound =
  | Readonly<{ rings: readonly Readonly<{ hertz: number; fades: number }>[] }>
  | Readonly<{ lands: number; side: number; seed: number }>;

/** How loud the first and the later tones of a tapped glass are. */
const shares = [0.15, 0.05, 0.022, 0.012];
export function wineSounds(rate: number) {
  const bank = once(() => knocks('glass', rate, draws(4)));
  return (what: WineSound): Ears => {
    if ('rings' in what) {
      const { rings } = what,
        wave = new Float32Array(Math.round(5 * rings[0].fades * rate)),
        chance = draws(5);
      rings.forEach(({ hertz, fades }, k) => {
        const turn = (2 * Math.PI * hertz) / rate;
        for (let i = 0; i < wave.length; i++) {
          // A nail stays on for about a millisecond.
          wave[i] +=
            shares[k] *
            Math.sin(turn * i) *
            (1 - Math.exp(-i / (0.001 * rate))) *
            Math.exp(-i / (fades * rate));
        }
      });
      for (let i = 0; i < 0.012 * rate; i++) {
        wave[i] += 0.05 * chance.bell() * Math.exp(-i / (0.0015 * rate));
      }
      return [wave, wave.slice()];
    }
    const { lands, side, seed } = what,
      chance = draws(seed),
      { land } = bank(0),
      wave = new Float64Array(Math.round(0.4 * rate));
    put(wave, land[Math.floor(land.length * chance.even())], 0, 0.012 * lands ** 0.5, chance.log(0.6, 1.2));
    return [1 - side, 1 + side].map((share) => Float32Array.from(wave, (v) => share * v)) as [
      Float32Array<ArrayBuffer>,
      Float32Array<ArrayBuffer>,
    ];
  };
}

/** Joules of a shard that lands hard. */
const hard = 2e-4;
/** Scene seconds after which any of these is over. */
const over = 12;

/** Keeps what sounds in scene seconds since the Restart. Time slows as a glass breaks, but each sound keeps its tone. */
export function createWineListener() {
  const tears = createGlassListener([0, 0, 0.5]);
  let own: readonly SceneSounding[] = [],
    seed = 0,
    landed = -Infinity;
  const add = (since: number, of: Extract<SoundRecipe, { kind: 'wine' }>['of']) => {
    own = [...own.filter(({ at }) => since - at < over), { at: since + 0.05, of: { kind: 'wine', of } }];
  };
  return {
    get sounds() {
      return [...own, ...tears.sounds];
    },
    begin() {
      own = [];
      landed = -Infinity;
      tears.begin();
    },
    tap: (since: number, rings: Extract<WineSound, { rings: unknown }>['rings']) => add(since, { rings }),
    tear: (since: number, torn: GlassTorn) => tears.tear(since, torn),
    /** Of many that land at once a few are heard, the hardest. */
    lands(since: number, hits: readonly Readonly<{ x: number; joules: number }>[]) {
      const hit = hits.toSorted((a, b) => b.joules - a.joules)[0];
      if (hit && since - landed > 0.05) {
        landed = since;
        add(since, {
          lands: Math.min(1, hit.joules / hard),
          side: Math.max(-0.6, Math.min(0.6, 3 * hit.x)),
          seed: ++seed,
        });
      }
    },
  };
}
export const wineStrips = glassStrips;

/**
 * The loudspeaker and a glass that rings on after it. Both are heard softly whatever the decibels say: 120 of them would hurt.
 * `metres` is how far the rim swings.
 */
export const wineTones = (
  speaker: Readonly<{ hertz: number; decibels: number }> | undefined,
  glass: Readonly<{ hertz: number; metres: number }>,
) => [
  tone(
    'speaker',
    speaker?.hertz ?? 440,
    speaker ? 0.25 + 0.5 * Math.max(0, (speaker.decibels - 100) / 45) : 0,
    0.4,
  ),
  tone('wine glass', glass.hertz, speaker ? 0 : 0.6 * Math.min(1, glass.metres / 0.5e-3)),
];

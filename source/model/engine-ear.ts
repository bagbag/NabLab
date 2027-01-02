/**
 * What an engine gives its sound: the gas at both ends of its pipes and the cylinder's pressure, written down without a
 * gap as the engine runs. True seconds; the crank's steps and the pipes' much shorter ones are averaged over each sample.
 */

import type { BoostHeard } from './boost-sound';

/** Samples a second: the pipes' slices carry nothing above some 6 kHz. */
export const earRate = 24_000;

/** A stretch of it, a value for each sample; each stretch goes on where the last one ended. */
export type EngineHeard = Readonly<{
  /** How many samples came before it since the engine was put on the bench. */
  from: number;
  /** m³/s out of the tailpipe and in at the intake's mouth. */
  tail: Float32Array<ArrayBuffer>;
  mouth: Float32Array<ArrayBuffer>;
  /** N, the push of the jets through throttle and intake valve and through the exhaust valve, what of their hiss gets
   * out: they tear at the gas behind them. */
  drawing: Float32Array<ArrayBuffer>;
  leaving: Float32Array<ArrayBuffer>;
  /** Of a turbo: m³/s out of its wastegate's own pipe and out of its lift-off valve into the air, and N of that valve's
   * jet, what of its hiss gets out. */
  gate: Float32Array<ArrayBuffer>;
  vent: Float32Array<ArrayBuffer>;
  venting: Float32Array<ArrayBuffer>;
  /** Pa in the cylinder without the jumps of knocking, and how far it swings by those. */
  pressure: Float32Array<ArrayBuffer>;
  rings: Float32Array<ArrayBuffer>;
  /** How hard valves struck seat, cam or piston since the last sample (`model/valve-train.ts`). */
  blows: Float32Array<ArrayBuffer>;
  /** Of the crank on its cycle's circle, 0 at the top where it fires. */
  angle: Float32Array<ArrayBuffer>;
  /** m across the tailpipe, and from the valve to its end. Of a turbo: m across its wastegate's own pipe, the share of what
   * hisses at the compressor that gets out of the mouth, and its wheels by the engine's own. */
  outlet: Readonly<{
    wide: number;
    way: number;
    turbo?: Readonly<{ gate: number | undefined; mouthed: number; wheels: number }>;
  }>;
  /** Of a boosted engine. */
  boost?: BoostHeard;
}>;

const every = 1 / earRate,
  /** 1/s: what swings faster than 6 kHz is of the pipes' slices and not of the gas. */
  passes = 2 * Math.PI * 6000;

/** What goes on at all times, in this order, and what is read once a step of the crank. */
const streams = ['tail', 'mouth', 'drawing', 'leaving', 'gate', 'vent', 'venting'] as const,
  moments = ['pressure', 'rings', 'blows', 'angle'] as const;

/** `cycle`: radians of the crank that a cycle takes. */
export function createEngineEar(cycle = 4 * Math.PI) {
  const none = () =>
      Object.fromEntries([...streams, ...moments].map((name) => [name, [] as number[]])) as Record<
        Exclude<keyof EngineHeard, 'from' | 'boost' | 'outlet'>,
        number[]
      >,
    /** Of each stream: once and twice through its low-pass, and what has gone into the sample under way. */
    once = new Float64Array(streams.length),
    twice = new Float64Array(streams.length),
    sums = new Float64Array(streams.length);
  let kept = none(),
    /** What a boosted engine gives beside, at each sample. */
    boosted = { shaft: [] as number[], flow: [] as number[], rise: [] as number[] },
    kind: BoostHeard['kind'] | undefined,
    before = 0,
    /** Seconds until the sample under way is full. */
    left = every,
    /** Seconds of the crank's step under way, and those at which its samples were full. */
    passed = 0,
    ends: number[] = [],
    /** Pa at the last two steps of the crank. */
    last = 0,
    older = 0,
    /** Blows that no sample has yet. */
    struck = 0;
  return {
    /** The streams for so many seconds. */
    hears(
      seconds: number,
      ...now: readonly [
        tail: number,
        mouth: number,
        drawing: number,
        leaving: number,
        gate: number,
        vent: number,
        venting: number,
      ]
    ) {
      // Twice through a low-pass, and straight from one short step to the next: held still over each, they would come as
      // stairs, and the stairs fold back as a false tone.
      const share = 1 - Math.exp(-seconds * passes);
      for (let k = 0; k < now.length; k++) {
        const was = twice[k]!;
        once[k]! += share * (now[k]! - once[k]!);
        twice[k]! += share * (once[k]! - was);
        // From here on it changes by so much a second.
        const slope = (twice[k]! - was) / seconds;
        for (let gone = 0, until = left; gone < seconds; until += every) {
          const part = Math.min(seconds, until) - gone;
          sums[k]! += part * (was + slope * (gone + 0.5 * part));
          gone += part;
          if (gone >= until - 1e-12) {
            kept[streams[k]!].push(sums[k]! * earRate);
            sums[k] = 0;
          }
        }
      }
      for (; left <= seconds + 1e-12; left += every) {
        ends.push(passed + left);
      }
      left -= seconds;
      passed += seconds;
    },
    /** The crank's step that just ended, for the samples that were filled during it. */
    turned(
      by: number,
      angle: number,
      pressure: number,
      rings: number,
      boost?: Readonly<{ kind: BoostHeard['kind']; shaft: number; flow: number; rise: number }>,
      blow = 0,
    ) {
      struck += blow;
      for (const end of ends) {
        if (boost) {
          kind = boost.kind;
          boosted.shaft.push(boost.shaft);
          boosted.flow.push(boost.flow);
          boosted.rise.push(boost.rise);
        }
        const share = end / passed;
        kept.angle.push((angle - by * (1 - share) + 2 * cycle) % cycle);
        // Round over three steps, half a step late: straight from one to the next, its rise would come as stairs, a false
        // tone that follows the speed.
        kept.pressure.push(
          0.5 *
            ((1 - share) ** 2 * older +
              (1 + 2 * share * (1 - share)) * last +
              share ** 2 * (pressure - rings)),
        );
        kept.rings.push(rings);
        kept.blows.push(struck);
        struck = 0;
      }
      ends = [];
      passed = 0;
      older = last;
      // What jumps as unburnt gas goes off by itself is heard as the swinging that it leaves, and not a second time as a blow.
      last = pressure - rings;
    },
    /** All since it was last asked. */
    take(outlet: EngineHeard['outlet']): EngineHeard | undefined {
      const taken = kept,
        pumped = boosted,
        from = before,
        count = taken.angle.length;
      kept = none();
      boosted = { shaft: [], flow: [], rise: [] };
      before += count;
      return count
        ? {
            from,
            outlet,
            ...(Object.fromEntries(
              Object.entries(taken).map(([name, values]) => [name, Float32Array.from(values)]),
            ) as Omit<EngineHeard, 'from' | 'boost' | 'outlet'>),
            ...(kind && {
              boost: {
                kind,
                shaft: Float32Array.from(pumped.shaft),
                flow: Float32Array.from(pumped.flow),
                rise: Float32Array.from(pumped.rise),
              },
            }),
          }
        : undefined;
    },
    /** Nobody asked for so long that the oldest is of no use. */
    get full() {
      return kept.tail.length > earRate;
    },
  };
}
export type EngineEar = ReturnType<typeof createEngineEar>;

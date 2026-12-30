/**
 * What an engine gives its sound: the gas at both ends of its pipes and the cylinder's pressure, written down without a
 * gap as the engine runs. True seconds; the crank's steps and the pipes' much shorter ones are averaged over each sample.
 */

/** Samples a second: the pipes' slices carry nothing above some 6 kHz. */
export const earRate = 24_000;

/** A stretch of it, a value for each sample; each stretch goes on where the last one ended. */
export type EngineHeard = Readonly<{
  /** How many samples came before it since the engine was put on the bench. */
  from: number;
  /** m³/s out of the tailpipe and in at the intake's mouth. */
  tail: Float32Array<ArrayBuffer>;
  mouth: Float32Array<ArrayBuffer>;
  /** Pa in the cylinder, and how far it swings there by knocking. */
  pressure: Float32Array<ArrayBuffer>;
  rings: Float32Array<ArrayBuffer>;
  /** Of the crank on its circle of 4 pi, 0 at the top where it fires. */
  angle: Float32Array<ArrayBuffer>;
}>;

const cycle = 4 * Math.PI,
  every = 1 / earRate,
  /** 1/s: what swings faster than 6 kHz is of the pipes' slices and not of the gas. */
  passes = 2 * Math.PI * 6000;

export function createEngineEar() {
  const none = () =>
    ({ tail: [], mouth: [], pressure: [], rings: [], angle: [] }) as Record<
      Exclude<keyof EngineHeard, 'from'>,
      number[]
    >;
  let kept = none(),
    before = 0,
    /** Seconds until the sample under way is full, and what has gone into it. */
    left = every,
    out = 0,
    drawn = 0,
    drew = 0,
    draws = 0,
    blew = 0,
    blows = 0,
    /** Seconds of the crank's step under way, and those at which its samples were full. */
    passed = 0,
    ends: number[] = [],
    wasPressure = 0;
  return {
    /** The flows at both ends for so many seconds. */
    hears(seconds: number, mouth: number, tail: number) {
      // Twice through a low-pass, and straight from one short step to the next: held still over each, they would come as
      // stairs, and the stairs fold back as a false tone.
      const share = 1 - Math.exp(-seconds * passes),
        [wasDraws, wasBlows, all] = [draws, blows, seconds];
      drew += share * (mouth - drew);
      draws += share * (drew - draws);
      blew += share * (tail - blew);
      blows += share * (blew - blows);
      while (seconds > 0) {
        const part = Math.min(seconds, left),
          /** Of the short step, where the middle of this part lies. */
          at = 1 - (seconds - 0.5 * part) / all;
        out += part * (wasBlows + at * (blows - wasBlows));
        drawn += part * (wasDraws + at * (draws - wasDraws));
        seconds -= part;
        left -= part;
        passed += part;
        if (left <= 1e-12) {
          kept.tail.push(out * earRate);
          kept.mouth.push(drawn * earRate);
          ends.push(passed);
          left = every;
          out = drawn = 0;
        }
      }
    },
    /** The crank's step that just ended, for the samples that were filled during it. */
    turned(by: number, angle: number, pressure: number, rings: number) {
      for (const end of ends) {
        const share = end / passed;
        kept.angle.push((angle - by * (1 - share) + 2 * cycle) % cycle);
        kept.pressure.push(wasPressure + share * (pressure - wasPressure));
        kept.rings.push(rings);
      }
      ends = [];
      passed = 0;
      wasPressure = pressure;
    },
    /** All since it was last asked. */
    take(): EngineHeard | undefined {
      const { tail, mouth, pressure, rings, angle } = kept;
      kept = none();
      before += tail.length;
      return tail.length
        ? {
            from: before - tail.length,
            tail: Float32Array.from(tail),
            mouth: Float32Array.from(mouth),
            pressure: Float32Array.from(pressure),
            rings: Float32Array.from(rings),
            angle: Float32Array.from(angle),
          }
        : undefined;
    },
    /** Nobody asked for so long that the oldest is of no use. */
    get full() {
      return kept.tail.length > earRate;
    },
  };
}

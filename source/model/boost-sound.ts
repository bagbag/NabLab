/**
 * What is heard of a turbo or a belt's blower beside the engine (`model/petrol-sound.ts`): made from its shaft's speed,
 * the flow through it and the pressure it pumps against, as the run works them out. A turbo's whistle is its shaft's own
 * turning, from what it is out of balance. Its blades pass 12 times as often, above hearing at the small engine's full
 * boost; lower that tone is left out, as nothing here says how strong it is. A Roots blower's two rotors of two lobes
 * give four pulses a turn (US patent 4,827,890: lobes that cross the outlet a second). Every loudness is set.
 */
const { PI, abs, min, max, sin, exp } = Math;

export type BoostHeard = Readonly<{
  kind: 'turbo' | 'belt';
  /** rad/s of the turbo's shaft or the blower's rotors. */
  shaft: Float32Array<ArrayBuffer>;
  /** kg/s through it, negative where it runs backwards, and Pa by which the tank is over the air outside. */
  flow: Float32Array<ArrayBuffer>;
  rise: Float32Array<ArrayBuffer>;
}>;

/** Pa at 1 m (set): a whistle at 3 kHz of the shaft, its hiss, the rush at the mouth with the engine's full flow, the same
 * of a flow that runs backwards (so that the Wankel's flutter is about as deep as that of two recorded cars), a
 * blower's pulses at 0.5 bar and 500 a second, and its leak's hiss at 0.5 bar. */
const loud = { whistle: 0.18, hiss: 0.06, rush: 0.05, torn: 3, pulses: 0.7, leak: 0.045 } as const;
/** How strong each of the four pockets is, as no two are cut alike (set). */
const pockets = [1, 0.82, 1.12, 0.9] as const;

export function createBoostSound(rate: number) {
  let turns = 0,
    lobes = 0,
    pocket = 0,
    strength = 1,
    low = 0,
    lower = 0,
    mouth = 0,
    mouthLow = 0,
    seed = 7;
  // Its own noise: the engine's goes on as it does without boost.
  const noise = () => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1,
    share = (hertz: number) => 1 - exp((-2 * PI * hertz) / rate);
  return {
    /** The next sample, Pa at 1 m. `full`: kg/s of the engine at its full speed; `pace`: s of the engine a s of sound. */
    next(
      kind: BoostHeard['kind'],
      shaft: number,
      flow: number,
      rise: number,
      full: number,
      pace: number,
      wheels = 1,
    ) {
      const own = shaft / (2 * PI),
        hertz = own * pace,
        flows = min(1.5, abs(flow) / full),
        white = noise();
      // What streams in at the mouth, between some 300 Hz and 2.5 kHz; backwards it tears loose at the blades and reaches up
      // to where two cars' flutter is clearest, 5 to 10 kHz. How often, how long and how strong, the run's flow says.
      const back = flow < 0;
      mouth += share(back ? 10000 : 2500) * (white - mouth);
      mouthLow += share(300) * (mouth - mouthLow);
      let out = (back ? loud.torn : loud.rush) * 2.5 * flows * flows * (mouth - mouthLow);
      if (kind === 'turbo') {
        // Its pitch and strength are the shaft's, which every blow of the exhaust speeds up.
        turns = (turns + hertz / rate) % 1;
        // What is out of balance pulls by the square of the rim's speed, and a wheel of twice the width has twice as much.
        const fast = (own * wheels) / 3000;
        out += loud.whistle * wheels * fast * fast * (0.6 + 0.4 * flows) * sin(2 * PI * turns);
        const about = share(min(9000, 800 + 2 * hertz));
        low += about * (noise() - low);
        lower += about * 0.5 * (low - lower);
        out += loud.hiss * 3 * fast * fast * (0.3 + flows) * (low - lower);
      } else {
        const passes = 4 * hertz;
        lobes += passes / rate;
        if (lobes >= 1) {
          lobes -= 1;
          pocket = (pocket + 1) % 4;
          strength = pockets[pocket]! * (1 + 0.15 * noise());
        }
        // The pocket opens to the tank: its gas rushes back in at once, and dies away until the next.
        const pulse = lobes < 0.12 ? lobes / 0.12 : exp((0.12 - lobes) / 0.18),
          against = max(0, rise) / 5e4;
        out += loud.pulses * (0.15 + against) * min(1.6, (4 * own) / 500) * strength * (pulse - 0.23);
        low += share(3000) * (white - low);
        lower += share(800) * (low - lower);
        out += loud.leak * against * (0.4 + pulse) * (low - lower);
      }
      return out;
    },
  };
}

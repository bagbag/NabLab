/** What any sound in open country has around it: the land far off that sends it back, and the night it comes out of. */
import { airLoss, draws, fft, markNear } from './sound-tools';

export type Ears = readonly [Float64Array, Float64Array];
export type Country = Readonly<{
  /** Metres from the sound to the listener. */
  metres: number;
  /** 0 for flat open land, 1 for hills all around. */
  hilly: number;
  /** The country stays one place for all sounds of a scene. */
  place: number;
  /** Its uneven face answers every sound by another chance, or all of them would have one colour. */
  seed: number;
}>;

const soundSpeed = 343;
/** Seconds for which the loss on the way is worked out. */
const reaches = [0.2, 0.7, 1.4, 2.4, 4, 6, 9] as const;

/**
 * The answer to a click for a convolution, `size` samples of it (a power of 2): time 0 is when the click itself arrives, with
 * strength 1, which is not in it. Hills, woods and quarters far off are so wide that each swells and dies away over a second,
 * and uneven air scatters some of a sound forward, more the longer its way, which comes after it from all around.
 */
export function distantEchoes({ metres, hilly, place, seed }: Country, size: number, rate: number): Ears {
  const chance = draws(seed),
    land = draws(place),
    tracks = reaches.map(() => [new Float64Array(size), new Float64Array(size)] as const);
  const arrive = (late: number, side: number, strength: number) => {
    tracks[markNear(reaches, late, chance)].forEach((ear, k) => {
      const sign = k ? -1 : 1,
        i = Math.round((late + (sign * side * 0.0875) / soundSpeed) * rate);
      if (i >= 0 && i < size) {
        ear[i] += strength * (1 - 0.3 * sign * side);
      }
    });
  };
  const hills = 9 + Math.round(9 * hilly);
  for (let hill = 0; hill < hills; hill++) {
    const away = land.log(280, 1900),
      turn = 2 * Math.PI * land.even(),
      wide = land.log(120, 500),
      tall = land.log(8, 22) * (1 + 4 * hilly),
      parts = 240,
      strength = metres * Math.sqrt((0.4 * wide * tall) / (2 * Math.PI) / parts);
    for (let k = 0; k < parts; k++) {
      // Densest in the middle.
      const x = away * Math.sin(turn) + 0.3 * wide * chance.bell(),
        z = away * Math.cos(turn) + 0.3 * wide * chance.bell(),
        from = Math.max(60, Math.hypot(x, z - metres)),
        to = Math.max(60, Math.hypot(x, z));
      const late = (from + to - metres) / soundSpeed;
      // What stands on the straight way itself is passed over: it would only blur the sound's beginning.
      arrive(late, x / to, (chance.bell() * strength * Math.min(1, (late / 0.4) ** 2)) / (from * to));
    }
  }
  const strength = 0.001 * Math.sqrt(Math.min(metres, 8000) / 500);
  for (let k = 0; k < 900; k++) {
    arrive(0.03 - 0.6 * Math.log(1 - chance.even()), chance.between(-1, 1), strength * chance.bell());
  }
  const re = new Float64Array(size),
    im = new Float64Array(size);
  tracks.forEach(([left, right], reach) => {
    const longer = soundSpeed * reaches[reach];
    fft(left, right, -1);
    for (let i = 0; i < size; i++) {
      const f = (Math.min(i, size - i) * rate) / size,
        // Sound along the ground loses to all it grazes, deep tones the least.
        passes =
          10 ** (-(airLoss(f) * longer) / 20) * Math.exp((-longer / 900) * Math.min(4, Math.sqrt(f / 250)));
      re[i] += passes * left[i];
      im[i] += passes * right[i];
    }
  });
  fft(re, im, 1);
  return [re.map((v) => v / size), im.map((v) => v / size)];
}

/** Seconds after which the night repeats, too even to notice. */
const nightSeconds = 14;
/**
 * Some 25 dB under the quietest thunder's first seconds: wind in gusts, leaves that follow it and far rain. The end runs
 * into the beginning.
 */
export function quietNight(rate: number): readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const length = nightSeconds * rate,
    joint = 2 * rate,
    total = length + joint,
    random = draws(3).even;
  const noise = () => Float32Array.from({ length: total }, () => random() - 0.5);
  /** Twice a one-pole filter: leaves what lies below, or above, `corner` hertz. */
  const filter = (values: Float32Array, corner: number, high = false) => {
    const ease = 1 - Math.exp((-2 * Math.PI * corner) / rate),
      out = Float32Array.from(values);
    for (let pass = 0; pass < 2; pass++) {
      let slow = 0;
      for (let i = 0; i < total; i++) {
        slow += ease * (out[i] - slow);
        out[i] = high ? out[i] - slow : slow;
      }
    }
    return out;
  };
  const both = noise();
  const ear = (side: number) => {
    // Low wind is much the same at both ears, the rest is not.
    const own = noise(),
      wind = filter(
        filter(
          Float32Array.from(own, (value, i) => 0.8 * value + 0.6 * both[i]),
          220,
        ),
        45,
        true,
      ),
      leaves = filter(filter(noise(), 2600), 900, true),
      rain = filter(filter(noise(), 7000), 2500, true);
    const heard = wind.map((value, i) => {
      const turn = (2 * Math.PI * i) / length,
        gust = 0.6 + 0.25 * Math.sin(2 * turn + side) + 0.15 * Math.sin(5 * turn + 2 * side);
      return 0.16 * gust * value + 0.013 * gust ** 2 * leaves[i] + 0.0025 * rain[i];
    });
    return Float32Array.from({ length }, (_, i) => {
      const share = Math.min(1, i / joint);
      return Math.sqrt(share) * heard[i] + (share < 1 ? Math.sqrt(1 - share) * heard[length + i] : 0);
    });
  };
  return [ear(0), ear(1)];
}

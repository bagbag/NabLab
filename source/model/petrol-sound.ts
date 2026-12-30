/**
 * What a petrol or diesel engine sounds like. The gas in its pipes is worked out with the engine (`model/gas-line.ts`);
 * what swings at the tailpipe's end and at the intake's mouth is what one hears of it. Added here is what that leaves out:
 * the gas tears at the still air as it streams, silencer and bench hum along, and valves, piston and chain rattle on the
 * block (`rough`). It can run slower than true time, as the picture does; then all of it does.
 */
import { machines } from './engine-machine';

export type PetrolNoise = Readonly<{
  /** Turns a minute now; 0 is silence. */
  rpm: number;
  cranking: boolean;
  /** Over one cycle, from 0 at the top where it fires, evenly by the angle: m³/s out of the tailpipe, m³/s in at the
   * intake's mouth, Pa in the cylinder. */
  tail: Float32Array;
  mouth: Float32Array;
  pressure: Float32Array;
  /** Where on the circle of 4 pi it rings and how far the pressure swings, Pa; 0 for none. */
  knock: Readonly<{ angle: number; swing: number }>;
}>;

const { PI, abs, max, min } = Math,
  cycle = 4 * PI,
  /** Where one cycle ends and the next begins: there the new one goes on from where the last one ended. */
  takes = 3 * PI,
  /** kg/m³ of the air outside, and m² of the tailpipe. */
  air = 1.2,
  end = (PI * machines.small.pipes.exhaust.end ** 2) / 4;

/** Of the range that the flows span from idle to full load, this share is taken out again (set). */
const takenUp = 0.45;

/**
 * What makes a real engine rough, set so that it measures like recordings of ten real engines, most with a single
 * cylinder: how alike one cycle is to the next, how far the sound falls between the beats, how much is high and how much
 * is noise.
 */
const rough = {
  /** Slow gusts of what streams out and in, as a share of it. */
  gusts: 0.135,
  /** The roar of what streams through silencer and tailpipe. */
  roar: 0.09,
  /** The jet out of the tailpipe, by the cube of its speed in 100 m/s, Pa at 1 m. */
  jet: 0.0314,
  /** How loud silencer, pipe and bench hum along. */
  body: 0.0285,
  /** Valves, piston and chain on the block. */
  clatter: 0.116,
  chain: 0.346,
} as const;
/** The block's own tones, Hz, and how long each rings. */
const block = [[280, 3], [520, 3], [760, 4], [1180, 4], [1720, 4], [2450, 5], [3350, 5], [4700, 5], [6400, 5]] as const; // prettier-ignore
/** Silencer, pipe and bench, which hum along with the exhaust's beats. */
const body = [[58, 3], [97, 4], [155, 4], [235, 5]] as const; // prettier-ignore
/** What strikes the block: where on the circle of 4 pi, and how hard; the valves as they sit down, the piston as it is
 * pushed over to the cylinder's other side. */
const strikes = [
  [machines.small.intake.shuts, 1],
  [machines.small.exhaust.shuts, 0.9],
  [0.12, 1.3],
  [2 * PI + 0.1, 0.5],
  [machines.small.intake.opens, 0.35],
  [machines.small.exhaust.opens, 0.4],
].map(([at, hard]) => [(at! + 2 * cycle) % cycle, hard!] as const);

/** Of a way: how much comes through, and the share of the step towards it that a low-pass of this pitch takes. */
const smooth = (hertz: number, rate: number) => 1 - Math.exp((-2 * PI * hertz) / rate);

/** A tone of the block that a push sets ringing. */
function createTone(hertz: number, sharp: number, rate: number) {
  const turn = (2 * PI * hertz) / rate,
    lose = Math.sin(turn) / (2 * sharp),
    b = lose / (1 + lose),
    a1 = (-2 * Math.cos(turn)) / (1 + lose),
    a2 = (1 - lose) / (1 + lose);
  let one = 0,
    two = 0;
  return {
    pass(value: number) {
      const out = b * value + one;
      one = two - a1 * out;
      two = -b * value - a2 * out;
      return out;
    },
    clear() {
      one = two = 0;
    },
  };
}

/** Between four points of a table at a place of the cycle, so that no tone comes from the corners between them. */
const read = (table: Float32Array, at: number) => {
  const count = table.length,
    place = (((at / cycle) % 1) + 1) * count,
    low = Math.floor(place),
    t = place - low,
    p = table[(low - 1) % count]!,
    q = table[low % count]!,
    r = table[(low + 1) % count]!,
    s = table[(low + 2) % count]!;
  return q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)));
};

export function createPetrolVoice(rate: number) {
  const tones = block.map(([hertz, sharp]) => createTone(hertz, sharp, rate)),
    hums = body.map(([hertz, sharp]) => createTone(hertz, sharp, rate));
  let next: PetrolNoise | undefined,
    taken: PetrolNoise | undefined,
    angle = 0,
    speed = 0,
    /** The tables taken hold no flow yet, as before the first whole cycle. */
    blank = true,
    /** Samples since it stood still. */
    still = 0,
    /** How loud the engine is by its tables, and the gain that takes up part of it. */
    strength = 5,
    gain = 0,
    swing = 0,
    rang = 0,
    whine = 0,
    cranks = 0,
    /** Of the strike under way on the block. */
    struck = 0,
    whirr = 0,
    rush = 0,
    rushed = 0,
    /** m³/s at both ends a sample ago, what a new cycle begins off the last one's end, and the sounds that they make, Pa. */
    wasOut = 0,
    wasIn = 0,
    offOut = 0,
    offIn = 0,
    loud = 0,
    sucks = 0,
    seed = 1;
  const even = () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    noise = () => 2 * even() - 1,
    /** Brings noise through a low-pass of this share back to a mean square of 1. */
    evens = (share: number) => Math.sqrt((3 * (2 - share)) / share),
    /** Noise twice through its low-pass, so that it stays deep where an open end favours what is high. */
    deep = () => {
      let once = 0,
        twice = 0;
      return (share: number) => {
        once += share * (noise() - once);
        twice += share * (once - twice);
        return 1.4 * twice;
      };
    },
    gust = deep(),
    gustIn = deep(),
    roars = deep();
  function take(noised: PetrolNoise) {
    if (taken && !blank) {
      // A cycle's last flow is where the next one begins; the same one played again starts elsewhere.
      offOut += read(taken.tail, takes - 0.02) - read(noised.tail, takes + 0.01);
      offIn += read(taken.mouth, takes - 0.02) - read(noised.mouth, takes + 0.01);
    }
    taken = noised;
    const flow = noised.tail.reduce((most, one) => max(most, abs(one)), 0);
    blank = flow === 0;
    strength = max(5, air * flow * noised.rpm);
  }

  function rest() {
    [...tones, ...hums].forEach((tone) => tone.clear());
    swing =
      struck =
      whirr =
      rush =
      rushed =
      wasOut =
      wasIn =
      offOut =
      offIn =
      loud =
      sucks =
      gain =
      cranks =
        0;
    taken = undefined;
    blank = true;
  }

  return {
    set(noised: PetrolNoise) {
      next = noised;
    },
    /** Fills both sides. `pace`: seconds of the engine in a second of sound. */
    render(left: Float32Array, right: Float32Array, pace = 1) {
      if (!next || (next.rpm <= 0 && (speed === 0 || still > 0.5 * rate))) {
        speed = 0;
        rest();
        left.fill(0);
        right.fill(0);
        return;
      }
      const now = next,
        eases = 1 / (0.015 * rate),
        ease = 1 / (0.04 * rate),
        follows = 1 / (0.2 * rate),
        joins = Math.exp(-1 / (2e-3 * rate)),
        gusty = smooth(120, rate),
        gusts = rough.gusts * evens(gusty),
        rushing = smooth(3500, rate),
        rushes = rough.jet * evens(rushing),
        rumbles = smooth(350, rate),
        roaring = smooth(110, rate),
        roarings = rough.roar * evens(roaring),
        rings = Math.exp(-1 / (3e-4 * rate)),
        boxed = smooth(1500, rate),
        openEnd = smooth(4000, rate);
      for (let i = 0; i < left.length; i++) {
        speed += (now.rpm * pace - speed) * ease;
        const turning = speed >= 20;
        still = turning ? 0 : still + 1;
        // A standing engine takes the newest at once, as does one that has none yet; a turning one where its cycle ends.
        if (!taken || ((blank || !turning) && taken !== now)) {
          const first = blank;
          take(now);
          // It starts as loud as it is: without flow there was nothing yet to set the gain by.
          gain = first ? (strength / 100) ** -takenUp : gain;
        }
        const step = turning ? (speed * PI) / 30 / rate : 0,
          before = angle,
          beyond = angle + step,
          passes = (mark: number) => before < mark && beyond >= mark;
        angle = beyond % cycle;
        if (passes(takes)) {
          take(now);
        }
        for (const [at, hard] of strikes) {
          if (passes(at)) {
            // Twice as fast, what strikes comes down twice as hard.
            struck += rough.clatter * hard * (speed / 3000) * (0.6 + 0.8 * even());
          }
        }
        const { pressure, knock } = taken!;
        if (knock.swing > 0 && passes(knock.angle)) {
          swing = min(1.5, knock.swing / 30e5);
          rang = 0;
        }
        gain += ((strength / 100) ** -takenUp - gain) * follows;

        // Pa at 1 m from an open end: the air's density by 4 pi, times how fast the flow there changes. That holds for
        // tones longer than the mouth is wide; above, it rises no further.
        const shut = turning ? min(1, speed / 100) : 0;
        offOut *= joins;
        offIn *= joins;
        const streams = shut * (read(taken!.tail, angle) + offOut),
          out = streams * (1 + gusts * gust(gusty) + roarings * roars(roaring)),
          draws = shut * (read(taken!.mouth, angle) + offIn) * (1 + gusts * gustIn(gusty));
        loud += openEnd * ((air * rate * (out - wasOut)) / (4 * PI) - loud);
        sucks += boxed * ((air * rate * (draws - wasIn)) / (4 * PI) - sucks);
        wasOut = out;
        wasIn = draws;
        // What streams out tears at the still air round it: a rush of its own, which no silencer before it takes away.
        rush += rushing * (noise() - rush);
        rushed += rumbles * (rush - rushed);
        const fast = min(2, abs(streams) / end / 100),
          tears = rushes * (rush - rushed) * fast * fast * fast;

        let hum = 0;
        for (const tone of hums) {
          hum += tone.pass(loud);
        }

        // The block: how fast the pressure rises, taken within one table so that a new one makes no step.
        const rises = turning
          ? ((read(pressure, angle) - read(pressure, angle - step)) / max(step, 1e-6)) * ((speed * PI) / 30)
          : 0;
        // The chain runs over its wheels all the time; twice as fast, its links land with four times the force.
        whirr = (whirr + (speed / 60) * (21 / rate)) % 1;
        struck *= rings;
        const push =
          rises / 1e9 + noise() * (3 * struck + rough.chain * (speed / 3000) ** 2 * (0.3 + (1 - whirr) ** 3));
        let thump = 0;
        for (const tone of tones) {
          thump += tone.pass(push);
        }

        rang += 1 / rate;
        const pings = swing * Math.exp(-rang / 2.5e-3) * Math.sin(2 * PI * 6400 * rang);
        // It comes and goes within some hundredths of a second, so that it does not click.
        cranks += (Number(now.cranking) - cranks) * eases;
        whine = (whine + (speed / 60) * (23 / rate)) % 1;
        const starter = 0.02 * cranks * (Math.sin(2 * PI * whine) + 0.4 * Math.sin(6 * PI * whine));

        // Part of the range between idle and full load is taken up; what is left of a peak is bent over.
        const pipes = 0.17 * gain * (loud + tears + rough.body * hum),
          mouth = 0.065 * gain * sucks,
          block = 0.2 * gain * thump + 0.12 * pings + starter,
          fades = turning ? 1 : max(0, 1 - still / (0.4 * rate));
        left[i] = fades * 0.7 * Math.tanh((pipes + 0.3 * mouth + block) / 0.7);
        right[i] = fades * 0.7 * Math.tanh((0.4 * pipes + mouth + block) / 0.7);
      }
    },
  };
}

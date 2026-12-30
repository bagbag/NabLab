/**
 * What the engine on its bench sounds like, sample by sample, from what it has computed. Pressure waves run through the
 * exhaust (header, muffler's chamber, tailpipe) and the intake's duct, there and back, and what an open end radiates is
 * how fast the flow out of it changes. The block thumps as the cylinder's pressure rises and rings when it knocks; fuel
 * that left unburnt bangs where the model lights it (`model/petrol-run.ts`). No stroke is quite like the last, the gas
 * streams roughly and roars out of the tailpipe, and valves, piston and chain rattle on the block (`rough`). The exhaust
 * is on the left, the intake on the right; the workshop's echoes are the scene's `room` (`app/scene-ear.ts`). Set:
 * `rough`, the pipes' bores and losses, the bangs' shape, the block's own tones, how loud each part is, how much of the
 * range between idle and full load is taken out, how the model's flows are smoothed and its backflow halved, and the
 * starter's whine.
 */

import { petrol } from './petrol-engine';

/** Points of a cycle in the tables; the engine keeps every second one, and no others are read. */
export const petrolTable = 720;
/** Metres of the exhaust's three parts. */
export type PetrolPipe = Readonly<{ header: number; chamber: number; tail: number }>;
export const petrolPipe: PetrolPipe = { header: 0.6, chamber: 0.45, tail: 0.7 };

export type PetrolNoise = Readonly<{
  /** Turns a minute now; 0 is silence. */
  rpm: number;
  cranking: boolean;
  /** Over one cycle of `petrolTable` points, from 0 at the top where it fires: kg/s out, kg/s in, Pa in the cylinder. */
  exhaust: Float32Array;
  intake: Float32Array;
  pressure: Float32Array;
  /** Where on the circle of 4 pi it rings and how far the pressure swings, Pa; 0 for none. */
  knock: Readonly<{ angle: number; swing: number }>;
  /** K of the gas as it leaves the cylinder: sound in the pipes is faster when it is hotter. */
  exhaustHeat: number;
  /** Unburnt fuel that lights in the pipe: where on the circle of 4 pi, and kg of it; 0 for none. */
  bang: Readonly<{ angle: number; fuel: number }>;
  pipe: PetrolPipe;
  /** 0 a straight pipe, 1 a wide chamber with packing. */
  muffling: number;
}>;

const { PI, abs, max, min } = Math,
  cycle = 4 * PI,
  /** Where both valves are shut and nothing has lit yet: what is new is taken over here, so that no step is heard. */
  takes = (600 * PI) / 180,
  /** Of the gas in the pipes: ratio of its specific heats and J/(kg K). */
  gamma = 1.33,
  gas = 289,
  outside = 1.013e5,
  /** Cold air in the intake, m/s. */
  cold = 343,
  /** m²: header of 38 mm bore, tailpipe of 35 mm, intake duct of 45 mm. */
  header = PI * 0.019 ** 2,
  tail = PI * 0.0175 ** 2,
  duct = PI * 0.0225 ** 2,
  /** A muffler's chamber of 130 mm has this many times the header's area. */
  wider = 12,
  intakeLength = 0.3;

/** Of the range that the flows span from idle to full load, this share is taken out again (set). */
const takenUp = 0.45;

/**
 * What makes a real engine rough, set so that it measures like recordings of ten real engines, most with a single
 * cylinder: how alike one cycle is to the next, how far the sound falls between the beats, how much is high and how much
 * is noise. In the bass, theirs are alike to some 0.85, between 300 and 1000 Hz to some 0.55.
 */
const rough = {
  /** Of a stroke's exhaust and intake: how far its strength is off the mean, and radians that it comes early or late. */
  strength: 0.03,
  late: 0.004,
  /** Of the flow: its slow gusts, and the hiss at the valve's narrow gap, which grows with the flow's square. */
  gusts: 0.09,
  hiss: 0.012,
  /** The gas that streams on through silencer and tailpipe between the strokes, roaring as it goes. */
  roar: 0.15,
  /** The jet out of the tailpipe, by the cube of its speed in 100 m/s, Pa at 1 m. */
  jet: 0.028,
  /** How loud silencer, pipe and bench hum along. */
  body: 0.057,
  /** Valves, piston and chain on the block. */
  clatter: 0.13,
  chain: 0.15,
} as const;
/** The block's own tones, Hz, and how long each rings. */
const block = [[280, 3], [520, 3], [760, 4], [1180, 4], [1720, 4], [2450, 5], [3350, 5], [4700, 5], [6400, 5]] as const; // prettier-ignore
/** Silencer, pipe and bench, which hum along with the exhaust's beats. */
const body = [[58, 3], [97, 4], [155, 4], [235, 5]] as const; // prettier-ignore
/** What strikes the block: where on the circle of 4 pi, and how hard; the valves as they sit down, the piston as it is
 * pushed over to the cylinder's other side. */
const strikes = [
  [petrol.intake.shuts, 1],
  [petrol.exhaust.shuts, 0.9],
  [0.12, 1.3],
  [2 * PI + 0.1, 0.5],
  [petrol.intake.opens, 0.35],
  [petrol.exhaust.opens, 0.4],
].map(([at, hard]) => [(at! + 2 * cycle) % cycle, hard!] as const);

/** Of a way: how much comes through, and the share of the step towards it that a low-pass of this pitch takes. */
const smooth = (hertz: number, rate: number) => 1 - Math.exp((-2 * PI * hertz) / rate);

/** One way through a pipe: a delay of `long` samples (fractions read between two), which keeps `keeps` and dulls. */
function createWay() {
  const held = new Float32Array(4096);
  let at = 0,
    dull = 0;
  return {
    pass(value: number, long: number, keeps: number, ease: number) {
      held[at] = value;
      const place = at - min(4000, long) + 4096,
        low = Math.floor(place),
        a = held[low & 4095]!,
        b = held[(low + 1) & 4095]!;
      at = (at + 1) & 4095;
      dull += ease * (keeps * (a + (place - low) * (b - a)) - dull);
      return dull;
    },
    clear() {
      held.fill(0);
      dull = 0;
    },
  };
}

/**
 * A way towards the open end, on which a loud pulse steepens: the crest of a pressure wave runs faster than its foot, by
 * (gamma + 1) / 2 times the gas's own speed u, and u/c = p / (gamma p0). Where it would overtake, a front stays: nothing
 * arrives before what was sent ahead of it. A wide chamber lowers the pressure, so a muffled pipe stays soft.
 */
function createSteepeningWay() {
  const held = new Float32Array(8192);
  let now = 0,
    came = 0,
    was = 0,
    dull = 0;
  return {
    pass(value: number, long: number, keeps: number, ease: number) {
      const early = long * ((gamma + 1) / (2 * gamma)) * (value / outside),
        arrives = max(came, now + max(2, min(4000, long - early)));
      for (let k = Math.floor(came) + 1; k <= arrives; k++) {
        held[k & 8191] = was + ((value - was) * (k - came)) / (arrives - came);
      }
      came = arrives;
      was = value;
      // What has not arrived yet, as in the first moments, is still air.
      dull += ease * (keeps * held[now & 8191]! - dull);
      held[now & 8191] = 0;
      now++;
      return dull;
    },
    clear() {
      held.fill(0);
      came = now;
      was = dull = 0;
    },
  };
}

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

/** Spreads each point of a table round the cycle over its neighbours, some 2 degrees to each side. */
function soften(table: Float32Array) {
  const count = table.length;
  for (let pass = 0; pass < 3; pass++) {
    const first = table[0]!;
    let before = table[count - 1]!;
    for (let k = 0; k < count; k++) {
      const own = table[k]!;
      table[k] = 0.25 * before + 0.5 * own + 0.25 * (k < count - 1 ? table[k + 1]! : first);
      before = own;
    }
  }
}

export function createPetrolVoice(rate: number) {
  const exhaust = new Float32Array(petrolTable / 2),
    intake = new Float32Array(petrolTable / 2),
    pressure = new Float32Array(petrolTable / 2),
    // Header, chamber and tailpipe, there and back; the intake's duct.
    down = createSteepeningWay(),
    up = createWay(),
    on = createSteepeningWay(),
    back = createWay(),
    out = createSteepeningWay(),
    home = createWay(),
    inward = createWay(),
    outward = createWay(),
    ways = [down, up, on, back, out, home, inward, outward],
    tones = block.map(([hertz, sharp]) => createTone(hertz, sharp, rate)),
    hums = body.map(([hertz, sharp]) => createTone(hertz, sharp, rate));
  let next: PetrolNoise | undefined,
    taken: PetrolNoise | undefined,
    angle = 0,
    speed = 0,
    /** The tables taken hold no flow yet, as before the first whole cycle. */
    blank = true,
    /** Samples since it stood still. */
    still = 0,
    knockAt = 0,
    knockSwing = 0,
    bangs: PetrolNoise['bang'] = { angle: 0, fuel: 0 },
    muffling = 0,
    lengths: PetrolPipe = petrolPipe,
    heat = 0,
    heatAsked = 0,
    /** How loud the engine is by its tables, and the gain that takes up part of it. */
    strength = 5,
    gain = 0,
    /** Of the bang under way: Pa, and samples since it began. */
    bang = 0,
    banged = 0,
    swing = 0,
    rang = 0,
    whine = 0,
    cranks = 0,
    sucks = 0,
    /** Noise of the gas, each by its low-pass, and how this stroke is off the mean. */
    hiss = 0,
    rush = 0,
    rushed = 0,
    streams = 0,
    puff = 1,
    puffs = 1,
    late = 0,
    /** Of the strike under way on the block, and how each of its tones takes it. */
    struck = 0,
    whirr = 0,
    seed = 1,
    /** What enters each way now, and what the open ends' low-passes hold. */
    wasDown = 0,
    wasUp = 0,
    wasOn = 0,
    wasBack = 0,
    wasTail = 0,
    wasHome = 0,
    wasSuck = 0,
    endLow = 0,
    mouthLow = 0,
    /** What left each open end a sample ago. */
    wasOut = 0,
    loud = 0,
    wasIn = 0;
  const even = () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    noise = () => 2 * even() - 1,
    /** About 0, seldom beyond 2. */
    about = () => 1.4 * (even() + even() + even() - 1.5) * 1.4,
    /** Brings noise through a low-pass of this share back to a mean square of 1. */
    evens = (share: number) => Math.sqrt((3 * (2 - share)) / share),
    /** Noise twice through its low-pass, so that it stays deep where the pipe's end favours what is high. */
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
    taken = noised;
    let flow = 0;
    for (let k = 0; k < petrolTable / 2; k++) {
      exhaust[k] = noised.exhaust[2 * k]!;
      intake[k] = noised.intake[2 * k]!;
      pressure[k] = noised.pressure[2 * k]!;
    }
    // Where the model's flow turns round it jumps within one point; the gas in the port is too heavy for that.
    soften(exhaust);
    soften(intake);
    // The model sucks back from a pipe that keeps its pressure whatever is drawn from it; a real one gives way (set: half).
    for (let k = 0; k < petrolTable / 2; k++) {
      exhaust[k] = exhaust[k]! < 0 ? 0.5 * exhaust[k]! : exhaust[k]!;
    }
    for (let k = 0; k < petrolTable / 2; k++) {
      flow = max(flow, abs(exhaust[k]!), abs(intake[k]!));
    }
    knockAt = noised.knock.angle;
    knockSwing = noised.knock.swing;
    heatAsked = noised.exhaustHeat;
    bangs = noised.bang;
    muffling = max(0, min(1, noised.muffling));
    lengths = noised.pipe;
    blank = flow === 0;
    strength = max(5, flow * noised.rpm);
  }

  function rest() {
    ways.forEach((way) => way.clear());
    [...tones, ...hums].forEach((tone) => tone.clear());
    wasDown = wasUp = wasOn = wasBack = wasTail = wasHome = wasSuck = endLow = mouthLow = loud = 0;
    bang = swing = hiss = rush = rushed = struck = whirr = streams = sucks = wasOut = wasIn = gain = 0;
    cranks = 0;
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
        warms = 1 / (0.5 * rate),
        follows = 1 / (0.2 * rate),
        gusty = smooth(120, rate),
        gusts = rough.gusts * evens(gusty),
        hissing = smooth(2500, rate),
        hisses = rough.hiss * evens(hissing),
        rushing = smooth(3500, rate),
        rushes = rough.jet * evens(rushing),
        rumbles = smooth(350, rate),
        roaring = smooth(110, rate),
        roarings = rough.roar * evens(roaring),
        /** The silencer lets a stroke's gas go within some hundredths of a second. */
        lets = 1 / (0.05 * rate),
        rings = Math.exp(-1 / (3e-4 * rate)),
        boxed = smooth(1500, rate),
        openEnd = smooth(4000, rate),
        walls = smooth(7000, rate);
      for (let i = 0; i < left.length; i++) {
        speed += (now.rpm * pace - speed) * ease;
        const turning = speed >= 20;
        still = turning ? 0 : still + 1;
        // A standing engine takes the newest at once, as does one that has none yet; a turning one where the valves are shut.
        if (!taken || ((blank || !turning) && taken !== now)) {
          const first = blank;
          take(now);
          // It starts as warm as it is, and as loud: without flow there was nothing yet to set the gain by.
          heat = heatAsked;
          gain = first ? (strength / 100) ** -takenUp : gain;
        }
        const step = turning ? (speed * PI) / 30 / rate : 0,
          before = angle,
          beyond = angle + step,
          passes = (mark: number) => before < mark && beyond >= mark;
        angle = beyond % cycle;
        if (passes(takes)) {
          take(now);
          // No stroke is like the last: part of it goes on for some strokes, the rest is new.
          puffs += 0.5 * (1 - puffs) + 0.7 * rough.strength * about();
          puff = max(0.5, puffs + 0.7 * rough.strength * about());
          late = rough.late * about();
        }
        for (const [at, hard] of strikes) {
          if (passes(at)) {
            // Twice as fast, what strikes comes down twice as hard.
            struck += rough.clatter * hard * (speed / 3000) * (0.6 + 0.8 * even());
          }
        }
        if (knockSwing > 0 && passes(knockAt)) {
          swing = min(1.5, knockSwing / 30e5);
          rang = 0;
        }
        if (bangs.fuel > 0 && passes(bangs.angle)) {
          // A bang of some tenth of a bar (set), more where more fuel had collected.
          bang = min(1.2e4, 2e9 * bangs.fuel) * (0.6 + 0.8 * even());
          banged = 0;
          // Once: a cycle may sound twice before the next one is here.
          bangs = { angle: 0, fuel: 0 };
        }
        heat += (heatAsked - heat) * warms;
        gain += ((strength / 100) ** -takenUp - gain) * follows;

        // The pipes: samples each way, at the speed of sound of the gas as it cools along them.
        const c = Math.sqrt(gamma * gas * max(290, heat)),
          first = (lengths.header / c) * rate,
          second = (lengths.chamber / (c * Math.sqrt(0.85))) * rate,
          third = (lengths.tail / (c * Math.sqrt(0.75))) * rate,
          chamber = header * (1 + (wider - 1) * muffling),
          // What a change of area sends back.
          into = (header - chamber) / (header + chamber),
          from = (chamber - tail) / (chamber + tail),
          packed = smooth(7000 - 5800 * muffling, rate),
          keeps = 0.97 - 0.3 * muffling,
          shut = turning ? min(1, speed / 100) : 0,
          flow = puff * read(exhaust, angle - late) * shut,
          air = puff * read(intake, angle - late) * shut;
        hiss += hissing * (noise() - hiss);
        // Of 0.05 kg/s and more the gap at the valve hisses in full.
        const narrow = min(1, abs(flow) / 0.05);
        let pushed = (c * flow * (1 + gusts * gust(gusty) + hisses * narrow * hiss)) / header;
        if (bang > 100) {
          const t = banged++ / rate;
          pushed += bang * (1 - Math.exp(-t / 3e-4)) * Math.exp(-t / 1.5e-3) * (1 + 0.8 * noise());
          if (t > 0.012) {
            bang = 0;
          }
        }

        // Waves as they arrive at the far end of their ways, then what each joint passes on and sends back.
        const returned = up.pass(wasUp, first, 0.98, walls),
          atChamber = down.pass(pushed + wasDown, first, 0.98, walls),
          fromChamber = back.pass(wasBack, second, keeps, packed),
          atTail = on.pass(wasOn, second, keeps, packed),
          fromEnd = home.pass(wasHome, third, 0.97, walls),
          atEnd = out.pass(wasTail, third, 0.97, walls),
          // The open end sends low tones back upside down and lets high ones out.
          mirrored = (endLow += openEnd * (-0.95 * atEnd - endLow));
        // The valve sends back nearly all while shut.
        wasDown = (0.9 - 0.4 * min(1, abs(flow) / 0.02)) * returned;
        wasUp = into * atChamber + (1 - into) * fromChamber;
        streams += (abs(flow) - streams) * lets;
        wasOn =
          (1 + into) * atChamber - into * fromChamber + (roarings * roars(roaring) * c * streams) / header;
        wasBack = from * atTail + (1 - from) * fromEnd;
        wasTail = (1 + from) * atTail - from * fromEnd;
        wasHome = mirrored;

        // Pa at 1 m from a pipe's end: its area by 4 pi c, times how fast the pressure that leaves it changes. That holds
        // for tones longer than the pipe's mouth is wide; above, it rises no further.
        const leaves = atEnd - mirrored,
          changes = ((leaves - wasOut) * rate * tail) / (4 * PI * c);
        loud += openEnd * (changes - loud);
        wasOut = leaves;
        // What streams out tears at the still air round it: a rush of its own, which no silencer before it takes away.
        rush += rushing * (noise() - rush);
        rushed += rumbles * (rush - rushed);
        const fast = min(2, abs(leaves * c) / (gamma * outside) / 100),
          tears = rushes * (rush - rushed) * fast * fast * fast;

        let hum = 0;
        for (const tone of hums) {
          hum += tone.pass(loud);
        }

        // The intake: air drawn through the duct and the filter's box.
        const drawn = (-cold * air * (1 + gusts * gustIn(gusty) + 0.3 * hisses * hiss)) / duct,
          atMouth = inward.pass(drawn + 0.6 * wasSuck, (intakeLength / cold) * rate, 0.95, walls),
          mouthBack = (mouthLow += openEnd * (-0.9 * atMouth - mouthLow)),
          draws = atMouth - mouthBack;
        wasSuck = outward.pass(mouthBack, (intakeLength / cold) * rate, 0.95, walls);
        sucks += boxed * (((draws - wasIn) * rate * duct) / (4 * PI * cold) - sucks);
        wasIn = draws;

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
        const knock = swing * Math.exp(-rang / 2.5e-3) * Math.sin(2 * PI * 6400 * rang);
        // It comes and goes within some hundredths of a second, so that it does not click.
        cranks += (Number(now.cranking) - cranks) * eases;
        whine = (whine + (speed / 60) * (23 / rate)) % 1;
        const starter = 0.02 * cranks * (Math.sin(2 * PI * whine) + 0.4 * Math.sin(6 * PI * whine));

        // Part of the range between idle and full load is taken up; what is left of a peak is bent over.
        const pipes = 0.17 * gain * (loud + tears + rough.body * hum),
          mouth = 0.065 * gain * sucks,
          block = 0.2 * gain * thump + 0.12 * knock + starter,
          fades = turning ? 1 : max(0, 1 - still / (0.4 * rate));
        left[i] = fades * 0.7 * Math.tanh((pipes + 0.3 * mouth + block) / 0.7);
        right[i] = fades * 0.7 * Math.tanh((0.4 * pipes + mouth + block) / 0.7);
      }
    },
  };
}

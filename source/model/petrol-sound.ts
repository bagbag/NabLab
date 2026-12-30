/**
 * What the engine on its bench sounds like, sample by sample, from what it has computed. Pressure waves run through the
 * exhaust (header, muffler's chamber, tailpipe) and the intake's duct, there and back, and what an open end radiates is
 * how fast the flow out of it changes. The block thumps as the cylinder's pressure rises and rings when it knocks; fuel
 * that left unburnt may bang in a hot pipe. The exhaust is on the left, the intake on the right; the workshop's echoes
 * are the scene's `room` (`app/scene-ear.ts`). Set: the pipes' bores and losses, how much cycles differ, the pops, the
 * block's own tones, how loud each part is, how much of the range between idle and full load is taken out, how the
 * model's flows are smoothed and its backflow halved, and the starter's whine.
 */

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
  /** Fuel by what the air can burn; below 1 is lean. */
  mixture: number;
  /** kg of fuel that a cycle sends into the exhaust unburnt. */
  unburnt: number;
  pipe: PetrolPipe;
  /** 0 a straight pipe, 1 a wide chamber with packing. */
  muffling: number;
}>;

const { PI, abs, max, min } = Math,
  cycle = 4 * PI,
  /** Where both valves are shut and nothing has lit yet: what is new is taken over here, so that no step is heard. */
  takes = (600 * PI) / 180,
  /** Where the exhaust valve opens. */
  opens = (130 * PI) / 180,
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

/** Spreads each point of a table round the cycle over its neighbours, some 4 degrees to each side. */
function soften(table: Float32Array) {
  const count = table.length;
  for (let pass = 0; pass < 8; pass++) {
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
    tones = [createTone(280, 3, rate), createTone(750, 4, rate), createTone(1700, 5, rate)];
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
    unburnt = 0,
    muffling = 0,
    lengths: PetrolPipe = petrolPipe,
    heat = 0,
    heatAsked = 0,
    /** How loud the engine is by its tables, and the gain that takes up part of it. */
    strength = 5,
    gain = 0,
    mixture = 1,
    /** Of the cycle under way: how strong its burning is beside the mean, and how late. */
    strong = 1,
    late = 0,
    /** Fuel that has collected in the pipe, what it takes to light, and the bang under way. */
    pooled = 0,
    needs = 5e-6,
    bang = 0,
    banged = 0,
    waits = -1,
    swing = 0,
    rang = 0,
    whine = 0,
    cranks = 0,
    hiss = 0,
    sucks = 0,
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
    noise = () => 2 * even() - 1;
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
    mixture = noised.mixture;
    unburnt = noised.unburnt;
    muffling = max(0, min(1, noised.muffling));
    lengths = noised.pipe;
    blank = flow === 0;
    strength = max(5, flow * noised.rpm);
    // No two cycles burn alike: most at idle and lean (set: 2 % of the pulse, 10 % at idle, 25 % more for each tenth lean).
    const uneven = 0.02 + 0.08 * max(0, min(1, (1800 - noised.rpm) / 900)) + 2.5 * max(0, 1 - mixture);
    strong = max(0.3, 1 + min(0.5, uneven) * (noise() + noise()));
    late = 0.6 * min(0.5, uneven) * noise();
  }

  function rest() {
    ways.forEach((way) => way.clear());
    tones.forEach((tone) => tone.clear());
    wasDown = wasUp = wasOn = wasBack = wasTail = wasHome = wasSuck = endLow = mouthLow = loud = 0;
    pooled = bang = swing = hiss = sucks = wasOut = wasIn = gain = 0;
    waits = -1;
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
        hissing = smooth(1500, rate),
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
        }
        if (knockSwing > 0 && passes(knockAt)) {
          swing = min(1.5, (knockSwing / 30e5) * strong);
          rang = 0;
        }
        if (passes(opens)) {
          // A quarter of what lay in the pipe is blown out; enough of it lights in a hot one, at some time in the stroke.
          pooled = 0.75 * pooled + unburnt;
          if (pooled > needs && heatAsked > 750) {
            waits = Math.floor(even() * ((2 * PI) / step));
          }
        }
        if (waits >= 0 && waits-- === 0) {
          // A bang of some tenth of a bar (set), more where more fuel had collected.
          bang = min(1.2e4, 2e9 * pooled) * (0.6 + 0.8 * even());
          banged = 0;
          pooled = 0;
          needs = 3e-6 + 8e-6 * even();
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
          at = angle - late,
          flow = read(exhaust, at) * strong * shut,
          air = read(intake, angle) * shut;
        hiss += hissing * (noise() - hiss);
        let pushed = (c * (flow + 0.05 * abs(flow) * hiss)) / header;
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
        wasOn = (1 + into) * atChamber - into * fromChamber;
        wasBack = from * atTail + (1 - from) * fromEnd;
        wasTail = (1 + from) * atTail - from * fromEnd;
        wasHome = mirrored;

        // Pa at 1 m from a pipe's end: its area by 4 pi c, times how fast the pressure that leaves it changes. That holds
        // for tones longer than the pipe's mouth is wide; above, it rises no further.
        const leaves = atEnd - mirrored,
          changes = ((leaves - wasOut) * rate * tail) / (4 * PI * c);
        loud += openEnd * (changes - loud);
        wasOut = leaves;

        // The intake: air drawn through the duct and the filter's box.
        const drawn = (-cold * (air + 0.05 * abs(air) * hiss)) / duct,
          atMouth = inward.pass(drawn + 0.6 * wasSuck, (intakeLength / cold) * rate, 0.95, walls),
          mouthBack = (mouthLow += openEnd * (-0.9 * atMouth - mouthLow)),
          draws = atMouth - mouthBack;
        wasSuck = outward.pass(mouthBack, (intakeLength / cold) * rate, 0.95, walls);
        sucks += boxed * (((draws - wasIn) * rate * duct) / (4 * PI * cold) - sucks);
        wasIn = draws;

        // The block: how fast the pressure rises, taken within one table so that a new one makes no step.
        const rises = turning
          ? ((read(pressure, at) - read(pressure, at - step)) / max(step, 1e-6)) *
            ((speed * PI) / 30) *
            strong
          : 0;
        let thump = 0;
        for (const tone of tones) {
          thump += tone.pass(rises / 1e9);
        }

        rang += 1 / rate;
        const knock = swing * Math.exp(-rang / 2.5e-3) * Math.sin(2 * PI * 6400 * rang);
        // It comes and goes within some hundredths of a second, so that it does not click.
        cranks += (Number(now.cranking) - cranks) * eases;
        whine = (whine + (speed / 60) * (23 / rate)) % 1;
        const starter = 0.02 * cranks * (Math.sin(2 * PI * whine) + 0.4 * Math.sin(6 * PI * whine));

        // Part of the range between idle and full load is taken up; what is left of a peak is bent over.
        const pipes = 0.17 * gain * loud,
          mouth = 0.065 * gain * sucks,
          block = 0.2 * gain * thump + 0.12 * knock + starter,
          fades = turning ? 1 : max(0, 1 - still / (0.4 * rate));
        left[i] = fades * 0.7 * Math.tanh((pipes + 0.3 * mouth + block) / 0.7);
        right[i] = fades * 0.7 * Math.tanh((0.4 * pipes + mouth + block) / 0.7);
      }
    },
  };
}

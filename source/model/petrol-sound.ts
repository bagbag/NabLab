/**
 * What a petrol or diesel engine sounds like. The gas in its pipes is worked out with the engine (`model/gas-line.ts`);
 * what swings at the tailpipe's end and at the intake's mouth is what one hears of it. Added here is what that leaves out
 * (`rough`): the hiss of gas that tears at gas, in the valves' gaps and behind the tailpipe, and the block, which rings
 * with the fire and with what strikes it. Neither is the same twice. It can run slower than true time, as the picture
 * does; then all of it does.
 */
import { createBoostSound, type BoostHeard } from './boost-sound';
import { earRate, type EngineHeard } from './engine-ear';
import { hotBulb, machines, wankel, type MachineName } from './engine-machine';
import { roundArea } from './exhaust-line';
import { createEars, type EnginePlaces } from './petrol-ears';

export type PetrolNoise = Readonly<{
  machine: MachineName;
  /** The two-stroke with the hot bulb stands on the bench: ports for valves, and it fires at every turn. */
  bulb?: boolean;
  /** The Wankel stands there: it fires at every turn of its shaft, and has no valves or timing drive. */
  rotary?: boolean;
  /** Turns a minute now; 0 is silence. */
  rpm: number;
  cranking: boolean;
  /** Where its parts are heard from; without it all of them from straight ahead. */
  places?: EnginePlaces;
  /** What the engine gave its sound since it was last asked, in order. */
  heard: readonly EngineHeard[];
}>;

const { PI, abs, max, min } = Math,
  /** kg/m³ of the air outside. */
  air = 1.2;

/** Of the range that the beats span from idle to full load, this share is taken out again (set). */
const takenUp = 0.6;
/** Hz below which the ear takes ever less for loud, much as dB(A) do. */
const deafTo = 740;
/** How loud each part is beside the others, of its Pa at 1 m (set). */
const share = { pipes: 0.13, intake: 0.048, block: 0.45, boost: 0.313 } as const;

/** Set: how loud each is beside what the gas line gives. */
const rough = {
  /** The roar of what streams through silencer and tailpipe, as a share of it at 100 m/s. */
  roar: 0.09,
  /** The jet out of the tailpipe, by the cube of its speed in 100 m/s, Pa at 1 m. */
  jet: 0.0314,
  /** Pa at 1 m for each N of the jets through the valves. */
  leaves: 0.02,
  draws: 0.012,
  /** The same of the lift-off valve's jet, which nothing muffles. */
  vents: 0.6,
  /** Of the fire's blow on the block: how much each differs from the last, and how much of it is crackle, as the charge
   * lights here and there. */
  differs: 0.3,
  crackles: 0.3,
  /** Of the two-stroke, beside its piston: its pump's plunger on the cam, and its air flaps on their seats. */
  pump: 6,
  flaps: 6,
  /** Valves and piston on the block, and each tooth of the wheels or the chain that drive the camshaft. */
  clatter: 0.22,
  teeth: 0.08,
  /** Of the gas that rings in the cylinder as it knocks: how hard 30 bar of it shake the block, how much each of its
   * tones differs from knock to knock, and how long they ring. */
  pings: 11,
  uneven: 0.6,
  sharp: 20,
  /** What of a blow gets out at once, beside the tones that it leaves ringing. */
  skin: 0.3,
} as const;
/** The small block's own tones, Hz, and how long each rings; a larger one's are as much lower. */
const block = [[280, 3], [520, 3], [760, 4], [1180, 4], [1720, 3], [2450, 4], [3350, 5]] as const; // prettier-ignore

/** The tones of gas that swings across a round cylinder, by the first zeros of the Bessel functions' slopes (Draper 1935),
 * and how strong each is beside the lowest (set). */
const across = [[1.841, 1], [3.054, 0.5], [3.832, 0.35]] as const; // prettier-ignore
/** m/s of sound in the burnt gas as it knocks. */
const sound = 950;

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

/** Samples kept of what the engine gave, a power of two: over two seconds, more than the slowest cycle takes. */
const kept = 2 ** 16,
  /** Samples over which its loudness is looked at in one. */
  look = 256;

/** Between four of its samples, so that no tone comes from the corners between them. */
const read = (of: Float32Array, at: number) => {
  const low = Math.floor(at),
    t = at - low,
    p = of[(low - 1) & (kept - 1)]!,
    q = of[low & (kept - 1)]!,
    r = of[(low + 1) & (kept - 1)]!,
    s = of[(low + 2) & (kept - 1)]!;
  return q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)));
};

/** What of an engine's size and build one hears. */
function createBody(name: MachineName, rate: number, bulb = false, rotary = false) {
  const { gear } = machines[name],
    { bore, crank } = bulb ? hotBulb : machines[name],
    // The Wankel has the small engine's size to the ear, and pipes and speeds of its own.
    { speeds } = bulb ? hotBulb : rotary ? wankel : machines[name],
    /** Radians of the crank that a cycle takes. */
    cycle = bulb || rotary ? 2 * PI : 4 * PI,
    larger = bore / machines.small.bore;
  return {
    name,
    bulb,
    rotary,
    cycle,
    larger,
    full: speeds.full,
    /** kg/s that it draws at its full speed with boost. */
    draws: (((1.6 * 1.2 * PI * bore ** 2) / 4) * 2 * crank.radius * speeds.full) / (rotary ? 60 : 120),
    /** Set: a larger one is heard louder, though it turns slowly. The two-stroke and the Wankel, which fire twice as often,
     * are brought down to the four-strokes' level. */
    loud: bulb ? 0.55 * larger : rotary ? 0.6 : larger,
    tones: block.map(([hertz, sharp]) => createTone(hertz / larger, sharp, rate)),
    /** What rings in the gas: each tone, and what makes a blow of 1 swing it by its share. */
    gas: across.map(([zero, share]) => {
      const hertz = (zero * sound) / (PI * bore);
      return {
        tone: createTone(hertz, rough.sharp, rate),
        blow: (share * rough.sharp) / Math.sin((2 * PI * hertz) / rate),
      };
    }),
    /** Teeth that land in a turn: a chain's, or a slow engine's wheels. */
    teeth: bulb || rotary ? 0 : gear === 'pushrods' ? 36 : 21,
    /** What strikes the block at the same angle each time: where on the circle of 4 pi, how hard, and what throws it there:
     * the cams, or the gas that pushes the piston over to the cylinder's other side. Valves strike as their run says. */
    // The two-stroke's ports open and shut without a sound of their own. Its piston strikes, its pump as it injects, and its
    // air flaps as they open behind the shut transfer port and shut at the top, when the crankcase has filled.
    // In the Wankel only the gas strikes: at each fire it throws the rotor across the play of its bearing.
    strikes: (rotary
      ? [[0.12, 1.3, 'gas']]
      : bulb
        ? [
            [0.12, 1.3, 'gas'],
            [PI + 0.1, 0.5, 'gas'],
            [-hotBulb.nozzle.before, rough.pump, 'cam'],
            [PI + hotBulb.ports.transfer.before, rough.flaps, 'cam'],
            [0, rough.flaps, 'cam'],
          ]
        : [
            [0.12, 1.3, 'gas'],
            [2 * PI + 0.1, 0.5, 'gas'],
            [PI + 0.1, 0.4, 'gas'],
            [3 * PI + 0.1, 0.4, 'gas'],
          ]
    ).map(([at, hard, by]) => [(+at! + 2 * cycle) % cycle, +hard!, by] as const),
  };
}

/** What of the open end one hears, as wide as it is and as far from the valve. */
const mouthOf = ({ wide, way }: EngineHeard['outlet']) => ({
  /** m² of it, and the pitch above which it sends all alike. */
  end: roundArea(wide),
  beams: 140 / wide,
  /** Hz of its roar: the wider the pipe, the slower the gas tumbles in it (set: 110 for the small engine's). */
  roars: 3.85 / wide,
  /** Samples that a hiss takes there from the valve, at some 550 m/s. */
  way: (way / 550) * earRate,
});

export function createPetrolVoice(rate: number) {
  const tail = new Float32Array(kept),
    mouth = new Float32Array(kept),
    drawing = new Float32Array(kept),
    leaving = new Float32Array(kept),
    gates = new Float32Array(kept),
    vents = new Float32Array(kept),
    venting = new Float32Array(kept),
    pressure = new Float32Array(kept),
    rings = new Float32Array(kept),
    blows = new Float32Array(kept),
    angles = new Float32Array(kept),
    shafts = new Float32Array(kept),
    flows = new Float32Array(kept),
    rises = new Float32Array(kept),
    boosting = createBoostSound(rate),
    ears = createEars(rate),
    /** The next sample of each of `engineParts`. */
    parts = new Float64Array(4),
    /** Of the Pa at 1 m from the tailpipe the mean square within each `look` samples: what the ear takes for loudness. By
     * the sharpest peak an open exhaust was turned down so far that it came out no louder than a silenced one. */
    powers = new Float32Array(kept / look);
  let of = createBody('small', rate),
    /** Of a turbo's own openings (`outlet` of `model/engine-ear.ts`), and m² of its wastegate's pipe. */
    turbo = { mouthed: 1, wheels: 1, gate: 1 },
    outlet = mouthOf({ wide: machines.small.pipes.exhaust.end, way: 1.75 }),
    /** What boosts the engine that is heard, or did last, whether it still does, and how far its sound has come in. */
    boost: BoostHeard['kind'] | undefined,
    boosted = false,
    boosts = 0,
    /** Pa at 1 m of boost, its last sample. */
    pumps = 0,
    now: PetrolNoise = { machine: of.name, rpm: 0, cranking: false, heard: [] },
    /** Samples that have come, and the place that is heard now; none while it waits for some to lie ready. */
    come = 0,
    at: number | undefined,
    /** Nothing before this belongs to what is heard now. */
    first = 0,
    /** Samples that lie ready, smoothed. */
    lead = 0,
    /** Samples of sound since it stood still. */
    still = Infinity,
    /** Where the last cycle began that has come whole, and how many samples it took. */
    began = 0,
    lasts = 0,
    speed = 0,
    gain = 0,
    /** Of what one hears beside the exhaust the mean square over the last cycle or so, before the gain. */
    beside = 0,
    /** What the ear hardly takes of exhaust and of the rest: their slow part. */
    dull = 0,
    dullBeside = 0,
    angle = 0,
    /** Pa by which the gas swung a sample ago. */
    swung = 0,
    whine = 0,
    cranks = 0,
    /** Of the strike under way on the block. */
    struck = 0,
    teeth = 0,
    /** Of the noise that streams along: once and twice through its low-pass. */
    deep = 0,
    deeper = 0,
    /** Pa/s of the cylinder's pressure without its blows, and how hard this cycle's is. */
    calm = 0,
    blow = 1,
    spark = 0,
    rush = 0,
    rushed = 0,
    /** m³/s at both ends a sample ago, how far it was off where the sound had to go on elsewhere, and the sounds, Pa. */
    wasOut = 0,
    wasIn = 0,
    offOut = 0,
    offIn = 0,
    offGate = 0,
    offVent = 0,
    loud = 0,
    sucks = 0,
    seed = 1;
  const even = () => (seed = (seed * 48271) % 2147483647) / 2147483647,
    noise = () => 2 * even() - 1,
    /** Brings noise through a low-pass of this share back to a mean square of 1. */
    deafened = smooth(deafTo, earRate),
    evens = (share: number) => Math.sqrt((3 * (2 - share)) / share);

  /** Goes on elsewhere in what came, from what is heard now. */
  function moves(to: number) {
    offOut += read(tail, at ?? to) - read(tail, to);
    offIn += read(mouth, at ?? to) - read(mouth, to);
    offGate += read(gates, at ?? to) - read(gates, to);
    offVent += read(vents, at ?? to) - read(vents, to);
    at = to;
  }
  function takes(one: EngineHeard) {
    if (one.from !== come) {
      // Another engine, or some of it was missed: it begins anew here.
      come = first = one.from;
      at = undefined;
      began = lasts = 0;
    }
    boost = one.boost?.kind ?? boost;
    boosted = one.boost !== undefined;
    outlet = mouthOf(one.outlet);
    const { mouthed = 1, wheels = 1, gate } = one.outlet.turbo ?? {};
    turbo = { mouthed, wheels, gate: gate ? roundArea(gate) : 1 };
    one.tail.forEach((value, i) => {
      const place = come & (kept - 1),
        top = Math.floor(place / look);
      tail[place] = value;
      mouth[place] = one.mouth[i]!;
      drawing[place] = one.drawing[i]!;
      leaving[place] = one.leaving[i]!;
      gates[place] = one.gate[i]!;
      vents[place] = one.vent[i]!;
      venting[place] = one.venting[i]!;
      pressure[place] = one.pressure[i]!;
      rings[place] = one.rings[i]!;
      blows[place] = one.blows[i]!;
      angles[place] = one.angle[i]!;
      // Without boost the last values stay, so that its sound can fade out.
      const last = (place + kept - 1) % kept;
      shafts[place] = one.boost?.shaft[i] ?? shafts[last]!;
      flows[place] = one.boost?.flow[i] ?? flows[last]!;
      rises[place] = one.boost?.rise[i] ?? rises[last]!;
      // How fast the flow changes, and the roar's own mean change.
      const before = (come - 1) & (kept - 1),
        change = earRate * (value - tail[before]! + (gates[place]! - gates[before]!)),
        roar = 2 * PI * outlet.roars * rough.roar * min(2, abs(value) / outlet.end / 100) * abs(value),
        sharp = change - dull,
        power = ((air / (4 * PI)) ** 2 * (sharp * sharp + roar * roar)) / look;
      dull += deafened * sharp;
      powers[top] = place % look ? powers[top]! + power : power;
      if (one.angle[i]! < angles[(come - 1) & (kept - 1)]!) {
        lasts = began && come - began;
        began = come;
      }
      come++;
    });
  }
  /** How hard the cams throw: a valve or a tooth of twice the size is twice as fast at as many turns and sounds from twice
   * the width. */
  const cams = () => (of.larger ** 2 * speed) / 3000;
  /** The gain that takes up part of the range of all that one hears. Of the exhaust by whole cycles up to the last that has
   * come, as many as lie ready: so it is right as a beat of another strength comes, and not only after some. By the exhaust
   * alone, a louder one turned block, intake and boost down and came out no louder itself. */
  function gainNow() {
    const cycle = lasts || lead,
      last = Math.floor((come - 1) / look),
      begins = max(0, Math.floor((come - 1 - cycle * Math.ceil(lead / cycle)) / look));
    let power = 0;
    for (let k = begins; k < last; k++) {
      power += powers[k & (powers.length - 1)]!;
    }
    const mean = Math.sqrt(power / max(1, last - begins) + beside / share.pipes ** 2);
    return 0.37 * of.loud * max(0.03, mean) ** -takenUp;
  }

  return {
    set(noised: PetrolNoise) {
      now = noised;
      if (noised.places) {
        ears.place(noised.places);
      }
      if (noised.machine !== of.name || !!noised.bulb !== of.bulb || !!noised.rotary !== of.rotary) {
        of = createBody(noised.machine, rate, noised.bulb, noised.rotary);
      }
      noised.heard.forEach(takes);
    },
    /** Fills both sides. `pace`: seconds of the engine in a second of sound. */
    render(left: Float32Array, right: Float32Array, pace = 1) {
      // So much lies ready while it plays that neither the engine's stretches, which come 30 times a second of its own, nor
      // a late picture tear the sound.
      const ahead = earRate * (0.035 + 0.045 * pace);
      if (at === undefined && now.rpm > 0 && come - first >= ahead) {
        moves(Math.floor(come - ahead));
        lead = ahead;
        gain = still > rate ? 0 : gain;
        still = 0;
      }
      if (at === undefined && still > 0.5 * rate) {
        of.tones.forEach((tone) => tone.clear());
        of.gas.forEach(({ tone }) => tone.clear());
        speed =
          struck =
          swung =
          offOut =
          offIn =
          offGate =
          offVent =
          wasOut =
          wasIn =
          loud =
          sucks =
          rush =
          rushed =
          calm =
          pumps =
          cranks =
            0;
        left.fill(0);
        right.fill(0);
        return;
      }
      if (at !== undefined) {
        lead += (come - at - lead) * min(1, left.length / rate);
        if (lasts && come - at > ahead + max(lasts, 0.15 * earRate)) {
          // After a halt of the page more has come than is of use: on by one cycle.
          moves(at + lasts);
        }
      }
      const steps = ((pace * earRate) / rate) * (1 + max(-0.02, min(0.02, 0.02 * (lead / ahead - 1)))),
        ease = 1 / (0.015 * rate),
        joins = Math.exp(-1 / (2e-3 * rate)),
        dies = Math.exp(-1 / (0.02 * rate)),
        roaring = smooth(outlet.roars, rate),
        roars = 1.4 * rough.roar * evens(roaring),
        rushing = smooth(5000, rate),
        crackling = smooth(1200, rate),
        crackles = rough.crackles * evens(crackling),
        calms = smooth(200 / of.larger, rate),
        rushes = evens(rushing),
        rumbles = smooth(350, rate),
        // Set: 3 ms for a strike in the small engine; much shorter, and each is a lone click of chance strength.
        rattles = Math.exp(-1 / (3e-3 * of.larger * rate)),
        boxed = smooth(1500, rate),
        openEnd = smooth(outlet.beams, rate),
        towards = at === undefined ? gain : gainNow(),
        follows = gain ? 1 / (0.03 * rate) : 1,
        dulls = smooth(deafTo, rate),
        lately = (pace * earRate) / (rate * max(lasts, 0.15 * earRate));
      for (let i = 0; i < left.length; i++) {
        let climbs = 0,
          hisses = 0,
          sips = 0,
          turning = 0,
          knock = 0,
          jets = 0,
          streams = offOut,
          draws = offIn,
          gate = offGate,
          vent = offVent;
        if (at !== undefined && at + 3 > come) {
          if (now.rpm > 0 && lasts && at - lasts > first) {
            // The page is late: the last cycle once more.
            moves(at - lasts);
          } else {
            // It stands: what still streams dies out.
            offOut += read(tail, at);
            offIn += read(mouth, at);
            offGate += read(gates, at);
            offVent += read(vents, at);
            streams = offOut;
            draws = offIn;
            gate = offGate;
            vent = offVent;
            at = undefined;
            first = come;
            still = 0;
          }
        }
        if (at === undefined) {
          still++;
          offOut *= dies;
          offIn *= dies;
          offGate *= dies;
          offVent *= dies;
          // It stops with the rest: what was last heard of boost dies out, too.
          pumps *= dies;
        } else {
          streams = offOut + read(tail, at);
          draws = offIn + read(mouth, at);
          gate = offGate + read(gates, at);
          vent = offVent + read(vents, at);
          offOut *= joins;
          offIn *= joins;
          offGate *= joins;
          offVent *= joins;
          const low = Math.floor(at),
            t = at - low,
            [zero, one, two, three] = [-1, 0, 1, 2].map((k) => (low + k) & (kept - 1)) as [number, number, number, number]; // prettier-ignore
          // Pa/s, straight between the samples.
          hisses = read(leaving, max(first, at - outlet.way));
          sips = read(drawing, at);
          jets = read(venting, at);
          climbs = 0.5 * earRate * pace * ((1 - t) * (pressure[two]! - pressure[zero]!) + t * (pressure[three]! - pressure[one]!)); // prettier-ignore
          // Each pocket of the gas that goes off by itself is a blow; in between it dies away.
          knock = max(0, rings[one]! - swung) / 30e5;
          swung = rings[one]!;
          if (boost) {
            pumps =
              boosting.next(
                boost,
                read(shafts, at),
                read(flows, at),
                read(rises, at),
                of.draws,
                pace,
                turbo.wheels,
              ) * turbo.mouthed;
          }
          const { cycle } = of,
            step = (angles[two]! - angles[one]! + cycle) % cycle,
            /** A two-stroke that its gas throws back goes on from the mirrored angle: it passes nothing on the way. */
            leaps = step > 0.3,
            before = leaps ? angles[two]! : angle;
          angle = leaps ? before : (angles[one]! + t * step) % cycle;
          turning = leaps ? speed : (step * earRate * pace * 30) / PI;
          // Drawn anew at the top between exhaust and intake, where the pressure stands still.
          if (before < cycle / 2 && angle >= cycle / 2) {
            blow = 1 + rough.differs * noise() * 1.7;
          }
          for (const [mark, hard, by] of of.strikes) {
            if ((angle - mark + cycle) % cycle < (angle - before + cycle) % cycle) {
              const thrown = by === 'cam' ? cams() : of.larger * Math.sqrt(max(0, pressure[one]!) / 30e5);
              struck += rough.clatter * thrown * hard * (0.8 + 0.4 * even());
            }
          }
          for (let k = low + 1; k <= at + steps; k++) {
            const hit = blows[k & (kept - 1)]!;
            struck += hit && rough.clatter * hit * (0.8 + 0.4 * even());
          }
          at += steps;
        }
        speed += (turning - speed) * ease;
        gain += (towards - gain) * follows;

        // What streams out tears at the still air round it and roars in the silencer: the more, the faster it is.
        deep += roaring * (noise() - deep);
        deeper += roaring * (deep - deeper);
        spark += crackling * (noise() - spark);
        rush += rushing * (noise() - rush);
        rushed += rumbles * (rush - rushed);
        const tears = rushes * (rush - rushed),
          fast = min(2, abs(streams) / outlet.end / 100),
          // The same of the wastegate's own pipe; the lift-off valve gives out air beside where the mouth takes it in.
          aside = min(2, abs(gate) / turbo.gate / 100),
          out = streams * (1 + roars * fast * deeper) + gate * (1 + roars * aside * deeper),
          into = draws - vent;
        // Pa at 1 m from an open end: the air's density by 4 pi, times how fast the flow there changes. That holds for
        // tones longer than the mouth is wide; above, it rises no further.
        loud += openEnd * ((air * rate * (out - wasOut)) / (4 * PI) - loud);
        sucks += boxed * ((air * rate * (into - wasIn)) / (4 * PI) - sucks);
        wasOut = out;
        wasIn = into;

        // The block: how fast the pressure rises, and what strikes it. No tooth lands like the last, and harder the faster it
        // comes.
        teeth += (speed / 60) * (of.teeth / rate);
        if (teeth >= 1) {
          teeth -= 1;
          struck += rough.teeth * cams() ** 1.5 * even();
        }
        struck *= rattles;
        calm += calms * (climbs - calm);
        const push = (calm + blow * (climbs - calm) * (1 + crackles * spark)) / 1e9 + 3 * noise() * struck;
        let ringing = 0;
        for (const { tone, blow: hard } of of.gas) {
          ringing += tone.pass(knock && knock * hard * (1 + rough.uneven * noise()));
        }
        const shakes = push + rough.pings * ringing;
        let thump = rough.skin * shakes;
        for (const tone of of.tones) {
          thump += tone.pass(shakes);
        }

        // It comes and goes within some hundredths of a second, so that it does not click.
        // The two-stroke is rocked by hand: it has no starter to whine.
        cranks += (Number(now.cranking && !of.bulb) - cranks) * ease;
        whine = (whine + (speed / 60) * (23 / rate)) % 1;
        const starter = 0.02 * cranks * (Math.sin(2 * PI * whine) + 0.4 * Math.sin(6 * PI * whine));

        // Part of the range between idle and full load is taken up; what is left of a peak is bent over. How loud block and
        // boost are beside the exhaust is set.
        const pipes =
            share.pipes *
            (loud +
              tears * (rough.jet * (fast * fast * fast + aside * aside * aside) + rough.leaves * hisses)),
          intake = share.intake * (sucks + (rough.draws * sips + rough.vents * jets) * tears),
          knocks = share.block * thump;
        // It comes and goes like the starter, so that it does not click.
        boosts += (Number(boosted && at !== undefined) - boosts) * ease;
        const blown = share.boost * boosts * pumps,
          others = intake + knocks + blown;
        dullBeside += dulls * (others - dullBeside);
        beside += lately * ((others - dullBeside) ** 2 - beside);
        parts[0] = gain * pipes;
        parts[1] = gain * intake;
        parts[2] = gain * knocks + starter;
        parts[3] = gain * blown;
        const heard = ears.hear(parts);
        left[i] = 0.7 * Math.tanh(heard[0]! / 0.7);
        right[i] = 0.7 * Math.tanh(heard[1]! / 0.7);
      }
    },
  };
}

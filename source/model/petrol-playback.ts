/**
 * The second clock: the engine runs at its true speed, and the picture shows its cycles slowed, as under a stroboscope.
 * The crank turns so many times slower than the engine's now, so that a faster engine looks faster. The last whole cycle
 * that the engine has run is kept and shown at the crank's angle; at its end the newest one is taken. So what one changes
 * in the fire is seen in the next shown cycle, and every shown cycle is one that ran; throttle and choke move at once.
 * Its pressure waves, if it knocked, show once they are worked out for those settings.
 */
import { dieselChannels, type DieselChannel, type DieselCycle } from './diesel-cylinder';
import { valveLift } from './engine-gas';
import { bulbLags, coilCold, coilCount, coilWarmed, loadOn } from './engine-load';
import { hotBulb, machines, turboStart, type TurboBuilt } from './engine-machine';
import { bulbChannels, type BulbChannel } from './hot-bulb-cylinder';
import { engineGap } from './petrol-parts';
import {
  carburettorChannels,
  injectorChannels,
  petrolChannels,
  petrolSamples,
  type CarburettorChannel,
  type InjectorChannel,
  type PetrolChannel,
  type PetrolCycle,
  type PetrolMoment,
} from './petrol-run';
import type { CarburettorShown, DieselShown, PetrolShown, Spraying } from './petrol-shown';
import { petrolFieldWords, type PetrolWaves } from './petrol-waves';
import { fitted } from './valve-train';
import { wankelChannels, wankelWide } from './wankel-cylinder';

const { PI } = Math,
  cycle = 4 * PI,
  /** Where playing begins: the bottom before it fires. */
  start = 3 * PI;
export const petrolSlowdowns = { least: 1, most: 3000 } as const;
/** Hertz of the ringing in the small engine's bore (a wider one rings lower by as much), and how often a second it may show
 * before it only flickers. */
const ringing = 6400,
  flickers = 8;

/** What stands on the bench. */
export type PetrolBench = Pick<PetrolShown, 'machine' | 'camshaft' | 'flywheel' | 'exhaustPipes'> &
  /** The generator: whether it holds the speed, and the N m that it takes at full speed where it does not. */
  Readonly<{ hold: boolean; load: number }> & {
    /** Its turbo, if it is not as the engine comes. */
    readonly turbo?: TurboBuilt;
  };

/** What the waves of a cycle depend on; cycles that differ in less show the same. */
export const petrolWavesKey = ({ hands, knock }: PetrolCycle) =>
  [
    knock?.from.machine,
    knock?.from.camshaft,
    Math.round(hands.speed / 200),
    Math.round(50 * hands.throttle),
    Math.round(hands.spark / 1.5),
    Math.round(50 * hands.mixture),
    Math.round(10 * hands.compression),
    Math.round(hands.octane),
  ].join(' ');

/** Between the two samples next to an angle, of the channel `one` of `wide` that are kept of each. `ends`: a value that
 * falls to 0 is held until it is there. */
function between(
  samples: Float32Array,
  wide: number,
  one: number,
  angle: number,
  ends = false,
  long = cycle,
) {
  const at = ((angle % long) / long) * petrolSamples,
    low = Math.floor(at),
    share = at - low,
    // A whole cycle's samples, or the present moment's one row, which every angle reads.
    count = samples.length / wide,
    a = samples[(low % count) * wide + one]!,
    b = samples[((low + 1) % count) * wide + one]!;
  return ends && b === 0 ? a : a + share * (b - a);
}
/** The mean over a kept cycle of the number at `one` of each sample. */
function meanOf(samples: Float32Array, wide: number, one: number) {
  let sum = 0;
  for (let k = one; k < samples.length; k += wide) {
    sum += samples[k]!;
  }
  return (sum * wide) / samples.length;
}
/** Where no single stroke shows, the gas's share of burnt gas is the mean of the whole cycle. */
function onTheMean({ samples }: Readonly<{ samples: Float32Array }>, pipes: PetrolShown['pipes']) {
  const of = (channel: PetrolChannel) =>
    meanOf(samples, petrolChannels.length, petrolChannels.indexOf(channel));
  return {
    fresh: of('fresh'),
    pipes: { ...pipes, shares: [of('share 0'), of('share 1'), of('share 2')] as const },
  };
}
const ofFlame: ReadonlySet<PetrolChannel> = new Set(['radius', 'burning', 'burnt', 'fine']);
/** The cycle of this run's kept samples, radians of the shaft. */
export const cycleOf = (rotary: unknown) => (rotary ? 6 * PI : cycle);
/** A value of a kept cycle at an angle of the circle of 4 pi. The flame's numbers end from one sample to the next, as
 * the exhaust opens; halfway down they would be a small new flame. */
export const petrolSample = ({ samples, rotary }: PetrolCycle, channel: PetrolChannel, angle: number) =>
  between(samples, petrolChannels.length, petrolChannels.indexOf(channel), angle, ofFlame.has(channel), cycleOf(rotary)); // prettier-ignore
/** The Wankel's chambers at this angle of the first one's cycle. */
export const chambersAt = (kept: Float32Array | undefined, angle: number) =>
  [0, 1, 2].map(
    (k) =>
      Object.fromEntries(
        wankelChannels.map((channel, one) => [
          channel,
          kept
            ? between(kept, wankelWide, k * wankelChannels.length + one, angle, channel === 'from' || channel === 'to' || channel === 'burnt', 6 * PI) // prettier-ignore
            : channel === 'fresh'
              ? 1
              : channel === 'pressure'
                ? 1.013e5
                : channel === 'heat' || channel === 'hot'
                  ? 293
                  : 0,
        ]),
      ) as Record<(typeof wankelChannels)[number], number>,
  );
/** The same of what is kept of a diesel's cycle beside that. All but the burning's power ends at once, as the exhaust
 * opens: halfway down it would be a spray falling back into the nozzle. */
export const dieselSample = ({ samples }: DieselCycle, channel: DieselChannel, angle: number) =>
  between(samples, dieselChannels.length, dieselChannels.indexOf(channel), angle, channel !== 'rate');

/** The same of what is kept of a carburettor. */
export const carburettorSample = (
  samples: NonNullable<PetrolCycle['carburettor']>,
  channel: CarburettorChannel,
  angle: number,
) => between(samples, carburettorChannels.length, carburettorChannels.indexOf(channel), angle);

/** The carburettor's part of a picture at this angle of the shown cycle; standing, what is on the wall stays there. */
function carburettorShown(
  now: NonNullable<PetrolMoment['carburettor']>,
  from: PetrolCycle['carburettor'],
  angle: number,
): CarburettorShown {
  const at = (channel: CarburettorChannel) => (from ? carburettorSample(from, channel, angle) : 0);
  return {
    ...now,
    film: from ? at('film') : now.film,
    air: at('air'),
    suction: at('suction'),
    main: at('main'),
    idle: at('idle'),
    pump: at('pump'),
  };
}

/** A cycle is kept as the engine ran it, so at its seam the one before stands beside this one: between the two samples
 * there, what an injector has given jumps from the one dose to the other. */
const seam = 3 * Math.PI,
  apart = cycle / petrolSamples;
/**
 * The kg that leave an injector between two angles of a kept cycle, where `left` gives all that have left it at an angle
 * and 0 once the exhaust has opened.
 */
export function sprayedBetween(left: (angle: number) => number, from: number, to: number): number {
  const round = (angle: number) => ((angle % cycle) + cycle) % cycle,
    span = round(to - from);
  // The picture's angle stood, or went back: nothing has left.
  if (span > cycle / 2) {
    return 0;
  }
  // Both measured from where the seam ends.
  const first = round(from - seam - apart),
    last = first + span,
    rise = (a: number, b: number) => {
      const was = left(round(seam + apart + a)),
        now = left(round(seam + apart + b));
      return now >= was ? now - was : now;
    };
  return last <= cycle - apart
    ? rise(first, last)
    : (first < cycle - apart ? rise(first, cycle - apart) : 0) + (last > cycle ? rise(0, last - cycle) : 0);
}
/** Set: seconds that an injector's needle takes from one end to the other, of the engine's time as real ones do; and before
 * the eye at least, which else would see it jump. */
const needleMoves = { engine: 3e-4, eye: 0.08 };
/** Set: 1/s at which the drawn crank of a standing engine comes to where that stands, off and to rest softly. */
const settles = 4;
/** The most that a channel of an injector's kept cycle reaches. */
function most(samples: Float32Array, channels: number, channel: number) {
  let top = 0;
  for (let k = channel; k < samples.length; k += channels) {
    top = Math.max(top, samples[k]!);
  }
  return top;
}

/** The diesel's part of a picture at this angle of its shown cycle; standing, nothing of a spray. */
function dieselShown(
  now: NonNullable<PetrolMoment['diesel']>,
  from: DieselCycle | undefined,
  angle: number,
  spray: Spraying,
): DieselShown {
  const hands = from?.hands ?? now,
    at = (channel: DieselChannel) => (from ? dieselSample(from, channel, angle) : 0),
    since = (to: number, begins: number) => (to - begins + cycle) % cycle,
    opened = from?.injection,
    injected = at('fuel');
  return {
    compression: hands.compression,
    fuel: from?.hands.fuel ?? now.fuel,
    start: hands.start,
    injection: hands.injection,
    injecting: !!opened && since(angle, opened.from) <= since(opened.to, opened.from),
    injected,
    reach: at('reach'),
    cone: from?.cone ?? 0,
    evaporated: at('vapor'),
    burnt: injected > 0 ? Math.min(1, at('burnt') / injected) : 0,
    soot: at('soot'),
    rate: at('rate'),
    glow: now.glow,
    gone: spray.gone,
    lift: spray.lift,
    tips: spray.reach,
  };
}

export function createPetrolPlayback() {
  const coils = Array.from({ length: coilCount }, () => coilCold);
  let shown: PetrolCycle | undefined,
    latest: PetrolCycle | undefined,
    /** Radians of the shown cycle that have played, and that have played in all. */
    played = 0,
    turned = 0,
    seconds = 0,
    slow = 40,
    /** Radians a second that the shown crank turns. */
    pace = 0,
    /** m between crown and rim as the head stands, and true seconds that it has not moved for. */
    head: number | undefined,
    /** Throttle and choke as they stand in the picture: the engine tells them less often than it draws. */
    plate: number | undefined,
    flap = 0,
    due = 0,
    /** The bulb's warmth by its rating; the engine time that it, and the true time that the coils have not followed. */
    bulb = 0,
    lived = 0,
    waited = 0,
    /** Mean kg/s of the shown cycle's intake. */
    through = 0,
    /** The shown cycle's angle at the last picture of an injector in the head, and what the eye sees of its needle. */
    injected: number | undefined,
    opens = false,
    lift = 0,
    /** A boosted engine's: radians of its turbo's shaft or lower rotor. */
    spun = 0,
    /** As the engine was at the last picture: whether a hand or a starter turned it, a two-stroke's way, and its time. */
    was: Readonly<{ cranking: boolean; backwards: boolean | undefined; time: number }> | undefined,
    /** The crank as it was last drawn, as the engine counts. The picture runs slower than the engine and so stops elsewhere:
     * a standing engine's then swings to where that stands, from where it starts. */
    left: number | undefined,
    /** Radians a second at which it swings there. */
    swing = 0,
    /** The two-stroke's drawn crank, and radians that it has turned in all, down as it runs backwards. */
    crankAt = 0,
    wound = 0;
  const show = (next: PetrolCycle) => {
    if (next !== shown) {
      let sum = 0;
      for (let k = petrolChannels.indexOf('intake'); k < next.samples.length; k += petrolChannels.length) {
        sum += next.samples[k]!;
      }
      through = sum / petrolSamples;
    }
    shown = next;
  };
  return {
    /** A cycle that the engine has just run. */
    take(next: PetrolCycle) {
      latest = next;
    },
    /** The cycle that is shown. */
    get cycle() {
      return shown;
    },
    /** On by this much true time, the engine at `rpm` shown `times` slower. */
    advance(passed: number, rpm: number, times: number) {
      due += passed;
      slow = times;
      pace = (rpm * PI) / 30 / slow;
      waited += passed;
      // The bulb follows the picture's time, which a standing engine does not slow; the coils are too slow for that.
      lived += rpm && shown ? (pace * passed * 30) / PI / shown.hands.speed : passed;
      if (!rpm) {
        // At the next start no cycle from before is shown.
        shown = latest = undefined;
        return;
      }
      if (!shown && latest) {
        show(latest);
      }
      played += pace * passed;
      turned += pace * passed;
      const long = cycleOf((shown ?? latest)?.rotary);
      if (shown) {
        // The shown cycle's own time, so that its flows fit its strokes.
        seconds += (pace * passed * 30) / PI / shown.hands.speed;
      }
      if (played >= long) {
        played %= long;
        if (latest) {
          show(latest);
        }
      }
    },
    /** What the picture shows now; an engine without a whole cycle yet shows its crank with air in it. */
    shown(
      moment: PetrolMoment,
      hands: PetrolShown['hands'],
      stand: PetrolShown['stand'],
      waves: PetrolWaves | undefined,
      bench: PetrolBench,
    ): PetrolShown {
      const gap = moment.diesel
        ? engineGap('diesel', moment.diesel.compression, bench.machine)
        : engineGap('petrol', hands.compression, bench.machine);
      head = head === undefined ? gap : head + (gap - head) * (1 - Math.exp(-due / 0.2));
      const ease = 1 - Math.exp(-due / 0.05),
        throttle = moment.diesel ? 1 : moment.throttle,
        choke = moment.carburettor?.choke ?? 0;
      plate = plate === undefined ? throttle : plate + (throttle - plate) * ease;
      flap += (choke - flap) * ease;
      const passed = due;
      due = 0;
      const cranking = moment.state === 'cranking',
        backwards = moment.bulb?.backwards;
      // A new start and a turn back leave nothing of the cycles before.
      if (was && ((cranking && !was.cranking) || backwards !== was.backwards)) {
        shown = latest = undefined;
      }
      const long = cycleOf(moment.rotary);
      /** The kept cycle that is shown; without one, a crank that turns and its gas are the run's present moment. */
      const kept = moment.rpm > 0 ? shown : undefined,
        now = !kept && moment.rpm > 0 ? moment.now : undefined,
        present = !kept && moment.rpm > 0;
      if (present) {
        // The kept cycle's playing takes over where the crank then is.
        played = (((moment.angle - start) % long) + long) % long;
        seconds += Math.max(0, moment.time - (was?.time ?? moment.time));
      }
      was = { cranking, backwards, time: moment.time };
      /** Radians by which the crank of a standing engine now swings to where that stands. */
      const round = moment.bulb ? 2 * PI : long,
        off = moment.rpm > 0 || left === undefined ? 0 : moment.angle - left,
        far = off - round * Math.round(off / round),
        // A spring that is damped so that it just does not swing past.
        fades = Math.exp(-settles * passed),
        swings = far - (far + (settles * far - swing) * passed) * fades;
      swing = off ? (swing + settles * (settles * far - swing) * passed) * fades : 0;
      /** Radians a second that the drawn crank turns. */
      const turns = present ? (moment.rpm * PI) / 30 : pace + (passed > 0 ? Math.abs(swings) / passed : 0);
      turned += swings;
      /** The gas at this angle of a cycle, or of the present moment's row. */
      const gasOf = (of_: Readonly<{ samples: Float32Array; rotary?: unknown }>, angle: number) => {
        const at = (channel: PetrolChannel) => petrolSample(of_ as PetrolCycle, channel, angle);
        return {
          flame: {
            radius: at('radius'),
            burning: at('burning') > 0.5,
            burnt: at('burnt'),
            fine: at('fine'),
          },
          intake: at('intake'),
          exhaust: at('exhaust'),
          lifts: { intake: at('lift in'), exhaust: at('lift out') },
          pipes: {
            mouth: at('mouth'),
            throttle: at('throttle'),
            onward: at('onward'),
            denseIn: at('dense in'),
            denseOut: at('dense out'),
            heatOut: at('heat out'),
            shares: [at('share 0'), at('share 1'), at('share 2')] as const,
            charge: at('charge'),
            turbine: at('turbine'),
            stored: at('stored'),
            rear: at('rear'),
            denseCharge: at('dense charge'),
            denseSpent: at('dense spent'),
            denseRear: at('dense rear'),
          },
          heat: at('heat'),
          pressure: at('pressure'),
          burntHeat: at('burntHeat'),
          fresh: at('fresh'),
          spark: at('spark') > 0.5,
        };
      };
      /** The two-stroke's angle counts along the turn, so backwards it is drawn the other way round. */
      const twoStroke = () => {
        const { heat, lamp, backwards } = moment.bulb!,
          way = backwards ? -1 : 1,
          next = kept
            ? crankAt + way * pace * passed
            : present || left === undefined
              ? way * moment.angle
              : crankAt + way * swings,
          on = next - crankAt;
        wound += on - 2 * PI * Math.round(on / (2 * PI));
        crankAt = ((next % (2 * PI)) + 2 * PI) % (2 * PI);
        const engine = (((way * crankAt) % (2 * PI)) + 2 * PI) % (2 * PI);
        left = engine;
        const from = kept ?? now,
          drawn = {
            angle: crankAt,
            turned: wound,
          },
          bulb = {
            heat,
            lamp,
            engine,
            crankcase: 1.013e5,
            flap: 0,
            film: 0,
            vapor: 0,
            rate: 0,
            burnt: 0,
            fuel: 0,
            through: 0,
            spent: 0,
            share: 0,
            within: 0,
            inside: 0,
          };
        if (!from?.bulb) {
          return { ...drawn, bulb };
        }
        // A cycle's samples are its fraction; `petrolSample` reads a circle of two turns.
        const of = (channel: BulbChannel) =>
          between(from.bulb!, bulbChannels.length, bulbChannels.indexOf(channel), 2 * engine);
        // What leaves over the whole cycle, and how much of it has burnt.
        const wide = petrolChannels.length,
          gone = petrolChannels.indexOf('exhaust');
        let out = 0,
          spent = 0;
        for (let k = 0; kept && k < petrolSamples; k++) {
          const flow = Math.max(0, kept.samples[k * wide + gone]!);
          out += flow;
          spent += flow * kept.bulb![k * bulbChannels.length + bulbChannels.indexOf('share')]!;
        }
        const gas = gasOf(from, 2 * engine);
        return {
          ...drawn,
          // As for the four-strokes: from some speed of the shown crank on, no single stroke can be seen.
          blur: kept ? Math.max(0, Math.min(1, (pace - 25) / 50)) : 0,
          bulb: {
            ...bulb,
            through: out / petrolSamples,
            spent: out > 0 ? spent / out : 0,
            crankcase: of('crankcase'),
            flap: of('flap'),
            film: of('film'),
            vapor: of('vapor'),
            rate: of('rate'),
            burnt: of('burnt'),
            share: of('share'),
            within: of('within'),
            inside: of('inside'),
            fuel: moment.throttle * hotBulb.dose.most,
          },
          intake: gas.intake,
          exhaust: gas.exhaust,
          pipes: kept && pace > 50 ? onTheMean(kept, gas.pipes).pipes : gas.pipes,
          heat: gas.heat,
          pressure: gas.pressure,
          burntHeat: gas.heat,
          exhaustHeat: kept?.exhaustHeat ?? moment.reading.exhaustHeat,
        };
      };
      /** What the eye sees of an injector's spray: by `left(angle)` kg have left its nozzle, `whole` in all. */
      const spraying = (
        left: (at: number) => number,
        whole: number,
        life: number,
        reach: number,
        blur: number,
      ): Spraying => {
        // prettier-ignore
        // Where no single stroke shows, it sprays on as the cycles follow each other; else what has left since the last
        // picture, however short that was. Both ends are read of the same cycle: the next one gives another dose.
        const gone = blur > 0.5 ? (whole * pace * passed) / cycle : sprayedBetween(left, injected ?? angle, angle);
        injected = angle;
        // Once it opens it goes all the way up, and down again as nothing more leaves.
        opens = gone > 0 || (opens && lift < 1);
        const ran = (passed * pace * 30) / (PI * Math.max(1, from?.hands.speed ?? 1)),
          moves = Math.min(ran / needleMoves.engine, passed / needleMoves.eye);
        lift = Math.max(0, Math.min(1, lift + (opens ? moves : -moves)));
        return { gone, lift: lift * lift * (3 - 2 * lift), life, reach };
      };
      const mixes = moment.carburettor && { ...moment.carburettor, choke: flap },
        from = moment.bulb ? undefined : kept,
        angle = present
          ? moment.angle
          : kept
            ? (start + played) % cycleOf(moment.rotary)
            : left === undefined
              ? moment.rotary
                ? moment.angle
                : (start + played) % long
              : (left + swings + long) % long,
        machine = fitted(bench.machine, bench.camshaft),
        /** Of a standing engine: each valve rests on its cam, or hangs. */
        rests = (name: 'intake' | 'exhaust') =>
          Math.max(moment.valves?.bent[name] ?? 0, valveLift(machine[name], angle)),
        /** Of the crank at this moment of the shown cycle. */
        rpm = from ? petrolSample(from, 'speed', angle) : moment.rpm,
        held = bench.hold && moment.state === 'running',
        // While the starter turns it the generator is off the shaft.
        fed = moment.state !== 'cranking',
        { on, share } = loadOn(machine, held, (held ? moment.takes : bench.load) + moment.load, moment.rpm),
        // A holding generator is regulated to its voltage at the mean speed.
        rated = held ? (from?.hands.speed ?? moment.rpm) || 1 : machine.speeds.full,
        lit = fed ? Math.min(1.6, (rpm / rated) ** 2) : 0;
      bulb += (lit - bulb) * (1 - Math.exp(-lived / bulbLags));
      for (let k = 0; k < coilCount; k++) {
        coils[k] = coilWarmed(coils[k]!, fed ? Math.max(0, Math.min(1, on - k)) * share : 0, waited);
      }
      lived = waited = 0;
      if (!moment.bulb && (moment.rpm > 0 || left !== undefined)) {
        left = angle;
      }
      /** What the eye sees of what stands beside a boosted engine. */
      const boosted = (): PetrolShown['boost'] => {
        const now = moment.boost;
        if (!now) {
          return undefined;
        }
        const turbo = now.kind === 'turbo',
          /** True seconds of the engine that the picture went through. */
          ran = moment.rpm > 0 ? passed / slow : 0,
          step = turbo ? ((now.rpm * PI) / 30) * ran : pace * passed * machine.boost.belt.ratio;
        // The belt's joint goes by all the turns, the shaft's wheels by one.
        spun = turbo ? (spun + step) % (2 * PI) : spun + step;
        return {
          kind: now.kind,
          // Half the pitch of the blades or lobes and more a picture, and the eye would see them stand or run backwards.
          angle: spun,
          smeared: step > (turbo ? 0.2 : 0.6),
          gate: turbo ? now.gate : 0,
          lifts: now.lifts,
          built: bench.turbo ?? turboStart,
        };
      };
      const common = {
        machine: bench.machine,
        camshaft: bench.camshaft,
        flywheel: bench.flywheel,
        exhaustPipes: bench.exhaustPipes,
        stand,
        seconds,
        damage: moment.damage,
        angle,
        turned,
        gap: head,
        bank: { coils: [...coils], bulb, on },
        pace: turns,
      };
      if (!from) {
        return {
          ...common,
          ...(moment.rotary && { rotary: { chambers: chambersAt(now?.rotary, 0) } }),
          boost: boosted(),
          ...(moment.diesel && {
            diesel: dieselShown(
              moment.diesel,
              undefined,
              angle,
              spraying(() => 0, 0, 0, 0, 0),
            ),
          }),
          ...(moment.direct && {
            direct: spraying(() => 0, 0, 0, 0, 0),
          }),
          ...(mixes && {
            carburettor: carburettorShown(mixes, undefined, angle),
          }),
          // What one has set of the mixture and the throttle says nothing of a carburettor.
          hands: moment.carburettor
            ? { ...hands, mixture: moment.mixture, throttle: plate }
            : { ...hands, throttle: plate },
          blur: 0,
          through: 0,
          flame: { radius: 0, burning: false, burnt: 0, fine: 0 },
          rings: false,
          intake: 0,
          exhaust: 0,
          lifts: { intake: rests('intake'), exhaust: rests('exhaust') },
          pipes: {
            mouth: 0,
            throttle: 0,
            onward: 0,
            denseIn: 1.18,
            denseOut: 1.18,
            heatOut: moment.reading.exhaustHeat,
            shares: [0, 0, 0],
            charge: 0,
            turbine: 0,
            stored: 0,
            rear: 0,
            denseCharge: 1.18,
            denseSpent: 1.18,
            denseRear: 1.18,
          },
          heat: 293,
          pressure: 1.013e5,
          burntHeat: 293,
          exhaustHeat: moment.reading.exhaustHeat,
          fresh: 0,
          bang: 0,
          spark: false,
          // The diesel's burnt gas is as hot as its flame only while it burns, which a kept cycle tells.
          ...(now &&
            !moment.bulb && {
              ...gasOf(now, angle),
              ...(moment.diesel && { burntHeat: gasOf(now, angle).heat }),
            }),
          ...(moment.bulb && twoStroke()),
        };
      }
      const blur = Math.max(0, Math.min(1, (pace - 25) / 50)),
        at = (channel: PetrolChannel) => petrolSample(from, channel, angle),
        rings = (ringing * machines.small.bore) / machine.bore / slow <= flickers,
        // In a diesel only what still burns is as hot as its flame.
        burns = from.diesel ? 1 - Math.exp(-dieselSample(from.diesel, 'rate', angle) / 6e4) : 1;
      let field: Float32Array | undefined;
      if (waves && from.knock && !blur) {
        const since = (((angle - waves.onset + cycle) % cycle) * 30) / PI / from.hands.speed,
          k = Math.floor(since / waves.apart);
        if (k < waves.count) {
          field = (rings ? waves.momentary : waves.envelope).subarray(k * petrolFieldWords, (k + 1) * petrolFieldWords); // prettier-ignore
        }
      }
      const oil = () => {
          const { samples } = from.diesel!,
            fuel = most(samples, dieselChannels.length, dieselChannels.indexOf('fuel'));
          // Where no single stroke shows, its jets stand as long as they get: the moment's would come and go.
          const reach =
            blur > 0.5
              ? most(samples, dieselChannels.length, dieselChannels.indexOf('reach'))
              : dieselSample(from.diesel!, 'reach', angle);
          // The samples are in mg.
          return spraying((at) => 1e-6 * dieselSample(from.diesel!, 'fuel', at), 1e-6 * fuel, 0, reach, blur);
        },
        petrols = () => {
          const top = (channel: InjectorChannel) =>
            most(from.injector!, injectorChannels.length, injectorChannels.indexOf(channel));
          const left = (at: number) =>
            between(from.injector!, injectorChannels.length, injectorChannels.indexOf('sprayed'), at, true);
          return spraying(left, top('sprayed'), top('life'), top('reach'), blur);
        };
      return {
        ...common,
        ...(from.rotary && { rotary: { chambers: chambersAt(from.rotary, angle) } }),
        boost: boosted(),
        ...(moment.diesel &&
          from.diesel && { diesel: dieselShown(moment.diesel, from.diesel, angle, oil()) }),
        ...(mixes && {
          carburettor: carburettorShown(mixes, from.carburettor, angle),
        }),
        ...(moment.direct && from.injector && { direct: petrols() }),
        hands: { ...from.hands, throttle: plate },
        blur,
        through,
        ...gasOf(from, angle),
        ...(blur > 0.5 && onTheMean(from, gasOf(from, angle).pipes)),
        ...(field && { field }),
        rings: !!field && rings,
        burntHeat: burns * at('burntHeat') + (1 - burns) * at('heat'),
        exhaustHeat: from.exhaustHeat,
        // It runs through the pipe within some 50 degrees of the crank.
        bang: from.bang && !blur ? Math.max(0, 1 - ((angle - from.bang.angle + cycle) % cycle) / 0.9) : 0,
      };
    },
  };
}

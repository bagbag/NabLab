/**
 * The second clock: the engine runs at its true speed, and the picture shows its cycles slowed, as under a stroboscope.
 * The last whole cycle that the engine has run is kept and played back slowly from its bottom before the spark; when it is
 * through, the newest one is taken. So what one changes is seen in the next shown cycle, and every shown cycle is one that
 * ran. Its pressure waves, if it knocked, show once they are worked out for those settings.
 */
import { dieselChannels, type DieselChannel, type DieselCycle } from './diesel-cylinder';
import { engineGap } from './petrol-parts';
import {
  carburettorChannels,
  petrolChannels,
  petrolSamples,
  type CarburettorChannel,
  type PetrolChannel,
  type PetrolCycle,
  type PetrolMoment,
} from './petrol-run';
import type { CarburettorShown, DieselShown, PetrolShown } from './petrol-shown';
import { petrolFieldWords, type PetrolWaves } from './petrol-waves';

const { PI } = Math,
  cycle = 4 * PI,
  /** Where playing begins: the bottom before it fires. */
  start = 3 * PI;
export const petrolSlowdowns = { least: 1, most: 3000 } as const;
/** Seconds that a shown cycle lasts where the slowdown is left to itself. */
const lasts = 3;
/** Hertz of the ringing, and how often a second it may show before it only flickers. */
const ringing = 6400,
  flickers = 8;

/** What the waves of a cycle depend on; cycles that differ in less show the same. */
export const petrolWavesKey = ({ hands }: PetrolCycle) =>
  [
    Math.round(hands.speed / 200),
    Math.round(50 * hands.throttle),
    Math.round(hands.spark / 1.5),
    Math.round(50 * hands.mixture),
    Math.round(10 * hands.compression),
    Math.round(hands.octane),
  ].join(' ');

/** Between the two samples next to an angle, of the channel `one` of `wide` that are kept of each. `ends`: a value that
 * falls to 0 is held until it is there. */
function between(samples: Float32Array, wide: number, one: number, angle: number, ends = false) {
  const at = ((angle % cycle) / cycle) * petrolSamples,
    low = Math.floor(at),
    share = at - low,
    a = samples[(low % petrolSamples) * wide + one]!,
    b = samples[((low + 1) % petrolSamples) * wide + one]!;
  return ends && b === 0 ? a : a + share * (b - a);
}
const ofFlame: ReadonlySet<PetrolChannel> = new Set(['radius', 'burning', 'burnt', 'fine']);
/** A value of a kept cycle at an angle of the circle of 4 pi. The flame's numbers end from one sample to the next, as
 * the exhaust opens; halfway down they would be a small new flame. */
export const petrolSample = ({ samples }: PetrolCycle, channel: PetrolChannel, angle: number) =>
  between(samples, petrolChannels.length, petrolChannels.indexOf(channel), angle, ofFlame.has(channel));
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

/** The diesel's part of a picture at this angle of its shown cycle; standing, nothing of a spray. */
function dieselShown(
  now: NonNullable<PetrolMoment['diesel']>,
  from: DieselCycle | undefined,
  angle: number,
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
  };
}

export function createPetrolPlayback() {
  let shown: PetrolCycle | undefined,
    latest: PetrolCycle | undefined,
    /** Radians of the shown cycle that have played. */
    played = 0,
    seconds = 0,
    slow = 75,
    /** Radians that the last picture took, and pictures so far. */
    took = 0,
    pictures = 0,
    /** m between crown and rim as the head stands, and true seconds that it has not moved for. */
    head: number | undefined,
    due = 0,
    /** Mean kg/s of the shown cycle's intake. */
    through = 0;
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
    get slow() {
      return slow;
    },
    /** A cycle that the engine has just run. */
    take(next: PetrolCycle) {
      latest = next;
    },
    /** The cycle that is shown. */
    get cycle() {
      return shown;
    },
    /** On by this much true time. `own`: the slowdown one has set, else one shown cycle lasts some seconds. */
    advance(passed: number, turning: boolean, own: number | undefined) {
      due += passed;
      const clamp = (value: number) => Math.max(petrolSlowdowns.least, Math.min(petrolSlowdowns.most, value));
      if (!shown && latest) {
        show(latest);
        played = 0;
        slow = clamp(own ?? (lasts * latest.hands.speed) / 120);
      }
      if (own !== undefined) {
        slow = clamp(own);
      }
      if (!turning) {
        // At the next start no cycle from before is shown.
        shown = latest = undefined;
      }
      if (!shown) {
        return;
      }
      seconds += passed / slow;
      took = ((passed / slow) * shown.hands.speed * PI) / 30;
      played += took;
      pictures++;
      if (played >= cycle) {
        played %= cycle;
        show(latest!);
        slow = clamp(own ?? (lasts * shown.hands.speed) / 120);
      }
    },
    /** What the picture shows now; a standing engine shows its crank where it stands, with air in it. */
    shown(
      moment: PetrolMoment,
      hands: PetrolShown['hands'],
      stand: PetrolShown['stand'],
      waves: PetrolWaves | undefined,
    ): PetrolShown {
      const gap = moment.diesel
        ? engineGap('diesel', moment.diesel.compression)
        : engineGap('petrol', hands.compression);
      head = head === undefined ? gap : head + (gap - head) * (1 - Math.exp(-due / 0.2));
      due = 0;
      const from = moment.rpm > 0 ? shown : undefined,
        common = { stand, seconds, damage: moment.damage };
      if (!from) {
        return {
          ...common,
          ...(moment.diesel && { diesel: dieselShown(moment.diesel, undefined, moment.angle) }),
          ...(moment.carburettor && {
            carburettor: carburettorShown(moment.carburettor, undefined, moment.angle),
          }),
          angle: moment.angle,
          gap: head,
          // What one has set of the mixture and the throttle says nothing of a carburettor.
          hands: moment.carburettor
            ? { ...hands, mixture: moment.mixture, throttle: moment.throttle }
            : hands,
          blur: 0,
          through: 0,
          flame: { radius: 0, burning: false, burnt: 0, fine: 0 },
          rings: false,
          intake: 0,
          exhaust: 0,
          heat: 293,
          pressure: 1.013e5,
          burntHeat: 293,
          exhaustHeat: moment.reading.exhaustHeat,
          fresh: 0,
          bang: 0,
          spark: false,
        };
      }
      const pace = (from.hands.speed * PI) / 30 / slow,
        blur = Math.max(0, Math.min(1, (pace - 25) / 50)),
        // Fast, a picture shows any moment since the last one, so that no beat with the screen makes the crank stand still.
        angle =
          (start + played + 2 * cycle - (blur ? ((pictures * 0.618034) % 1) * (took % cycle) : 0)) % cycle,
        at = (channel: PetrolChannel) => petrolSample(from, channel, angle),
        rings = ringing / slow <= flickers,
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
      return {
        ...common,
        ...(moment.diesel && from.diesel && { diesel: dieselShown(moment.diesel, from.diesel, angle) }),
        ...(moment.carburettor && {
          carburettor: carburettorShown(moment.carburettor, from.carburettor, angle),
        }),
        angle,
        gap: head,
        hands: from.hands,
        blur,
        through,
        flame: {
          radius: at('radius'),
          burning: at('burning') > 0.5,
          burnt: at('burnt'),
          fine: at('fine'),
        },
        ...(field && { field }),
        rings: !!field && rings,
        intake: at('intake'),
        exhaust: at('exhaust'),
        heat: at('heat'),
        pressure: at('pressure'),
        burntHeat: burns * at('burntHeat') + (1 - burns) * at('heat'),
        exhaustHeat: from.exhaustHeat,
        fresh: at('fresh'),
        // It runs through the pipe within some 50 degrees of the crank.
        bang: from.bang && !blur ? Math.max(0, 1 - ((angle - from.bang.angle + cycle) % cycle) / 0.9) : 0,
        spark: at('spark') > 0.5,
      };
    },
  };
}

/**
 * The second clock: the engine runs at its true speed, and the picture shows its cycles slowed, as under a stroboscope.
 * The last whole cycle that the engine has run is kept and played back slowly from its bottom before the spark; when it is
 * through, the newest one is taken. So what one changes is seen in the next shown cycle, and every shown cycle is one that
 * ran. Its pressure waves, if it knocked, show once they are worked out for those settings.
 */
import {
  petrolChannels,
  petrolSamples,
  type PetrolChannel,
  type PetrolCycle,
  type PetrolMoment,
} from './petrol-run';
import type { PetrolShown } from './petrol-shown';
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

const ofFlame: ReadonlySet<PetrolChannel> = new Set(['radius', 'burning', 'burnt', 'fine']);
/** A value of a kept cycle at an angle of the circle of 4 pi. */
export function petrolSample({ samples }: PetrolCycle, channel: PetrolChannel, angle: number): number {
  const wide = petrolChannels.length,
    at = ((angle % cycle) / cycle) * petrolSamples,
    low = Math.floor(at),
    share = at - low,
    one = petrolChannels.indexOf(channel),
    a = samples[(low % petrolSamples) * wide + one]!,
    b = samples[((low + 1) % petrolSamples) * wide + one]!;
  // The flame's numbers end from one sample to the next, as the exhaust opens; halfway down they would be a small new flame.
  return b === 0 && ofFlame.has(channel) ? a : a + share * (b - a);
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
    /** Compression as the head stands, and true seconds that it has not moved for. */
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
      head =
        head === undefined
          ? hands.compression
          : head + (hands.compression - head) * (1 - Math.exp(-due / 0.2));
      due = 0;
      const from = moment.rpm > 0 ? shown : undefined,
        common = { stand, seconds, damage: moment.damage };
      if (!from) {
        return {
          ...common,
          angle: moment.angle,
          hands: { ...hands, compression: head },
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
        rings = ringing / slow <= flickers;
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
        angle,
        hands: { ...from.hands, compression: head },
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
        burntHeat: at('burntHeat'),
        exhaustHeat: from.exhaustHeat,
        fresh: at('fresh'),
        // It runs through the pipe within some 50 degrees of the crank.
        bang: from.bang && !blur ? Math.max(0, 1 - ((angle - from.bang.angle + cycle) % cycle) / 0.9) : 0,
        spark: at('spark') > 0.5,
      };
    },
  };
}

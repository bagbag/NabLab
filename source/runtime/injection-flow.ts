import { injectionPorts } from '../model/compressor-rooms';
import { portFlows, takesInjection } from '../model/gas-injection';
import { boilingAt, type CompressorKind, type HeatPumpReading } from '../model/heat-pump';
import { cutaway } from '../model/heat-pump-scene';
import { gasPlaces, near, placeAt } from './compressor-metal';
import { track, type Corner } from './pipe-track';

/**
 * What is seen of the branch for gas injection (model/gas-injection.ts): its propane on the way from the main pipe through
 * the small valve and the double pipe to the compressor's port. As the branch holds less than a gram, these are not of the
 * machine's parcels (heat-pump-flow.ts), which only asks here when how many come into the compressor.
 */
type Injection = NonNullable<HeatPumpReading['injection']>;
const { injection: at, valve, compressor } = cutaway,
  { jacket } = at,
  { from, rolling, scroll } = injectionPorts,
  scaled = (x: number, y: number): Corner => [
    compressor.x + compressor.scale * x,
    compressor.y + compressor.scale * y,
  ],
  /** From the main pipe down to the double pipe. */
  feed = track(
    [
      [valve.x, at.tee],
      [at.feed, at.tee],
      [at.feed, jacket.bottom - 9],
      [valve.x - jacket.half, jacket.bottom - 9],
    ],
    9,
  ),
  /** Where the feed's valve is. */
  opens = valve.x - at.feed + at.valve - at.tee,
  high = jacket.bottom - jacket.top - 18,
  before: readonly Corner[] = [[valve.x + jacket.half, at.pipe], [at.down, at.pipe], scaled(...from)],
  pipes = {
    rolling: track(
      [
        ...before,
        scaled(from[0], rolling.enters),
        // Round in the housing, and through the chamber's wall.
        ...Array.from({ length: 9 }, (_, k) => {
          const { enters, round } = rolling,
            start = Math.atan2(enters, -Math.sqrt(round ** 2 - enters ** 2)) + 2 * Math.PI,
            angle = start + ((rolling.angle - start) * k) / 8;
          return scaled(rolling.round * Math.cos(angle), rolling.round * Math.sin(angle));
        }),
        scaled(compressor.chamber * Math.cos(rolling.angle), compressor.chamber * Math.sin(rolling.angle)),
      ],
      5,
    ),
    scroll: track([...before, scaled(...scroll[0])], 9),
  };
/** Units a second of the liquid, of what boils, and of the gas at rest and for each speck a second. */
const paces = { liquid: 60, boils: 55, gas: 120, more: 2 },
  parcelMass = 5e-5;
/** Gas in the branch: its grains are drawn only there, in the colour of the middle pressure (fields/field-heat-pump.wgsl). */
export const branchGas = -1;

/** The share of the double pipe's length after which all of the branch has boiled. */
export const driesAt = ({ pressure, outlet, boiled }: Injection) =>
  Math.max(0.1, Math.min(1, (boilingAt(pressure).vapour - outlet) / Math.max(1, boiled - outlet)));
/** The share of it that is gas as soon as it is behind its valve. */
export function flashes({ pressure, outlet }: Injection) {
  const { liquid, vapour } = boilingAt(pressure);
  return Math.max(0, Math.min(1, (outlet - liquid) / (vapour - liquid)));
}

/** Where one comes in, from the compressor's middle, how fast it goes down and in which place (compressor-metal.ts). */
type Entry = Readonly<{ x: number; y: number; speed: number; place: number }>;
/** At the port, or at a scroll's two in turn, unless there is metal over it just then. */
function entry(kind: keyof typeof pipes, turn: number, random: () => number): Entry | undefined {
  const aside = compressor.scale * (rolling.half - 2) * (2 * random() - 1);
  if (kind === 'rolling') {
    const out = compressor.scale * compressor.chamber - near - 3 * random(),
      [x, y] = [out * Math.cos(rolling.angle) + aside, out * Math.sin(rolling.angle)];
    return { x, y, speed: 160, place: gasPlaces.ahead };
  }
  const [px, py] = scroll[random() < 0.5 ? 0 : 1],
    [x, y] = [compressor.scale * px + aside, compressor.scale * py + 2 * random()],
    place = placeAt(kind, x, y, turn, 0, 0);
  return place !== undefined && place >= gasPlaces.pocket ? { x, y, speed: 0, place } : undefined;
}

type Speck = { along: number; lane: number; tone: number; x: number; y: number };
type Add = (
  x: number,
  y: number,
  wayX: number,
  wayY: number,
  size: number,
  kind: number,
  celsius: number,
  seen: number,
) => void;

export function createInjectionFlow(random: () => number) {
  let specks: Speck[] = [],
    due = 0,
    owes = 0,
    lifts = 0;
  const speck = (along: number): Speck => ({ along, lane: 2 * random() - 1, tone: random(), x: NaN, y: NaN });
  const place = (one: Speck, kind: keyof typeof pipes) => {
    const { along, lane } = one,
      beyond = along - feed.length,
      on = ({ table, steps, length }: typeof feed, far: number, half: number) => {
        const share = Math.min(0.9999, far / length) * steps,
          m = Math.floor(share),
          mix = (n: number) => table[4 * m + n] + (share - m) * (table[4 * m + 4 + n] - table[4 * m + n]);
        return [mix(0) - half * lane * mix(3), mix(1) + half * lane * mix(2)] as const;
      };
    if (beyond < 0) {
      return on(feed, along, at.thin - 1.5);
    }
    if (beyond < high) {
      // On both sides of the main pipe.
      const middle = (jacket.inside + at.wall + jacket.half) / 2,
        side = one.tone < 0.5 ? -1 : 1;
      return [valve.x + side * (middle + 2.5 * lane), jacket.bottom - 9 - beyond] as const;
    }
    return on(pipes[kind], beyond - high, at.half - 1.5);
  };
  return {
    /**
     * What streams into the compressor now, as particles of so many parcels from its middle: only while its port is open. What
     * a slow screen missed of that comes with the next turn.
     */
    streams(
      { injection, compressor: kind, evaporator }: HeatPumpReading,
      turn: number,
      rate: number,
      seconds: number,
      parcels: number,
    ): readonly Entry[] {
      if (!injection || !takesInjection(kind) || rate <= 0) {
        owes = 0;
        return [];
      }
      owes += (injection.injected / parcelMass) * seconds;
      const [from, until] = portFlows(kind, injection.pressure / evaporator.pressure),
        since = (((turn - from) % 1) + 1) % 1,
        // It opens within this picture.
        soon = 1 - since < rate * seconds,
        left = until - from - (soon ? 0 : since);
      if (left < 0) {
        return [];
      }
      const many = Math.round((owes * Math.min(1, (rate * seconds) / Math.max(1e-6, left))) / parcels),
        entries = Array.from({ length: many }, () => entry(kind, turn, random)).filter(
          (one) => one !== undefined,
        );
      owes -= entries.length * parcels;
      if (entries.length) {
        lifts = 1;
      }
      return entries;
    },
    /** How far the port's flap stands open, 0 to 1. */
    port: () => lifts,
    advance(injection: Injection | undefined, kind: CompressorKind, seconds: number) {
      if (!injection || !takesInjection(kind)) {
        specks = [];
        return;
      }
      lifts *= Math.exp(-12 * seconds);
      const whole = feed.length + high + pipes[kind].length,
        many = injection.branch / parcelMass,
        // With the machine it comes to rest.
        moves = +(injection.branch + injection.injected > 0),
        gas = moves * (paces.gas + paces.more * many);
      if (!specks.length) {
        // It has stood full of gas.
        specks = Array.from({ length: 160 }, () => speck(whole - random() * pipes[kind].length));
      }
      for (due += many * seconds; due >= 1; due--) {
        specks.push(speck(random() * paces.liquid * seconds));
      }
      for (const one of specks) {
        const { along } = one;
        one.along +=
          (along >= feed.length + high ? gas : moves * (along < feed.length ? paces.liquid : paces.boils)) *
          seconds;
      }
      specks = specks.filter(({ along }) => along < whole);
    },
    draw(injection: Injection | undefined, kind: CompressorKind, seconds: number, add: Add) {
      if (!injection || !takesInjection(kind)) {
        return;
      }
      const dries = driesAt(injection),
        gas = injection.boiling + Math.max(0, injection.superheat),
        trail = 0.05 / Math.max(0.004, seconds);
      for (const one of specks) {
        const [px, py] = place(one, kind),
          [wayX, wayY] = [trail * (px - one.x), trail * (py - one.y)],
          jumps = !(Math.hypot(wayX, wayY) < 40);
        one.x = px;
        one.y = py;
        const up = (one.along - feed.length) / high;
        if (up < 0) {
          // Liquid before the valve, which froths behind it.
          if (one.along > opens + 8) {
            add(px, py, 0, 0, 1 + 1.2 * one.tone, 1, injection.boiling, 0.8);
          }
        } else if (up < dries && one.tone % 0.5 < 0.36) {
          add(
            px,
            py,
            0,
            0,
            1.2 + 2.6 * (up / dries) * (0.4 + ((7 * one.tone) % 1)),
            1,
            injection.boiling,
            0.85,
          );
        } else {
          add(
            px,
            py,
            jumps ? 0 : wayX,
            jumps ? 0 : wayY,
            0.7 + 0.7 * one.tone,
            branchGas,
            gas,
            0.35 + 0.6 * one.tone,
          );
        }
      }
    },
  };
}

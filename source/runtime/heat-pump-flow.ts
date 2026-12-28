import { roomGas } from '../model/compressor-rooms';
import { heatPumpMachine, openings, type HeatPumpReading } from '../model/heat-pump';
import {
  coilsOf,
  cutaway,
  type IndicatorPoint,
  type PumpIndicator,
  type PumpPart,
} from '../model/heat-pump-scene';
import { poolDepths } from './coil-pool';
import {
  evenGas,
  mostCarried,
  mostParticles,
  type CompressorGas,
  type GasNews,
  type GasOrder,
} from './compressor-gas';
import {
  cupIn,
  gasPlaces,
  near,
  pipes,
  roomsOf,
  surfaceIn,
  valveRoom,
  workingRooms,
} from './compressor-metal';
import { createInjectionFlow } from './injection-flow';
import { track, type Corner } from './pipe-track';

/**
 * The propane as parcels of equal mass that go round the loop. The model's cells own mass and heat: a parcel moves with
 * the flow of its phase there, takes the room that its density needs, and boils or turns liquid when its cell does. The
 * liquid in the cold coil and its bubbles are drawn by the pool (coil-pool.ts); its parcels only keep the count here.
 * What the liquid separator holds is one level: liquid that falls into it goes to the store, and what boils there or
 * goes through the small hole comes from the store.
 */
const parcelMass = 5e-5;
/**
 * The compressor, the four-way valve and their pipes to the coils are drawn larger than they are, and hold this many
 * beside the machine's own at most. Those are not of its propane: where gas gets denser or thinner as it goes through,
 * some come from a store outside or go there.
 */
const between = 16000;
/** Square units that a particle of gas takes at least where it comes into the drawn compressor: it carries as many parcels as that needs. */
const roomOfOne = 40;
/** Units inside each coil's end on which the gas changes its pace, and along which the coil's own gas makes room for it. */
const easing = 97,
  gives = 340,
  /** So many parcels the gas makes up for at most, before the store does. */
  mostLag = 30;
/** Units a second that the gas in a pipe is seen to go at most: any faster and its streaks are no way any more. */
const mostPace = 1500;
/** Points of the indicator's line to a turn. In a scroll gas stays for nearly three turns, and its small pockets shake: wider ones even that out. */
const traceSteps = (kind: HeatPumpReading['compressor']) => (kind === 'scroll' ? 24 : 60),
  /** So many times the steps of a turn are what the line is the mean of: eight turns at 60 pictures a second. */
  traceMean = 480,
  /** Turns after which a point that no picture met again is left out: fewer pictures may meet only every other one. */
  traceLasts = 10;
/** How much denser than what comes in, as a logarithm: finite also while the machine is turned round and has the same pressure on both sides. */
type Squeezed = Readonly<{ room: number; denser: number; seen: number; at: number }>;
const parcels = Math.round(heatPumpMachine.mostCharge / parcelMass) + between;
/** The compressor is drawn far slower than it turns, and its gas with it: its streaks show a longer time than the pipes'. */
const roomTrail = 0.09;
/** What is drawn: eight floats a grain. */
export const grainFloats = 8;
export const mostGrains = parcels;
/** A parcel of gas is drawn as this many fine grains in the room it takes, and of the liquid one parcel in so many. */
const grainsOfGas = 3,
  liquidShown = 48;
export const grainKinds = { gas: 0, bubble: 1, droplet: 2, liquid: 3 } as const;
/** As a grain, or `inside` another bubble or drop that took it in, `held` in the compressor or not in the machine. */
const liquid = 0,
  gas = 1,
  bubble = 2,
  drop = 3,
  inside = 4,
  held = 5,
  bottled = 6,
  /** Inside a coil's end at the compressor, or in the pipe between there and the four-way valve or the separator. */
  eased = 7,
  /** Liquid that falls in the separator. */
  falls = 8;

const { coil, upper, lower, valve, compressor, fourWay, pipe, separator } = cutaway;
const { cells } = heatPumpMachine;
const all = cells + 2,
  cellWidth = (coil.right - coil.left) / cells,
  /** Square units that a cubic metre takes. */
  room = ((coil.right - coil.left) * 2 * coil.half) / heatPumpMachine.volume;
/** Places on each coil's surface where the liquid's level is reckoned. */
export const levelColumns = 140;
const columnWidth = (coil.right - coil.left) / levelColumns;

const middles = [upper, lower] as const;
/** By coil, the upper one first: its pipe to the valve for the liquid, from the coil on. */
const liquidPipes = middles.map((y, k) =>
  track([
    [coil.left, y],
    [valve.x, y],
    [valve.x, valve.y + (k ? 8 : -6)],
  ]),
);
const inCup = fourWay.top + 18,
  gasEnds = valveRoom.ends + compressor.y,
  /** The chamber hides what runs behind it. */
  hides = [fourWay.top - fourWay.wall, fourWay.bottom + fourWay.wall] as const,
  /** From the cup over into the pipe down to the separator, which begins behind the chamber. */
  back: readonly Corner[] = [
    [fourWay.back, inCup],
    [fourWay.back, fourWay.bend],
    [fourWay.back, separator.top],
  ],
  backLength = inCup - fourWay.bend + separator.top - fourWay.bend,
  /** The end of it that is in front of the chamber. */
  downLength = separator.top - hides[1];
/**
 * By coil: its pipe to the four-way valve, from the coil on, and as far as the separator while the coil is the cold one:
 * through the cup and down. At `port` the chip's gas comes in while it is the warm one.
 */
const fullPipes = [
  {
    ...track([[coil.right, upper], [fourWay.upper, upper], [fourWay.upper, inCup], ...back]),
    port: fourWay.upper - coil.right + gasEnds - upper,
    hidden: [Infinity, Infinity],
  },
  {
    ...track([
      [coil.right, lower],
      [fourWay.lower, lower],
      [fourWay.lower, fourWay.bend],
      [fourWay.lower, inCup],
      ...back,
    ]),
    port: fourWay.lower - coil.right + lower - fourWay.bend + gasEnds - fourWay.bend,
    hidden: [hides[1], hides[0]].map((y) => fourWay.lower - coil.right + lower - y),
  },
] as const;
/** How long the way from each coil to its port is. */
export const gasPorts = fullPipes.map(({ port }) => port);
/** Those of the simple machine: straight up from the compressor, and straight down to it. */
const straightDown = fourWay.upper - coil.right + lower - (pipes.turns + compressor.y),
  straightPipes: readonly {
    table: Float32Array;
    steps: number;
    length: number;
    port: number;
    hidden: number[];
  }[] = [
    {
      ...track([
        [coil.right, upper],
        [fourWay.upper, upper],
        [fourWay.upper, compressor.y],
      ]),
      port: gasPorts[0],
      hidden: [Infinity, Infinity],
    },
    {
      ...track([
        [coil.right, lower],
        [fourWay.upper, lower],
        [fourWay.upper, pipes.turns + compressor.y],
      ]),
      port: straightDown,
      hidden: [Infinity, Infinity],
    },
  ];
export const straightPorts = straightPipes.map(({ port }) => port);
/** Pieces of the way from each coil to its port that have a temperature of their own in the picture. */
export const pipePieces = 24;

/** How high liquid with this share of the room stands in a coil, 0 to 1. A real one stands far lower: gas takes nearly all the room. */
export const liquidHeight = (share: number) => Math.sqrt(Math.max(0, Math.min(1, share)));

/** A drawn turn of the compressor stands for this many. */
export const slowed = 80;

/**
 * Gas pushes from where it is dense to where it is thin. It is counted in fields this long and a fifth of the pipe wide,
 * from the four-way valve or the separator to the coil's other end. How fast it evens out is chosen: across a pipe in
 * about a third of a second, along it in a second or two.
 */
const fieldLong = 14,
  lanes = 5,
  spreads = { across: 420, along: 1500 },
  longest = Math.max(...fullPipes.map(({ length }) => length)),
  fields = Math.ceil((longest + easing + coil.right - coil.left) / fieldLong) + 1;

export type PumpDrop = Readonly<{ x: number; y: number; part: PumpPart; enthalpy: number; pressure: number }>;
export type PumpFlow = Readonly<{
  grains: Float32Array<ArrayBuffer>;
  count: () => number;
  /** The height of the liquid over each coil's floor, in units: the upper coil's columns from the left, then the lower one's. */
  levels: Float32Array<ArrayBuffer>;
  /** °C of the gas in each coil's pipe to the four-way valve, from the coil on, the upper one's first. */
  piped: Float32Array<ArrayBuffer>;
  /** How many turns the drawn compressor has made. */
  turns: () => number;
  /** The share of the separator that liquid fills, once it has come there, how much it shakes from what falls into it, 0 to 1, and whether what comes with the gas gets on into the compressor: over the bent pipe's end, or where there is no separator. */
  separator: () => Readonly<{ level: number; stir: number; full: boolean }>;
  /** Units that the water, the air and the heat have come, and the turns of the water's pump. */
  run: () => readonly [number, number, number, number];
  /** kg of gas in the drawn separator, the compressor and its pipes, up to the four-way valve. */
  inCompressor: () => number;
  fans: () => number;
  /** How far the flap at the port for injection stands open, 0 to 1. */
  port: () => number;
  drop: () => PumpDrop;
  indicator: () => PumpIndicator;
  /** Parcels by what they are, for whoever checks them against the model. */
  census: () => Readonly<{ liquid: number[]; gas: number[]; bubbles: number; drops: number }>;
  /** From now on the graphics chip moves the gas in the compressor. Until then as much leaves it as comes, at once. */
  start: (gas: CompressorGas) => void;
  /** `litres` of water a minute go past the upper coil. */
  advance(reading: HeatPumpReading, speed: number, opening: number, seconds: number, litres?: number): void;
}>;

/** Warm places in each cell of the warm coil where bubbles start as its pressure falls, and by how many kelvin the wall there has to be warmer than boiling. */
const sitesPerCell = 14;

export function createPumpFlow(reading: HeatPumpReading, random: () => number = Math.random): PumpFlow {
  const kind = new Uint8Array(parcels),
    /** 0 the upper coil, 1 the lower one. */
    side = new Uint8Array(parcels),
    /** Whether it left the cold coil as liquid. */
    soaked = new Uint8Array(parcels),
    /** In cells from the compressor's end. */
    place = new Float32Array(parcels),
    /** How high in its layer, or how far across its pipe, 0 to 1, and how fast that changes. */
    height = new Float32Array(parcels),
    drift = new Float32Array(parcels),
    x = new Float32Array(parcels),
    y = new Float32Array(parcels),
    vy = new Float32Array(parcels),
    /** Of bubbles and drops: seconds since the start and until they let go, and how many parcels they hold. */
    age = new Float32Array(parcels),
    hold = new Float32Array(parcels),
    holds = new Uint16Array(parcels),
    into = new Uint16Array(parcels),
    celsius = new Float32Array(parcels),
    tone = Float32Array.from({ length: parcels }, random);
  const grains = new Float32Array(grainFloats * mostGrains),
    levels = new Float32Array(2 * levelColumns),
    piped = new Float32Array(2 * pipePieces);
  // The surface: the level that the model's liquid gives, what the bubbles lift, waves about it and their flow.
  const base = new Float32Array(2 * levelColumns),
    lift = new Float32Array(2 * levelColumns),
    wave = new Float32Array(2 * levelColumns),
    rush = new Float32Array(2 * (levelColumns + 1)),
    level = new Float32Array(levelColumns),
    usual = [0, 0];
  const site = Array.from({ length: cells * sitesPerCell }, (_, k) => ({
    x: coil.right - ((k + random()) / sitesPerCell) * cellWidth,
    // Half of them on the floor, the others on the back wall.
    up: Math.max(0, 1.3 * random() - 0.45),
    needs: 0.2 + 2.6 * random() ** 2,
    /** The bubble that grows there, and how many parcels it holds before it lets go. */
    grows: -1,
    most: 1,
  }));
  const counted = [liquid, gas].map(() => new Float32Array(2 * all)),
    /** kg that still has to boil (below 0: turn liquid) in each cell, as the model did and to make up for what drifted. */
    owed = new Float64Array(2 * all),
    amiss = new Float64Array(2 * all),
    boiled = new Float64Array(2 * all),
    crowd = new Float32Array(2 * fields * lanes),
    short = new Float64Array(all + 1);
  const run: [number, number, number, number] = [0, 0, 0, 0];
  const { straight } = reading,
    gasPipes = straight ? straightPipes : fullPipes;
  /** The particles of gas in the compressor: the parcels that each of them carries, by their numbers. */
  const carried: number[][] = Array.from({ length: mostParticles }, () => []);
  let fitted = reading.compressor,
    chip: CompressorGas | undefined,
    empty: number[] = [],
    aboard = 0,
    /** Parcels that the compressor has drawn in the model and that have not come into the drawn one. */
    draws = 0,
    /** The coil with the higher pressure, 0 or 1. */
    hot = +!reading.heating,
    /** Units a second in the pipe that the cold gas comes to the compressor by. */
    streams = 0,
    /** Where the four-way valve's cup was a frame ago. */
    cup = cupIn(reading.slider),
    /** When the pressures of both coils met last. */
    met = -Infinity,
    /** Which of them has the one to follow. */
    marked = -1,
    oldest = 0,
    bundle = 1;
  /** How far the gas is squeezed in what is left of its room, by steps of a turn, and as it was read last. */
  let trace: (Squeezed | undefined)[] = [],
    traced: readonly Squeezed[] = [],
    /** The pressure of what comes in, and the power of its density by which it grows. */
    bars: readonly [low: number, power: number] = [1, 1];
  /** By coil: parcels that came into it from its pipe in the model and not in the picture yet, below 0 those that left it. */
  const lags = [0, 0],
    /** Units a second in its pipe toward it, below 0 away from it; and of what leaves it there, the share that goes into the four-way valve's chamber, not to the separator. */
    paces = [0, 0],
    crosses = [0, 0],
    /** Whether the cup hangs under the coil's port, so that its gas can get to the separator. */
    joined = [true, true];
  let time = 0,
    turns = 0.3,
    /** Parcels of liquid that have fallen into the separator in this frame, and how much its surface shakes from it, 0 to 1. */
    stirred = 0,
    stir = 0,
    /** The share of the separator that liquid fills in the picture. */
    caught = reading.separator.level,
    count = 0,
    first = 0,
    shown: PumpDrop = { x: valve.x, y: valve.y, part: 'valve', enthalpy: 0, pressure: 1 };

  const coils = coilsOf;
  const seed = () => {
    let next = 1;
    coils(reading).forEach(({ stock }, which) => {
      for (let k = 0; k < all; k++) {
        boiled[which * all + k] = stock.boiled[k];
        for (const [what, mass] of [
          [liquid, stock.liquid[k]],
          // The pipes at the compressor are filled as it is.
          [gas, k ? stock.gas[k] : 0],
        ] as const) {
          for (let n = Math.floor(mass / parcelMass + random()); n > 0 && next < parcels; n--) {
            put(next++, which, what, k + random(), stock.temperature[k]);
          }
        }
      }
    });
    kind.fill(bottled, next);
    ask(reading, 0, 0);
    coils(reading).forEach((own, which) => {
      const { length, port } = gasPipes[which],
        long = paces[which] > 0 || !joined[which] ? port : length,
        dense = close * (paces[which] > 0 ? roomGas(reading).tight : 1),
        warmth = (paces[which] > 0 ? reading.discharge : own.pipes.compressor).temperature;
      piped.fill(warmth, which * pipePieces, (which + 1) * pipePieces);
      for (let n = Math.round(dense * 2 * (pipe.low - 5) * long); n > 0 && next < parcels; n--) {
        pipeIn(next++, which, -random() * long, warmth);
      }
    });
    // The one to follow starts where it goes to the valve.
    put(0, hot, liquid, all - 1.2, reading.condenser.stock.temperature[all - 1]);
  };
  /** One of those from outside the machine, or undefined where it has none left. */
  function stored() {
    for (let n = 1; n < parcels; n++) {
      last = last > 1 ? last - 1 : parcels - 1;
      if (kind[last] === bottled) {
        return last;
      }
    }
  }
  let last = 0;
  const branch = createInjectionFlow(random);
  /** Puts one so far inside a coil's end, or below 0 so far outside it in its pipe. */
  function pipeIn(i: number, which: number, far: number, warmth: number) {
    put(i, which, eased, 1, warmth);
    hold[i] = far;
  }
  /** The coil that gets the squeezed gas now, or most of it. */
  const takes = () => +(!straight && paces[1] > paces[0]);
  /** The other coil has the higher pressure now: what boils and what turns liquid is seen in the other one. */
  function turnRound() {
    const cold = hot;
    hot = 1 - hot;
    for (let i = 0; i < parcels; i++) {
      if (side[i] === cold && kind[i] === inside) {
        kind[i] = kind[into[i]] === drop || kind[into[i]] === liquid ? liquid : gas;
      }
    }
    for (let i = 0; i < parcels; i++) {
      if (side[i] === cold && (kind[i] === bubble || kind[i] === drop)) {
        kind[i] = kind[i] === bubble ? gas : liquid;
      }
    }
    site.forEach((spot) => (spot.grows = -1));
    wave.fill(0);
    rush.fill(0);
  }
  /** Those at the cold coil's end, until they are enough for a particle. */
  const waiting: number[] = [];
  const used = () => (aboard ? mostParticles - empty.length : 0);
  /** What the gas is asked to do in this frame. */
  let order: GasOrder,
    /** Parcels to a square unit where it comes: the chamber takes in a drawn turn what the machine's does in that time. */
    close = 0;
  const ask = (now: HeatPumpReading, speed: number, seconds: number) => {
    close = (now.suctionDensity * slowed * heatPumpMachine.stroke) / (parcelMass * roomsOf(fitted).room);
    const { tight, suction, discharge } = roomGas(now),
      comes = now.compressorFlow / parcelMass,
      leaves = comes + (now.injection?.injected ?? 0) / parcelMass,
      paceIn = (half: number) => comes / close / (2 * (half - 5)),
      paceOut = (half: number) => leaves / close / tight / (2 * (half - 5));
    // More to each where liquid crowds them.
    bundle = Math.min(mostCarried, Math.ceil(roomOfOne * close * Math.max(1, used() / 1700)));
    const each = aboard ? aboard / used() : bundle,
      to = cupIn(now.slider),
      // A slide in a frame that takes no time is none.
      slides = seconds > 0 ? (to - cup) / seconds : 0;
    streams = paceIn(pipe.low);
    const { pressed, drawn } = now.turner,
      open = openings(now.slider);
    (['indoor', 'outdoor'] as const).forEach((place, which) => {
      const through = pressed[place] - drawn[place],
        // At rest hardly anything drifts to and fro, and nothing is seen to.
        comes = speed > 0 || Math.abs(through) > 2e-4 ? through : 0,
        gives = Math.max(0, -pressed[place]),
        // The gas in the pipe is as dense as what comes into it.
        dense = comes > 0 && pressed[place] > 0 ? tight : 1;
      paces[which] = Math.max(
        -mostPace,
        Math.min(mostPace, comes / parcelMass / close / dense / (2 * (pipe.low - 5))),
      );
      joined[which] = open[place].drawn > 0;
      crosses[which] = gives / Math.max(1e-9, gives + Math.max(0, drawn[place]));
    });
    order = {
      turn: turns % 1,
      rate: speed / slowed,
      usual: close / each,
      tight,
      flow: comes / each,
      leaves,
      streams,
      coast: paceOut(fourWay.port + 3),
      suction,
      discharge,
      marked,
      cup,
      slides,
      surface: straight ? undefined : surfaceIn(caught),
    };
    cup = to;
  };
  /** The compressor is filled anew, with parcels that were not in the machine. */
  function refill(now: HeatPumpReading, speed: number) {
    for (const them of carried) {
      them.splice(0).forEach((i) => (kind[i] = bottled));
    }
    fitted = now.compressor;
    empty = [];
    aboard = 0;
    marked = -1;
    trace = [];
    traced = [];
    ask(now, speed, 0);
    let all = evenGas(fitted, order);
    if (all.length > 0.9 * mostParticles) {
      // Gas squeezed as hard as in deep cold would take them all, and none could come in: more in each then.
      bundle = Math.min(mostCarried, Math.ceil((bundle * all.length) / 1700));
      order = { ...order, usual: close / bundle };
      all = evenGas(fitted, order);
    }
    for (let slot = mostParticles - 1; slot >= 0; slot--) {
      const them = carried[slot];
      while (slot < all.length && them.length < bundle) {
        const i = stored();
        if (i === undefined) {
          break;
        }
        kind[i] = held;
        them.push(i);
      }
      if (!them.length) {
        empty.push(slot);
      }
      aboard += them.length;
    }
    if (kind[0] === bottled) {
      // The one to follow was in the compressor that was taken out: it is in this one now.
      marked = carried.findIndex((them) => them.length);
      kind[carried[marked][0]] = bottled;
      carried[marked][0] = 0;
      kind[0] = held;
    }
    order = { ...order, marked };
    chip?.fill(
      fitted,
      carried.map((them, slot) => ({ ...(all[slot] ?? all[0]), carries: them.length })),
      order,
    );
  }
  /** The parcels of a particle go on in the pipe to the coil whose port they left by, so far past it and beside its middle. */
  function leave(slot: number, now: HeatPumpReading, far: number, aside: number, to = takes()) {
    // They lie as far apart as the gas about them.
    const wide = Math.sqrt(carried[slot].length / close / order.tight);
    for (const i of carried[slot].splice(0)) {
      aboard--;
      // None behind the port: from there all goes to the separator.
      pipeIn(i, to, Math.max(0, far) + wide * random() - gasPipes[to].port, now.discharge.temperature);
      height[i] = Math.max(0, Math.min(1, (1 - (aside + wide * (random() - 0.5)) / (pipe.low - 5)) / 2));
    }
    empty.push(slot);
    if (slot === marked) {
      marked = -1;
    }
  }
  /** The gas in the compressor and its pipes: `held` there, it is moved by its own pressure and the metal alone. */
  function press(now: HeatPumpReading, speed: number, seconds: number) {
    if (now.compressor !== fitted || !aboard) {
      refill(now, speed);
    }
    ask(now, speed, seconds);
    const news = chip?.news();
    if (news) {
      for (const { slot, x: px, y: py } of news.left) {
        // It may have been told twice.
        if (carried[slot].length) {
          // It went on at the pipe's pace since it was read.
          const ports = [fourWay.upper, straight ? fourWay.upper : fourWay.lower].map(
              (x) => px - x + compressor.x,
            ),
            to = straight ? 0 : +(Math.abs(ports[1]) < Math.abs(ports[0]));
          leave(slot, now, valveRoom.ends - py + order.coast * news.ago, ports[to], to);
          chip!.free(slot);
        }
      }
      inPress = news.drop ?? inPress;
      indicate(now, news);
      order = { ...order, marked };
    }
    // The branch's gas comes from outside, too: what it has is less than a gram.
    for (const at of branch.streams(now, order.turn, order.rate, seconds, bundle)) {
      const them = Array.from({ length: bundle }, stored).filter((i) => i !== undefined);
      them.forEach((i) => (kind[i] = held));
      if (!board(them, now, order.coast * seconds, (slot) => chip?.join(slot, at, order, them.length))) {
        them.forEach((i) => (kind[i] = bottled));
      }
    }
    chip?.run(order, seconds);
    // What goes between each coil and its pipe, which is more than the compressor moves while liquid comes along or the
    // four-way valve turns.
    coils(now).forEach(({ stock: { liquidFlow, gasFlow } }, which) => {
      lags[which] = Math.max(-mostLag, lags[which] + ((liquidFlow[0] + gasFlow[0]) / parcelMass) * seconds);
      for (; lags[which] > mostLag; lags[which]--) {
        const i = stored();
        if (i === undefined) {
          break;
        }
        pipeIn(i, which, random() * easing, piped[which * pipePieces]);
      }
    });
    draws += (now.compressorFlow / parcelMass) * seconds;
    // Thinner gas than the machine has there came through the pipes: the store has the rest.
    for (; draws > mostLag; draws--) {
      const i = stored();
      if (i === undefined) {
        break;
      }
      kind[i] = held;
      height[i] = random();
      waiting.push(i);
    }
    while (waiting.length >= bundle && (empty.length || !chip)) {
      // The straight pipe narrows down before the compressor.
      const half = straight ? pipes.halfLow - near : pipe.low - 5;
      enter(now, (1 - 2 * height[waiting[0]]) * half, streams * seconds);
    }
  }
  function indicate(now: HeatPumpReading, { turn, ways, holds }: GasNews) {
    const { low, high, tight } = roomGas(now),
      steps = traceSteps(fitted),
      whole = Math.log(tight);
    bars = [low, Math.min(1.3, Math.log(high / low) / whole)];
    if (fitted === 'turbo') {
      const rings = Array.from(ways).slice(gasPlaces.pocket);
      trace = rings.map((way, k) => ({
        room: (k + 0.5) / rings.length,
        denser: way * whole,
        seen: 1,
        at: turns,
      }));
      return;
    }
    traced = workingRooms(fitted, turn).map(({ places, room, since }) => {
      const k = Math.floor(since * steps),
        parcelsIn = places.reduce((sum, place) => sum + holds[place], 0),
        usual = close * room * roomsOf(fitted).room,
        // Its gas is what is in it by its room. Of a few that is no measure, nor where a scroll's room is open to the pipe.
        denser =
          usual < 20 || (fitted === 'scroll' && places[0] === gasPlaces.ahead)
            ? (whole * places.reduce((sum, place) => sum + ways[place], 0)) / places.length
            : Math.log(Math.max(1, parcelsIn) / usual),
        last = trace[k],
        before = last && turns - last.at < traceLasts ? last : { room, denser, seen: 0 },
        // Single turns shake: what is drawn is their mean.
        seen = Math.min(traceMean / steps, before.seen + 1);
      trace[k] = {
        room: before.room + (room - before.room) / seen,
        denser: before.denser + (denser - before.denser) / seen,
        seen,
        at: turns,
      };
      return { room, denser, seen, at: turns };
    });
    // Once it stands, its last turn tells nothing of the gas any more.
    if (!order.rate) {
      trace = [];
    }
  }
  /** What is known of the one to follow while it is in the compressor. */
  let inPress: GasNews['drop'];
  /** These go on as one particle, which `into` puts where they come in. */
  function board(them: readonly number[], now: HeatPumpReading, along: number, into: (slot: number) => void) {
    if (!chip) {
      // As many leave as come.
      do {
        oldest = (oldest + 1) % mostParticles;
      } while (!carried[oldest].length);
      leave(oldest, now, random() * along, (2 * random() - 1) * (pipe.low - 5));
    }
    const slot = empty.pop();
    if (slot === undefined) {
      return false;
    }
    carried[slot].push(...them);
    aboard += them.length;
    if (them.includes(0)) {
      marked = slot;
      inPress = undefined;
    }
    into(slot);
    return true;
  }
  /** Those that wait come into the separator. */
  function enter(now: HeatPumpReading, aside: number, along: number) {
    const them = waiting.slice(0, bundle);
    if (board(them, now, along, (slot) => chip?.enter(slot, aside, random() * along, order, them.length))) {
      waiting.splice(0, bundle);
    }
  }
  /**
   * Gas slows down inside a coil's end to the pace of the pipe, and goes on to the four-way valve: from there to the
   * separator, or through the chamber into the other coil's pipe while the valve is on its way. Where it comes, it gathers
   * pace inside.
   */
  function ease(i: number, now: HeatPumpReading, coilPace: number, seconds: number) {
    const which = side[i],
      { length, port } = gasPipes[which],
      pace = paces[which],
      comes = pace > 0,
      far = Math.max(0, hold[i] / easing),
      was = hold[i];
    if (was < -port) {
      // Past the chamber: in the cup and behind it all goes to the separator.
      hold[i] -= (soaked[i] ? 3 : 1) * Math.max(streams, -pace) * seconds;
    } else {
      const own = Math.abs(pace);
      // Drops hurry ahead, all at one pace: in the model they are in the separator as soon as they have left the coil.
      hold[i] +=
        !comes && soaked[i]
          ? -3 * Math.max(streams, own) * seconds
          : (comes ? 1 : -1) * (own + far * (Math.max(0, comes ? coilPace : -coilPace) - own)) * seconds;
      if (hold[i] < -port && !comes && !soaked[i] && random() < crosses[which]) {
        const to = 1 - which;
        if (paces[to] > 0) {
          side[i] = to;
          hold[i] = -gasPipes[to].port + (-port - hold[i]);
          age[i] = 0;
        } else if (i) {
          kind[i] = bottled;
        } else {
          hold[i] = -port;
        }
        return;
      }
    }
    if (hold[i] >= easing) {
      const { stock } = coils(now)[which];
      lags[which]--;
      place[i] = 1;
      // What the compressor drew as liquid may leave it wet.
      kind[i] =
        i && lags[which] < -mostLag
          ? bottled
          : soaked[i] ||
              random() * Math.max(0, stock.liquidFlow[1]) > (1 - random()) * Math.max(0, stock.gasFlow[1])
            ? liquid
            : gas;
      soaked[i] = 0;
      if (kind[i] === bottled) {
        lags[which]++;
      }
    } else if (hold[i] <= -length && soaked[i] && !straight) {
      kind[i] = falls;
      x[i] = separator.right - 6 - (1 - height[i]) * (separator.right - separator.open - 28);
      y[i] = separator.top;
      vy[i] = streams;
    } else if (hold[i] <= -length) {
      draws--;
      if (i && draws < -mostLag) {
        kind[i] = bottled;
        draws++;
      } else {
        kind[i] = held;
        waiting.push(i);
      }
    }
  }
  const put = (i: number, which: number, what: number, at: number, warmth: number) => {
    side[i] = which;
    kind[i] = what;
    soaked[i] = 0;
    place[i] = at;
    height[i] = random();
    celsius[i] = warmth;
    x[i] = coil.right - (at - 1) * cellWidth;
    age[i] = 1;
  };
  const columnAt = (which: number, at: number) =>
    which * levelColumns +
    Math.max(0, Math.min(levelColumns - 1, Math.floor((at - coil.left) / columnWidth)));

  /** Makes the liquid in a coil's columns stand as the model has it, and lets it slosh. */
  function slosh(now: HeatPumpReading, seconds: number) {
    lift.fill(0);
    for (let i = 0; i < parcels; i++) {
      if (kind[i] === bubble) {
        const r = sizeOf(i, now),
          from = columnAt(side[i], x[i] - r),
          to = columnAt(side[i], x[i] + r),
          each = (0.6 * Math.PI * r * r) / (to - from + 1) / columnWidth;
        for (let column = from; column <= to; column++) {
          lift[column] += each;
        }
      }
    }
    coils(now).forEach(({ cells: along, stock, ...here }, which) => {
      const start = which * levelColumns;
      // A bubble lifts what is about it, not only what is above it.
      for (let pass = 0; pass < 4; pass++) {
        let before = lift[start];
        for (let j = start + 1; j < start + levelColumns - 1; j++) {
          const own = lift[j];
          lift[j] = (before + 2 * own + lift[j + 1]) / 4;
          before = own;
        }
      }
      const full = (k: number) => {
        const { density } = along[k];
        // The liquid's part of the cell's room, its density being that of all of it.
        const part = stock.liquid[k + 1] / Math.max(1e-9, stock.liquid[k + 1] + stock.gas[k + 1]);
        return 2 * coil.half * liquidHeight((part * density) / here.liquidDensity);
      };
      const heights = which !== hot ? poolDepths(now.evaporator) : along.map((_, k) => full(k));
      for (let j = 0; j < levelColumns; j++) {
        const at = Math.max(0, Math.min(cells - 1, cells - ((j + 0.5) / levelColumns) * cells - 0.5)),
          k = Math.min(cells - 2, Math.floor(at)),
          asked = heights[k] + (at - k) * (heights[k + 1] - heights[k]);
        level[j] = asked;
      }
      // The cells are only as fine as the reckoning: their steps are no steps in the liquid.
      for (let pass = 0; pass < 24; pass++) {
        let before = level[0];
        for (let j = 0; j < levelColumns; j++) {
          const own = level[j];
          level[j] = (before + 2 * own + level[Math.min(levelColumns - 1, j + 1)]) / 4;
          before = own;
        }
      }
      for (let j = 0; j < levelColumns; j++) {
        // As the four-way valve has turned it takes its time: the pool is laid anew.
        base[start + j] +=
          (level[j] - base[start + j]) * Math.min(1, time ? (time - met < 2 ? 2.5 : 9) * seconds : 1);
      }
      if (which !== hot) {
        // Its waves are the pool's own.
        levels.set(base.subarray(start, start + levelColumns), start);
        return;
      }
      // More or less liquid than usual comes in at the valve's end: it runs through the coil as a wave.
      const coming = Math.abs(stock.liquidFlow[all - 1]);
      usual[which] += (coming - usual[which]) * Math.min(1, time ? 0.7 * seconds : 1);
      const surge = Math.max(-60, Math.min(60, 9000 * (coming - usual[which]))) * seconds,
        wide = 8;
      for (let j = 0; j < levelColumns; j++) {
        wave[start + j] += (j < wide ? surge : 0) - (surge * wide) / levelColumns;
      }
      const steps = Math.ceil(seconds / 0.012),
        dt = seconds / steps,
        gravity = 420;
      for (let step = 0; step < steps; step++) {
        const flow = which * (levelColumns + 1);
        for (let j = 1; j < levelColumns; j++) {
          const slope =
            (wave[start + j] + lift[start + j] - wave[start + j - 1] - lift[start + j - 1]) / columnWidth;
          rush[flow + j] = (rush[flow + j] - gravity * slope * dt) * (1 - 3 * dt);
        }
        for (let j = 1; j < levelColumns; j++) {
          const deep = Math.min(2 * coil.half, Math.max(0, (base[start + j] + base[start + j - 1]) / 2)),
            // No more than there is moves.
            moved = Math.max(-0.2 * deep, Math.min(0.2 * deep, (rush[flow + j] * deep * dt) / columnWidth));
          wave[start + j - 1] -= moved;
          wave[start + j] += moved;
        }
      }
      // Short waves die first.
      let before = wave[start];
      const calm = Math.min(0.24, 7 * seconds);
      for (let j = 1; j < levelColumns - 1; j++) {
        const own = wave[start + j];
        wave[start + j] += calm * (before - 2 * own + wave[start + j + 1]);
        before = own;
      }
      for (let j = 0; j < levelColumns; j++) {
        const deep = base[start + j],
          free = Math.min(1, deep / 6, (2 * coil.half - deep) / 6);
        levels[start + j] = Math.max(
          0,
          Math.min(2 * coil.half, deep + free * (wave[start + j] + lift[start + j])),
        );
      }
    });
  }
  /** Pushes the surface down here and up beside it. */
  const splash = (which: number, at: number, by: number) => {
    const column = columnAt(which, at),
      start = which * levelColumns,
      j = Math.max(start + 2, Math.min(start + levelColumns - 3, column));
    // As a dip with a rim, so that no edge stands in the water.
    [-0.25, -0.25, 0, 0.25, 0.5, 0.25, 0, -0.25, -0.25].forEach((part, n) => {
      const at = j + n - 4;
      if (at >= start && at < start + levelColumns) {
        wave[at] -= by * part;
      }
    });
  };

  /** Units: how large the bubble or drop is by what it holds. */
  function sizeOf(i: number, now: HeatPumpReading) {
    if (kind[i] === drop) {
      return 2.7 * Math.sqrt(holds[i] - 1 + Math.min(1, age[i] / 0.5));
    }
    const grown = age[i] < hold[i] ? Math.max(0.05, age[i] / hold[i]) : 1,
      // Half as wide as the same gas above the liquid, which is drawn too high beside it.
      whole = 0.5 * Math.sqrt((parcelMass * room) / coils(now)[side[i]].gasDensity / Math.PI);
    return Math.min(
      whole * Math.sqrt(holds[i] > 1 ? holds[i] : grown),
      Math.max(2, 0.45 * levels[columnAt(side[i], x[i])]),
    );
  }

  /** A parcel of liquid turns to gas: as a bubble at a warm place where heat comes in, or anywhere in the liquid where only the pressure fell. */
  function boil(i: number, k: number, now: HeatPumpReading) {
    const which = side[i],
      deep = levels[columnAt(which, x[i])];
    age[i] = 0;
    if (which !== hot || k === 0 || k === all - 1 || deep < 9) {
      kind[i] = gas;
      height[i] = 0;
      return;
    }
    const here = coils(now)[which],
      over = here.wall[k - 1] - here.boiling,
      from = (k - 1) * sitesPerCell;
    let active = 0,
      best = from + Math.floor(random() * sitesPerCell);
    for (let n = from; n < from + sitesPerCell; n++) {
      // Any of the warm ones, as likely as the others.
      if (over > site[n].needs && random() * ++active < 1) {
        best = n;
      }
    }
    const spot = site[best],
      host = spot.grows;
    kind[i] = bubble;
    holds[i] = 1;
    if (host >= 0 && kind[host] === bubble && age[host] < hold[host] && holds[host] < spot.most) {
      // It goes on growing there.
      kind[i] = inside;
      into[i] = host;
      holds[host]++;
      return;
    }
    // The heat that comes in is shared among them, so little heat grows them slowly.
    const rate = Math.max(0, here.heat[k - 1]) / 370 / parcelMass / Math.max(1, active);
    spot.grows = i;
    spot.most = 1 + Math.floor(6 * random() ** 4);
    hold[i] = Math.max(0.12, Math.min(1.6, (0.7 + 0.9 * spot.most * random()) / Math.max(rate, 0.1)));
    x[i] = spot.x;
    y[i] = middles[which] + coil.half - spot.up * deep;
    vy[i] = 0;
  }
  /** A parcel of gas turns liquid: on the cold wall where it is. */
  function condense(i: number, k: number) {
    if (side[i] !== hot || k === 0 || k === all - 1) {
      kind[i] = liquid;
      return;
    }
    kind[i] = drop;
    age[i] = 0;
    holds[i] = 1;
    hold[i] = 0.4 + 1.1 * random();
    vy[i] = 0;
  }

  /** Where the machine is filled or emptied, at the upper coil's pipe to the valve, parcels come in or go. */
  function fill(now: HeatPumpReading) {
    const [{ stock }] = coils(now),
      mass = coils(now).reduce((sum, { stock: { liquid: wet, gas: dry } }) => {
        const own = (all: number, kg: number, k: number) => all + (k ? kg : 0);
        return sum + wet.reduce(own, 0) + dry.reduce(own, 0);
      }, 0);
    let lacks = mass / parcelMass;
    for (let i = 0; i < parcels; i++) {
      lacks -= +(kind[i] !== bottled && kind[i] !== held && kind[i] !== eased && kind[i] !== falls);
    }
    // They go where the model has them and the picture not yet.
    const off = [4, 3, 2, 1].map((n) => {
        const k = all - n;
        return (stock.liquid[k] + stock.gas[k]) / parcelMass - counted[0][k] - counted[1][k];
      }),
      most = () => off.indexOf(lacks > 0 ? Math.max(...off) : Math.min(...off));
    let cell = most();
    for (let i = 1; i < parcels && Math.abs(lacks) > 2; i++) {
      const k = all - 4 + cell;
      if (lacks > 0 && kind[i] === bottled) {
        put(i, 0, liquid, k + random(), stock.temperature[k]);
        lacks--;
        off[cell]--;
        cell = most();
      } else if (lacks < 0 && kind[i] === liquid && !side[i] && Math.floor(place[i]) === k) {
        kind[i] = bottled;
        lacks++;
        off[cell]++;
        cell = most();
      }
    }
  }

  /** It wanders across its layer. */
  function wander(i: number, lively: number, seconds: number) {
    drift[i] += -2.2 * drift[i] * seconds + lively * (random() - 0.5) * Math.sqrt(seconds);
    height[i] += drift[i] * seconds;
    if (height[i] < 0 || height[i] > 1) {
      height[i] = Math.min(1, Math.abs(height[i]) < 1 ? Math.abs(height[i]) : 2 - height[i]);
      drift[i] *= -0.6;
    }
  }
  /** Gas in the coils and in their pipes to the compressor goes from where it is dense to where it is thin. */
  function even(seconds: number) {
    const loose = (i: number) => (kind[i] === eased && !soaked[i]) || (kind[i] === gas && place[i] < all - 1),
      /** Between which two fields and lanes one is, and how far on to the second. */
      spot = (i: number) => {
        const far = kind[i] === eased ? hold[i] : easing + (place[i] - 1) * cellWidth,
          u = Math.max(0, Math.min(fields - 1.001, (far + longest) / fieldLong - 0.5)),
          v = Math.max(0, Math.min(lanes - 1.001, height[i] * lanes - 0.5)),
          [m, n] = [Math.floor(u), Math.floor(v)];
        return { far, at: (side[i] * fields + m) * lanes + n, f: u - m, g: v - n };
      };
    crowd.fill(0);
    for (let i = 0; i < parcels; i++) {
      if (loose(i)) {
        const { at, f, g } = spot(i);
        crowd[at] += (1 - f) * (1 - g);
        crowd[at + 1] += (1 - f) * g;
        crowd[at + lanes] += f * (1 - g);
        crowd[at + lanes + 1] += f * g;
      }
    }
    for (let i = 0; i < parcels; i++) {
      if (!loose(i)) {
        continue;
      }
      const { far, at, f, g } = spot(i),
        [a, b, c, d] = [crowd[at], crowd[at + 1], crowd[at + lanes], crowd[at + lanes + 1]],
        dense = (1 - f) * ((1 - g) * a + g * b) + f * ((1 - g) * c + g * d) + 1,
        gap =
          far < 0
            ? 2 * (pipe.low - 5)
            : Math.max(12, 2 * coil.half - levels[columnAt(side[i], coil.right - far)]),
        lane = gap / lanes,
        // No further than half a field at once.
        across = (-spreads.across * seconds * ((1 - f) * (b - a) + f * (d - c))) / dense / lane,
        along = (-spreads.along * seconds * ((1 - g) * (c - a) + g * (d - b))) / dense / fieldLong,
        ends = paces[side[i]] > 0 || !joined[side[i]] ? gasPipes[side[i]].port : gasPipes[side[i]].length;
      height[i] = Math.max(0, Math.min(1, height[i] + Math.max(-lane / 2, Math.min(lane / 2, across)) / gap));
      // Beyond the pipe's ends the gas is counted by others.
      if (far < -fieldLong && far > fieldLong - ends) {
        hold[i] = far + Math.max(-fieldLong / 2, Math.min(fieldLong / 2, along));
      }
    }
  }

  function move(now: HeatPumpReading, speed: number, seconds: number) {
    fill(now);
    even(seconds);
    const both = coils(now),
      // The coil that the liquid's valve sprays into.
      thin = +(both[0].pressure > both[1].pressure);
    counted[0].fill(0);
    counted[1].fill(0);
    for (let i = 0; i < parcels; i++) {
      const what = kind[i];
      if (what !== held && what !== bottled && what !== eased && what !== falls) {
        const k = side[i] * all + Math.max(0, Math.min(all - 1, Math.floor(place[i])));
        counted[what === liquid || what === drop || (what === inside && kind[into[i]] === drop) ? 0 : 1][k]++;
      }
    }
    // Behind the valve it is as fast as the pressure that drives it makes it, and slows down over its way: how far it is
    // from the valve after some seconds, in cells.
    const push = 0.9 * Math.sqrt(both[1 - thin].pressure - both[thin].pressure),
      jetted = (far: number, pace: number, seconds: number) =>
        Math.log((Math.exp(6 * far) + push) * Math.exp(6 * pace * seconds) - push) / 6;
    // Cells a second at each face, by coil and phase.
    const speeds = both.map(({ stock }, which) => {
      short[0] = 0;
      for (let k = 0; k < all; k++) {
        const cell = which * all + k,
          there = parcelMass * (counted[0][cell] + counted[1][cell]);
        // The pipe at the compressor holds what the drawn compressor takes.
        short[k + 1] = k ? short[k] + stock.liquid[k] + stock.gas[k] - there : 0;
        // What nothing was there for is dropped after a few parcels.
        owed[cell] = Math.max(
          -3 * parcelMass,
          Math.min(3 * parcelMass, owed[cell] + stock.boiled[k] - boiled[cell]),
        );
        boiled[cell] = stock.boiled[k];
        amiss[cell] += 2.5 * seconds * (stock.gas[k] - owed[cell] - parcelMass * counted[1][cell]);
        // More than is owed at most: else drops would go on forming where the model has gas again.
        amiss[cell] = Math.max(-5 * parcelMass, Math.min(5 * parcelMass, amiss[cell]));
      }
      // A parcel more or less is only their coarseness.
      const lack = short.map((mass) => Math.sign(mass) * Math.max(0, Math.abs(mass) - 1.5 * parcelMass));
      const of = (flow: readonly number[], mass: readonly number[], late: number) =>
        mass.map((kilograms, k) => {
          const least = Math.max(kilograms, 0.7 * parcelMass),
            whole = Math.max(stock.liquid[k] + stock.gas[k], parcelMass);
          return [0, 1].map((n) =>
            Math.max(-45, Math.min(45, flow[k + n] / least - (2.5 * (lack[k + n] + late)) / whole)),
          );
        });
      return [
        of(stock.liquidFlow, stock.liquid, 0),
        // A coil's gas hurries on when less has left it than in the model.
        of(stock.gasFlow, stock.gas, paces[which] > 0 ? 0 : -Math.min(0, lags[which]) * parcelMass),
      ];
    });
    first = (first + 977) % parcels;
    const bubbles: number[] = [],
      drops: number[] = [],
      breath = Math.sqrt(seconds);
    for (let n = 0; n < parcels; n++) {
      const i = (first + n) % parcels;
      if (kind[i] === held || kind[i] === bottled) {
        continue;
      }
      age[i] += seconds;
      if (kind[i] === eased) {
        // The coil's own gas comes to its end the slower the closer it gets there.
        ease(i, now, speeds[side[i]][1][1][0] * cellWidth * (1 - (2 * easing) / gives), seconds);
        if (kind[i] === eased && !soaked[i]) {
          wander(i, speed > 0 ? 3.2 : 0, seconds);
        }
        continue;
      }
      if (kind[i] === falls) {
        vy[i] += 700 * seconds;
        y[i] += vy[i] * seconds;
        if (y[i] > compressor.y + (order.surface ?? 0)) {
          kind[i] = i ? bottled : held;
          stirred++;
          if (!i) {
            // The one to follow goes on with the gas.
            waiting.push(i);
          }
        }
        continue;
      }
      if (kind[i] === inside) {
        const host = into[i];
        if (kind[host] === gas || kind[host] === liquid || kind[host] === bottled) {
          // Its bubble has burst, or its drop has run into the liquid.
          kind[i] = kind[host] === gas ? gas : liquid;
          height[i] = height[host];
          age[i] = 0;
        }
        x[i] = x[host] + (kind[i] === inside ? 0 : 16 * (tone[i] - 0.5));
        y[i] = y[host];
        place[i] = 1 + (coil.right - x[i]) / cellWidth;
        side[i] = side[host];
        continue;
      }
      let which = side[i];
      const k = Math.max(0, Math.min(all - 1, Math.floor(place[i]))),
        cell = which * all + k,
        // In a machine at rest the one to follow stays what it is: it would jump only to set the count right.
        asked = owed[cell] + (i || speed > 0 ? amiss[cell] : 0);
      if (kind[i] === liquid && asked > parcelMass) {
        const real = owed[cell] > 0.5 * parcelMass;
        (real ? owed : amiss)[cell] -= parcelMass;
        if (real) {
          boil(i, k, now);
        } else {
          kind[i] = gas;
          age[i] = 0;
        }
      } else if (
        kind[i] === gas &&
        asked < -parcelMass &&
        // Only to set the count right none turns liquid where the model has only gas: it would lie there for good.
        (owed[cell] < -0.5 * parcelMass || both[which].stock.liquid[k] > parcelMass)
      ) {
        const real = owed[cell] < -0.5 * parcelMass;
        (real ? owed : amiss)[cell] += parcelMass;
        if (real) {
          condense(i, k);
        } else {
          kind[i] = liquid;
        }
      }
      celsius[i] += (both[which].stock.temperature[k] - celsius[i]) * Math.min(1, 7 * seconds);
      const what = kind[i],
        [low, high] = speeds[which][what === liquid || what === drop ? 0 : 1][k],
        inCell = place[i] - k;
      let fast = low + (high - low) * inCell;
      const floor = middles[which] + coil.half;
      if (what === bubble) {
        bubbles.push(i);
        const r = sizeOf(i, now),
          loose = age[i] > hold[i];
        if (loose) {
          const [a, b] = speeds[which][0][k];
          vy[i] += (-14 - 3.4 * r - vy[i]) * Math.min(1, 6 * seconds);
          y[i] += vy[i] * seconds;
          x[i] -= (a + (b - a) * inCell) * cellWidth * seconds + 14 * (random() - 0.5) * breath;
          x[i] = Math.max(coil.left + r, Math.min(coil.right - r, x[i]));
        }
        y[i] = Math.min(y[i], floor - r);
        place[i] = 1 + (coil.right - x[i]) / cellWidth;
        const surface = floor - levels[columnAt(which, x[i])];
        if (loose && x[i] >= coil.right - r) {
          // The stream takes it along into the pipe, where it is gas among gas.
          kind[i] = gas;
          age[i] = 0;
        } else if (y[i] - r < surface) {
          if (loose || r > 5 || y[i] < surface) {
            // It bursts at the surface.
            kind[i] = gas;
            height[i] = 0.03;
            drift[i] = 0.5;
            age[i] = 0;
            splash(which, x[i], 0.3 * r);
          }
        }
        continue;
      }
      if (what === drop) {
        drops.push(i);
        if (age[i] > hold[i] || holds[i] > 3) {
          vy[i] += (30 + 26 * sizeOf(i, now) - vy[i]) * Math.min(1, 4 * seconds);
          y[i] += vy[i] * seconds;
        }
        const level = levels[columnAt(which, x[i])];
        // It has fallen in, or the liquid has come up to the wall it hangs on.
        if (y[i] > floor - level - 1 || level > 2 * coil.half - 8) {
          splash(which, x[i], 0.4 * holds[i]);
          kind[i] = liquid;
          height[i] = 0.9;
          drift[i] = -0.3;
        }
        continue;
      }
      if (i === 0 && speed === 0 && Math.abs(now.valveFlow) < 1e-5) {
        // At rest it stays where it is, too.
        fast = 0;
      }
      place[i] =
        which === thin && k === all - 1 && fast < 0
          ? all - jetted(all - place[i], -fast, seconds)
          : place[i] + fast * seconds;
      if (place[i] < 1 && paces[which] > 0) {
        // The pipe to the compressor has its own.
        place[i] = 1;
      } else if (place[i] < 1) {
        lags[which]++;
        // Liquid that leaves is seen in the pool, not as a speck of gas.
        soaked[i] = +(kind[i] === liquid);
        kind[i] = eased;
        hold[i] = easing - (1 - place[i]) * cellWidth * (1 - (2 * easing) / gives);
        if (soaked[i]) {
          // Many leave in one frame, all from the bottom: spread over its way and the pipe they are no row.
          hold[i] -= 3 * streams * seconds * random();
          height[i] = random();
        }
        continue;
      }
      if (place[i] >= all) {
        // What the branch for injection takes is seen there, and not one of these any more.
        const taken = which === hot ? (now.injection?.branch ?? 0) : 0;
        if (i && taken && random() * (taken + now.valveFlow) < taken) {
          kind[i] = bottled;
          continue;
        }
        // Through the valve, where a part of it flashes to gas.
        which = side[i] = 1 - which;
        const { stock } = both[which],
          flow = Math.abs(stock.liquidFlow[all] + stock.gasFlow[all]);
        kind[i] = random() * flow < Math.abs(stock.gasFlow[all]) ? gas : liquid;
        // Any time in this picture it may have come through: on a slow screen they would come in rows.
        const pace = Math.abs(speeds[which][kind[i] === liquid ? 0 : 1][all - 1][1]);
        place[i] = all - Math.min(0.9, jetted(0, pace, random() * seconds)) - 0.001;
        celsius[i] = both[which].boiling;
        height[i] = random();
        age[i] = 0;
      }
      if (kind[i] === liquid && i % liquidShown && place[i] < all - 1) {
        continue;
      }
      // Gas more than liquid.
      wander(i, (kind[i] === gas ? 3.2 : 0.5) * Math.min(1, 4 * Math.abs(fast)), seconds);
    }
    amalgamate(bubbles, now, 0.55);
    amalgamate(drops, now, 1);
  }
  /** Bubbles that touch become one, and so do drops. */
  function amalgamate(list: readonly number[], now: HeatPumpReading, near: number) {
    for (let a = 0; a < list.length; a++) {
      const i = list[a];
      if (kind[i] < bubble || kind[i] > drop) {
        continue;
      }
      const r = sizeOf(i, now);
      for (let b = a + 1; b < list.length; b++) {
        const j = list[b],
          dx = x[i] - x[j],
          dy = y[i] - y[j];
        if (dx > 24 || dx < -24 || dy > 24 || dy < -24 || kind[j] !== kind[i] || side[i] !== side[j]) {
          continue;
        }
        const reach = near * (r + sizeOf(j, now));
        if (dx * dx + dy * dy < reach * reach && holds[i] + holds[j] < 17) {
          const whole = holds[i] + holds[j];
          x[i] = (x[i] * holds[i] + x[j] * holds[j]) / whole;
          y[i] = (y[i] * holds[i] + y[j] * holds[j]) / whole;
          holds[i] = whole;
          age[i] = Math.max(age[i], age[j], 0.5);
          kind[j] = inside;
          into[j] = i;
          // What it had taken in goes along.
          for (let m = 0; m < parcels && holds[j] > 1; m++) {
            if (kind[m] === inside && into[m] === j) {
              into[m] = i;
            }
          }
        }
      }
    }
  }

  /** Size, kind, warmth and how well it is seen, of liquid that the gas carries along. */
  const wetAs = (i: number) => [1.1 + 1.9 * tone[i] ** 2, grainKinds.droplet, celsius[i], 0.9] as const;
  const warmths = new Float32Array(2 * pipePieces),
    many = new Uint16Array(2 * pipePieces);
  function draw(now: HeatPumpReading, speed: number, opening: number, seconds: number) {
    let at = 0;
    const add = (
      px: number,
      py: number,
      wayX: number,
      wayY: number,
      size: number,
      what: number,
      warmth: number,
      seen: number,
    ) => {
      if (at >= grains.length) {
        return;
      }
      grains[at++] = px;
      grains[at++] = py;
      grains[at++] = wayX;
      grains[at++] = wayY;
      grains[at++] = size;
      grains[at++] = what;
      grains[at++] = warmth;
      grains[at++] = seen;
    };
    const both = coils(now),
      thin = +(both[0].pressure > both[1].pressure),
      wide = both.map(({ gasDensity }) => Math.sqrt((parcelMass * room) / gasDensity / Math.PI));
    warmths.fill(0);
    many.fill(0);
    for (let i = 0; i < parcels; i++) {
      const what = kind[i];
      if (what === inside || what === held || what === bottled) {
        continue;
      }
      if (what === eased && hold[i] < 0) {
        // In the pipe to the four-way valve.
        const { table, steps, length, port, hidden } = gasPipes[side[i]],
          along = Math.min(length - 0.01, -hold[i]),
          share = (along / length) * steps,
          m = Math.floor(share),
          f = share - m,
          mix = (n: number) => table[4 * m + n] + f * (table[4 * m + 4 + n] - table[4 * m + n]),
          off =
            (2 * height[i] - 1) *
            (!straight && along > port && along < length - downLength ? 13 : pipe.low - 5),
          [before, above] = [x[i], y[i]];
        x[i] = mix(0) - off * mix(3);
        y[i] = mix(1) + off * mix(2);
        if (along < port) {
          const piece = side[i] * pipePieces + Math.floor((along / port) * pipePieces);
          warmths[piece] += celsius[i];
          many[piece]++;
        }
        const behind =
            (along > hidden[0] && along < hidden[1]) ||
            (!straight &&
              along > length - backLength + inCup - fourWay.bend &&
              along < length - downLength &&
              y[i] > hides[0]),
          jump = Math.abs(x[i] - before) + Math.abs(y[i] - above) > 60,
          trail = jump || age[i] < 0.03 ? 0 : roomTrail / Math.max(0.004, seconds);
        if (!behind && soaked[i]) {
          add(x[i], y[i], 0.5 * trail * (x[i] - before), 0.5 * trail * (y[i] - above), ...wetAs(i));
        } else if (!behind) {
          const most = 24,
            // One that has just come has no way behind it yet, but goes on along the pipe.
            fresh = age[i] < 0.03 && !soaked[i] ? -roomTrail * paces[side[i]] : 0,
            [wayX, wayY] = [
              fresh * mix(2) + trail * (x[i] - before),
              fresh * mix(3) + trail * (y[i] - above),
            ],
            short = Math.min(1, most / Math.max(1, Math.hypot(wayX, wayY))),
            // Where a pipe bends over towards the eye, they turn round.
            bends =
              straight || x[i] < fourWay.back - pipe.low
                ? 1
                : Math.max(0, Math.min(1, (y[i] - fourWay.bend - 14) / 20));
          add(
            x[i],
            y[i],
            wayX * short,
            wayY * short,
            // As the chip draws the gas in the valve and the compressor.
            0.5 + 0.6 * tone[i],
            grainKinds.gas,
            celsius[i],
            bends * (0.08 + 0.55 * tone[i] ** 2),
          );
        }
        continue;
      }
      if (what === falls) {
        add(x[i], y[i], 0, 0.03 * vy[i], ...wetAs(i));
        continue;
      }
      if (what === eased) {
        const which = side[i],
          far = hold[i] / easing,
          smooth = far * far * (3 - 2 * far),
          before = x[i],
          px = coil.right - hold[i],
          deep = levels[columnAt(which, px)],
          high = middles[which] + coil.half - deep - 3 - (2 * coil.half - deep - 6) * height[i],
          narrow = middles[which] + (1 - 2 * height[i]) * (pipe.low - 5),
          old = y[i],
          trail = ((age[i] < 0.03 ? 0 : 1) * ((1 - far) * roomTrail + 0.03 * far)) / Math.max(0.004, seconds);
        x[i] = px;
        y[i] = narrow + (high - narrow) * smooth;
        const wayX = Math.max(-40, Math.min(40, trail * (px - before))),
          wayY = Math.max(-10, Math.min(10, trail * (y[i] - old)));
        if (soaked[i]) {
          continue;
        }
        for (let n = 0; n < grainsOfGas; n++) {
          const a = (tone[i] * 7919 * (n + 1)) % 1,
            b = (tone[i] * 6007 * (n + 1)) % 1,
            apart = n ? 0.4 * smooth : 0;
          add(
            px + (2 * a - 1) * 2.4 * wide[which] * apart,
            y[i] + (2 * b - 1) * 1.2 * wide[which] * apart,
            wayX,
            wayY,
            0.6 + 0.8 * b,
            grainKinds.gas,
            celsius[i],
            (n ? far : 1) * 0.33 * (0.5 + a),
          );
        }
        continue;
      }
      const which = side[i],
        at0 = x[i],
        up0 = y[i];
      if (what === bubble || what === drop) {
        const r = sizeOf(i, now);
        add(
          at0,
          up0,
          0,
          what === drop ? 0.07 * vy[i] : 0,
          r,
          what === drop ? 2 : 1,
          celsius[i],
          Math.min(1, 8 * age[i]),
        );
        continue;
      }
      const k = place[i],
        spray = what === liquid && which === thin && k >= all - 1;
      if (what === liquid && !spray && i && (which !== hot || i % liquidShown)) {
        continue;
      }
      let half = 0,
        low = 0,
        acrossX = 0,
        acrossY = 1,
        most = 80;
      if (k >= all - 1) {
        const { table, steps } = liquidPipes[which],
          share = Math.min(0.9999, k - all + 1) * steps,
          m = Math.floor(share),
          f = share - m,
          from = 4 * m,
          mix = (n: number) => table[from + n] + f * (table[from + 4 + n] - table[from + n]);
        half = (which ? pipe.low : pipe.high) - 5;
        // Behind the gap the jet is as narrow as the gap, and widens.
        const fan = which === thin ? Math.min(1, 0.1 + 0.4 * Math.sqrt(opening) + 2.4 * (all - k)) : 1,
          off = (2 * height[i] - 1) * half * fan;
        x[i] = mix(0) - off * mix(3);
        y[i] = mix(1) + off * mix(2);
        acrossX = -mix(3);
        acrossY = mix(2);
        // Short in a bend: a streak is straight.
        most =
          Math.abs(table[from + 6] - table[from + 2]) + Math.abs(table[from + 7] - table[from + 3]) > 0.001
            ? 14
            : 46;
        half *= fan;
      } else {
        const left = (k - 1) * cellWidth;
        x[i] = coil.right - left - (what === gas && left < gives ? easing * (1 - left / gives) ** 2 : 0);
        const deep = levels[columnAt(which, x[i])],
          floor = middles[which] + coil.half;
        half = Math.max(0, what === liquid ? deep / 2 - 3 : coil.half - deep / 2 - 3);
        low = floor - (what === liquid ? 3 : deep + 3);
        y[i] = low - 2 * half * height[i];
        acrossY = -1;
      }
      const inPipe = k >= all - 1,
        jumped =
          age[i] < 0.03 ||
          (at0 > coil.left && at0 < coil.right) === inPipe ||
          Math.abs(x[i] - at0) + Math.abs(y[i] - up0) > 400 * Math.max(0.02, seconds) + 120,
        // As far as the eye blurs it.
        trail = jumped ? 0 : 0.03 / Math.max(0.004, seconds);
      let wayX = trail * (x[i] - at0),
        wayY = trail * (y[i] - up0);
      if (!inPipe) {
        // Its way along the coil; how the surface below lifts it is no wind.
        wayY *= 0.12;
      }
      const long = Math.hypot(wayX, wayY);
      if (long > most) {
        wayX *= most / long;
        wayY *= most / long;
      }
      if (what === liquid) {
        if (spray) {
          add(x[i], y[i], wayX, wayY, 0.9 + 1.7 * tone[i] ** 2, grainKinds.droplet, celsius[i], 0.9);
        } else if (which === hot) {
          // A long soft thread along its way.
          const long = k > 1 && k < all - 1 ? 70 + 130 * tone[i] : 0;
          add(
            x[i],
            y[i],
            wayX + (wayX < 0 ? -long : long),
            wayY,
            3 + 3 * tone[i],
            grainKinds.liquid,
            celsius[i],
            tone[i],
          );
        }
        continue;
      }
      // Fine grains all over the room that the parcel takes.
      const froth = which === thin && k >= all - 1,
        seen = Math.min(1, 6 * age[i]) * (which === hot ? 0.36 : 0.3),
        own = height[i];
      for (let n = 0; n < grainsOfGas; n++) {
        const a = (tone[i] * 7919 * (n + 1)) % 1,
          b = (tone[i] * 6007 * (n + 1)) % 1,
          along = (2 * a - 1) * 2.4 * wide[which],
          // It stays between the liquid and the wall.
          free = own + ((b - 0.5) * 2.4 * wide[which]) / Math.max(8, half),
          at1 = free < 0 ? -free : free > 1 ? 2 - free : free,
          off = 2 * half * (Math.max(0, Math.min(1, at1)) - own);
        add(
          x[i] + acrossX * off + (acrossX ? acrossY * along * 0.6 : along),
          y[i] + acrossY * off + (acrossX ? -acrossX * along * 0.6 : 0),
          froth ? 0 : wayX,
          froth ? 0 : wayY,
          froth ? 2 + 3 * b : 0.6 + 0.8 * b,
          froth ? grainKinds.bubble : grainKinds.gas,
          celsius[i],
          froth ? 0.9 : seen * (0.5 + a),
        );
      }
    }
    branch.draw(now.injection, now.compressor, seconds, add);
    count = at / grainFloats;
    many.forEach((of, piece) => {
      if (of) {
        piped[piece] = warmths[piece] / of;
      }
    });
  }

  function collect(now: HeatPumpReading, seconds: number) {
    const { level } = now.separator;
    stir += (Math.min(1, stirred / Math.max(0.004, seconds) / 600) - stir) * Math.min(1, 4 * seconds);
    stirred = 0;
    // The model's liquid is there at once. Here it takes its way through the pipes, and nothing rises before it comes.
    if (level < caught || stir > 0.01) {
      caught += (level - caught) * Math.min(1, seconds);
    }
  }
  function follow(now: HeatPumpReading, seconds: number) {
    if (kind[0] === held) {
      const { low, high } = roomGas(now);
      if (inPress) {
        const { squeezed } = inPress;
        shown = {
          x: inPress.x,
          y: inPress.y,
          part: inPress.place && inPress.place !== gasPlaces.separator ? 'compressor' : 'evaporator',
          enthalpy: now.suction + squeezed * (now.discharge.enthalpy - now.suction),
          pressure: low * (high / low) ** squeezed,
        };
      }
      return;
    }
    const at = kind[0] === inside ? into[0] : 0,
      here = coils(now)[side[0]],
      warm = side[0] === hot,
      /** On its way to a coil, as the squeezed gas that the compressor gives. */
      comes = paces[side[0]] > 0,
      outside = (kind[0] === eased && hold[0] < 0) || kind[0] === falls,
      k = place[0],
      c = Math.max(0, Math.min(cells - 1.001, k - 1.5)),
      n = Math.floor(c),
      state = outside
        ? comes
          ? now.discharge
          : here.pipes.compressor
        : k >= all - 1
          ? here.pipes.valve
          : {
              enthalpy:
                here.cells[n].enthalpy + (c - n) * (here.cells[n + 1].enthalpy - here.cells[n].enthalpy),
            },
      ease = Math.min(1, 6 * seconds);
    shown = {
      x: x[at],
      y: y[at],
      part: comes && outside ? 'compressor' : k >= all - 1 ? 'valve' : warm ? 'condenser' : 'evaporator',
      enthalpy: shown.enthalpy ? shown.enthalpy + (state.enthalpy - shown.enthalpy) * ease : state.enthalpy,
      pressure: shown.pressure * (here.pressure / shown.pressure) ** ease,
    };
  }

  seed();
  return {
    grains,
    levels,
    piped,
    count: () => count,
    turns: () => turns,
    separator: () => ({
      level: caught,
      stir,
      full: straight || caught > heatPumpMachine.separator.opening - 0.03,
    }),
    run: () => run,
    inCompressor: () => parcelMass * (aboard + waiting.length),
    fans: () => (0.8 * time) % 1,
    port: branch.port,
    drop: () => shown,
    indicator() {
      const [low, power] = bars,
        point = ({ room, denser }: Squeezed): IndicatorPoint => [room, low * Math.exp(power * denser)];
      return {
        line: trace.flatMap((spot) => (spot && turns - spot.at < traceLasts ? [point(spot)] : [])),
        now: traced.map(point),
      };
    },
    census: () => ({
      liquid: [...counted[0]].map((many) => many * parcelMass),
      gas: [...counted[1]].map((many) => many * parcelMass),
      bubbles: kind.reduce((sum, what) => sum + +(what === bubble), 0),
      drops: kind.reduce((sum, what) => sum + +(what === drop), 0),
    }),
    start(gas) {
      chip = gas;
      aboard = 0;
    },
    advance(now, speed, opening, seconds, litres = 0) {
      // Drawn in the flow's own proportion: as fast as the eye can follow at the fastest.
      run[0] += 14 * litres * seconds;
      run[1] += 190 * seconds;
      run[2] += 55 * seconds;
      run[3] = (run[3] + 0.05 * litres * seconds) % 1;
      const spun = (speed / slowed) * seconds;
      if (now.heating !== !hot) {
        turnRound();
        met = time;
      }
      press(now, speed, seconds);
      turns += spun;
      slosh(now, seconds);
      time += seconds;
      move(now, speed, seconds);
      branch.advance(now.injection, now.compressor, seconds);
      collect(now, seconds);
      draw(now, speed, opening, seconds);
      follow(now, seconds);
    },
  };
}

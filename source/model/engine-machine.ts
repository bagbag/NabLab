import type { Rod } from './engine-crank';
import type { Valve } from './engine-gas';
import type { ExhaustSizes } from './exhaust-line';

/**
 * The engines that one can put on the bench: what is of iron, and what a bench needs to run it. How the fuel comes in is
 * another choice (`petrol-run.ts`); each fuel system works on each engine. SI units; angles in radians from the top where it
 * fires, speeds in turns a minute.
 */
export type Machine = Readonly<{
  bore: number;
  crank: Rod;
  /** How its valves are worked, which the picture draws: by cams over the head, or by pushrods and rockers. */
  gear: 'overhead' | 'pushrods';
  /** Height of the round roof over the bore's rim, and how far under its top the plug's gap is. */
  roof: number;
  plug: number;
  /** The diesel has a flat head and this bowl in its piston: m³ and m across; its nozzle's holes and m across each. */
  bowl: Readonly<{ volume: number; across: number }>;
  nozzle: Readonly<{ holes: number; across: number }>;
  /** The petrol's direct injector: its holes and m across each. */
  direct: Readonly<{ holes: number; across: number }>;
  /** m² of the gap past the warm rings. */
  leak: number;
  intake: Valve;
  exhaust: Valve;
  /** kg that move with each valve; N of its spring while it is shut, and N more for each m that it opens. */
  train: Readonly<{
    mass: Readonly<{ intake: number; exhaust: number }>;
    spring: Readonly<{ shut: number; more: number }>;
  }>;
  pipes: Readonly<{
    /** m: from the mouth to the throttle, and from there to the valve; how wide, there and at the port. */
    intake: Readonly<{ before: number; behind: number; bore: number; port: number }>;
    exhaust: ExhaustSizes;
    /** m² of the open throttle. */
    throttle: number;
    slice: Readonly<{ intake: number; exhaust: number }>;
  }>;
  /** What stands between mouth and throttle and in the exhaust where one boosts it (`model/engine-boost.ts`):
   * the turbo (`turbo` below) and the belt-driven compressor: m³ a turn, its turns to the crank's one, m² of the
   * gaps past its rotors and of its bypass. */
  boost: Turbo &
    Readonly<{
      fittings: TurboFittings;
      belt: Readonly<{ turn: number; ratio: number; leak: number; bypass: number }>;
      /** bar of gauge that the desk's limit goes to at most, and what it begins with, as one chooses it; an engine has
       * only the boosts that it has limits for. */
      limits: Readonly<
        Record<
          'petrol' | 'diesel',
          Readonly<Partial<Record<'turbo' | 'belt', readonly [most: number, begins: number]>>>
        >
      >;
    }>;
  /** The carburettor by the small engine's: how wide throat and holes are, and once more its main jet, its idle jet and the
   * idle way's transfer holes; and how far open the throttle has passed those. Slow strokes draw evenly, where quick ones
   * pull the petrol along between them, so a slow engine needs a larger main jet, and then less from the idle way. */
  carburettor: Readonly<{ grown: number; main: number; idle: number; holes: number; passed: number }>;
  speeds: Readonly<{
    /** What it idles at, where it is loaded in full, and where petrol engine and diesel are cut back. */
    idle: number;
    full: number;
    limit: Readonly<{ petrol: number; diesel: number }>;
    /** Over how many rpm below that a governor takes throttle or fuel back; 0: there is none, and the spark is cut. */
    governs: Readonly<{ petrol: number; diesel: number }>;
    /** Below these a running engine stalls, and one that runs down stands; below `slow` it is lit late. */
    stalls: number;
    stands: number;
    slow: number;
  }>;
  /** N m at rest, and the speed at which it no longer pushes; s that it goes on at most. */
  starter: Readonly<Record<'petrol' | 'diesel', Readonly<{ torque: number; to: number; gives: number }>>>;
  /** kg m² of crank and flywheel that it comes with. */
  flywheel: Readonly<Record<'petrol' | 'diesel', number>>;
  /** mg of diesel fuel a stroke: the most, and what it gets to start. */
  dose: Readonly<{ most: number; starting: number }>;
  /** What the desk shows as one chooses it: N m of the generator at full speed, both compressions, the idle screw, and how many
   * times slower than true it is shown. */
  begins: Readonly<{
    load: number;
    compression: number;
    diesel_compression: number;
    screw: number;
    slow: number;
  }>;
  /** The desk's: where its gauges end, and how far its levers and sliders go. */
  desk: Readonly<{
    gauges: Readonly<{
      speed: Readonly<Record<'petrol' | 'diesel', number>>;
      /** The same without rev limiter or governor. */
      free: Readonly<Record<'petrol' | 'diesel', number>>;
      torque: number;
      power: number;
    }>;
    /** rpm that the generator can be set to hold; a diesel's ends at its limit. N m of its load at most. */
    held: Readonly<Record<'petrol' | 'diesel', readonly [number, number]>>;
    load: number;
    flywheel: readonly [number, number];
    compression: readonly [number, number];
    diesel_compression: readonly [number, number];
    screw: readonly [number, number];
    /** How many times slower than true one can follow the flame. */
    slowed: number;
  }>;
}>;

export type Turbo = Readonly<{
  /** m: the compressor wheel across its inlet, its hub and its rim, and its blades' height at the rim. */
  wheel: Readonly<{ inducer: number; hub: number; exducer: number; tip: number }>;
  /** The turbine wheel across, m² of its nozzle (`diesel`: of the diesel's) and of the wastegate. */
  turbine: Readonly<{ wheel: number; area: number; diesel: number; gate: number }>;
  /** kg m² of the rotor. */
  inertia: number;
  /** N m that the bearings take, and N m s more with the speed. */
  bearings: Readonly<{ rest: number; by: number }>;
  /** The gas's inertia in the compressor's passage, its length by its width, 1/m. */
  duct: number;
}>;
/** What one can fit round a turbo, as it is made for an engine (set; why so large, in docs/field-experiments.md). */
export type TurboFittings = Readonly<{
  /** m across the lift-off valve, and Pa between tank and throttle's far side at which its spring lets it open: about what
   * the engine draws at idle, as makers say to choose it (TiAL's data sheet of the Q valve). */
  valve: number;
  spring: number;
  /** The closed airbox before the compressor's pipe: m of its snorkel, long and wide, and of the box. */
  airbox: Readonly<{ snorkel: Readonly<{ long: number; wide: number }>; long: number; wide: number }>;
  /** m of the wastegate's own pipe to the air, as long as it is. */
  gatePipe: number;
}>;
/** What lets the charge out as the throttle shuts: nothing, or a valve to the air or back to the compressor's inlet. */
export const liftOffs = ['none', 'air', 'back'] as const;
/** A turbo as one builds it. `wheels`: how many times as wide as the engine's own both its wheels are; `nozzle`: how
 * many times as much m² its turbine's housing leaves the gas; `gatePipe`: what passes the wastegate leaves through a pipe
 * of its own, not through the exhaust. */
export type TurboBuilt = Readonly<{
  wheels: number;
  nozzle: number;
  liftOff: (typeof liftOffs)[number];
  airbox: boolean;
  gatePipe: boolean;
}>;
export const turboStart: TurboBuilt = {
  wheels: 1,
  nozzle: 1,
  liftOff: 'none',
  airbox: false,
  gatePipe: false,
};
export const sameTurbo = (a: TurboBuilt, b: TurboBuilt) =>
  (Object.keys(a) as (keyof TurboBuilt)[]).every((key) => a[key] === b[key]);
/** The same turbo with other wheels, by the laws of `turbo` below, in a wider or narrower turbine housing. */
export function turboBuilt<T extends Turbo>(one: T, { wheels, nozzle }: TurboBuilt): T {
  const { wheel, turbine, inertia, bearings, duct } = one,
    area = wheels * wheels;
  return {
    ...one,
    wheel: { inducer: wheel.inducer * wheels, hub: wheel.hub * wheels, exducer: wheel.exducer * wheels, tip: wheel.tip * wheels }, // prettier-ignore
    turbine: { wheel: turbine.wheel * wheels, area: turbine.area * nozzle, diesel: turbine.diesel * nozzle, gate: turbine.gate * area }, // prettier-ignore
    inertia: inertia * wheels ** 5,
    bearings: { rest: bearings.rest * wheels ** 3, by: bearings.by * wheels ** 3 },
    duct: duct / wheels,
  };
}
/**
 * One turbo, `times` as large as a Garrett GT1241: lengths by it, areas by its square, the rotor's inertia by its fifth
 * power, the bearings' drag by its cube (Petroff's law for journals of one shape) and the passage's inertia by its
 * inverse. The wheels' diameters are its sheet's (turbozentrum.de/mediafiles/pdf/Anleitungen/Garrett_GT1241.pdf); hub,
 * blades' height, both nozzles (m² at that size), wastegate and bearings are set. A turbo comes with a wider or narrower
 * nozzle: the small petrol's is wide, since a narrow one's back pressure makes it knock at speed, and the big one's narrow,
 * so that it boosts at 200 rpm. A diesel cannot knock and takes more boost: its nozzle is narrower still, without which
 * the small one stopped at 0.8 bar and the big one at 0.4 bar at 250 rpm; narrower still, the big one would boost more there and pull less at 370. The rotor is by a forum's 2.4e-6 kg m² for a GT06 (0.78 of
 * these sizes); another forum's 4.4e-6 for a GT12 does not fit that fifth power and looks light for its turbine wheel.
 * `flow`: how much less than that wheel the compressor's takes at the same speed and pressure, as one chooses a narrower
 * wheel of the same rim for an engine of less air: inlet, height at the rim and passage are by so much narrower. It is the
 * most, in steps of 0.05, at which the engine's gulps never turn the flow back at full throttle from 2000 rpm of the small
 * and 250 of the big one.
 */
function turbo(times: number, flow: number, nozzle: number, diesel: number): Turbo {
  const area = times * times,
    narrow = Math.sqrt(flow);
  return {
    wheel: { inducer: 0.029 * times * narrow, hub: 0.01 * times * narrow, exducer: 0.041 * times, tip: 0.0025 * times * flow }, // prettier-ignore
    turbine: { wheel: 0.0355 * times, area: nozzle * area, diesel: diesel * area, gate: 3e-4 * area },
    inertia: 8.3e-6 * times ** 5,
    bearings: { rest: 2e-4 * times ** 3, by: 1.4e-6 * times ** 3 },
    duct: 350 / times / flow,
  };
}

const { PI } = Math,
  degrees = (value: number) => (value * PI) / 180;

/** Today's engine of half a litre. */
const small: Machine = {
  gear: 'overhead',
  bore: 0.096,
  crank: { radius: 0.0345, rod: 0.12 },
  roof: 0.01,
  plug: 0.0025,
  bowl: { volume: 18e-6, across: 0.054 },
  nozzle: { holes: 6, across: 1.3e-4 },
  direct: { holes: 6, across: 1.7e-4 },
  leak: 3e-7,
  intake: { opens: degrees(350), shuts: degrees(590), head: 0.039, lift: 0.0095, flows: 0.7 },
  exhaust: { opens: degrees(130), shuts: degrees(372), head: 0.033, lift: 0.009, flows: 0.7 },
  // The steel of valve, retainer, cup and a third of the spring, weighed as they are drawn. Both springs of a Yamaha SR500,
  // a single of this size (siue.edu/~rsutton/SR/78-79.htm): 12.2 and 16.4 kg shut, and 1.67 and 3.6 kg a mm.
  train: { mass: { intake: 0.133, exhaust: 0.115 }, spring: { shut: 280, more: 5.17e4 } },
  pipes: {
    intake: { before: 0.08, behind: 0.16, bore: 0.034, port: 0.0316 },
    exhaust: {
      header: 0.6,
      bore: 0.038,
      end: 0.035,
      silencer: { long: 0.45, wide: 0.13, rooms: [0.53, 0.34] },
    },
    throttle: 7e-4,
    slice: { intake: 0.02, exhaust: 0.03 },
  },
  // A GT06's size (the GT0632SZ's compressor wheel is 32 mm).
  boost: {
    ...turbo(0.78, 0.6, 2.9e-4, 1.8e-4),
    fittings: { valve: 0.012, spring: 6e4, airbox: { snorkel: { long: 0.2, wide: 0.032 }, long: 0.16, wide: 0.18 }, gatePipe: 0.45 }, // prettier-ignore
    belt: { turn: 2.5e-4, ratio: 1.6, leak: 8e-6, bypass: 7e-4 },
    limits: {
      petrol: { turbo: [2, 0.8], belt: [0.7, 0.5] },
      diesel: { turbo: [2, 1], belt: [0.7, 0.5] },
    },
  },
  carburettor: { grown: 1, main: 1, idle: 1, holes: 1, passed: 0.235 },
  speeds: {
    idle: 900,
    full: 3000,
    limit: { petrol: 6500, diesel: 4500 },
    governs: { petrol: 0, diesel: 300 },
    stalls: 250,
    stands: 150,
    slow: 700,
  },
  starter: {
    petrol: { torque: 130, to: 500, gives: 5 },
    diesel: { torque: 220, to: 450, gives: 5 },
  },
  // The diesel's is twice as heavy, to carry it over its compression.
  flywheel: { petrol: 0.2, diesel: 0.4 },
  dose: { most: 36, starting: 18 },
  begins: { load: 25, compression: 9.5, diesel_compression: 17, screw: 0.035, slow: 40 },
  desk: {
    gauges: {
      speed: { petrol: 7000, diesel: 5000 },
      free: { petrol: 11000, diesel: 9000 },
      torque: 60,
      power: 20,
    },
    held: { petrol: [1000, 6000], diesel: [1000, 4100] },
    load: 40,
    flywheel: [0.05, 5],
    compression: [7, 13],
    diesel_compression: [15, 20],
    screw: [0.02, 0.2],
    slowed: 40,
  },
};

/**
 * A big slow single of about 1930, bore, stroke, speed and power (12.7 kW at 370) as of the Ruston CR
 * (gasenginemagazine.com). Set after what was usual then: valves, pipes and all else.
 */
const big: Machine = {
  gear: 'pushrods',
  bore: 0.184,
  crank: { radius: 0.1715, rod: 0.76 },
  roof: 0.016,
  plug: 0.004,
  bowl: { volume: 3.2e-4, across: 0.12 },
  nozzle: { holes: 6, across: 2.1e-4 },
  direct: { holes: 8, across: 3.6e-4 },
  leak: 8e-7,
  intake: { opens: degrees(352), shuts: degrees(575), head: 0.064, lift: 0.015, flows: 0.7 },
  exhaust: { opens: degrees(135), shuts: degrees(368), head: 0.06, lift: 0.015, flows: 0.7 },
  // With rocker and pushrod, weighed as drawn; its springs are the small engine's, as much larger as it is (set).
  train: { mass: { intake: 2.6, exhaust: 2.45 }, spring: { shut: 1030, more: 9.9e4 } },
  pipes: {
    intake: { before: 0.16, behind: 0.28, bore: 0.056, port: 0.054 },
    exhaust: {
      header: 1.2,
      bore: 0.062,
      end: 0.058,
      silencer: { long: 0.72, wide: 0.22, rooms: [0.5, 0.33] },
    },
    throttle: 1.9e-3,
    slice: { intake: 0.04, exhaust: 0.06 },
  },
  // Its turbo by the flow of one blow of its exhaust, not by the mean, which is about the small engine's. The belt's
  // compressor is large, since the crank turns slowly (set). The petrol's limits are low: a slow bore of 184 mm knocks soon.
  boost: {
    ...turbo(1.3, 0.4, 2.2e-4, 1.8e-4),
    fittings: { valve: 0.025, spring: 2.5e4, airbox: { snorkel: { long: 0.4, wide: 0.053 }, long: 0.4, wide: 0.45 }, gatePipe: 0.9 }, // prettier-ignore
    belt: { turn: 1.1e-3, ratio: 6.5, leak: 3e-5, bypass: 1.9e-3 },
    limits: {
      petrol: { turbo: [0.6, 0.3], belt: [0.6, 0.4] },
      diesel: { turbo: [1, 0.8], belt: [0.6, 0.5] },
    },
  },
  carburettor: { grown: 1.6, main: 1.5, idle: 0.75, holes: 0.85, passed: 0.15 },
  speeds: {
    idle: 100,
    full: 370,
    limit: { petrol: 450, diesel: 450 },
    governs: { petrol: 40, diesel: 40 },
    stalls: 25,
    stands: 12,
    slow: 65,
  },
  starter: {
    petrol: { torque: 1800, to: 80, gives: 12 },
    diesel: { torque: 4000, to: 90, gives: 12 },
  },
  // A rim of 1.6 m across (`driveOf` in `model/petrol-parts.ts`).
  flywheel: { petrol: 250, diesel: 250 },
  dose: { most: 560, starting: 330 },
  begins: { load: 200, compression: 5.5, diesel_compression: 15, screw: 0.12, slow: 1 },
  // Boosted, the diesel gives up to some 810 N m and 31 kW.
  desk: {
    gauges: {
      speed: { petrol: 600, diesel: 600 },
      free: { petrol: 1400, diesel: 2000 },
      torque: 900,
      power: 35,
    },
    held: { petrol: [150, 400], diesel: [150, 400] },
    load: 700,
    // Up to a rim of 1.9 m.
    flywheel: [10, 600],
    compression: [4, 8],
    diesel_compression: [13, 18],
    screw: [0.06, 0.2],
    slowed: 4,
  },
};

export const machines = { small, big };
export type MachineName = keyof typeof machines;

/** m² of its bore, m³ that a stroke sweeps, m³ under the roof, and the radius of the ball that the roof is cut from. */
export function sizesOf({ bore, crank, roof = 0 }: Pick<Machine, 'bore' | 'crank'> & { roof?: number }) {
  const area = (PI * bore * bore) / 4;
  return {
    area,
    swept: 2 * crank.radius * area,
    dome: (PI * roof * (0.75 * bore * bore + roof * roof)) / 6,
    ball: (bore * bore) / 8 / roof + roof / 2,
  };
}

/**
 * The two-stroke: a horizontal single with a hot bulb and no valves, whose piston opens the ports and whose crankcase is
 * the pump that fills it. Bore, stroke, rod, port timing, compression, injection, nozzle, rated speed and idle are as of
 * a big farm engine of this kind; port widths, crankcase, bulb, pipes, flywheel and all else are set.
 */
export const hotBulb = {
  bore: 0.225,
  crank: { radius: 0.13, rod: 0.52 },
  /** By the room left as the exhaust port shuts. */
  compression: 5,
  /** Each port opens so long before the bottom and shuts as long after; `wide` m along the liner (set). */
  ports: {
    exhaust: { before: degrees(70), wide: 0.2 },
    transfer: { before: degrees(58), wide: 0.18 },
    flows: 0.7,
  },
  /** The crankcase's volume with the piston at the top, by the same with it at the bottom; m² of its air flaps (set). */
  crankcase: { ratio: 1.35, flap: 0.008 },
  /** m, the bulb's inside: a ball behind a neck (set). */
  bulb: { radius: 0.062 },
  /** One hole, m across; the pump starts so long before the top, and its pressure in bar. */
  nozzle: { holes: 1, across: 8e-4, before: degrees(135), pressure: 80 },
  pipes: {
    intake: { before: 0.2, behind: 0.15, bore: 0.12, port: 0.12 },
    // A bare cast-iron pot with no baffle of any kind, four to five times the cylinder (Pollock, Hot Bulb Oil Engines and
    // Suitable Vessels, p. 174, archive.org/details/hotbulboilengin00pollgoog; this one 5.4), and a narrower hole out of it
    // (p. 383). That is set by what such a crankcase pump delivers, 0.5 to 0.8 of a stroke: wider, the exhaust draws
    // more than a stroke of air through.
    exhaust: {
      header: 0.6,
      bore: 0.11,
      end: 0.11,
      silencer: { long: 0.7, wide: 0.32, rooms: [1], hole: 0.055 },
    },
    /** No throttle: the pipe's own width. */
    throttle: 0.0113,
    slice: { intake: 0.05, exhaust: 0.03 },
  },
  speeds: { idle: 350, full: 630, limit: 700, governs: 60, stalls: 0, stands: 20 },
  /** A practised hand that rocks the flywheel to and fro, always along the way it swings: N m, the rpm at which it
   * can no longer push, s that it goes on without gaining. */
  swing: { torque: 118, to: 200, gives: 8 },
  flywheel: 30,
  /** mg of fuel a stroke: the pump's full stroke (set: the 33 kW of its one hour take some 300, the rated 28 kW some
   * 240), and what it gets to start (set, as is the swing's torque: both by trying which throw the wheel the wished way
   * from a bulb in the range that the desk names). */
  dose: { most: 330, starting: 330 },
} as const;

/**
 * The Wankel: one rotor of half a litre with ports in the housing. Eccentricity, generating radius,
 * equidistant and width are those of the first one built into a car (en.wikipedia.org/wiki/NSU_Spider), as are
 * compression, rated speed and the torque's speed; flank, ports, plug, pipes and all else are set.
 */
export const wankel = {
  eccentricity: 0.014,
  /** The generating radius and the equidistant around it. */
  radius: 0.102,
  width: 0.067,
  compression: 8.5,
  /** m that the rotor's flank, taken as an arc, stands over the chord of its apexes (set). The rest of the room left at
   * the top is a recess in it, over this stretch of the chord. */
  flank: { rise: 0.02, recess: [0.2, 0.8] },
  /** Each port's place on the housing and half its width, degrees of the trochoid's angle from the long axis; m² when
   * the chamber has all of it (all set: with them the exhaust is open from 215 to 595 degrees of the shaft after the
   * firing top, the intake from 460 to 850). */
  ports: {
    exhaust: { at: 225, half: 3.3, area: 9e-4 },
    intake: { at: 308.3, half: 5.0, area: 1.1e-3 },
    flows: 0.7,
    /** m³ of each port's passage in the housing. */
    passage: 6e-5,
  },
  /** The plug's place on the housing, degrees (set). */
  plug: 90,
  /** The turbo of the small engine's design, larger by its flow: it has a chamber's blow at each turn of the shaft, twice
   * as often as a four-stroke of its size. No belt. Its limits are after Mazda's: 0.43 bar of the 12A turbo of 1982, 0.38
   * and later 0.5 of the 13B turbo, both with this compression, and some 0.7 of the last ones with two turbos. */
  boost: {
    ...turbo(1.1, 1, 2.9e-4, 2.9e-4),
    fittings: { valve: 0.018, spring: 3.2e4, airbox: { snorkel: { long: 0.2, wide: 0.034 }, long: 0.2, wide: 0.2 }, gatePipe: 0.45 }, // prettier-ignore
    belt: small.boost.belt,
    limits: { petrol: { turbo: [0.7, 0.4] }, diesel: {} },
  } satisfies Machine['boost'] as Machine['boost'],
  /** m² of gap at each apex, as an ideal nozzle (set). Danieli's and Eberle and Klomp's figures, read at second hand,
   * are 1.5 to 2 mm²; with 1 mm² the model loses 42 % of its gas past them and two thirds of its torque at 1000 rpm. */
  leak: 2e-7,
  pipes: {
    /** The intake's pipe is long (tuned: with it the engine pulls in the middle, 58 N m at 2500 and 72 at 3500; with
     * 0.53 m it gave 48 and 57). The throttle sits near the port: the pipe behind it fills with pushed-back exhaust at
     * part load, and with all of it there half the charges missed at 3000 rpm and a third open. No figures for the
     * real one were found. */
    intake: { before: 1.03, behind: 0.2, bore: 0.034, port: 0.031 },
    /** Wider than what Racing Beat asks for a Mazda of 0.65 l a chamber, 43 to 46 mm: with 50 mm too much burnt gas stays
     * behind, and the engine does not pull 100 N m of load past 1900 rpm. Lengths set. */
    exhaust: {
      header: 0.6,
      bore: 0.065,
      end: 0.06,
      silencer: { long: 0.45, wide: 0.18, rooms: [0.53, 0.34] },
    },
    throttle: 9e-4,
    slice: { intake: 0.02, exhaust: 0.03 },
  },
  speeds: { idle: 1000, full: 6000, limit: 7000, stalls: 350, stands: 150 },
  starter: { torque: 130, to: 400, gives: 8 },
  flywheel: 0.2,
} as const;

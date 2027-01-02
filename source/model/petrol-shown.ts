import type { MachineName, TurboBuilt } from './engine-machine';
import type { ExhaustShape } from './exhaust-line';
import type { PetrolHands } from './petrol-engine';
import type { Camshaft } from './valve-train';

/**
 * All that one frame of the petrol engine's picture shows. It is a moment of a cycle that the engine has run with the
 * settings of the desk, played back slowly (`model/petrol-playback.ts`), not the engine's moment now.
 */
export type PetrolShown = Readonly<{
  /** From where one looks. */
  stand: 'engine' | 'chamber' | 'carburettor' | 'boost';
  /** Which engine stands there, and kg m² of its flywheel as the desk has it. */
  machine: MachineName;
  camshaft: Camshaft;
  flywheel: number;
  /** Its exhaust as the desk has it. */
  exhaustPipes: ExhaustShape;
  /** Of the crank, 0 to 4 pi, 0 at the top where it fires. */
  angle: number;
  /** Radians a second that the shown crank turns before the eye. */
  pace: number;
  /** Radians that the shown crank has turned in all: it never wraps, for what is geared to it by a belt. */
  turned: number;
  /** The generator's load: K of each coil, the bulb's warmth by its rating, and how many coils are switched on. */
  bank: Readonly<{ coils: readonly number[]; bulb: number; on: number }>;
  /** Set for the two-stroke (model/hot-bulb-parts.ts): K of its bulb, and whether the blowlamp burns under it. `angle`
   * is then the drawn crank's, which goes down as the engine runs backwards; its gas is not drawn as yet. */
  bulb?: Readonly<{
    heat: number;
    lamp: boolean;
    /** Of the shown cycle at this moment: the engine's own crank angle, 0 to 2 pi along its turn; Pa in the crankcase,
     * kg/s through the air flaps, W of the burning, the share of the stroke's fuel that has burnt, and mg
     * of fuel a stroke. Standing and while the wheel is rocked, all 0 and the air outside. */
    engine: number;
    crankcase: number;
    flap: number;
    /** mg of fuel that lies on the bulb, and of its vapour in the gas. */
    film: number;
    vapor: number;
    rate: number;
    burnt: number;
    fuel: number;
    /** Over the whole cycle: the mean kg/s through the engine and the burnt share of what leaves it. */
    through: number;
    spent: number;
    /** The share of burnt gas, by mass, in the cylinder and in the bulb behind its neck; and kg in the bulb. */
    share: number;
    within: number;
    inside: number;
  }>;
  /** Set for the Wankel (model/wankel-parts.ts). `angle` is then of its shaft, 0 to 6 pi, 0 where the first chamber is
   * smallest at the plug's side; the second and third chambers are 2 pi and 4 pi further in their cycles. `flame`,
   * `fresh`, `intake` and `exhaust` say nothing. */
  rotary?: Readonly<{
    chambers: readonly ShownChamber[];
  }>;
  /** Set for a boosted engine: what it is boosted by, radians that the turbo's shaft or the lower rotor have turned,
   * whether they pass so fast that the gas sees what they sweep (and of a turbo's blades the eye too), and how far the wastegate and the lift-off valve stand open (0 to 1). */
  boost?: Readonly<{
    kind: 'turbo' | 'belt';
    angle: number;
    smeared: boolean;
    gate: number;
    lifts: number;
    /** The turbo as it is built. */
    built: TurboBuilt;
  }>;
  /** m between the piston's crown at its top and the head's rim. It follows the desk's compression at once, so that one
   * sees the head move. */
  gap: number;
  /** As the shown cycle had them. */
  hands: PetrolHands;
  /** Shown engine time: true seconds by the slowdown, summed up. It stands still when paused and while the engine stands. */
  seconds: number;
  /** 0 to 1: the crank turns so fast before the eye that it sees all of its places at once. */
  blur: number;
  /** kg/s of air through the engine, the mean of the cycle. */
  through: number;
  /** The ball of flame: its radius in m, whether its front still runs, the share of the cylinder's mass that is burnt,
   * and the size in m of the finest wrinkles of its front. All 0 and false before the spark and after the exhaust opens. */
  flame: Readonly<{ radius: number; burning: boolean; burnt: number; fine: number }>;
  /**
   * Only for the 2 ms after the rest has ignited by itself, once worked out: two numbers for each of 64 by 32 cells of
   * the chamber seen from above (`PetrolWaves`). With `rings` the pressure off the mean in bar, else how strongly it rings there, never negative;
   * then the burnt share.
   */
  field?: Float32Array;
  rings: boolean;
  /** kg/s: into the cylinder, and out of it; negative the other way round. */
  intake: number;
  exhaust: number;
  /** m that a four-stroke's valves are open. */
  lifts: Readonly<{ intake: number; exhaust: number }>;
  /** The gas in the pipes, as `pipeChannels` say it: kg/s at the mouth, the throttle and where the drawn exhaust ends;
   * kg/m³ and K at the valves. */
  pipes: Readonly<{
    mouth: number;
    throttle: number;
    onward: number;
    denseIn: number;
    denseOut: number;
    heatOut: number;
    /** The share of burnt gas, by mass: before the throttle (of a two-stroke its crankcase), behind it, and in as much
     * of the exhaust as is drawn. */
    shares: readonly [number, number, number];
    /** Of a boosted engine: kg/s through its compressor and its turbine, kg/m³ in its tank, where the header ends and
     * behind the turbine; kg/s into its tank and on behind the turbine. */
    charge: number;
    turbine: number;
    stored: number;
    rear: number;
    denseCharge: number;
    denseSpent: number;
    denseRear: number;
  }>;
  /** Mean K of the gas and its Pa; K of the burnt gas in the flame (the mean where there is none), and of what leaves
   * the exhaust's header, over the cycle (of a two-stroke, its port). */
  heat: number;
  pressure: number;
  burntHeat: number;
  exhaustHeat: number;
  /** Share of the cylinder's gas that is fresh mixture, 0 to 1. */
  fresh: number;
  /** Of the piston's crown, 0 to 1. */
  damage: number;
  /** 0 to 1 while unburnt gas that lay in the exhaust burns there. */
  bang: number;
  /** True around the moment of ignition. */
  spark: boolean;
  /**
   * Set for the diesel. Then of `hands` only the speed is true (`dieselStandIn`); there is no flame ball, `field` or
   * `spark`; `burntHeat` goes from the K of its flame to that of all its gas (`heat`) as the burning ends, and `fresh` is
   * the share of fresh air.
   */
  diesel?: DieselShown;
  /** Set where a carburettor mixes the petrol; `hands.mixture` is then what the shown cycle drew in. */
  carburettor?: CarburettorShown;
  /** Of a direct injector in the head. */
  direct?: Spraying;
}>;
/** One of the Wankel's chambers at this moment, as `wankelChannels` say it (model/wankel-cylinder.ts). */
export type ShownChamber = Readonly<{
  pressure: number;
  heat: number;
  hot: number;
  burnt: number;
  from: number;
  to: number;
  fresh: number;
  intake: number;
  exhaust: number;
}>;
/** What a picture of the carburettor needs, at the same moment of the shown cycle. Standing, nothing flows. */
export type CarburettorShown = Readonly<{
  /** kg/s of air through the throat, and Pa by which its pressure is below the air's there. */
  air: number;
  suction: number;
  /** kg/s of petrol out of the main jet, the idle jet and the pump. */
  main: number;
  idle: number;
  pump: number;
  /** kg of petrol on the pipe's wall. */
  film: number;
  /** As it is now, not of the shown cycle: m of petrol in the bowl (full: `carburettor.bowl.full`), the choke (0 open
   * to 1 shut), the petrol tap, the idle screw (the throttle's least opening) and how warm the pipe is (0 to 1). */
  level: number;
  choke: number;
  tap: boolean;
  screw: number;
  warmth: number;
}>;
/** What the eye sees of an injector in the head: the kg that it sprayed since the last picture, how far its needle
 * stands open (0 to 1), and of the shown cycle's spray the longest that a drop takes to
 * evaporate, s (0 of the diesel, whose drops the model does not follow one by one), and flies, m (of the diesel, how
 * far its jets reach). */
export type Spraying = Readonly<{ gone: number; lift: number; life: number; reach: number }>;
/** What a picture of the diesel needs beside that, at the same moment of the shown cycle. */
export type DieselShown = Readonly<{
  /** kg that left the nozzle since the last picture, and its needle as of `Spraying`. */
  gone: number;
  lift: number;
  /** m from the nozzle to the tips of the liquid jets as the eye sees them; `reach` is the moment's, for the fire. */
  tips: number;
  /** As the shown cycle had them: compression ratio, mg of fuel a stroke, degrees of injection start before the top and
   * bar in the rail. */
  compression: number;
  fuel: number;
  start: number;
  injection: number;
  /** Whether the nozzle is open, and mg that have left it so far. 0 once the exhaust has opened, like what follows. */
  injecting: boolean;
  injected: number;
  /** Metres that the leading fuel has flown, also past the bowl's wall, which is not worked out; and each jet's full
   * opening in radians. */
  reach: number;
  cone: number;
  /** mg of the fuel evaporated, share of the injected fuel burnt (0 to 1), mg of soot in the cylinder and W of the
   * burning. */
  evaporated: number;
  burnt: number;
  soot: number;
  rate: number;
  /** K of the glow plug's tip: its own heat while on, else the engine's. */
  glow: number;
}>;

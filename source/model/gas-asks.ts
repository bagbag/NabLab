/**
 * What the picture's gas in the cut needs of an engine from one picture to the next (runtime/petrol-flow.ts): every engine
 * tells the same of the moment it shows, and from that come the flows flat in the cut and the rooms with their burnt gas.
 */
import { petrol } from './petrol-engine';
import type { PetrolShown } from './petrol-shown';

const { PI, min, max, log, atan2, sin, cos } = Math;

/** kg/m³ of the air outside. */
export const outside = petrol.air.pressure / 287 / 300;

/** A room of the gas (`Room` in fields/petrol-flow.wgsl). */
export type PetrolRoom = Readonly<{
  /** dm²/s before the eye by which more leaves it than comes. */
  gives: number;
  /** 1/s by which all of it swells as its pressure falls. */
  swells: number;
  /** The share of it, by room, that the fire now burning in it has had (0 without one), and how many times as dense as the
   * rest what has burnt in it then is. */
  fire: number;
  thin: number;
  /** The share of its gas that has burnt, by mass, and that of what the fire has not reached. */
  burnt: number;
  outside: number;
  /** Over the outside air's, and K of what of it has burnt. */
  dense: number;
  heat: number;
}>;
export const noRoom: PetrolRoom = {
  gives: 0,
  swells: 0,
  fire: 0,
  thin: 1,
  burnt: 0,
  outside: 0,
  dense: 1,
  heat: 300,
};

/** The doors of a boosted engine's gas (`boostGas`, model/petrol-boost-parts.ts): into the tank from the closed pipe; from the
 * room into the mouth; into the closed pipe; round the compressor's scroll and round the turbine's, each where it goes
 * behind the cut and where it comes back; and where the exhaust ends. Another engine whose gas comes and goes inside its
 * grid has the first and the last. */
export const gasDoors = 8;
/** Rooms of the gas: three pipes, at most three chambers, and three more of what boosts an engine. */
export const gasRooms = 9;
/** What the engine tells: lengths in head units (model/petrol-parts.ts), areas flat in the cut, times before the eye. */
export type PetrolFlowAsks = Readonly<{
  /** s before the eye since the last time. */
  seconds: number;
  /** Radians a second of the crank that moves the walls in the grid; 0 where they stand. */
  pace: number;
  /** Begins afresh: nothing of the last picture goes on. */
  anew: boolean;
  /** Of the crown over the bore's rim, and of the valves' lifts; of the Wankel `crown` is its shaft's angle. */
  crown: number;
  liftIn: number;
  liftOut: number;
  /** Radians from x to the crank pin of an engine whose crankcase is seen. */
  crank?: number;
  /** Radians that a blower's rotors have turned, while the eye can follow them. */
  rotor?: number | undefined;
  /** Radians of the throttle's plate from upright. */
  plate: number;
  /** dm²/s that come in at the mouth, pass the throttle and stream on where the drawn exhaust ends. */
  comes: number;
  passes: number;
  onward: number;
  /** dm²/s that come into the grid, or leave it below 0, at its doors (`gasDoors`): where gas comes from the room or goes
   * there, or to where the cut does not show it. */
  doors: readonly number[];
  /** The rooms of the gas, in the order of `Room` in fields/petrol-flow.wgsl. */
  rooms: readonly PetrolRoom[];
  /** Drops of petrol a second out of the injector or a carburettor's main jet, out of its idle hole and its pump; and its
   * choke's plate in radians from upright, or of a turbo its wastegate's flap in radians: a quarter turn while shut. */
  sprays: number;
  idles: number;
  pumps: number;
  choke: number;
  /** 0 to 1 while what is unburnt in the exhaust burns there. */
  bang: number;
  /** s before the eye that a direct injector's drop lasts, and dm that it flies in that time. */
  life?: number;
  throws?: number;
  /** 0 to 1: how black the diesel's fire leaves the gas. */
  soot: number;
  /** The diesel's jets: dm that they reach, dm/s of their tips before the eye, how much each widens on its way, and
   * 0 to 1 how strongly they still drive the gas. */
  jet: Readonly<{ reach: number; speed: number; widens: number; drives: number }>;
  /** The Wankel's shaft turns too fast for its rotor to be followed. */
  smeared?: boolean;
}>;

/** A cylinder, or one of the Wankel's chambers, at the shown moment. */
export type ToldChamber = Readonly<{
  /** Pa, and the ratio of its gas's two heats. */
  pressure: number;
  gamma: number;
  /** kg/s in and out through its valves or ports. */
  intake: number;
  exhaust: number;
  /** The share of its gas that has burnt, by mass. */
  burnt: number;
  /** Whether a fire burns in it. */
  burns: boolean;
  /** The share of its mass that the fire has had, where the run tells it; else the fire has had what has burnt since
   * it lit. */
  had?: number;
  dense: number;
  /** K of what has burnt in it, where the run tells it; else it follows from the mean, as what has not burnt is only pressed
   * together. */
  heat?: number;
  /** dm² in the cut of one that is open to the first chamber alone: what its gas grows denser by comes from there. */
  aside?: number;
  /** Where single strokes are too fast to see: its share of what streams in and out; of several each gets as much without. */
  through?: Readonly<{ in: number; out: number }> | undefined;
}>;
/** What an engine tells of the moment it shows. */
export type Told = Readonly<{
  /** Its own angle and how much of it one turn of what it counts is; farther than `jump` from one picture to the next
   * is a jump, and begins anew. */
  angle: number;
  turn: number;
  jump: number;
  /** Too fast to see single strokes: gas streams through, as much as `through` kg/s, and nothing burns. */
  smeared: boolean;
  through: number;
  /** Head units of depth behind the cut at which the flows are made flat. */
  deep: number;
  /** The densities at which gas passes the intake and the exhaust, over the outside air's; and those of the three pipes'
   * rooms (of a two-stroke the first its crankcase). */
  thin: number;
  thinOut: number;
  /** The same at the mouth. */
  mouth: number;
  dense: readonly [number, number, number];
  chambers: readonly ToldChamber[];
  /** kg/s at the mouth, the throttle and where the drawn exhaust ends. */
  comes: number;
  passes: number;
  onward: number;
  /** Of a boosted engine: kg/s through its compressor and into its tank, out of its header and on behind a turbine, and the densities in its tank, at the
   * header's end and behind a turbine, over the outside air's. */
  boost?: Readonly<{ turbo: boolean; charge: number; stored: number; spent: number; goes: number; tank: number; header: number; rear: number }>;
}> &
  Pick<PetrolFlowAsks, 'crown' | 'crank' | 'liftIn' | 'liftOut' | 'plate' | 'sprays' | 'idles' | 'pumps' | 'choke' | 'bang' | 'soot' | 'jet' | 'life' | 'throws' | 'rotor'>; // prettier-ignore
/** An engine's own teller. `went` and `passed`: s of the engine and before the eye since the last picture; `anew`:
 * nothing of that picture goes on. */
export type Teller = (
  shown: PetrolShown,
  since: Readonly<{ went: number; passed: number; anew: boolean; still: boolean }>,
) => Told;

/** What a boosted engine's moment tells beside that; `choke` is its wastegate's flap, which hangs upright while it
 * is shut, and for good where a valve with a pipe of its own stands in its place. */
export const boostTold = ({ boost, pipes }: PetrolShown): Partial<Pick<Told, 'boost' | 'choke' | 'rotor'>> =>
  boost
    ? {
        boost: {
          turbo: boost.kind === 'turbo',
          charge: pipes.charge,
          stored: pipes.stored,
          spent: pipes.turbine,
          goes: boost.kind === 'turbo' ? pipes.rear : pipes.turbine,
          tank: pipes.denseCharge / outside,
          header: pipes.denseSpent / outside,
          rear: pipes.denseRear / outside,
        },
        rotor: boost.kind === 'belt' && !boost.smeared ? boost.angle : undefined,
        choke: PI / 2 + (boost.built.gatePipe ? 0 : 0.9 * boost.gate),
      }
    : {};

/** Of the gas that the fire has not reached, the share that has burnt before: what is left of `burnt` without the fire's `had`. */
export const unreached = (burnt: number, had: number) => max(0, min(1, (burnt - had) / max(1e-3, 1 - had)));

export function createGasAsks(tell: Teller) {
  let last: Readonly<{ seconds: number; angle: number; chambers: readonly ToldChamber[] }> | undefined,
    /** The last picture showed the mean. */
    mean = false;
  /** Of each chamber as its fire lit: the share of burnt gas, its Pa and K. */
  const lit: Readonly<{ burnt: number; pressure: number; heat: number }>[] = [],
    /** K of its burnt gas at the last picture. */
    hot: number[] = [];
  return {
    /** `passed`: s before the eye since the last picture. Nothing while the engine's time stands. */
    next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined {
      const { seconds, pipes } = shown,
        went = last ? seconds - last.seconds : 0,
        far = (angle: number, turn: number) =>
          last ? atan2(sin(((angle - last.angle) * 2 * PI) / turn), cos(((angle - last.angle) * 2 * PI) / turn)) * (turn / (2 * PI)) : 0; // prettier-ignore
      // What the teller counts from one picture to the next needs to know first whether this one goes on from the last.
      const anewish = !last || went < 0,
        told = tell(shown, {
          went,
          passed,
          anew: anewish,
          still: anewish || !(went > 0),
        }),
        turned = far(told.angle, told.turn),
        /** Beginning or ending to show the mean begins anew; so does a jump, which in the mean means nothing. */
        anew = anewish || mean !== told.smeared || (!told.smeared && Math.abs(turned) > told.jump),
        still = anew || !(went > 0),
        /** dm²/s of the cut for kg/s of gas so dense over the outside air's, before the eye. */
        flat = (flow: number, density: number) =>
          still ? 0 : ((2000 * flow) / (told.deep * outside * max(0.05, density))) * (went / passed);
      if (!anew && went === 0 && turned === 0) {
        return undefined;
      }
      const { smeared, thin, thinOut, chambers, dense } = told,
        stream = smeared ? flat(told.through, 1) : 0,
        comes = smeared ? stream : flat(told.comes, told.mouth),
        passes = smeared ? stream : flat(told.passes, thin),
        onward = smeared ? stream : flat(told.onward, thinOut),
        /** What a boosted engine's gas takes of the cut on its way, by how dense it is at each place. */
        of = (part: number, whole: number) => (whole > 1e-9 ? max(0, min(1, part / whole)) : 1),
        boost = told.boost && {
          ...told.boost,
          stored: flat(smeared ? told.through * of(told.boost.stored, told.boost.charge) : told.boost.stored, told.boost.tank),
          // At the turbine's two sides, what goes on there.
          spins: flat(smeared ? told.through * of(told.boost.goes, told.boost.spent) : told.boost.goes, told.boost.header),
          mouth: smeared ? stream : flat(told.boost.charge, 1),
          filled: flat(smeared ? told.through : told.boost.charge, told.boost.tank),
          taken: flat(smeared ? told.through : told.passes, told.boost.tank),
          header: flat(smeared ? told.through : told.boost.spent, told.boost.header),
          rear: flat(smeared ? told.through * of(told.boost.goes, told.boost.spent) : told.boost.goes, told.boost.rear),
        },
        flows = chambers.map((one) => ({
          in: smeared ? stream * (one.through?.in ?? 1 / chambers.length) : flat(one.intake, thin),
          out: smeared ? stream * (one.through?.out ?? 1 / chambers.length) : flat(one.exhaust, thinOut),
        })),
        draws = flows.reduce((sum, one) => sum + one.in, 0),
        goes = flows.reduce((sum, one) => sum + one.out, 0),
        rooms: PetrolRoom[] = (boost
          ? [boost.taken - boost.stored, draws - boost.taken, (boost.turbo ? boost.header : onward) - goes]
          : [passes - comes, draws - passes, onward - goes]
        ).map((gives, k) => ({
          gives, swells: 0, fire: 0, thin: 1, burnt: pipes.shares[k]!, outside: pipes.shares[k]!, dense: dense[k]!, heat: pipes.heatOut,
        })); // prettier-ignore
      chambers.forEach((one, k) => {
        const mean = one.pressure / 287 / (one.dense * outside),
          { burnt } = one;
        if (!one.burns || !lit[k]) {
          lit[k] = { burnt, pressure: one.pressure, heat: mean };
        }
        const begun = lit[k],
          had = !one.burns ? 0 : (one.had ?? unreached(burnt, min(burnt, begun.burnt))),
          before = had > 0 ? unreached(burnt, had) : burnt,
          rest = begun.heat * (one.pressure / begun.pressure) ** (1 - 1 / one.gamma),
          told = one.heat ?? (had > 0.02 ? max(mean, min(2600, (mean - (1 - had) * rest) / had)) : mean),
          // The fire out, what it left is seen to cool no faster than it mixes (fields/petrol-flow.wgsl).
          heat = had > 0 || anew || smeared ? told : max(told, told + ((hot[k] ?? told) - told) * Math.exp(-passed / 0.35)),
          times = max(0.1, min(1, rest / heat)),
          fire = had / (had + times * (1 - had)),
          share = fire + (1 - fire) * before,
          // Into or out of a room beside the first chamber.
          aside = one.aside && !still && !smeared ? (-one.aside * log(one.dense / last!.chambers[k]!.dense)) / passed : 0; // prettier-ignore
        hot[k] = heat;
        rooms.push({
          gives: flows[k]!.out - flows[k]!.in + aside,
          swells:
            still || smeared ? 0 : -log(one.pressure / last!.chambers[k]!.pressure) / one.gamma / passed,
          fire,
          // Of all burnt gas, also what had burnt before: so that its share by room is its share by mass.
          thin: max(0.02, min(50, (burnt * (1 - share)) / max(1e-4, share * (1 - burnt)))),
          burnt,
          outside: before,
          dense: one.dense,
          heat,
        });
        if (aside) {
          rooms[3] = { ...rooms[3]!, gives: rooms[3]!.gives - aside };
        }
      });
      if (boost) {
        // The air before the wheel or the rotors, what leaves them pressed together, and the gas behind the turbine.
        const hot = { ...noRoom, burnt: pipes.shares[2], outside: pipes.shares[2], heat: pipes.heatOut };
        rooms.push(
          noRoom,
          { ...noRoom, gives: boost.filled - boost.mouth, dense: boost.tank },
          { ...hot, gives: boost.rear - boost.spins, dense: told.boost!.rear },
        );
      }
      while (rooms.length < gasRooms) {
        rooms.push(noRoom);
      }
      const half = (flow: number) => [-flow / 2, flow / 2],
        doors = boost
          ? [boost.stored, boost.mouth, -boost.filled, ...(boost.turbo ? [...half(boost.filled), -boost.header / 2, boost.spins - boost.header / 2, -boost.rear] : [0, 0, 0, 0, -onward])] // prettier-ignore
          : [comes, 0, 0, 0, 0, 0, 0, -onward];
      last = { seconds, angle: told.angle, chambers };
      mean = smeared;
      const { crown, crank, liftIn, liftOut, plate, sprays, idles, pumps, choke, bang, soot, jet, life, throws, rotor } = told; // prettier-ignore
      return {
        seconds: passed,
        pace: smeared ? 0 : shown.pace,
        anew,
        crown,
        crank,
        liftIn,
        liftOut,
        plate,
        comes,
        passes,
        onward,
        doors,
        rooms,
        sprays,
        idles,
        pumps,
        choke,
        bang,
        soot,
        jet,
        life,
        throws,
        rotor,
        smeared,
      };
    },
  };
}

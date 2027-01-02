import { createBoost, type BoostKind, type BoostSaved } from './engine-boost';
import type { EngineEar } from './engine-ear';
/**
 * The way of an engine's gas from the air through intake, valves and exhaust back to the air: three pipes
 * (`model/gas-pipe.ts`) with the throttle, the cylinder and an open mouth between them. A boosted engine
 * (`model/engine-boost.ts`) has a compressor and its tank between the first pipe and the throttle, and behind a turbo its
 * exhaust is two pipes with the turbine between them. The turbine's scroll is a small room
 * (`model/gas-room.ts`) from which its nozzle and its wastegate take their gas. Everything that needs the gas in the pipes reads it here. SI units; both pipes of the intake count towards the cylinder, the exhaust away from it.
 */
import { sameTurbo, turboBuilt, turboStart, type Machine, type TurboBuilt } from './engine-machine';
import { acrossOf, exhaustPieces, exhaustStart, hissThrough, roundArea as round, sameExhaust, scrollOf, woolRound, type ExhaustPiece, type ExhaustShape } from './exhaust-line'; // prettier-ignore
import { createGasPipe, gasThrough, type GasPipe, type GasSide } from './gas-pipe';
import { createGasRoom } from './gas-room';

const { abs, max, min, round: near } = Math;

export const gasLine = {
  /** Of the open throttle, the share that leaks past the shut one (set: an unloaded engine settles below its idle speed,
   * so that the idle control has to open). */
  shut: 0.004,
  air: 1.013e5,
  /** Gas in the pipes, J/(kg K) and ratio of the specific heats; the exhaust's walls, K (set). */
  fresh: { gas: 274, gamma: 1.38 },
  burnt: { gas: 289, gamma: 1.33 },
  walls: 550,
  /** What the exhaust's walls take from its sound, m/s: Kirchhoff's losses at 600 Hz in gas of 600 K. Without them the
   * tailpipe rings on from one beat to the next. */
  sticks: 1.9,
  /** How much thicker than cold air the gas in the silencer's wool is, at the walls' heat (viscosity by T^0.7). */
  thicker: (550 / 293) ** 0.7,
} as const;

/** N, the push of kg/s through so many m² into gas of such a density: as fast as it has to be, up to the speed of sound. */
const jet = (flow: number, area: number, density: number) =>
  area > 0 ? abs(flow) * min(600, abs(flow) / density / area) : 0;

/** K that `flow` kg/s of gas has left in the pipe it goes into, `into` at its end, when its speed there has taken its
 * part of the heat that it brought. */
function keeps(flow: number, gas: Readonly<{ heat: number; gas: number; gamma: number }>, into: GasSide) {
  const speed = (flow * gas.gas * gas.heat) / into.pressure / into.area!;
  return gas.heat - (0.5 * speed * speed) / ((gas.gamma * gas.gas) / (gas.gamma - 1));
}

/** A room as the pipes meet it, `left` of the piston's step under way still to go. `moves` takes in kg (gives out
 * below 0) of such heat and burnt share. */
export type GasRoom = Readonly<{
  side: (left: number) => GasSide & { share: number };
  moves: (kg: number, heat: number, share: number, by: 'intake' | 'exhaust') => void;
  /** Behind a flap: the pipe gives into it and takes nothing back. */
  flap?: true;
}>;
/** The cylinder's gas `side` as it was where its volume was `wider` times smaller than at the step's end: the piston sweeps on
 * evenly through the pipes' short steps. Taken at once, each step of the crank knocked on the open valve, and one heard
 * it as a tone at the rate of those steps: 1.2 kHz at 100 rpm. */
export function sweeping(side: GasSide & { share: number }, wider: number): GasSide & { share: number } {
  const higher = wider ** side.gamma;
  return { ...side, pressure: side.pressure * higher, heat: (side.heat * higher) / wider };
}
/** m² open now. */
export type GasGates = Readonly<{ throttle: number; intake: number; exhaust: number }>;

export type GasLine = ReturnType<typeof createGasLine>;
/** `fresh`: what comes in from the air; a mixture, unless the petrol goes straight into the cylinder. */
export function createGasLine(
  pipes: Machine['pipes'],
  first: ExhaustShape = exhaustStart,
  fresh: Readonly<{ gas: number; gamma: number }> = gasLine.fresh,
  /** Fixed for as long as the line lives. */
  boosted?: Readonly<{ kind: BoostKind; sizes: Machine['boost']; swept: number }>,
) {
  const { burnt, walls, sticks, thicker } = gasLine,
    { intake, exhaust, slice } = pipes,
    /** The air as it comes to the mouth, and as it lies round the tailpipe. The engine warms the first (set by it). */
    air = { pressure: gasLine.air as number, heat: 325 },
    open = { pressure: gasLine.air as number, heat: 295 },
    fill = (long: number, by: number, area: (x: number) => number) =>
      Array.from({ length: max(3, near(long / by)) }, (_, i) => area((i + 0.5) * by)),
    way = (areas: readonly number[], part: number = slice.intake) =>
      createGasPipe({
        ...fresh,
        slice: part,
        areas,
        outside: air,
      }),
    turbo = boosted?.kind === 'turbo',
    /** The exhaust from the valve on, up to the turbine where there is one, and behind that. A turbine stands where its
     * engine has it, so the header is then as long as it comes. */
    exhausts = (asked: ExhaustShape) => {
      const pieces = exhaustPieces(exhaust, turbo ? { ...asked, header: 1 } : asked, slice.exhaust),
        lays = (from: readonly ExhaustPiece[]) => {
          const slices = from.flatMap((piece) => Array<ExhaustPiece>(piece.slices).fill(piece)),
            areas = slices.map(({ wide }) => round(wide));
          return createGasPipe({
            ...burnt,
            slice: slice.exhaust,
            areas,
            outside: open,
            walls,
            damps: areas.map((area) => sticks / acrossOf(area)),
            sides: slices.map(({ wide, wool }) => wool ? woolRound(wide, wool, slice.exhaust, thicker) : undefined), // prettier-ignore
          });
        },
        behind_ = [...pieces.silencer, pieces.tail];
      return {
        after: lays(turbo ? [pieces.header] : [pieces.header, ...behind_]),
        rear: turbo ? lays(behind_) : undefined,
        header: pieces.header.slices,
        hisses: hissThrough(pieces.silencer, pieces.header.wide),
      };
    },
    /** The pipe from the air to the throttle or compressor; before a turbo with a closed airbox round its mouth. */
    mouths = (airbox: boolean) => {
      // With a box in slices twice as long, to save work: the snorkel lets out only what is lower than these carry.
      const part = airbox ? 2 * slice.intake : slice.intake,
        plain = { slices: max(airbox ? 2 : 3, near(intake.before / part)), wide: intake.bore },
        box = airbox ? boosted?.sizes.fittings.airbox : undefined,
        pieces = box ? [
          { slices: near(box.snorkel.long / part), wide: box.snorkel.wide },
          { slices: near(box.long / part), wide: box.wide },
        ] : []; // prettier-ignore
      return {
        before: way(
          [...pieces, plain].flatMap(({ slices, wide }) => Array<number>(slices).fill(round(wide))),
          part,
        ),
        // Of what hisses at the compressor, the share that gets out.
        mouthed: hissThrough(pieces, intake.bore),
      };
    },
    /** The wastegate's own pipe: one size wider than its valve, as tuners advise. */
    gatePipe = (own: TurboBuilt) => {
      if (!turbo || !own.gatePipe) {
        return undefined;
      }
      const area = 1.35 * turboBuilt(boosted!.sizes, own).turbine.gate,
        // In slices twice as long as the exhaust's, to save work: it carries sound up to some 2 kHz.
        part = 2 * slice.exhaust,
        count = max(3, near(boosted!.sizes.fittings.gatePipe / part));
      return createGasPipe({
        ...burnt,
        slice: part,
        areas: Array<number>(count).fill(area),
        outside: open,
        walls,
        damps: Array<number>(count).fill(sticks / acrossOf(area)),
      });
    },
    /** The room of a turbine's scroll, as it is drawn, between the header and what nozzle and wastegate let through. */
    scrolls = (own: TurboBuilt, { width }: ExhaustShape) =>
      turbo
        ? createGasRoom({
            ...burnt,
            volume: scrollOf((boosted!.sizes.turbine.wheel * own.wheels) / 2, (exhaust.bore * width) / 2, own.nozzle).room, // prettier-ignore
            outside: open,
          })
        : undefined,
    behind = way(
      fill(intake.behind, slice.intake, (x) => round(x < intake.behind / 2 ? intake.bore : intake.port)),
    );
  const boost = boosted && createBoost(boosted.kind, boosted.sizes, boosted.swept, fresh, air, open.heat);
  let shape = first,
    built = turboStart,
    { before, mouthed } = mouths(false),
    gated = gatePipe(built),
    scroll = scrolls(built, first),
    { after, rear, header, hisses } = exhausts(first),
    /** The gates as the last step left them. */
    were: GasGates | undefined;
  /** kg/s in at the mouth, through throttle and valves, and out of the tailpipe: the mean of the last `step`. */
  const flows = { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0, gate: 0, vent: 0 },
    still = { ...flows },
    /** Told of each short step: its seconds and what one hears of it (`model/engine-ear.ts`). */
    ear: { hears?: EngineEar['hears'] } = {};

  /** The exhaust behind a turbo by one short step: the header opens into the turbine's scroll, and from that the nozzle and
   * the wastegate take what they let through, both into the exhaust behind or the wastegate into its own pipe. What leaves
   * the nozzle goes on with what the turbine has not taken. */
  function turbine(seconds: number, from: { flow: number; heat: number; share: number }) {
    const header = after.side(1),
      room = scroll!.side(),
      beyond = rear!.side(-1),
      aside = gated?.side(-1),
      { flow: spins, power } = boost!.drives(seconds, room, beyond, !!gated),
      comes = gasThrough(after.areas.at(-1)!, header, room),
      leaves = aside ? gasThrough(boost!.gate(), room, aside) : 0,
      cp = (burnt.gamma * burnt.gas) / (burnt.gamma - 1);
    after.step(seconds, from, { flow: comes, heat: room.heat, share: room.share });
    /** What leaves the room keeps its heat but for what its speed in the pipe beyond takes. */
    const out = (flow: number, into: typeof beyond, takes = 0) =>
      flow > 0 ? { flow, heat: keeps(flow, { ...room, heat: room.heat - takes / flow / cp }, into), share: room.share } // prettier-ignore
        : { flow, heat: room.heat, share: room.share }; // prettier-ignore
    rear!.step(seconds, out(spins, beyond, power), undefined);
    scroll!.moves(seconds, comes, comes > 0 ? after.flows.power : comes * cp * room.heat, comes > 0 ? header.share : room.share); // prettier-ignore
    const goes = (flow: number, giver: typeof beyond) =>
      scroll!.moves(seconds, -flow, -flow * cp * giver.heat, giver.share);
    goes(spins, spins > 0 ? room : beyond);
    if (gated) {
      gated.step(seconds, out(leaves, aside!), undefined);
      goes(leaves, leaves > 0 ? room : aside!);
    }
  }

  /** What a valve lets through into the pipe in so many s, kg/s; the cylinder gets or gives just that. */
  function through(
    room: GasRoom,
    area: number,
    pipe: GasPipe,
    end: -1 | 1,
    seconds: number,
    by: 'intake' | 'exhaust',
    left: number,
  ) {
    if (area <= 0) {
      return undefined;
    }
    const inside = room.side(left),
      beyond = pipe.side(end),
      met = gasThrough(area, inside, beyond),
      // Out of the room is a flow above 0.
      flow = room.flap ? min(0, met) : met,
      giver = flow > 0 ? inside : beyond;
    room.moves(-flow * seconds, giver.heat, giver.share, by);
    return { flow, heat: inside.heat, share: inside.share };
  }

  return {
    /** The pipe from the air to the throttle, or to what boosts the engine. */
    get before() {
      return before;
    },
    behind,
    air,
    flows,
    ear,
    boost,
    /** Of what hisses at a compressor's inlet, the share that gets out of the mouth. */
    get mouthed() {
      return mouthed;
    },
    /** The wastegate's own pipe to the air, where a turbo has one. */
    get gated() {
      return gated;
    },
    /** The room of a turbine's scroll. */
    get scroll() {
      return scroll;
    },
    /** The pipe from the exhaust valve on; behind a turbo it ends at the turbine. */
    get after() {
      return after;
    },
    /** The pipe that ends in the open: behind a turbo another than `after`. */
    get tail() {
      return rear ?? after;
    },
    /** Slices of `after` from the valve to where the header ends, before a silencer or a turbine. */
    get header() {
      return header;
    },
    /** What its sound needs to know of its openings (`EngineHeard` of `model/engine-ear.ts`). */
    get outlet() {
      return {
        wide: acrossOf((rear ?? after).areas.at(-1)!),
        way: slice.exhaust * (after.count + (rear?.count ?? 0)),
        ...(turbo && {
          turbo: { gate: gated && acrossOf(gated.areas[0]!), mouthed, wheels: built.wheels },
        }),
      };
    },
    get shape() {
      return shape;
    },
    /** Another tailpipe or silencer, or another turbo: what was in an exhaust's old pipe stays where it was. */
    reshape(next: ExhaustShape, turbos: TurboBuilt = turboStart) {
      if (scroll && (next.width !== shape.width || !sameTurbo(turbos, built))) {
        const was = scroll;
        scroll = scrolls(turbos, next)!;
        scroll.take(was);
      }
      if (turbo && !sameTurbo(turbos, built)) {
        if (turbos.airbox !== built.airbox) {
          ({ before, mouthed } = mouths(turbos.airbox));
        }
        if (turbos.gatePipe !== built.gatePipe || turbos.wheels !== built.wheels) {
          gated = gatePipe(turbos);
        }
        boost!.build(turbos);
        built = turbos;
      }
      if (sameExhaust(next, shape)) {
        return;
      }
      const old = { after, rear };
      ({ after, rear, header, hisses } = exhausts(next));
      after.take(old.after);
      rear?.take(old.rear!);
      shape = next;
    },
    /** Still air everywhere. */
    rest() {
      were = undefined;
      for (const pipe of [before, behind, after, ...(rear ? [rear] : []), ...(gated ? [gated] : [])]) {
        pipe.fill(air.pressure, air.heat);
      }
      scroll?.fill();
      boost?.rest();
      Object.assign(flows, still);
    },
    /** On by so many seconds, in which the gates go evenly to `gates` from where the last step left them;
     * one that has shut is shut. The intake's end gives into `inlet`: the cylinder, or a two-stroke's crankcase. */
    step(seconds: number, gates: GasGates, room: GasRoom, crankcase: GasRoom = room) {
      Object.assign(flows, still);
      for (let left = seconds; left > 1e-3 * seconds;) {
        const longest = min(
            before.longest(),
            behind.longest(),
            after.longest(),
            rear?.longest() ?? Infinity,
            gated?.longest() ?? Infinity,
          ),
          by = left / Math.ceil(left / longest),
          part = by / seconds,
          halfway = (left - 0.5 * by) / seconds,
          open = (which: keyof GasGates) =>
            gates[which] && gates[which] + halfway * ((were ?? gates)[which] - gates[which]),
          [near_, far] = [boost ? boost.side() : before.side(1), behind.side(-1)],
          came = gasThrough(open('throttle'), near_, far),
          giver = came > 0 ? near_ : far,
          drawn = through(crankcase, open('intake'), behind, 1, by, 'intake', halfway),
          gone = through(room, open('exhaust'), after, -1, by, 'exhaust', halfway),
          // Out of the tank at rest, the gas's speed beyond the throttle takes its part of the heat.
          warm = boost && came > 0 ? keeps(came, giver, far) : giver.heat,
          passing = { flow: came, heat: giver.heat, share: giver.share },
          inlet = boost && before.side(1),
          pulled = boost?.draws(by, inlet!);
        before.step(by, undefined, pulled ?? passing);
        boost?.fills(by, before.flows.last, before.flows.power, inlet!.share, came, far);
        behind.step(by, boost ? { ...passing, heat: warm } : passing, {
          flow: -(drawn?.flow ?? 0),
          heat: drawn?.heat ?? 300,
          share: drawn?.share ?? 0,
        });
        const from = { flow: gone?.flow ?? 0, heat: gone?.heat ?? 300, share: gone?.share ?? 1 };
        if (rear) {
          turbine(by, from);
        } else {
          after.step(by, from, undefined);
        }
        flows.mouth += part * before.flows.first;
        flows.throttle += part * came;
        flows.intake -= part * (drawn?.flow ?? 0);
        flows.exhaust += part * (gone?.flow ?? 0);
        const end = rear ?? after,
          gate = gated ? gated.flows.last / gated.density.at(-1)! : 0,
          vent = boost?.vent,
          /** N of the lift-off valve's jet, at the density of what it goes into. */
          lets = vent?.open ? jet(vent.flow, vent.open, vent.back ? before.density.at(-1)! : air.pressure / fresh.gas / air.heat) : 0; // prettier-ignore
        flows.tail += part * end.flows.last;
        if (gated) {
          flows.gate += part * gated.flows.last;
        }
        if (vent?.open) {
          flows.vent += part * vent.flow;
        }
        ear.hears?.(
          by,
          end.flows.last / end.density.at(-1)!,
          before.flows.first / before.density[0]!,
          jet(came, open('throttle'), behind.density[0]!) +
            jet(drawn?.flow ?? 0, open('intake'), behind.density.at(-1)!),
          hisses * jet(gone?.flow ?? 0, open('exhaust'), after.density[0]!),
          gate,
          // What goes back to the inlet is in the mouth's flow already.
          vent?.open && !vent.back ? (vent.flow * fresh.gas * air.heat) / air.pressure : 0,
          vent?.back ? mouthed * lets : lets,
        );
        left -= by;
      }
      were = gates;
    },
    save: () => ({
      shape,
      before: before.save(),
      behind: behind.save(),
      after: after.save(),
      ...(boost && { boost: { kind: boost.kind, built, rear: rear?.save(), scroll: scroll?.save(), gate: gated?.save(), ...boost.save() } }), // prettier-ignore
    }),
    load(saved: GasLineSaved) {
      were = undefined;
      shape = saved.shape;
      ({ after, rear, header, hisses } = exhausts(shape));
      built = saved.boost?.built ?? turboStart;
      ({ before, mouthed } = mouths(built.airbox));
      gated = gatePipe(built);
      scroll = scrolls(built, shape);
      before.load(saved.before);
      behind.load(saved.behind);
      after.load(saved.after);
      if (boost) {
        boost.build(built);
        boost.load(saved.boost!);
        gated?.load(saved.boost!.gate!);
        scroll?.load(saved.boost!.scroll!);
        rear?.load(saved.boost!.rear!);
      }
    },
  };
}
export type GasLineSaved = Readonly<{
  shape: ExhaustShape;
  before: readonly number[];
  behind: readonly number[];
  after: readonly number[];
  /** Of a boosted engine; `rear`: the pipe behind a turbine, `gate`: the wastegate's own; `scroll`: the turbine's room. */
  boost?: Readonly<BoostSaved & { kind: BoostKind; built: TurboBuilt; rear: readonly number[] | undefined; scroll: readonly number[] | undefined; gate: readonly number[] | undefined }> | undefined; // prettier-ignore
}>;

import { createBoost, type BoostKind, type BoostSaved } from './engine-boost';
import type { EngineEar } from './engine-ear';
/**
 * The way of an engine's gas from the air through intake, valves and exhaust back to the air: three pipes
 * (`model/gas-pipe.ts`) with the throttle, the cylinder and an open mouth between them. A boosted engine
 * (`model/engine-boost.ts`) has a compressor and its tank between the first pipe and the throttle, and behind a turbo its
 * exhaust is two pipes with the turbine between them. Everything that needs the gas in the pipes reads it here. SI units; both pipes of the intake count towards the cylinder, the exhaust away from it.
 */
import type { Machine } from './engine-machine';
import { createGasPipe, gasThrough, type GasPipe, type GasSide } from './gas-pipe';

const { PI, abs, max, min, round: near } = Math,
  round = (wide: number) => (PI * wide ** 2) / 4;

export const gasLine = {
  /** Of the open throttle, the share that leaks past the shut one (set: an unloaded engine settles below its idle speed,
   * so that the idle control has to open). */
  shut: 0.004,
  air: 1.013e5,
  /** Gas in the pipes, J/(kg K) and ratio of the specific heats; the exhaust's walls, K (set). */
  fresh: { gas: 274, gamma: 1.38 },
  burnt: { gas: 289, gamma: 1.33 },
  walls: 550,
  /** 1/s by which the full silencer's packing holds the gas back (set). */
  packing: 25,
  /** What the exhaust's walls take from its sound, m/s: Kirchhoff's losses at 600 Hz in gas of 600 K. Without them the
   * tailpipe rings on from one beat to the next. */
  sticks: 1.9,
  /** 1/s by which the full silencer's packing soaks up sound besides (set: the tailpipe's ringing then dies away by some
   * 600 dB a second, as in recordings of five four-stroke singles, 270 to 1440). */
  soaks: 250,
} as const;

/** Of the hiss of the exhaust valve, what the full silencer keeps in (set). */
const muffles = 0.75;
/** N, the push of kg/s through so many m² into gas of such a density: as fast as it has to be, up to the speed of sound. */
const jet = (flow: number, area: number, density: number) =>
  area > 0 ? abs(flow) * min(600, abs(flow) / density / area) : 0;

/** K that `flow` kg/s of gas has left in the pipe it goes into, `into` at its end, when its speed there has taken its
 * part of the heat that it brought. */
function keeps(flow: number, gas: Readonly<{ heat: number; gas: number; gamma: number }>, into: GasSide) {
  const speed = (flow * gas.gas * gas.heat) / into.pressure / into.area!;
  return gas.heat - (0.5 * speed * speed) / ((gas.gamma * gas.gas) / (gas.gamma - 1));
}

/** What can be changed about the exhaust. */
export type GasLineShape = Readonly<{ tail: number; muffling: number }>;
export const gasLineStart: GasLineShape = { tail: 0.7, muffling: 0.6 };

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
  first: GasLineShape = gasLineStart,
  fresh: Readonly<{ gas: number; gamma: number }> = gasLine.fresh,
  /** Fixed for as long as the line lives. */
  boosted?: Readonly<{ kind: BoostKind; sizes: Machine['boost']; swept: number }>,
) {
  const { burnt, walls, packing, sticks, soaks } = gasLine,
    { intake, exhaust, slice } = pipes,
    /** The air as it comes to the mouth, and as it lies round the tailpipe. The engine warms the first (set by it). */
    air = { pressure: gasLine.air as number, heat: 325 },
    open = { pressure: gasLine.air as number, heat: 295 },
    fill = (long: number, by: number, area: (x: number) => number) =>
      Array.from({ length: max(3, near(long / by)) }, (_, i) => area((i + 0.5) * by)),
    way = (areas: readonly number[]) =>
      createGasPipe({
        ...fresh,
        slice: slice.intake,
        areas,
        outside: air,
      }),
    /** How many of the exhaust's slices are header, before the turbine. */
    heads = boosted?.kind === 'turbo' ? near(exhaust.header / slice.exhaust) : 0,
    out = ({ tail, muffling }: GasLineShape, from = 0, to?: number) => {
      const { header, chamber, bore, wide, end, bare } = exhaust,
        room = round(bore) * (1 + ((wide / bore) ** 2 - 1) * muffling),
        packed = bare ? 0 : muffling,
        areas = fill(header + chamber + tail, slice.exhaust, (x) =>
          x < header ? round(bore) : x < header + chamber ? room : round(end),
        ).slice(from, to);
      return createGasPipe({
        ...burnt,
        slice: slice.exhaust,
        areas,
        outside: open,
        walls,
        damps: areas.map(
          (area) => sticks / Math.sqrt((4 * area) / PI) + (area > round(bore) ? soaks * packed : 0),
        ),
        packing: areas.map((area) => (area > round(bore) ? packing * packed : 0)),
      });
    },
    before = way(fill(intake.before, slice.intake, () => round(intake.bore))),
    behind = way(
      fill(intake.behind, slice.intake, (x) => round(x < intake.behind / 2 ? intake.bore : intake.port)),
    );
  const boost = boosted && createBoost(boosted.kind, boosted.sizes, boosted.swept, fresh, air, open.heat),
    /** The exhaust from the valve on, up to the turbine where there is one, and behind that. */
    exhausts = (of: GasLineShape) => ({ after: out(of, 0, heads || undefined), rear: heads ? out(of, heads) : undefined }); // prettier-ignore
  let shape = first,
    { after, rear } = exhausts(first),
    /** The gates as the last step left them. */
    were: GasGates | undefined;
  /** kg/s in at the mouth, through throttle and valves, and out of the tailpipe: the mean of the last `step`. */
  const flows = { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 },
    /** Told of each short step: its seconds and what one hears of it (`model/engine-ear.ts`). */
    ear: { hears?: EngineEar['hears'] } = {};

  /** The exhaust behind a turbo by one short step: the header ends at turbine and wastegate, and what leaves them
   * goes on with what the turbine has not taken. */
  function turbine(seconds: number, from: { flow: number; heat: number; share: number }) {
    const header = after.side(1),
      beyond = rear!.side(-1),
      { flow, power } = boost!.drives(seconds, header, beyond),
      cp = (burnt.gamma * burnt.gas) / (burnt.gamma - 1);
    after.step(seconds, from, { flow, heat: beyond.heat, share: beyond.share });
    let heat = header.heat;
    if (flow > 0) {
      // All that the header gave, less what turns the shaft; the speed it has beyond takes its own part of it.
      heat = keeps(flow, { heat: (after.flows.power - power) / flow / cp, gas: burnt.gas, gamma: burnt.gamma }, beyond); // prettier-ignore
    }
    rear!.step(seconds, { flow, heat, share: header.share }, undefined);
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
    before,
    behind,
    air,
    flows,
    ear,
    boost,
    /** The pipe from the exhaust valve on; behind a turbo it ends at the turbine. */
    get after() {
      return after;
    },
    /** The pipe that ends in the open: behind a turbo another than `after`. */
    get tail() {
      return rear ?? after;
    },
    /** Slices of `after` from the valve to where the header ends, before a silencer or a turbine. */
    header: near(exhaust.header / slice.exhaust),
    get shape() {
      return shape;
    },
    /** Another tailpipe or silencer: what was in the old pipe stays where it was. */
    reshape(next: GasLineShape) {
      if (next.tail === shape.tail && next.muffling === shape.muffling) {
        return;
      }
      const old = { after, rear };
      ({ after, rear } = exhausts(next));
      after.take(old.after);
      rear?.take(old.rear!);
      shape = next;
    },
    /** Still air everywhere. */
    rest() {
      were = undefined;
      for (const pipe of [before, behind, after, ...(rear ? [rear] : [])]) {
        pipe.fill(air.pressure, air.heat);
      }
      boost?.rest();
      Object.assign(flows, { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 });
    },
    /** On by so many seconds, in which the gates go evenly to `gates` from where the last step left them;
     * one that has shut is shut. The intake's end gives into `inlet`: the cylinder, or a two-stroke's crankcase. */
    step(seconds: number, gates: GasGates, room: GasRoom, crankcase: GasRoom = room) {
      Object.assign(flows, { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 });
      for (let left = seconds; left > 1e-3 * seconds;) {
        const longest = min(before.longest(), behind.longest(), after.longest(), rear?.longest() ?? Infinity),
          by = left / Math.ceil(left / longest),
          part = by / seconds,
          still = (left - 0.5 * by) / seconds,
          open = (which: keyof GasGates) =>
            gates[which] && gates[which] + still * ((were ?? gates)[which] - gates[which]),
          [near_, far] = [boost ? boost.side() : before.side(1), behind.side(-1)],
          came = gasThrough(open('throttle'), near_, far),
          giver = came > 0 ? near_ : far,
          drawn = through(crankcase, open('intake'), behind, 1, by, 'intake', still),
          gone = through(room, open('exhaust'), after, -1, by, 'exhaust', still),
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
        const end = rear ?? after;
        flows.tail += part * end.flows.last;
        ear.hears?.(
          by,
          end.flows.last / end.density.at(-1)!,
          before.flows.first / before.density[0]!,
          jet(came, open('throttle'), behind.density[0]!) +
            jet(drawn?.flow ?? 0, open('intake'), behind.density.at(-1)!),
          (1 - muffles * (exhaust.bare ? 0 : shape.muffling)) *
            jet(gone?.flow ?? 0, open('exhaust'), after.density[0]!),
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
      ...(boost && { boost: { kind: boost.kind, rear: rear?.save(), ...boost.save() } }),
    }),
    load(saved: GasLineSaved) {
      were = undefined;
      shape = saved.shape;
      ({ after, rear } = exhausts(shape));
      before.load(saved.before);
      behind.load(saved.behind);
      after.load(saved.after);
      if (boost) {
        boost.load(saved.boost!);
        rear?.load(saved.boost!.rear!);
      }
    },
  };
}
export type GasLineSaved = Readonly<{
  shape: GasLineShape;
  before: readonly number[];
  behind: readonly number[];
  after: readonly number[];
  /** Of a boosted engine; `rear`: the pipe behind a turbine. */
  boost?: Readonly<BoostSaved & { kind: BoostKind; rear: readonly number[] | undefined }> | undefined;
}>;

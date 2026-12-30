/**
 * The way of an engine's gas from the air through intake, valves and exhaust back to the air: three pipes
 * (`model/gas-pipe.ts`) with the throttle, the cylinder and an open mouth between them. Everything that needs the gas in
 * the pipes reads it here. SI units; both pipes of the intake count towards the cylinder, the exhaust away from it.
 */
import { createGasPipe, gasThrough, type GasPipe, type GasSide } from './gas-pipe';

const { PI, max, min, round: near } = Math,
  round = (wide: number) => (PI * wide ** 2) / 4;

export const gasLine = {
  /** m: from the mouth to the throttle, and from there to the valve; how wide, there and at the port. */
  intake: { before: 0.08, behind: 0.16, bore: 0.034, port: 0.0316 },
  /** Header, the silencer's chamber and the tailpipe: m long and wide. */
  exhaust: { header: 0.6, chamber: 0.45, tail: 0.7, bore: 0.038, wide: 0.13, end: 0.035 },
  /** The open throttle's m², and the share of it that leaks past the shut one (set: an unloaded engine settles below its
   * idle speed, so that the idle control has to open). */
  throttle: { open: 7e-4, shut: 0.004 },
  /** m of a slice. */
  slice: { intake: 0.02, exhaust: 0.03 },
  air: 1.013e5,
  /** Gas in the pipes, J/(kg K) and ratio of the specific heats; the exhaust's walls, K (set). */
  fresh: { gas: 274, gamma: 1.38 },
  burnt: { gas: 289, gamma: 1.33 },
  walls: 550,
  /** 1/s by which the full silencer's packing holds the gas back (set). */
  packing: 25,
} as const;

/** What can be changed about the exhaust. */
export type GasLineShape = Readonly<{ tail: number; muffling: number }>;
export const gasLineStart: GasLineShape = { tail: gasLine.exhaust.tail, muffling: 0.6 };

/** The cylinder as the pipes meet it. `moves` takes in kg (gives out below 0) of such heat and burnt share. */
export type GasRoom = Readonly<{
  side: () => GasSide & { share: number };
  moves: (kg: number, heat: number, share: number, by: 'intake' | 'exhaust') => void;
}>;
/** m² open now. */
export type GasGates = Readonly<{ throttle: number; intake: number; exhaust: number }>;

export type GasLine = ReturnType<typeof createGasLine>;
export function createGasLine(first: GasLineShape = gasLineStart) {
  const { intake, exhaust, slice, fresh, burnt, walls, packing } = gasLine,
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
    out = ({ tail, muffling }: GasLineShape) => {
      const { header, chamber, bore, wide, end } = exhaust,
        room = round(bore) * (1 + ((wide / bore) ** 2 - 1) * muffling),
        areas = fill(header + chamber + tail, slice.exhaust, (x) =>
          x < header ? round(bore) : x < header + chamber ? room : round(end),
        );
      return createGasPipe({
        ...burnt,
        slice: slice.exhaust,
        areas,
        outside: open,
        walls,
        packing: areas.map((area) => (area > round(bore) ? packing * muffling : 0)),
      });
    },
    before = way(fill(intake.before, slice.intake, () => round(intake.bore))),
    behind = way(fill(intake.behind, slice.intake, (x) => round(x < 0.08 ? intake.bore : intake.port)));
  let shape = first,
    after = out(first);
  /** kg/s in at the mouth, through throttle and valves, and out of the tailpipe: the mean of the last `step`. */
  const flows = { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 };

  /** What a valve lets through into the pipe in so many s, kg/s; the cylinder gets or gives just that. */
  function through(
    room: GasRoom,
    area: number,
    pipe: GasPipe,
    end: -1 | 1,
    seconds: number,
    by: 'intake' | 'exhaust',
  ) {
    if (area <= 0) {
      return undefined;
    }
    const inside = room.side(),
      beyond = pipe.side(end),
      flow = gasThrough(area, inside, beyond),
      giver = flow > 0 ? inside : beyond;
    room.moves(-flow * seconds, giver.heat, giver.share, by);
    return { flow, heat: inside.heat, share: inside.share };
  }

  return {
    before,
    behind,
    air,
    flows,
    get after() {
      return after;
    },
    get shape() {
      return shape;
    },
    /** Another tailpipe or silencer: what was in the old pipe stays where it was. */
    reshape(next: GasLineShape) {
      if (next.tail === shape.tail && next.muffling === shape.muffling) {
        return;
      }
      const old = after;
      after = out(next);
      after.take(old);
      shape = next;
    },
    /** Still air everywhere. */
    rest() {
      for (const pipe of [before, behind, after]) {
        pipe.fill(air.pressure, air.heat);
      }
      Object.assign(flows, { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 });
    },
    step(seconds: number, gates: GasGates, room: GasRoom) {
      Object.assign(flows, { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 });
      for (let left = seconds; left > 1e-3 * seconds;) {
        const longest = min(before.longest(), behind.longest(), after.longest()),
          by = left / Math.ceil(left / longest),
          part = by / seconds,
          [near_, far] = [before.side(1), behind.side(-1)],
          came = gasThrough(gates.throttle, near_, far),
          giver = came > 0 ? near_ : far,
          drawn = through(room, gates.intake, behind, 1, by, 'intake'),
          gone = through(room, gates.exhaust, after, -1, by, 'exhaust'),
          passing = { flow: came, heat: giver.heat, share: giver.share };
        before.step(by, undefined, passing);
        behind.step(by, passing, {
          flow: -(drawn?.flow ?? 0),
          heat: drawn?.heat ?? 300,
          share: drawn?.share ?? 0,
        });
        after.step(
          by,
          { flow: gone?.flow ?? 0, heat: gone?.heat ?? 300, share: gone?.share ?? 1 },
          undefined,
        );
        flows.mouth += part * before.flows.first;
        flows.throttle += part * came;
        flows.intake -= part * (drawn?.flow ?? 0);
        flows.exhaust += part * (gone?.flow ?? 0);
        flows.tail += part * after.flows.last;
        left -= by;
      }
    },
    save: () => ({ shape, before: before.save(), behind: behind.save(), after: after.save() }),
    load(saved: GasLineSaved) {
      shape = saved.shape;
      after = out(shape);
      before.load(saved.before);
      behind.load(saved.behind);
      after.load(saved.after);
    },
  };
}
export type GasLineSaved = Readonly<{
  shape: GasLineShape;
  before: readonly number[];
  behind: readonly number[];
  after: readonly number[];
}>;

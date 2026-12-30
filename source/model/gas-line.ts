import type { EngineEar } from './engine-ear';
/**
 * The way of an engine's gas from the air through intake, valves and exhaust back to the air: three pipes
 * (`model/gas-pipe.ts`) with the throttle, the cylinder and an open mouth between them. Everything that needs the gas in
 * the pipes reads it here. SI units; both pipes of the intake count towards the cylinder, the exhaust away from it.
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
   * 600 dB a second, as in recordings of real single-cylinder engines, 300 to 1100). */
  soaks: 250,
} as const;

/** Of the hiss of the exhaust valve, what the full silencer keeps in (set). */
const muffles = 0.75;
/** N, the push of kg/s through so many m² into gas of such a density: as fast as it has to be, up to the speed of sound. */
const jet = (flow: number, area: number, density: number) =>
  area > 0 ? abs(flow) * min(600, abs(flow) / density / area) : 0;

/** What can be changed about the exhaust. */
export type GasLineShape = Readonly<{ tail: number; muffling: number }>;
export const gasLineStart: GasLineShape = { tail: 0.7, muffling: 0.6 };

/** The cylinder as the pipes meet it. `moves` takes in kg (gives out below 0) of such heat and burnt share. */
export type GasRoom = Readonly<{
  side: () => GasSide & { share: number };
  moves: (kg: number, heat: number, share: number, by: 'intake' | 'exhaust') => void;
}>;
/** m² open now. */
export type GasGates = Readonly<{ throttle: number; intake: number; exhaust: number }>;

export type GasLine = ReturnType<typeof createGasLine>;
/** `fresh`: what comes in from the air; a mixture, unless the petrol goes straight into the cylinder. */
export function createGasLine(
  pipes: Machine['pipes'],
  first: GasLineShape = gasLineStart,
  fresh: Readonly<{ gas: number; gamma: number }> = gasLine.fresh,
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
        damps: areas.map(
          (area) => sticks / Math.sqrt((4 * area) / PI) + (area > round(bore) ? soaks * muffling : 0),
        ),
        packing: areas.map((area) => (area > round(bore) ? packing * muffling : 0)),
      });
    },
    before = way(fill(intake.before, slice.intake, () => round(intake.bore))),
    behind = way(
      fill(intake.behind, slice.intake, (x) => round(x < intake.behind / 2 ? intake.bore : intake.port)),
    );
  let shape = first,
    after = out(first),
    /** The gates as the last step left them. */
    were: GasGates | undefined;
  /** kg/s in at the mouth, through throttle and valves, and out of the tailpipe: the mean of the last `step`. */
  const flows = { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 },
    /** Told of each short step: its seconds and what one hears of it (`model/engine-ear.ts`). */
    ear: { hears?: EngineEar['hears'] } = {};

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
    ear,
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
      were = undefined;
      for (const pipe of [before, behind, after]) {
        pipe.fill(air.pressure, air.heat);
      }
      Object.assign(flows, { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 });
    },
    /** On by so many seconds, in which the gates go evenly to `gates` from where the last step left them;
     * one that has shut is shut. */
    step(seconds: number, gates: GasGates, room: GasRoom) {
      Object.assign(flows, { mouth: 0, throttle: 0, intake: 0, exhaust: 0, tail: 0 });
      for (let left = seconds; left > 1e-3 * seconds;) {
        const longest = min(before.longest(), behind.longest(), after.longest()),
          by = left / Math.ceil(left / longest),
          part = by / seconds,
          still = (left - 0.5 * by) / seconds,
          open = (which: keyof GasGates) =>
            gates[which] && gates[which] + still * ((were ?? gates)[which] - gates[which]),
          [near_, far] = [before.side(1), behind.side(-1)],
          came = gasThrough(open('throttle'), near_, far),
          giver = came > 0 ? near_ : far,
          drawn = through(room, open('intake'), behind, 1, by, 'intake'),
          gone = through(room, open('exhaust'), after, -1, by, 'exhaust'),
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
        ear.hears?.(
          by,
          after.flows.last / after.density.at(-1)!,
          before.flows.first / before.density[0]!,
          jet(came, open('throttle'), behind.density[0]!) +
            jet(drawn?.flow ?? 0, open('intake'), behind.density.at(-1)!),
          (1 - muffles * shape.muffling) * jet(gone?.flow ?? 0, open('exhaust'), after.density[0]!),
        );
        left -= by;
      }
      were = gates;
    },
    save: () => ({ shape, before: before.save(), behind: behind.save(), after: after.save() }),
    load(saved: GasLineSaved) {
      were = undefined;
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

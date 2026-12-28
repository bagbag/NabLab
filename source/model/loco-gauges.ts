import { pistonAt } from './engine-crank';
import { locoBoiler } from './loco-boiler';
import { boilingAt, type SteamSize } from './steam-engine';

/** Marks round a turn at which the indicator writes down the pressures. */
export const indicatorMarks = 72;
/** What the instruments are told every few steps, all in SI units but bar. */
export type LocoRun = Readonly<{
  angle: number;
  /** How far the valve is from its middle, and how far it has to go to open a port, m. */
  valve: number;
  lap: number;
  size: SteamSize;
  /** bar on both sides of the near piston, asked only at a mark. */
  sides: () => readonly [number, number];
  /** bar in the boiler and in the valve's chest. */
  bar: number;
  chest: number;
  /** J of the steam on both pistons, kg of steam through the throttle, kg of water that left the boiler in any way and kg of coal burnt since the start. */
  work: number;
  steam: number;
  water: number;
  coal: number;
  /** N at the rail, N that the rails can bear, m/s of the train and of the rims against it. */
  pull: number;
  limit: number;
  speed: number;
  slip: number;
}>;

/** The instruments of a test run. Forces, power and what is used are means over about `calm` seconds, as each stroke pushes in beats. */
export function createLocoGauges(calm = 2) {
  const gauges = {
      /** °C of the steam in the boiler and in the chest: it is saturated. */
      boilerCelsius: 0,
      chestCelsius: 0,
      chestBar: 0,
      /** mm that the valve leaves open for steam on the side away from the wheels and on the wheels' side. */
      opens: [0, 0] as [number, number],
      valve: 0,
      /** Part of the stroke after which each side was last shut off from the steam. */
      cutOff: [0, 0] as [number, number],
      /** kN at the rail and what the rail can bear, and the part of that in use. */
      pull: 0,
      limit: 0,
      grip: 0,
      /** m/s, and % of the train's speed. */
      slip: 0,
      slipPart: 0,
      /** kW of the steam on the pistons and at the rail. */
      indicated: 0,
      railPower: 0,
      /** kg an hour: of coal, of steam for the cylinders and of all water that leaves the boiler; and kg of steam for each kWh at the pistons. */
      coal: 0,
      steam: 0,
      water: 0,
      steamRate: 0,
      /** Of the heat in the coal burnt: into the steam's work and to the rail. */
      efficiency: 0,
      railEfficiency: 0,
    },
    /** bar on both sides at each mark of the turn, for p over V: the volumes follow from the mark. */
    indicator = Array.from({ length: indicatorMarks }, () => [0, 0] as [number, number]);
  let was = { work: 0, steam: 0, water: 0, coal: 0 },
    mark = -1;
  function read(seconds: number, now: LocoRun) {
    const part = Math.min(1, seconds / calm),
      near = (old: number, next: number) => old + (next - old) * part,
      turn = (((now.angle / (2 * Math.PI)) % 1) + 1) % 1,
      at = Math.floor(turn * indicatorMarks),
      along = pistonAt({ radius: now.size.stroke / 2, rod: now.size.rod }, now.angle) / now.size.stroke,
      opens: [number, number] = [now.valve - now.lap, -now.valve - now.lap].map(
        (gap) => 1000 * Math.max(0, gap),
      ) as [number, number];
    if (at !== mark) {
      mark = at;
      indicator[at] = [...now.sides()];
    }
    opens.forEach((gap, side) => {
      if (!gap && gauges.opens[side]) {
        gauges.cutOff[side] = side ? 1 - along : along;
      }
    });
    const indicated = near(gauges.indicated, (now.work - was.work) / seconds / 1000),
      coal = near(gauges.coal, (3600 * (now.coal - was.coal)) / seconds),
      steam = near(gauges.steam, (3600 * (now.steam - was.steam)) / seconds),
      water = near(gauges.water, (3600 * (now.water - was.water)) / seconds),
      railPower = near(gauges.railPower, (now.pull * now.speed) / 1000),
      pull = near(gauges.pull, now.pull / 1000),
      limit = now.limit / 1000,
      /** kW of the heat in the coal. */
      heat = (coal / 3600) * (locoBoiler.coal / 1000);
    Object.assign(gauges, {
      boilerCelsius: boilingAt(now.bar),
      chestCelsius: boilingAt(now.chest),
      chestBar: now.chest,
      valve: 1000 * now.valve,
      opens,
      pull,
      limit,
      grip: Math.abs(pull) / limit,
      slip: now.slip,
      slipPart: (100 * now.slip) / Math.max(0.1, Math.abs(now.speed)),
      indicated,
      railPower,
      coal,
      steam,
      water,
      steamRate: indicated > 1 ? steam / indicated : 0,
      efficiency: heat > 1 ? Math.max(0, indicated / heat) : 0,
      railEfficiency: heat > 1 ? Math.max(0, railPower / heat) : 0,
    });
    was = { work: now.work, steam: now.steam, water: now.water, coal: now.coal };
  }
  return { gauges, indicator, read };
}

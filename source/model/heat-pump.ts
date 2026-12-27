import {
  injectionFlows,
  injectionHolds,
  restingInjection,
  stepInjection,
  takesInjection,
  type InjectionState,
} from './gas-injection';

/**
 * A heat pump filled with propane (R290), as a loop that moves in time: compressor, hot coil, valve, cold coil. Each
 * coil with its two pipes is one pressure (sound crosses it in milliseconds) and a row of cells along the way, so where boiling starts and ends, superheat, subcooling, a
 * flooded coil and the turn of the cycle come out of the filling and its heat; nothing here knows about them. Before the
 * compressor stands a vessel that catches the liquid which comes with the gas.
 * Units: °C, bar, kJ/kg, kg/m³, kg/s, kW, kW/K, m³, s.
 */

/**
 * Propane at saturation: °C, bar, density of liquid and vapour, enthalpy of liquid and vapour, entropy of vapour
 * (kJ/kg·K). Lemmon, McLinden and Friend, NIST Chemistry WebBook SRD 69, webbook.nist.gov/chemistry/fluid. The last two
 * carry on into the superheated vapour, through its isobar at 40 K: mean heat capacity, and the power of T that its
 * density falls with.
 */
const propane = [
  [-50, 0.70568, 589.9, 1.727, 82.753, 516.48, 2.4734, 1.463, 1.07],
  [-40, 1.1112, 578.43, 2.6326, 105.12, 528.48, 2.4433, 1.516, 1.11],
  [-30, 1.6783, 566.64, 3.8669, 127.97, 540.38, 2.4192, 1.574, 1.15],
  [-20, 2.4452, 554.45, 5.5046, 151.36, 552.13, 2.3999, 1.636, 1.2],
  [-10, 3.4528, 541.8, 7.6321, 175.35, 563.65, 2.3846, 1.703, 1.26],
  [0, 4.7446, 528.59, 10.351, 200, 574.87, 2.3724, 1.776, 1.34],
  [10, 6.366, 514.73, 13.783, 225.4, 585.67, 2.3626, 1.858, 1.44],
  [20, 8.3646, 500.06, 18.082, 251.64, 595.95, 2.3544, 1.948, 1.56],
  [30, 10.79, 484.39, 23.451, 278.83, 605.54, 2.3471, 2.05, 1.72],
  [40, 13.694, 467.46, 30.165, 307.15, 614.21, 2.3399, 2.169, 1.92],
  [50, 17.133, 448.87, 38.63, 336.8, 621.66, 2.3317, 2.31, 2.18],
  [60, 21.167, 427.97, 49.493, 368.14, 627.36, 2.321, 2.484, 2.55],
  [70, 25.868, 403.62, 63.916, 401.75, 630.37, 2.3052, 2.712, 3.06],
  [80, 31.319, 373.29, 84.406, 438.93, 628.73, 2.2791, 3.042, 3.87],
  [90, 37.641, 328.83, 119, 483.71, 616.47, 2.2272, 3.618, 5.38],
] as const;
const kelvin = 273.15;
/** Of liquid propane near 0 °C. */
const liquidHeatCapacity = 2.5;
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));

/** The table at a value of one of its columns: 0 the temperature, 1 the pressure (even in its logarithm), 4 the liquid's enthalpy. */
function saturation(column: 0 | 1 | 4, value: number) {
  let k = 1;
  while (k < propane.length - 1 && propane[k][column] < value) {
    k++;
  }
  const [low, high] = [propane[k - 1], propane[k]];
  const share =
    column === 1
      ? Math.log(value / low[1]) / Math.log(high[1] / low[1])
      : (value - low[column]) / (high[column] - low[column]);
  const at = (i: number) => low[i] + share * (high[i] - low[i]);
  return {
    temperature: at(0),
    pressure: low[1] * (high[1] / low[1]) ** share,
    liquidDensity: at(2),
    vapourDensity: low[3] * (high[3] / low[3]) ** share,
    liquid: at(4),
    vapour: at(5),
    entropy: at(6),
    heatCapacity: at(7),
    thinning: at(8),
  };
}
export const boilingAt = (pressure: number) => saturation(1, pressure);
export const boilingPoint = (temperature: number) => saturation(0, temperature);

/** Propane at a pressure and enthalpy, `s` being its saturation there. `vapour` is its share by mass: below 0 subcooled liquid, above 1 superheated. */
export function propaneAt(pressure: number, enthalpy: number, s = boilingAt(pressure)) {
  const vapour = (enthalpy - s.liquid) / (s.vapour - s.liquid);
  if (vapour <= 0) {
    const cold = saturation(4, enthalpy);
    // Liquid gives way a little, 0.03 % a bar.
    const density = cold.liquidDensity * (1 + 3e-4 * (pressure - cold.pressure));
    return { temperature: cold.temperature, vapour, density };
  }
  if (vapour < 1) {
    const volume = (1 - vapour) / s.liquidDensity + vapour / s.vapourDensity;
    return { temperature: s.temperature, vapour, density: 1 / volume };
  }
  const temperature = s.temperature + (enthalpy - s.vapour) / s.heatCapacity;
  const density = s.vapourDensity * ((s.temperature + kelvin) / (temperature + kelvin)) ** s.thinning;
  return { temperature, vapour, density };
}

/** The enthalpy that squeezing vapour (or a wet mist) from one pressure to another adds, without any loss. */
export function squeeze(from: number, enthalpy: number, to: number): number {
  if (to <= from) {
    return 0;
  }
  const [low, high] = [boilingAt(from), boilingAt(to)];
  const { temperature } = propaneAt(from, enthalpy, low);
  const boiling = low.temperature + kelvin;
  const entropy =
    low.entropy +
    (enthalpy < low.vapour
      ? (enthalpy - low.vapour) / boiling
      : low.heatCapacity * Math.log((temperature + kelvin) / boiling));
  const over = entropy - high.entropy;
  const condensing = high.temperature + kelvin;
  const end =
    high.vapour +
    (over < 0
      ? over * condensing
      : high.heatCapacity * condensing * (Math.exp(over / high.heatCapacity) - 1));
  return end - enthalpy;
}

/**
 * The share of gas in what flows, for its share in what is there: gas runs ahead of the liquid beside it, by the cube
 * root of how much thinner it is. S. M. Zivi, J. Heat Transfer 86, 247 (1964).
 */
function flowingShare(vapour: number, { liquidDensity, vapourDensity }: ReturnType<typeof boilingAt>) {
  const ahead = Math.cbrt(liquidDensity / vapourDensity);
  return vapour <= 0 || vapour >= 1 ? vapour : (ahead * vapour) / (1 - vapour + ahead * vapour);
}
/** The enthalpy of what flows out of a place that holds propane of this one. */
function flowing(pressure: number, enthalpy: number, s = boilingAt(pressure)) {
  const latent = s.vapour - s.liquid;
  return s.liquid + latent * flowingShare((enthalpy - s.liquid) / latent, s);
}

/** One of the two coils and what flows past it. */
export type CoilSide = Readonly<{
  /** Of the air or water that comes in. */
  temperature: number;
  /** The heat it takes for each kelvin: mass flow times heat capacity. */
  flow: number;
  /**
   * Air crosses the coil, so every bit of pipe meets it fresh. Water runs along the pipe from the valve to the
   * compressor, so it meets the refrigerant head on when it is heated and runs with it when it is cooled.
   */
  medium: 'air' | 'water';
}>;
export const compressorKinds = ['rolling', 'piston', 'scroll', 'turbo'] as const;
export type CompressorKind = (typeof compressorKinds)[number];
export type HeatPumpInputs = Readonly<{
  /** The rolling piston, where nothing else is said. */
  compressor?: CompressorKind;
  outdoor: CoilSide;
  indoor: CoilSide;
  /** Which coil the compressor is to press into: the indoor one in winter. The four-way valve follows when it can. */
  heating: boolean;
  /** Turns a second; the turbo wheel's count `turbo.gear` times. */
  speed: number;
  /** How far the valve is open, 0 to 1; without it the machine holds the superheat itself. */
  valve?: number;
  /** Kelvin of superheat that the automatic valve holds, else `superheat` of the machine. */
  superheat?: number;
  /** kg of propane that it is filled with, else `charge` of the machine. */
  charge?: number;
  /** Whether gas is let into the compressor on its way (gas-injection.ts): the rolling piston and the scroll only. */
  injection?: boolean;
}>;
export type CoilState = {
  pressure: number;
  mass: number;
  /** By cell, from the compressor to the valve: the pipe there, the coil's cells, the pipe to the valve. */
  enthalpy: number[];
  /** kg that has boiled in each since the start, less what turned liquid. */
  boiled: number[];
  /** °C of the metal, of the coil's cells only: the pipes are wrapped up. */
  wall: number[];
  /** Through the cells' faces, positive toward the valve: one more than there are cells. */
  flow: number[];
  /** The enthalpy of what goes through them. */
  carried: number[];
  /** m³/s of liquid that runs level through them, while as much gas goes back above it. */
  level: number[];
};
/**
 * What stands in the liquid separator, between the four-way valve and the compressor: always on the cold side, whichever
 * coil that is. Gas and liquid in it are as warm as each other.
 */
export type SeparatorState = { pressure: number; mass: number; enthalpy: number };
export type HeatPump = {
  outdoor: CoilState;
  indoor: CoilState;
  /** Without one the compressor draws what the cold coil gives, and liquid does not stop it: the simple machine. */
  separator?: SeparatorState;
  speed: number;
  valve: number;
  /** Where the four-way valve's slider stands: 0 where the indoor coil gets the squeezed gas, 1 where the outdoor one does. */
  slider: number;
  /** Of the turbo wheel: the gas it moves, as a share of what it is made for at this speed, and whether it has stalled. */
  wheel: { flow: number; stalled: boolean };
  /** Whether liquid has stopped the compressor. */
  locked: boolean;
  /** Which compressor stands in it, and °C of its metal. A new one is as cold as the air outside. */
  fitted: CompressorKind;
  metal: number;
  /** The branch that lets gas into the compressor, once it has been asked for. */
  injection?: InjectionState;
};

export const heatPumpMachine = {
  cells: 14,
  /** Of each coil's pipe. */
  volume: 1.5e-3,
  /** Of the pipes from each coil to the compressor and to the valve. */
  pipes: { compressor: 1e-4, valve: 4e-5 },
  /**
   * kg of propane in both coils together, the most that goes in, and how many a second a bottle at the pipe before the
   * valve gives or takes.
   */
  charge: 0.36,
  mostCharge: 0.7,
  filling: 0.034,
  /** Swept by a turn of the compressor. */
  stroke: 24e-6,
  maxSpeed: 90,
  /** Of squeezing, motor and its drive: the most, at which ratio of the pressures, and how it falls beside it. */
  efficiency: { best: 0.63, at: 2.5, fall: 0.03 },
  /** Superheat that the automatic valve holds, in kelvin. */
  superheat: 5,
  /**
   * Gas too hot breaks down the oil. °C of the squeezed gas: from the first on the valve holds less superheat, from the second on the drive slows, to a quarter at the third and to a stop at the last. Secop's SC piston
   * compressors for propane allow 140 °C (data sheet 195B4435), Danfoss's VZN scrolls 150 °C, where the controller also
   * slows the compressor (application guide AB478735922007).
   */
  hottestGas: [115, 130, 140, 155],
  /**
   * The four-way valve's slider: bar between the compressor's two sides that start it, and seconds that it takes to the
   * other end. The squeezed gas itself pushes it. A real one takes a tenth of a second; slower, it is seen.
   */
  slider: { least: 1, takes: 0.7 },
  /**
   * The liquid separator before the compressor. The gas is drawn off through a bent pipe whose open end stands at
   * `opening` of its height: liquid that gets there goes along, all of it when the vessel is full. The `hole` low in the
   * bend lets the oil back, and with it this much liquid for each kg of gas: chosen, as is `fills`, the seconds in which
   * gas streams in when the four-way valve has just joined it to a coil of another pressure.
   */
  separator: { volume: 7.5e-4, opening: 0.8, hole: 0.07, fills: 0.3 },
  /**
   * Liquid cannot be squeezed: with more than this share of it in what it draws, the drive switches off, before a
   * valve or the rod breaks. A heater of so many kW then boils the separator's liquid down to a `clears` of its height,
   * and it starts again. A real one has some 50 W and takes hours: chosen, so that it is seen.
   */
  lock: { from: 0.1, heater: 1.5, clears: 0.6 },
  /** What the open valve lets through, in kg/s, for each root of density times pressure drop. */
  valve: 1.01e-3,
  /** Of a whole coil: from its wall to the air or water, and from the refrigerant while it boils or condenses, and as one phase. */
  conductance: { air: 1.5, water: 1.6, changing: 2.4, single: 0.6 },
  /**
   * m³/s of liquid that run from a cell full of it to an empty one beside it. Chosen: a stopped coil lies level within
   * a minute or two, and a running one is as good as the real ones.
   */
  levelling: 4e-5,
  /** Heat a coil's metal holds, in kJ/K. */
  metal: 3,
  /**
   * The compressor's: the heat its metal holds, in kJ/K, and what goes over from the squeezed gas and, by gas that
   * rises in the pipe, on to the warm coil, in kW/K. It holds that of 0.9 kg of steel, so that it is seen to warm up: a
   * real one has about ten times as much and takes many minutes.
   */
  body: { metal: 0.4, gas: 0.04, pipe: 0.003 },
  /** Fan, pump and electronics, in kW; a data sheet's efficiency counts them, the balance of the loop does not. */
  extras: 0.035,
} as const;
const machine = heatPumpMachine;
/**
 * What the other compressors do differently at the same stroke. Their laws are the usual ones for each kind; the numbers
 * are chosen as typical for this size, except where a source is named.
 */
export const otherCompressors = {
  /** A cylinder never empties: `dead` is the share of its stroke that stays, whose gas expands before new gas comes in. Its flaps take this many bar to open. */
  piston: { dead: 0.04, flaps: 0.2, efficiency: 0.63 },
  /** Liquid pushes its spirals apart and gets by: it is the only one that runs on. The scroll's pockets shrink to a fixed share before they open. Squeezed too far or not far enough, work is lost. */
  scroll: { shrinks: 2.2, leaks: 0.01, efficiency: 0.66 },
  /**
   * One wheel of 15 mm, scaled by the flow from a propane prototype of 24.5 mm with 240 000 turns a minute, 35 g/s and
   * a pressure ratio near 3 (Int. J. Turbomach. Propuls. Power 10, 52, 2025). `head` is the most it can press in kJ/kg
   * at 60 on the dial, which is where it stalls; `stall` the flow there, as a share of the best one, and `falls` how
   * fast the head falls on the way to it. How it stalls and recovers is modelled, not measured.
   */
  turbo: {
    gear: 105,
    most: 70,
    volume: 1.38e-3,
    head: 54,
    stall: 0.6,
    falls: 1.04,
    widest: 1.2,
    recovers: 0.85,
    efficiency: 0.66,
  },
} as const;
const volumes = [
  machine.pipes.compressor,
  ...Array.from({ length: machine.cells }, () => machine.volume / machine.cells),
  machine.pipes.valve,
];
const wholeVolume = volumes.reduce((sum, volume) => sum + volume);

/** After a long rest: the pressures even, the liquid gathered in the colder coil. */
export function restingHeatPump(
  outdoor: number,
  indoor: number,
  propane: number = machine.charge,
  fitted: CompressorKind = 'rolling',
  heating = true,
  separates = true,
): HeatPump {
  const s = boilingPoint(Math.min(outdoor, indoor));
  const warm = 1.02 * s.vapour;
  const caught = separates ? propaneAt(s.pressure, warm).density * machine.separator.volume : 0,
    charge = propane - caught;
  const coil = (temperature: number, mass: number, enthalpy: number): CoilState => ({
    pressure: s.pressure,
    mass,
    enthalpy: volumes.map(() => enthalpy),
    boiled: volumes.map(() => 0),
    wall: Array.from({ length: machine.cells }, () => temperature),
    flow: Array.from({ length: volumes.length + 1 }, () => 0),
    carried: Array.from({ length: volumes.length + 1 }, () => enthalpy),
    level: Array.from({ length: volumes.length + 1 }, () => 0),
  });
  const gas = propaneAt(s.pressure, warm).density * wholeVolume;
  const volume = wholeVolume / (charge - gas);
  const vapour = (volume - 1 / s.liquidDensity) / (1 / s.vapourDensity - 1 / s.liquidDensity);
  const wet = s.liquid + vapour * (s.vapour - s.liquid);
  const cold = outdoor <= indoor;
  return {
    outdoor: cold ? coil(outdoor, charge - gas, wet) : coil(outdoor, gas, warm),
    indoor: cold ? coil(indoor, gas, warm) : coil(indoor, charge - gas, wet),
    ...(separates && { separator: { pressure: s.pressure, mass: caught, enthalpy: warm } }),
    speed: 0,
    valve: 0.3,
    slider: +!heating,
    wheel: { flow: 0, stalled: false },
    locked: false,
    fitted,
    metal: outdoor,
  };
}

/**
 * Puts the liquid of a machine at rest into the coil that will be the warm one, where a machine that runs has most of
 * it. From the cold one it would first fill the separator, which takes minutes to empty.
 */
export function fillWarmCoil(pump: HeatPump): HeatPump {
  const { indoor, outdoor } = pump,
    [warm, cold] = heatsIndoors(pump) ? [indoor, outdoor] : [outdoor, indoor];
  if (warm.mass < cold.mass) {
    pump.indoor = { ...outdoor, wall: indoor.wall };
    pump.outdoor = { ...indoor, wall: outdoor.wall };
  }
  return pump;
}

/** Pressure rises with this power of the density as gas is squeezed without loss, which adds `ideal` to its enthalpy. */
export const steepness = (from: number, enthalpy: number, density: number, to: number, ideal: number) =>
  to / from > 1.01
    ? clamp(Math.log(to / from) / Math.log(propaneAt(to, enthalpy + ideal).density / density), 1, 1.4)
    : 1.1;

/** What the compressor draws, in m³/s of the gas before it, and the work it takes for each kg. */
function compress(
  pump: HeatPump,
  kind: CompressorKind,
  from: number,
  enthalpy: number,
  density: number,
  to: number,
) {
  const ratio = to / from,
    ideal = squeeze(from, enthalpy, to),
    power = steepness(from, enthalpy, density, to, ideal),
    swept = pump.speed * machine.stroke;
  switch (kind) {
    case 'rolling': {
      // Gas left in the gap expands again and takes room; leaks and the motor's losses heat the gas on its way.
      const { best, at, fall } = machine.efficiency;
      return {
        volume: swept * clamp(1 - 0.025 * (ratio - 1), 0, 1),
        work: (ideal * (1 + fall * (ratio - at) ** 2)) / best,
      };
    }
    case 'piston': {
      const { dead, flaps, efficiency } = otherCompressors.piston,
        inside = from - flaps;
      return {
        volume: (swept * clamp(1 - dead * (Math.max(1, ratio) ** (1 / power) - 1), 0, 1) * inside) / from,
        work: squeeze(inside, enthalpy, to + flaps) / efficiency,
      };
    }
    case 'scroll': {
      const { shrinks, leaks, efficiency } = otherCompressors.scroll,
        reached = from * shrinks ** power;
      return {
        volume: swept * clamp(1 - leaks * (ratio - 1), 0, 1),
        // Up to where its pockets open, and then all at once to the pressure behind them. A bar is 100 kJ/m³.
        work:
          Math.max(0, squeeze(from, enthalpy, reached) + (100 * (to - reached)) / (density * shrinks)) /
          efficiency,
      };
    }
    case 'turbo': {
      const { volume, efficiency, stall } = otherCompressors.turbo,
        { flow, stalled } = pump.wheel;
      return {
        volume: (volume * flow * pump.speed) / 60,
        work: ideal / (stalled ? 0.4 * efficiency : efficiency * (1 - 0.6 * (flow - 1.3 * stall) ** 2)),
      };
    }
  }
}

/** The turbo wheel throws gas against the pressure behind it: the more it has to press the less it moves, until the flow breaks off. */
function turnWheel(pump: HeatPump, head: number, dt: number) {
  const { head: most, stall, falls, widest, recovers } = otherCompressors.turbo,
    { wheel } = pump,
    share = pump.speed > 1 ? head / (most * (pump.speed / 60) ** 2) : 0;
  wheel.stalled = share > (wheel.stalled ? recovers : 1);
  const wanted = wheel.stalled ? 0.04 : Math.min(widest, stall + Math.sqrt(Math.max(0, 1 - share) / falls));
  // The gas in its pipes takes a moment to follow.
  wheel.flow += (wanted - wheel.flow) * Math.min(1, 4 * dt);
}

/** Whether the indoor coil gets the squeezed gas: as the slider stands, whatever is asked for. */
export const heatsIndoors = ({ slider }: HeatPump) => slider < 0.5;
/**
 * The squeezed gas pushes the four-way valve's slider over, once there is enough of a difference in pressure. On its way
 * it goes on by itself: halfway both coils change places and the difference turns round. Real ones let some gas through
 * from side to side meanwhile, which is left out.
 */
function slide(pump: HeatPump, heating: boolean, difference: number, dt: number) {
  const { least, takes } = machine.slider,
    end = +!heating;
  if (pump.slider !== end && (pump.slider % 1 || difference > least)) {
    pump.slider = clamp(pump.slider + ((heating ? -1 : 1) * dt) / takes, 0, 1);
  }
}

/** kg of propane in the whole machine. */
export const propaneIn = ({ indoor, outdoor, separator, injection }: HeatPump) =>
  indoor.mass + outdoor.mass + (separator?.mass ?? 0) + injectionHolds(injection);

/** The share of the separator that liquid fills, and the propane that the compressor draws from it. */
function drawnFrom({ mass, enthalpy }: SeparatorState, pressure: number) {
  const { volume, opening, hole } = machine.separator,
    s = boilingAt(pressure),
    liquid = mass * clamp((s.vapour - enthalpy) / (s.vapour - s.liquid), 0, 1),
    level = clamp(liquid / s.liquidDensity / volume, 0, 1),
    // By the room each takes in the pipe, from the liquid's surface up to a full vessel.
    over = clamp((level - opening) / (1 - opening), 0, 1),
    spills = (over * s.liquidDensity) / (over * s.liquidDensity + (1 - over) * s.vapourDensity),
    // The last few drops do not cover the hole.
    share = spills + (1 - spills) * (hole / (1 + hole)) * clamp(level / 0.02, 0, 1),
    drawn = level > 0 ? s.vapour - share * (s.vapour - s.liquid) : enthalpy;
  return { level, liquid, enthalpy: drawn, ...propaneAt(pressure, drawn, s) };
}

/** What the compressor and the valve do at this moment. */
function ports(pump: HeatPump, { compressor = 'rolling' }: HeatPumpInputs) {
  const heating = heatsIndoors(pump),
    [hot, cold] = heating ? [pump.indoor, pump.outdoor] : [pump.outdoor, pump.indoor];
  // What the cold coil gives, and what the compressor gets of it through the separator.
  const boiled = { enthalpy: cold.carried[0], ...propaneAt(cold.pressure, cold.carried[0]) };
  const suction = pump.separator
      ? drawnFrom(pump.separator, cold.pressure)
      : { level: 0, liquid: 0, ...boiled },
    drawn = suction.enthalpy;
  const { volume, work } = compress(pump, compressor, cold.pressure, drawn, suction.density, hot.pressure);
  const squeezed = volume * suction.density;
  const drop = hot.pressure - cold.pressure;
  const from = drop > 0 ? hot : cold;
  const outlet = from.carried.at(-1)!;
  const { injection } = pump,
    inlet = injection && drop > 0 ? injection.cooled : outlet;
  const { density } = propaneAt(from.pressure, inlet);
  const through = Math.sign(drop) * pump.valve * machine.valve * Math.sqrt(density * Math.abs(drop));
  const branched =
    injection &&
    injectionFlows(
      injection,
      {
        kind: compressor,
        speed: pump.speed,
        flow: squeezed,
        pressure: cold.pressure,
        enthalpy: drawn,
        density: suction.density,
      },
      hot.pressure,
      outlet,
      through,
    );
  const injected = branched?.injected ?? 0,
    leaves = squeezed + injected,
    power = squeezed * work * (branched?.harder ?? 1),
    // The heat of all that is pressed out, for each kg.
    full = injected > 0 ? (squeezed * drawn + injected * injection!.enthalpy + power) / leaves : drawn + work;
  const gas = propaneAt(hot.pressure, full).temperature;
  // On its way out it comes the nearer to the metal's temperature the slower it goes.
  const { heatCapacity } = boilingAt(hot.pressure);
  const given =
    heatCapacity * (1 - Math.exp(-machine.body.gas / (leaves * heatCapacity))) * (gas - pump.metal);
  return {
    heating,
    hot,
    cold,
    boiled,
    suction,
    squeezed,
    /** kg/s that the compressor presses out, and the kW it takes for that. */
    leaves,
    power,
    /** What goes through the branch beside the main valve. */
    branched,
    /** °C as it is squeezed, and kJ/kg that it leaves in the metal and that it goes on with. */
    gas,
    given,
    pressed: full - given,
    through,
    /** The enthalpy of what leaves the coil, and of what gets to the main valve. */
    outlet,
    inlet: branched ? branched.cooled : outlet,
  };
}

/** Where the air or water goes over the coil: its temperature after each cell, and the heat each cell's metal gets. */
function past(side: CoilSide, wall: readonly number[]) {
  const { cells, conductance } = machine;
  const water = side.medium === 'water';
  const flow = water ? side.flow : side.flow / cells;
  const reach = flow > 0 ? flow * (1 - Math.exp(-conductance[side.medium] / cells / flow)) : 0;
  const heat = Array.from({ length: cells }, () => 0),
    after = heat.slice();
  let temperature = side.temperature,
    total = 0;
  for (let k = cells - 1; k >= 0; k--) {
    heat[k] = reach * (temperature - wall[k]);
    total += heat[k];
    if (water && flow > 0) {
      temperature -= heat[k] / flow;
    }
    after[k] = water || flow === 0 ? temperature : temperature - heat[k] / flow;
  }
  return {
    heat,
    total,
    /** °C of the water that has passed each cell, in at the last one; air passes only one. */
    after,
    leaving: side.flow > 0 ? side.temperature - total / side.flow : side.temperature,
  };
}

/** kg of liquid and gas in each cell, and kg/s of both through the faces. */
function stockOf(coil: CoilState) {
  const s = boilingAt(coil.pressure);
  const states = coil.enthalpy.map((enthalpy) => propaneAt(coil.pressure, enthalpy, s));
  const gas = states.map(({ density, vapour }, k) => volumes[k] * density * clamp(vapour, 0, 1));
  const gasFlow = coil.flow.map(
    (flow, face) =>
      flow * clamp((coil.carried[face] - s.liquid) / (s.vapour - s.liquid), 0, 1) -
      s.vapourDensity * coil.level[face],
  );
  return {
    gas,
    liquid: states.map(({ density }, k) => volumes[k] * density - gas[k]),
    gasFlow,
    liquidFlow: coil.flow.map(
      (flow, face) => flow + (s.liquidDensity - s.vapourDensity) * coil.level[face] - gasFlow[face],
    ),
    /** °C, by cell. */
    temperature: states.map(({ temperature }) => temperature),
    boiled: coil.boiled,
  };
}

/**
 * Moves one coil on. `gas` and `liquid` flow in at the compressor's and the valve's end (negative: out) with these
 * enthalpies. One pressure holds in the whole coil: the one at which its pipe holds the propane that is in it. The cold
 * coil's holds in the separator behind it too, and there it is the separator that the compressor draws from.
 */
function stepCoil(
  coil: CoilState,
  side: CoilSide,
  gas: number,
  gasEnthalpy: number,
  liquid: number,
  liquidEnthalpy: number,
  dt: number,
  separator?: SeparatorState,
  heater = 0,
) {
  const { conductance, metal } = machine;
  const cells = volumes.length;
  const { heat } = past(side, coil.wall);
  const before = coil.pressure;
  const boiling = boilingAt(before);
  const rows = coil.enthalpy.map((enthalpy, k) => {
    const { temperature, vapour, density } = propaneAt(before, enthalpy, boiling);
    const mass = density * volumes[k];
    if (k === 0 || k === cells - 1) {
      return { enthalpy, vapour, mass, more: 0, heat: 0, touched: 0 };
    }
    // The last film dries off, so the heat goes over ever worse on the way to dry gas.
    const wet = clamp(vapour / 0.05, 0, 1) * clamp((1 - vapour) / 0.15, 0, 1);
    const touch = (conductance.single + wet * (conductance.changing - conductance.single)) / machine.cells;
    const taken = touch * (coil.wall[k - 1] - temperature);
    coil.wall[k - 1] += (dt * (heat[k - 1] - taken)) / (metal / machine.cells);
    // Thin gas takes the metal's temperature within a step, so its heat counts as mixing with gas that has it.
    const heatCapacity = vapour >= 1 ? boiling.heatCapacity : liquidHeatCapacity;
    const touched = vapour > 0 && vapour < 1 ? 0 : (dt * touch) / heatCapacity;
    return { enthalpy, vapour, mass, more: 0, heat: dt * taken, touched };
  });
  // Where liquid stands higher than beside it, it runs there below the gas.
  const wet = rows.map(({ mass }, k) =>
    clamp(
      (mass / volumes[k] - boiling.vapourDensity) / (boiling.liquidDensity - boiling.vapourDensity),
      0,
      1,
    ),
  );
  const spare = boiling.liquidDensity * boiling.liquid - boiling.vapourDensity * boiling.vapour;
  coil.level = coil.level.map((_, face) => {
    if (face < 2 || face > cells - 2) {
      return 0;
    }
    const runs = machine.levelling * (wet[face - 1] - wet[face]);
    for (const [k, volume] of [
      [face - 1, -dt * runs],
      [face, dt * runs],
    ]) {
      rows[k].more += volume * (boiling.liquidDensity - boiling.vapourDensity);
      rows[k].heat += volume * spare;
    }
    return runs;
  });
  const whole = coil.mass + (separator?.mass ?? 0) + dt * (gas + liquid);
  const vessel = separator && {
    /** Of what goes back into the coil: gas stands above the liquid. */
    gas: Math.max(separator.enthalpy, boiling.vapour),
    left: separator.mass + dt * gas,
    /** kJ in it, without the work of its pressure: a bar times a cubic metre is 100 kJ. */
    heat:
      separator.mass * separator.enthalpy +
      dt * (gas * gasEnthalpy + heater) -
      (100 * separator.pressure * separator.mass) / propaneAt(separator.pressure, separator.enthalpy).density,
    /** What it holds now fills this much: joined to a coil of another pressure, it is not full at once. */
    volume:
      machine.separator.volume -
      (machine.separator.volume - separator.mass / propaneAt(before, separator.enthalpy, boiling).density) *
        Math.exp(-dt / machine.separator.fills),
  };
  const forward = gas > 0 || (gas === 0 && liquid <= 0);
  const backflow = coil.flow.map((flow) => dt * Math.max(0, forward ? -flow : flow));
  /**
   * The coil after the step if its pressure came to this. Marching with the flow, a cell mixes what it holds with what
   * comes in and passes on what no longer fits, so no rush can carry it past what it is mixed from. Of a mix the gas
   * goes first, the less so the more often the cell is emptied within the step.
   */
  const settle = (pressure: number) => {
    const now = boilingAt(pressure);
    const enthalpy = coil.enthalpy.slice(),
      mix = coil.enthalpy.slice(),
      flow = coil.flow.slice(),
      carried = coil.carried.slice();
    let coming = dt * (forward ? gas : liquid),
      from = forward ? gasEnthalpy : liquidEnthalpy,
      mass = 0,
      caught = { mass: 0, enthalpy: 0 };
    flow[forward ? 0 : cells] = forward ? gas : -liquid;
    carried[forward ? 0 : cells] = from;
    for (let n = 0; n < cells; n++) {
      const k = forward ? n : cells - 1 - n;
      const next = forward ? k + 1 : k - 1;
      const row = rows[k];
      const ahead = rows[next]?.enthalpy ?? (forward ? liquidEnthalpy : (vessel?.gas ?? gasEnthalpy));
      const into = Math.max(coming, 0),
        back = backflow[forward ? k + 1 : k];
      const held = row.mass + row.more + row.touched + into + back;
      const mixed =
        // A bar times a cubic metre is 100 kJ.
        (row.mass * row.enthalpy +
          into * from +
          back * ahead +
          row.heat +
          row.touched * row.enthalpy +
          100 * volumes[k] * (pressure - before)) /
        held;
      enthalpy[k] = mix[k] = from = mixed;
      const room = held / propaneAt(pressure, mixed, now).density;
      if (mixed > now.liquid && mixed < now.vapour && room > volumes[k]) {
        from = mixed + (volumes[k] / room) * (flowing(pressure, mixed, now) - mixed);
        const out = (room - volumes[k]) * propaneAt(pressure, from, now).density;
        enthalpy[k] = (held * mixed - out * from) / (held - out);
      }
      const holds = volumes[k] * propaneAt(pressure, enthalpy[k], now).density;
      mass += holds;
      coming += row.mass + row.more - holds;
      const face = forward ? k + 1 : k;
      flow[face] = ((forward ? 1 : -1) * coming) / dt;
      carried[face] = coming > 0 ? from : ahead;
    }
    if (vessel) {
      // A try at a pressure far off may ask it for more than it has.
      const more = Math.max(coming, -0.9 * vessel.left),
        mixed = (vessel.heat + more * carried[0] + 100 * vessel.volume * pressure) / (vessel.left + more);
      caught = { mass: vessel.volume * propaneAt(pressure, mixed, now).density, enthalpy: mixed };
    }
    return { enthalpy, mix, flow, carried, mass, caught };
  };
  let [low, high] = [0.72, 37.5];
  let pressure = before;
  let settled = settle(pressure);
  const holds = ({ mass, caught }: typeof settled) => mass + caught.mass;
  for (let n = 0; n < 40 && Math.abs(holds(settled) - whole) > 1e-7; n++) {
    if (holds(settled) < whole) {
      low = pressure;
    } else {
      high = pressure;
    }
    const slope = (holds(settle(1.0001 * pressure)) - holds(settled)) / (0.0001 * pressure);
    const guess = pressure + (whole - holds(settled)) / slope;
    pressure = guess > low && guess < high ? guess : (low + high) / 2;
    settled = settle(pressure);
  }
  coil.pressure = pressure;
  if (separator) {
    Object.assign(separator, settled.caught, { pressure });
  }
  coil.mass = whole - (separator?.mass ?? 0);
  // What the gas counted as mixed with did not take any heat: that much stayed in the metal.
  coil.wall = coil.wall.map((temperature, n) => {
    const { touched, enthalpy } = rows[n + 1];
    return temperature + (touched * (settled.mix[n + 1] - enthalpy)) / (metal / machine.cells);
  });
  coil.enthalpy = settled.enthalpy;
  coil.flow = settled.flow;
  coil.carried = settled.carried;
  // What each cell holds as gas beyond what came as gas has boiled there.
  const now = stockOf(coil);
  coil.boiled = coil.boiled.map(
    (boiled, k) =>
      boiled +
      now.gas[k] -
      rows[k].mass * clamp(rows[k].vapour, 0, 1) -
      dt * (now.gasFlow[k] - now.gasFlow[k + 1]),
  );
}

export function stepHeatPump(pump: HeatPump, inputs: HeatPumpInputs, seconds: number): void {
  const steps = Math.ceil(seconds / 0.02);
  const dt = seconds / steps;
  const { compressor = 'rolling' } = inputs;
  if (pump.fitted !== compressor) {
    pump.fitted = compressor;
    pump.metal = inputs.outdoor.temperature;
    pump.locked = false;
    // It comes with a port of its own or without; the bottle makes up for what was in the branch.
    pump.injection = undefined;
  }
  for (let step = 0; step < steps; step++) {
    if (inputs.injection && takesInjection(compressor) && !pump.injection) {
      const [hot, cold] = heatsIndoors(pump) ? [pump.indoor, pump.outdoor] : [pump.outdoor, pump.indoor];
      pump.injection = restingInjection(cold.pressure, hot.pressure, hot.carried.at(-1)!);
    }
    const now = ports(pump, inputs);
    const { heating, hot, cold, boiled, suction, squeezed, leaves, gas, given, pressed, through, branched } =
      now;
    // The motor's drive gives way at once before the pressure gets too high or too low, or the gas too hot.
    const [wetter, slower, crawls, stops] = machine.hottestGas,
      cool = clamp(
        gas < crawls
          ? 1 - (0.75 * (gas - slower)) / (crawls - slower)
          : (0.25 * (stops - gas)) / (stops - crawls),
        0,
        1,
      );
    const { lock } = machine;
    pump.locked = pump.locked
      ? suction.level > lock.clears
      : !!pump.separator && compressor !== 'scroll' && squeezed > 0 && 1 - suction.vapour > lock.from;
    const safe = Math.min(
      +!pump.locked,
      clamp((31 - hot.pressure) / 3, 0, 1),
      clamp((cold.pressure - 0.9) / 0.4, 0, 1),
      cool,
    );
    const ramp = clamp(inputs.speed - pump.speed, -20 * dt, 4 * dt);
    const turbo = inputs.compressor === 'turbo';
    pump.speed = Math.min(pump.speed + ramp, (turbo ? otherCompressors.turbo.most : machine.maxSpeed) * safe);
    if (turbo) {
      turnWheel(pump, squeeze(cold.pressure, suction.enthalpy, hot.pressure), dt);
    }
    // It lets through what the compressor draws, and a little more while the gas arrives too warm.
    // Its sensor sits on the cold coil's outlet, before the separator.
    const superheat = boiled.temperature - boilingAt(cold.pressure).temperature;
    const drawn =
      (squeezed * Math.min(suction.density, boilingAt(cold.pressure).vapourDensity)) / suction.density;
    const aim =
      (inputs.superheat ?? machine.superheat) * clamp(1 - (0.8 * (gas - wetter)) / (slower - wetter), 0.2, 1);
    // Asked for less than 1 K its sensor cannot tell wet gas from dry any more, and it lets too much through.
    const blind = 4 * clamp(1 - aim, 0, 1);
    const balanced = through > 0 ? (pump.valve * drawn) / through : 1;
    const held =
      inputs.speed > 0 ? balanced * (1 + 0.04 * clamp(superheat - aim + blind, -5, 5)) : pump.valve;
    // A stalled wheel draws next to nothing: closed behind it, the valve would run the cold coil dry, and it could not
    // start again.
    // Too little pressure to push the four-way valve builds up behind a valve that is nearly shut.
    const waits = pump.slider === +inputs.heating;
    const wanted =
      inputs.valve ??
      (waits ? 0.02 : undefined) ??
      (turbo && pump.wheel.stalled ? Math.max(held, 0.02) : held);
    pump.valve = clamp(pump.valve + clamp(wanted - pump.valve, -0.2 * dt, 0.2 * dt), 0, 1);
    const [hotSide, coldSide] = heating ? [inputs.indoor, inputs.outdoor] : [inputs.outdoor, inputs.indoor];
    const { body, metal, cells } = machine,
      rises = body.pipe * (pump.metal - hot.wall[0]);
    pump.metal += (dt * (leaves * given - rises)) / body.metal;
    hot.wall[0] += (dt * rises) / (metal / cells);
    // The bottle hangs at the indoor coil's pipe to the valve, and gives and takes what is like that before the valve. It
    // empties the separator first: else it would drain the coils of a machine whose liquid still stands there.
    const asked = clamp(
        ((inputs.charge ?? machine.charge) - propaneIn(pump)) / dt,
        -machine.filling,
        machine.filling,
      ),
      caught = Math.min(Math.max(0, -asked) * dt, suction.liquid),
      // It leaves an empty coil its last gas.
      fed = asked > 0 ? asked : (asked + caught / dt) * clamp(pump.indoor.pressure - 1, 0, 1);
    const { separator } = pump;
    if (caught && separator) {
      const { liquid } = boilingAt(cold.pressure);
      separator.enthalpy =
        (separator.mass * separator.enthalpy - caught * liquid) / (separator.mass - caught);
      separator.mass -= caught;
    }
    const branch = branched?.branch ?? 0;
    stepCoil(hot, hotSide, leaves, pressed, (heating ? fed : 0) - through - branch, now.outlet, dt);
    stepCoil(
      cold,
      coldSide,
      -squeezed,
      suction.enthalpy,
      (heating ? 0 : fed) + through,
      now.inlet,
      dt,
      // While nothing is drawn, the little gas that goes to and fro between them is left out.
      squeezed > 0 || pump.locked ? separator : undefined,
      pump.locked ? lock.heater : 0,
    );
    if (pump.injection && branched) {
      stepInjection(pump.injection, branched, !!inputs.injection && squeezed > 0 && inputs.speed > 0, dt);
    }
    slide(pump, inputs.heating, hot.pressure - cold.pressure, dt);
  }
}

/**
 * What the machine keeps in its metal and its propane, in kW: while it changes, the heat it gives off is not what it
 * takes in and what drives it. Its efficiency says something only once both agree.
 */
export function stored({ heatIn, power, heatOut }: Pick<HeatPumpReading, 'heatIn' | 'power' | 'heatOut'>) {
  const keeps = heatIn + power - heatOut;
  return { keeps, settled: Math.abs(keeps) < Math.max(0.05, 0.05 * (heatIn + power)) };
}

export type HeatPumpReading = ReturnType<typeof readHeatPump>;
/** All that is shown of the machine at this moment. */
export function readHeatPump(pump: HeatPump, inputs: HeatPumpInputs) {
  const {
    heating,
    hot,
    cold,
    boiled,
    suction,
    squeezed,
    power,
    gas,
    pressed,
    through,
    inlet,
    outlet,
    branched,
  } = ports(pump, inputs);
  const [hotSide, coldSide] = heating ? [inputs.indoor, inputs.outdoor] : [inputs.outdoor, inputs.indoor];
  const [given, taken] = [past(hotSide, hot.wall), past(coldSide, cold.wall)];
  const along = (coil: CoilState, { heat, after }: ReturnType<typeof past>) => {
    const boiling = boilingAt(coil.pressure);
    const all = coil.enthalpy.map((enthalpy) => ({
      enthalpy,
      ...propaneAt(coil.pressure, enthalpy, boiling),
    }));
    return {
      pressure: coil.pressure,
      boiling: boiling.temperature,
      /** Of both while it boils. */
      liquidDensity: boiling.liquidDensity,
      gasDensity: boiling.vapourDensity,
      cells: all.slice(1, -1),
      /** Between the coil and the compressor, and between it and the valve. */
      pipes: { compressor: all[0], valve: all.at(-1)! },
      stock: stockOf(coil),
      /** kW from the air or water into each cell, negative the other way. */
      heat,
      /** °C of the air or water that has passed each cell. */
      after,
      /** °C of its metal. */
      wall: [...coil.wall],
    };
  };
  const [condenser, evaporator] = [along(hot, given), along(cold, taken)];
  const heatOut = -given.total;
  const heatIn = taken.total;
  const electric = power + (pump.speed > 0 ? machine.extras : 0);
  const leaving = (side: CoilSide, coil: CoilState) => past(side, coil.wall).leaving;
  return {
    /** Whether the indoor coil is the condenser, and where the four-way valve's slider stands, 0 to 1. */
    heating,
    slider: pump.slider,
    condenser,
    evaporator,
    /** Heat given to the warm side and taken from the cold one, and what the compressor adds. */
    heatOut,
    heatIn,
    power,
    electric,
    efficiency: power > 0 ? Math.max(0, heating ? heatOut : heatIn) / electric : 0,
    superheat: boiled.temperature - evaporator.boiling,
    /** The share of the separator that liquid fills, kg of it, and of all that is in it; its gas is as warm as that. */
    separator: { level: suction.level, liquid: suction.liquid, mass: pump.separator?.mass ?? 0 },
    /** Whether its pipes run straight, without a separator. */
    straight: !pump.separator,
    /** Below 0 there is still hot gas at the condenser's end. */
    subcooling: condenser.boiling - condenser.cells[machine.cells - 1].temperature,
    /** The share of liquid in what the compressor draws, which it cannot squeeze. */
    liquidDrawn: clamp(1 - suction.vapour, 0, 1),
    /** Whether that has stopped it. */
    locked: pump.locked,
    compressorFlow: squeezed,
    compressor: inputs.compressor ?? ('rolling' as const),
    /** °C of its metal. */
    metal: pump.metal,
    /** The turbo wheel's: the gas it moves for its speed, 1 at its best, and whether the flow has broken off. */
    wheel: pump.wheel,
    valveFlow: through,
    /** Corners of the loop in the pressure-enthalpy diagram. */
    suction: suction.enthalpy,
    suctionDensity: suction.density,
    /** °C of the gas as it is squeezed: the metal takes some of that, or gives it more. */
    squeezed: gas,
    // Where nothing is pressed out it is what stands in the pipe there.
    discharge:
      squeezed > 0 ? { enthalpy: pressed, ...propaneAt(hot.pressure, pressed) } : condenser.pipes.compressor,
    beforeValve: inlet,
    /** The branch that lets gas into the compressor, if there is one: kg/s through its valve and into the compressor, bar and °C it boils at, K above that of its gas, how far its valve is open, and the enthalpy it branches off with, has behind the double pipe and goes in with. */
    injection: pump.injection &&
      branched && {
        branch: branched.branch,
        injected: branched.injected,
        pressure: pump.injection.pressure,
        boiling: boilingAt(pump.injection.pressure).temperature,
        superheat: branched.superheat,
        valve: pump.injection.valve,
        outlet,
        boiled: branched.boiled,
        enters: pump.injection.enthalpy,
      },
    /** Behind the valve: the part that flashed to gas made the rest cold. */
    flash: propaneAt(cold.pressure, inlet),
    leaving: {
      outdoor: leaving(inputs.outdoor, pump.outdoor),
      indoor: leaving(inputs.indoor, pump.indoor),
    },
  };
}

/**
 * A heat pump filled with propane (R290), as a loop that moves in time: compressor, hot coil, valve, cold coil. Each
 * coil is one pressure and a row of cells along its pipe, so where boiling starts and ends, superheat, subcooling, a
 * flooded coil and the turn of the cycle come out of the filling and its heat; nothing here knows about them.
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
export type HeatPumpInputs = Readonly<{
  outdoor: CoilSide;
  indoor: CoilSide;
  /** Which coil the compressor presses into: the indoor one in winter. */
  heating: boolean;
  /** Turns a second. */
  speed: number;
  /** How far the valve is open, 0 to 1; without it the machine holds the superheat itself. */
  valve?: number;
}>;
export type CoilState = {
  pressure: number;
  mass: number;
  /** By cell, from the end at the compressor to the end at the valve. */
  enthalpy: number[];
  wall: number[];
  /** Through the cells' faces, positive toward the valve: one more than there are cells. */
  flow: number[];
};
export type HeatPump = { outdoor: CoilState; indoor: CoilState; speed: number; valve: number };

export const heatPumpMachine = {
  cells: 14,
  /** Of each coil's pipe. */
  volume: 1.5e-3,
  /** In both coils together. */
  charge: 0.24,
  /** Swept by a turn of the compressor. */
  stroke: 24e-6,
  maxSpeed: 90,
  /** Of squeezing, motor and its drive: the most, at which ratio of the pressures, and how it falls beside it. */
  efficiency: { best: 0.63, at: 2.5, fall: 0.03 },
  /** Superheat that the automatic valve holds, in kelvin. */
  superheat: 5,
  /** What the open valve lets through, in kg/s, for each root of density times pressure drop. */
  valve: 1.01e-3,
  /** Of a whole coil: from its wall to the air or water, and from the refrigerant while it boils or condenses, and as one phase. */
  conductance: { air: 1.5, water: 1.6, changing: 2.4, single: 0.6 },
  /** Heat a coil's metal holds, in kJ/K. */
  metal: 3,
  /** Fan, pump and electronics, in kW; a data sheet's efficiency counts them, the balance of the loop does not. */
  extras: 0.035,
} as const;
const machine = heatPumpMachine;

/** After a long rest: the pressures even, the liquid gathered in the colder coil. */
export function restingHeatPump(outdoor: number, indoor: number): HeatPump {
  const s = boilingPoint(Math.min(outdoor, indoor));
  const warm = 1.02 * s.vapour;
  const coil = (temperature: number, mass: number, enthalpy: number): CoilState => ({
    pressure: s.pressure,
    mass,
    enthalpy: Array.from({ length: machine.cells }, () => enthalpy),
    wall: Array.from({ length: machine.cells }, () => temperature),
    flow: Array.from({ length: machine.cells + 1 }, () => 0),
  });
  const gas = propaneAt(s.pressure, warm).density * machine.volume;
  const volume = machine.volume / (machine.charge - gas);
  const vapour = (volume - 1 / s.liquidDensity) / (1 / s.vapourDensity - 1 / s.liquidDensity);
  const wet = s.liquid + vapour * (s.vapour - s.liquid);
  const cold = outdoor <= indoor;
  return {
    outdoor: cold ? coil(outdoor, machine.charge - gas, wet) : coil(outdoor, gas, warm),
    indoor: cold ? coil(indoor, gas, warm) : coil(indoor, machine.charge - gas, wet),
    speed: 0,
    valve: 0.3,
  };
}

/** What the compressor and the valve do at this moment. */
function ports(pump: HeatPump, { heating }: HeatPumpInputs) {
  const [hot, cold] = heating ? [pump.indoor, pump.outdoor] : [pump.outdoor, pump.indoor];
  const last = machine.cells - 1;
  const suction = propaneAt(cold.pressure, cold.enthalpy[0]);
  const ratio = hot.pressure / cold.pressure;
  // Gas left in the gap expands again and takes room; leaks and the motor's losses heat the gas on its way.
  const fill = clamp(1 - 0.025 * (ratio - 1), 0, 1);
  const { best, at, fall } = machine.efficiency;
  const efficiency = best / (1 + fall * (ratio - at) ** 2);
  const squeezed = pump.speed * machine.stroke * suction.density * fill;
  const work = squeeze(cold.pressure, cold.enthalpy[0], hot.pressure) / efficiency;
  const drop = hot.pressure - cold.pressure;
  const from = drop > 0 ? hot : cold;
  const inlet = propaneAt(from.pressure, from.enthalpy[last]);
  const through = Math.sign(drop) * pump.valve * machine.valve * Math.sqrt(inlet.density * Math.abs(drop));
  return { hot, cold, suction, squeezed, work, through, inlet: from.enthalpy[last] };
}

/** Where the air or water goes over the coil: its temperature after each cell, and the heat each cell's metal gets. */
function past(side: CoilSide, wall: readonly number[]) {
  const { cells, conductance } = machine;
  const water = side.medium === 'water';
  const flow = water ? side.flow : side.flow / cells;
  const reach = flow > 0 ? flow * (1 - Math.exp(-conductance[side.medium] / cells / flow)) : 0;
  const heat = Array.from({ length: cells }, () => 0);
  let temperature = side.temperature,
    total = 0;
  for (let k = cells - 1; k >= 0; k--) {
    heat[k] = reach * (temperature - wall[k]);
    total += heat[k];
    if (water && flow > 0) {
      temperature -= heat[k] / flow;
    }
  }
  return { heat, total, leaving: side.flow > 0 ? side.temperature - total / side.flow : side.temperature };
}

/**
 * Moves one coil on. `gas` and `liquid` flow in at the compressor's and the valve's end (negative: out) with these
 * enthalpies. One pressure holds in the whole coil: the one at which its pipe holds the propane that is in it.
 */
function stepCoil(
  coil: CoilState,
  side: CoilSide,
  gas: number,
  gasEnthalpy: number,
  liquid: number,
  liquidEnthalpy: number,
  dt: number,
) {
  const { cells, conductance, metal } = machine;
  const volume = machine.volume / cells;
  const { heat } = past(side, coil.wall);
  const before = coil.pressure;
  const boiling = boilingAt(before);
  const rows = coil.enthalpy.map((enthalpy, k) => {
    const { temperature, vapour, density } = propaneAt(before, enthalpy, boiling);
    // The last film dries off, so the heat goes over ever worse on the way to dry gas.
    const wet = clamp(vapour / 0.05, 0, 1) * clamp((1 - vapour) / 0.15, 0, 1);
    const touch = (conductance.single + wet * (conductance.changing - conductance.single)) / cells;
    const taken = touch * (coil.wall[k] - temperature);
    coil.wall[k] += (dt * (heat[k] - taken)) / (metal / cells);
    // Thin gas takes the metal's temperature within a step, so its heat counts as mixing with gas that has it.
    const heatCapacity = vapour >= 1 ? boiling.heatCapacity : liquidHeatCapacity;
    const touched = vapour > 0 && vapour < 1 ? 0 : (dt * touch) / heatCapacity;
    return { enthalpy, mass: density * volume, heat: dt * taken, touched };
  });
  coil.mass += dt * (gas + liquid);
  const forward = gas >= 0;
  const backflow = coil.flow.map((flow) => dt * Math.max(0, forward ? -flow : flow));
  /**
   * The coil after the step if its pressure came to this. Marching with the flow, a cell mixes what it holds with what
   * comes in and passes on what no longer fits, so no rush can carry it past what it is mixed from.
   */
  const settle = (pressure: number) => {
    const now = boilingAt(pressure);
    const enthalpy = coil.enthalpy.slice(),
      flow = coil.flow.slice();
    let coming = dt * (forward ? gas : liquid),
      from = forward ? gasEnthalpy : liquidEnthalpy,
      mass = 0;
    flow[forward ? 0 : cells] = forward ? gas : -liquid;
    for (let n = 0; n < cells; n++) {
      const k = forward ? n : cells - 1 - n;
      const next = forward ? k + 1 : k - 1;
      const row = rows[k];
      const ahead = rows[next]?.enthalpy ?? (forward ? liquidEnthalpy : gasEnthalpy);
      const into = Math.max(coming, 0),
        back = backflow[forward ? k + 1 : k];
      enthalpy[k] =
        // A bar times a cubic metre is 100 kJ.
        (row.mass * row.enthalpy +
          into * from +
          back * ahead +
          row.heat +
          row.touched * row.enthalpy +
          100 * volume * (pressure - before)) /
        (row.mass + row.touched + into + back);
      const holds = volume * propaneAt(pressure, enthalpy[k], now).density;
      mass += holds;
      coming += row.mass - holds;
      from = enthalpy[k];
      flow[forward ? k + 1 : k] = ((forward ? 1 : -1) * coming) / dt;
    }
    return { enthalpy, flow, mass };
  };
  let [low, high] = [0.72, 37.5];
  let pressure = before;
  let settled = settle(pressure);
  for (let n = 0; n < 12 && Math.abs(settled.mass - coil.mass) > 1e-9; n++) {
    if (settled.mass < coil.mass) {
      low = pressure;
    } else {
      high = pressure;
    }
    const slope = (settle(1.0001 * pressure).mass - settled.mass) / (0.0001 * pressure);
    const guess = pressure + (coil.mass - settled.mass) / slope;
    pressure = guess > low && guess < high ? guess : (low + high) / 2;
    settled = settle(pressure);
  }
  coil.pressure = pressure;
  coil.enthalpy = settled.enthalpy;
  coil.flow = settled.flow;
}

export function stepHeatPump(pump: HeatPump, inputs: HeatPumpInputs, seconds: number): void {
  const steps = Math.ceil(seconds / 0.02);
  const dt = seconds / steps;
  for (let step = 0; step < steps; step++) {
    const { hot, cold, suction, squeezed, work, through, inlet } = ports(pump, inputs);
    // The motor's drive gives way at once before the pressure gets too high or too low.
    const safe = Math.min(clamp((31 - hot.pressure) / 3, 0, 1), clamp((cold.pressure - 0.9) / 0.4, 0, 1));
    const ramp = clamp(inputs.speed - pump.speed, -20 * dt, 4 * dt);
    pump.speed = Math.min(pump.speed + ramp, machine.maxSpeed * safe);
    // It lets through what the compressor draws, and a little more while the gas arrives too warm.
    const superheat = suction.temperature - boilingAt(cold.pressure).temperature;
    const drawn =
      (squeezed * Math.min(suction.density, boilingAt(cold.pressure).vapourDensity)) / suction.density;
    const balanced = through > 0 ? (pump.valve * drawn) / through : 1;
    const held =
      inputs.speed > 0 ? balanced * (1 + 0.04 * clamp(superheat - machine.superheat, -5, 5)) : pump.valve;
    const wanted = inputs.valve ?? held;
    pump.valve = clamp(pump.valve + clamp(wanted - pump.valve, -0.2 * dt, 0.2 * dt), 0, 1);
    const [hotSide, coldSide] = inputs.heating
      ? [inputs.indoor, inputs.outdoor]
      : [inputs.outdoor, inputs.indoor];
    const pressed = cold.enthalpy[0] + work;
    stepCoil(hot, hotSide, squeezed, pressed, -through, inlet, dt);
    stepCoil(cold, coldSide, -squeezed, cold.enthalpy[0], through, inlet, dt);
  }
}

export type HeatPumpReading = ReturnType<typeof readHeatPump>;
/** All that is shown of the machine at this moment. */
export function readHeatPump(pump: HeatPump, inputs: HeatPumpInputs) {
  const { hot, cold, suction, squeezed, work, through, inlet } = ports(pump, inputs);
  const [hotSide, coldSide] = inputs.heating
    ? [inputs.indoor, inputs.outdoor]
    : [inputs.outdoor, inputs.indoor];
  const [given, taken] = [past(hotSide, hot.wall), past(coldSide, cold.wall)];
  const along = (coil: CoilState, heat: readonly number[]) => {
    const boiling = boilingAt(coil.pressure);
    return {
      pressure: coil.pressure,
      boiling: boiling.temperature,
      cells: coil.enthalpy.map((enthalpy) => ({ enthalpy, ...propaneAt(coil.pressure, enthalpy, boiling) })),
      /** kW from the air or water into each cell, negative the other way. */
      heat,
      /** °C of its metal. */
      wall: [...coil.wall],
    };
  };
  const [condenser, evaporator] = [along(hot, given.heat), along(cold, taken.heat)];
  const heatOut = -given.total;
  const heatIn = taken.total;
  const power = squeezed * work;
  const electric = power + (pump.speed > 0 ? machine.extras : 0);
  const leaving = (side: CoilSide, coil: CoilState) => past(side, coil.wall).leaving;
  return {
    condenser,
    evaporator,
    /** Heat given to the warm side and taken from the cold one, and what the compressor adds. */
    heatOut,
    heatIn,
    power,
    electric,
    efficiency: power > 0 ? Math.max(0, inputs.heating ? heatOut : heatIn) / electric : 0,
    superheat: suction.temperature - evaporator.boiling,
    /** Below 0 there is still hot gas at the condenser's end. */
    subcooling: condenser.boiling - condenser.cells[machine.cells - 1].temperature,
    /** The share of liquid in what the compressor draws, which it cannot squeeze. */
    liquidDrawn: clamp(1 - suction.vapour, 0, 1),
    compressorFlow: squeezed,
    valveFlow: through,
    /** Corners of the loop in the pressure-enthalpy diagram. */
    suction: cold.enthalpy[0],
    discharge: { enthalpy: cold.enthalpy[0] + work, ...propaneAt(hot.pressure, cold.enthalpy[0] + work) },
    beforeValve: inlet,
    /** Behind the valve: the part that flashed to gas made the rest cold. */
    flash: propaneAt(cold.pressure, inlet),
    leaving: {
      outdoor: leaving(inputs.outdoor, pump.outdoor),
      indoor: leaving(inputs.indoor, pump.indoor),
    },
  };
}

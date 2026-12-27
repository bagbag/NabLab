import { boilingAt, otherCompressors, propaneAt, squeeze, steepness, type CompressorKind } from './heat-pump';

/**
 * Gas injection for the heat pump's very cold days. Behind the warm coil a part of the liquid branches off through a
 * valve of its own to a middle pressure. In a double pipe it boils there and cools the liquid that goes on to the main
 * valve, and a small port lets its gas into the compressor after the room there has closed. So the warm coil gets more
 * gas than the compressor draws, the cold coil gets colder liquid, and the squeezed gas stays cooler. The middle
 * pressure and how much goes in are not set: they follow from the valve, the double pipe and the port.
 * Units as in heat-pump.ts.
 */
export type InjectionState = {
  /** Of the gas between the double pipe and the port. */
  pressure: number;
  mass: number;
  enthalpy: number;
  valve: number;
  /** °C of the double pipe's metal, from the warm coil's end to the main valve's. */
  metal: number[];
  /** The enthalpy of the main liquid that leaves the double pipe. */
  cooled: number;
};

export const gasInjection = {
  /** Of the double pipe: pieces, the heat its metal holds (kJ/K), and what goes over in kW/K: from the main liquid, to what boils, and to gas. Chosen so that the liquid comes within about 5 K of what boils, as makers lay them out. */
  cells: 8,
  metal: 0.15,
  conductance: { liquid: 0.12, boiling: 0.3, gas: 0.03 },
  /** m³ of its gas side with the pipe to the port. */
  volume: 1e-4,
  /**
   * As the main valve's, and no larger than the coldest day needs: wide open, a larger one would take so much liquid
   * after a restart that gas came along with it, and it would never find back.
   */
  valve: 1e-4,
  /** K above its boiling point that the valve holds the gas at, as real controllers do. */
  superheat: 5,
  /** m² of the hole, with what the jet narrows. A flap in it lets nothing back. Chosen. */
  port: 1.2e-5,
} as const;
/** The room once it is shut, as a share of what it was, by the shaft's turn; and the turns between which the port is open to it. */
const rooms = {
  rolling: {
    left: (turn: number) => 1 - turn + Math.sin(2 * Math.PI * turn) / (2 * Math.PI),
    port: [0.45, 0.75],
  },
  // Its rooms go inwards for about two turns before they open.
  scroll: {
    left: (turn: number) => 1 - (turn / 2) * (1 - 1 / otherCompressors.scroll.shrinks),
    port: [1, 1.6],
  },
} as const;
export const takesInjection = (kind: CompressorKind): kind is keyof typeof rooms => kind in rooms;

/** The turns between which gas streams in while the middle pressure is so many times the low one: from the port's opening until the shrinking room has come to it. */
export function portFlows(kind: keyof typeof rooms, ratio: number): readonly [number, number] {
  const {
      left,
      port: [opens, shuts],
    } = rooms[kind],
    // Pressure rises with about this power as gas is squeezed.
    smallest = Math.max(1, ratio) ** (-1 / 1.15);
  let until = opens + 0.05;
  while (until < shuts && left(until) > smallest) {
    until += 0.01;
  }
  return [opens, Math.min(shuts, until)];
}

/** What the compressor draws, a kg of it at this density, enthalpy and pressure, and the kind and speed it is squeezed with. */
type Drawn = Readonly<{
  kind: CompressorKind;
  speed: number;
  /** kg/s. */
  flow: number;
  pressure: number;
  enthalpy: number;
  density: number;
}>;

/**
 * One room from its closing until nothing more comes in, stepped through the turn. Gas streams in as long as the
 * middle pressure is the higher one, and pushes together what is there as the metal does. Gives the kg that came in for
 * each kg drawn, and what the room holds then.
 */
function fillRoom(drawn: Drawn, power: number, { pressure: middle, enthalpy, mass }: InjectionState) {
  const { kind, speed, pressure: from, density } = drawn;
  let pressure = from,
    came = 0,
    work = 0,
    room = 1 / density;
  if (!takesInjection(kind) || speed < 1) {
    return { came, pressure, enthalpy: drawn.enthalpy, left: 1 };
  }
  const { left, port } = rooms[kind],
    steps = 80,
    turns = port[1] / steps,
    whole = drawn.flow / (speed * density),
    thickness = mass / gasInjection.volume;
  for (let n = 1; n <= steps; n++) {
    const next = left(n * turns) / density,
      before = pressure;
    pressure *= (room / next) ** power;
    // A bar is 100 kJ/m³.
    work += 50 * (before + pressure) * (room - next);
    room = next;
    if (pressure >= middle) {
      // It only rises from here on.
      break;
    }
    if (n * turns < port[0]) {
      continue;
    }
    // From a little more than half the pressure on it goes at the speed of sound, and no faster.
    const falls = Math.min(middle - pressure, 0.43 * middle),
      streams = ((gasInjection.port * Math.sqrt(2e5 * falls * thickness)) / (speed * whole)) * turns,
      // Thinner behind the port; and no more than evens the pressures out.
      takes = middle / (pressure * thickness),
      more = Math.min(streams, (room * (middle / pressure - 1)) / (power * takes));
    pressure *= 1 + (power * more * takes) / room;
    came += more;
  }
  return {
    came,
    pressure,
    /** Of the room, as a share of what it was. */
    left: room * density,
    enthalpy:
      (drawn.enthalpy - (100 * from) / density + work + came * enthalpy + 100 * pressure * room) / (1 + came),
  };
}

/** The branch at this moment: what comes in by its valve, what it takes from the main liquid, and what goes into the compressor. */
export function injectionFlows(
  state: InjectionState,
  drawn: Drawn,
  hot: number,
  liquid: number,
  through: number,
) {
  const { cells, conductance } = gasInjection,
    middle = boilingAt(state.pressure),
    source = propaneAt(hot, liquid),
    branch =
      through > 0
        ? state.valve * gasInjection.valve * Math.sqrt(source.density * Math.max(0, hot - state.pressure))
        : 0,
    heat = state.metal.map(() => 0);
  /** What a stream gets from a piece of metal: no more than brings it to the metal's temperature. */
  const passes = (flow: number, conducts: number, heatCapacity: number, warmer: number) =>
    flow * heatCapacity * (1 - Math.exp(-conducts / cells / (flow * heatCapacity))) * warmer;
  let cooled = liquid;
  if (through > 0) {
    for (let k = 0; k < cells; k++) {
      const given = passes(
        through,
        conductance.liquid,
        2.7,
        propaneAt(hot, cooled).temperature - state.metal[k],
      );
      cooled -= given / through;
      heat[k] += given;
    }
  }
  let boiled = liquid;
  if (branch > 0) {
    for (let k = cells - 1; k >= 0; k--) {
      const { temperature, vapour } = propaneAt(state.pressure, boiled, middle),
        warmer = state.metal[k] - temperature,
        wet = Math.min(1, Math.max(0, (1 - vapour) / 0.15)),
        conducts = conductance.gas + wet * (conductance.boiling - conductance.gas),
        dry = middle.vapour + middle.heatCapacity * warmer - boiled,
        taken =
          vapour < 1
            ? Math.min((conducts / cells) * warmer, branch * Math.max(0, dry))
            : passes(branch, conducts, middle.heatCapacity, warmer);
      boiled += taken / branch;
      heat[k] -= taken;
    }
  }
  const power = steepness(
      drawn.pressure,
      drawn.enthalpy,
      drawn.density,
      hot,
      squeeze(drawn.pressure, drawn.enthalpy, hot),
    ),
    room = fillRoom(drawn, power, state),
    injected = room.came * drawn.flow;
  return {
    branch,
    /** kJ/kg of the branch behind its valve and behind the double pipe, and K above its boiling point there. */
    boiled,
    superheat: propaneAt(state.pressure, boiled, middle).temperature - middle.temperature,
    cooled,
    heat,
    injected,
    /** How many times the work it is to press all of it out. */
    harder: harder(room, drawn, power, state.enthalpy, hot),
  };
}
export type InjectionFlows = ReturnType<typeof injectionFlows>;

/** How many times the work a perfect compressor does when gas comes in on the way: what it loses is taken to grow alike. */
function harder(
  { came, pressure, enthalpy, left }: ReturnType<typeof fillRoom>,
  { kind, ...drawn }: Drawn,
  power: number,
  injected: number,
  to: number,
) {
  if (came === 0 || !takesInjection(kind)) {
    return 1;
  }
  /** For each kg, from a pressure on. The scroll's room shrinks by `shrinks` and then opens, at whatever pressure it has. */
  const rest = (from: number, holds: number, density: number, shrinks: number) => {
    if (kind === 'rolling') {
      return squeeze(from, holds, to);
    }
    const reached = from * shrinks ** power;
    return squeeze(from, holds, reached) + (100 * (to - reached)) / (density * shrinks);
  };
  const { shrinks } = otherCompressors.scroll;
  return (
    ((1 + came) *
      (enthalpy + rest(pressure, enthalpy, propaneAt(pressure, enthalpy).density, shrinks * left)) -
      drawn.enthalpy -
      came * injected) /
    rest(drawn.pressure, drawn.enthalpy, drawn.density, shrinks)
  );
}

/** A branch that has not run yet: gas as in the cold coil, and metal as warm as the liquid. */
export function restingInjection(pressure: number, warm: number, liquid: number): InjectionState {
  const enthalpy = boilingAt(pressure).vapour,
    { temperature } = propaneAt(warm, liquid);
  return {
    pressure,
    mass: gasInjection.volume * propaneAt(pressure, enthalpy).density,
    enthalpy,
    valve: 0,
    metal: Array.from({ length: gasInjection.cells }, () => temperature),
    cooled: liquid,
  };
}

/** Moves the branch on. Its valve is shut while `on` is not: what has boiled goes into the compressor, and the liquid passes by. */
export function stepInjection(state: InjectionState, flows: InjectionFlows, on: boolean, dt: number) {
  const { branch, boiled, superheat, cooled, heat, injected } = flows,
    { cells, metal, volume } = gasInjection,
    wanted = on
      ? // It opens the further the warmer the gas is.
        Math.max(
          0.02,
          state.valve * (1 + 0.1 * dt * Math.max(-5, Math.min(5, superheat - gasInjection.superheat))),
        )
      : 0;
  // kJ without the work of its pressure: a bar times a cubic metre is 100 kJ.
  const inside =
    state.mass * state.enthalpy -
    100 * state.pressure * volume +
    dt * (branch * boiled - injected * state.enthalpy);
  state.mass += dt * (branch - injected);
  let [low, high] = [0.72, 37.5];
  for (let n = 0; n < 30; n++) {
    const pressure = (low + high) / 2;
    if (propaneAt(pressure, (inside + 100 * pressure * volume) / state.mass).density * volume > state.mass) {
      high = pressure;
    } else {
      low = pressure;
    }
  }
  state.pressure = (low + high) / 2;
  state.enthalpy = (inside + 100 * state.pressure * volume) / state.mass;
  state.metal = state.metal.map((temperature, k) => temperature + (dt * heat[k]) / (metal / cells));
  state.valve = Math.min(1, Math.max(state.valve - 0.2 * dt, wanted));
  state.cooled = cooled;
}

/** kg of propane in the branch. */
export const injectionHolds = (state: InjectionState | undefined) => state?.mass ?? 0;

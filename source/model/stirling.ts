/**
 * A beta Stirling engine on a bench: displacer and piston in one cylinder, air at the pressure of the room.
 *
 * The gas is a row of cells from the hot space past the displacer to the cold space, all at one pressure, each with its own
 * mass and temperature. That is the adiabatic nodal model of I. Urieli and D. M. Berchowitz, "Stirling Cycle Engine
 * Analysis" (1984), with walls that exchange heat at a finite rate, a leak at the piston, and a crank that turns freely.
 * What the walls give, what the crank takes and what stays in the gas add up in every step.
 */

/** Metres and kilograms, set unless they follow from each other. */
export const stirling = {
  bore: 0.06,
  /** The displacer: how long, how far its crank throws, and the gap round it that the air goes through. */
  displacer: 0.13,
  displacerThrow: 0.025,
  displacerRod: 0.08,
  gap: 0.004,
  /** The piston's connecting rod, from its pin to its face, and the longest throw of its crank. */
  rod: 0.15,
  pinToFace: 0.03,
  longestThrow: 0.02,
  /** What stays between displacer, cap and piston when they are nearest. */
  clearance: 0.0012,
  /** Shares of the gap that are heater and cooler; between them lies the wire mesh. */
  ends: 0.25,
  /** Share of the gap that air fills, between slots or wires. */
  open: 0.7,
  slot: 0.002,
  wire: 0.0002,
  /** Between the displacer and the mesh it slides past. */
  slit: 0.0003,
  /** kg m²: a steel wheel 22 cm across, heavy at the rim. */
  inertia: 0.04,
} as const;
/** Cells of the mesh, and of the whole row: hot space, heater, mesh, cooler, cold space. */
export const meshCells = 8,
  gasCells = meshCells + 4;

export const room = { kelvin: 293.15, pascal: 101325 } as const;
/** The piston, ground to fit without rings: its slit, length, kilograms and dry friction (set). */
const piston = { slit: 2e-5, length: 0.06, mass: 0.3, friction: 0.15 };
const gasConstant = 287,
  gamma = 1.4,
  cp = (gasConstant * gamma) / (gamma - 1),
  /** Metres a second at which the piston's crank is set to another throw. */
  resets = 0.05,
  /**
   * Radians a second below which the leak is as hurried as the walls. Otherwise the air that a flame heats in a sealed
   * engine builds up a pressure that throws a resting wheel round, which it does not when the walls warm at their true pace.
   */
  creeps = 2.5;
/** Seconds of a step. */
export const stirlingStep = 1 / 20000;

/** The heat capacities of cap, fins and mesh are divided by this, so that one need not wait for minutes. Set. */
export const hurry = 60;
const capacity = { hot: 60 / hurry, cold: 300 / hurry, mesh: 57 / hurry / meshCells },
  /** W/K along cylinder and displacer. */
  along = 0.08,
  /** Under the cap. The flame gives so many watts to a cold cap and none to one as hot as itself. */
  flame = { watts: 450, kelvin: 1900 },
  ice = { conductance: 8, kelvin: 255.15 },
  /** W/K to the room, and what a hot cap radiates: its square metres times how black it is. */
  capAir = 0.1,
  capGlow = 0.01 * 0.3 * 5.67e-8,
  fins = 2.5,
  /** N m that the bearings rub at any speed, and more with the speed. Set. */
  rub = 0.005,
  drag = 4e-4,
  /** Pa s/m³ that the mesh, or the bare gap, holds against the air. */
  hold = { mesh: 3e5, bare: 2e4 };

const area = (Math.PI * stirling.bore ** 2) / 4,
  conducts = (kelvin: number) => 0.0257 * (kelvin / 293) ** 0.8,
  /**
   * kg a second and pascal past the piston: laminar air in the slit of a piston that lies on the cylinder, 2.5 times what
   * a centred one lets through.
   */
  leak =
    (2.5 * Math.PI * stirling.bore * piston.slit ** 3 * room.pascal) /
    (12 * 1.8e-5 * gasConstant * room.kelvin * piston.length),
  /**
   * W/K that the displacer carries from hot to cold as it moves, per W/(m K) of the air in its slit: W. R. Martini,
   * "Stirling Engine Design Manual" (NASA CR-168088, 1983), equation 5-52, with π/8 for a crank.
   */
  shuttle =
    ((Math.PI / 8) * (2 * stirling.displacerThrow) ** 2 * stirling.bore) /
    (stirling.slit * stirling.displacer),
  gapVolume = Math.PI * stirling.bore * stirling.gap * stirling.displacer * stirling.open,
  gapShares = [
    stirling.ends,
    ...Array.from({ length: meshCells }, () => (1 - 2 * stirling.ends) / meshCells),
    stirling.ends,
  ],
  slotArea =
    (2 *
      (Math.PI * stirling.bore * (1 - stirling.open)) *
      stirling.gap *
      stirling.displacer *
      stirling.ends) /
    (stirling.slot * (1 - stirling.open)),
  wireArea =
    (4 * (1 - stirling.open) * Math.PI * stirling.bore * stirling.gap * (stirling.displacer / 2)) /
    stirling.wire /
    meshCells,
  bareArea = (Math.PI * stirling.bore * (stirling.displacer / 2)) / meshCells;

/** How far a crank pin's rod end lies from the crank, and how that grows with the angle. The hot end is to the left. */
const reach = (angle: number, swing: number, rod: number) => {
  const high = swing * Math.sin(angle),
    along = Math.sqrt(rod * rod - high * high);
  return {
    at: swing * Math.cos(angle) - along,
    slope: -swing * Math.sin(angle) + (high * swing * Math.cos(angle)) / along,
  };
};
const { displacerThrow, displacerRod, longestThrow, rod, clearance } = stirling,
  /** The displacer's crosshead when the displacer is nearest to the cap. */
  nearest = -displacerThrow - displacerRod,
  ahead = Math.PI / 2;
/**
 * Metres from the inside of the cap to the crankshaft, for which displacer and piston just pass each other at the
 * longest throw.
 */
export const crankAt = (() => {
  let most = 0;
  for (let k = 0; k < 720; k++) {
    const angle = (k * Math.PI) / 360,
      displacer = reach(angle + ahead, displacerThrow, displacerRod).at - nearest + clearance;
    most = Math.max(
      most,
      displacer + stirling.displacer - (reach(angle, longestThrow, rod).at - stirling.pinToFace),
    );
  }
  return most + clearance;
})();
/** Where displacer and piston face are, in metres from the inside of the cap, and how that grows with the angle. */
export function places(angle: number, swing: number) {
  const d = reach(angle + ahead, displacerThrow, displacerRod),
    p = reach(angle, swing, rod);
  return {
    displacer: d.at - nearest + clearance,
    displacerSlope: d.slope,
    piston: crankAt + p.at - stirling.pinToFace,
    pistonSlope: p.slope,
  };
}
const volumesOf = (angle: number, swing: number) => {
  const at = places(angle, swing);
  return [area * at.displacer, area * (at.piston - at.displacer - stirling.displacer)] as const;
};

export type Under = 'nothing' | 'flame' | 'ice';
export type StirlingSettings = Readonly<{
  under: Under;
  /** N m s of an eddy brake at the wheel. */
  brake: number;
  /** Metres of the piston's crank. */
  swing: number;
  /** Whether the wire mesh is in the gap. */
  mesh: boolean;
  /** N m on the wheel by the hand, at its angle and speed. */
  hand?: (angle: number, speed: number) => number;
}>;
/** Joules since the start: heat into the gas and out of the walls, and work. */
type Books = {
  hot: number;
  cold: number;
  outside: number;
  gas: number;
  hand: number;
  brake: number;
  rubbed: number;
};
export type Stirling = {
  /** Of the piston's crank, 0 where it points away from the hot end; the displacer runs a quarter turn ahead. */
  angle: number;
  speed: number;
  /** Metres of the piston's crank by now. */
  swing: number;
  pressure: number;
  /** Kilograms and kelvin of the air in each cell, and kelvin of the mesh. */
  mass: Float64Array;
  gas: Float64Array;
  mesh: Float64Array;
  hot: number;
  cold: number;
  books: Books;
};

/** At rest in the room, the piston at its outer end: from there no pressure turns it. */
export function stirlingAtRest(swing: number = longestThrow): Stirling {
  const [hot, cold] = volumesOf(0, swing),
    volumes = [hot, ...gapShares.map((share) => share * gapVolume), cold];
  return {
    angle: 0,
    speed: 0,
    swing,
    pressure: room.pascal,
    mass: Float64Array.from(volumes, (v) => (room.pascal * v) / (gasConstant * room.kelvin)),
    gas: new Float64Array(gasCells).fill(room.kelvin),
    mesh: new Float64Array(meshCells).fill(room.kelvin),
    hot: room.kelvin,
    cold: room.kelvin,
    books: { hot: 0, cold: 0, outside: 0, gas: 0, hand: 0, brake: 0, rubbed: 0 },
  };
}

/** Joules in air, walls and wheel, those of the walls as if they were `hurry` times lighter. */
export const energyOf = (state: Stirling) =>
  state.mass.reduce((sum, m, i) => sum + (m * state.gas[i] * gasConstant) / (gamma - 1), 0) +
  capacity.hot * state.hot +
  capacity.cold * state.cold +
  capacity.mesh * state.mesh.reduce((sum, t) => sum + t, 0) +
  (stirling.inertia * state.speed ** 2) / 2;

const volume = new Float64Array(gasCells),
  heat = new Float64Array(gasCells);
/**
 * W/K between the air in a cell and what it touches. In the hot and the cold space that is what the model of K. P. Lee
 * (1983) gives for air that a piston presses, which A. A. Kornhauser's measurements confirm (NASA CR-197120, 1994, equation 1.4): a
 * Nusselt number of the root of twice the Peclet number, and 12 when all is slow.
 */
function touches(
  cell: number,
  kelvin: number,
  filled: number,
  mesh: boolean,
  speed: number,
  pressure: number,
) {
  const k = conducts(kelvin);
  if (cell === 0 || cell === gasCells - 1) {
    const wall = 2 * area + (4 * filled) / stirling.bore,
      wide = (4 * filled) / wall,
      peclet = (Math.abs(speed) * wide ** 2 * pressure * cp) / (4 * k * gasConstant * kelvin);
    return (wall * k * Math.max(12, Math.sqrt(2 * peclet))) / wide;
  }
  // Laminar air between plates has a Nusselt number of 7.5, across a wire in a mesh about 2 (set).
  return cell === 1 || cell === gasCells - 2
    ? (slotArea * 7.5 * k) / (2 * stirling.slot)
    : mesh
      ? (wireArea * 2 * k) / stirling.wire
      : (bareArea * 7.5 * k) / (2 * stirling.gap);
}

/** Runs the engine for so many real seconds; `each` sees it after every step. */
export function runStirling(
  state: Stirling,
  settings: StirlingSettings,
  seconds: number,
  each?: (state: Stirling, volume: number, work: number) => void,
) {
  const steps = Math.max(1, Math.round(seconds / stirlingStep)),
    dt = seconds / steps,
    { mass, gas, mesh, books } = state,
    { brake, under } = settings,
    { inertia } = stirling;
  let before = volumesOf(state.angle, state.swing);
  for (let k = 1; k <= gapShares.length; k++) {
    volume[k] = gapShares[k - 1] * gapVolume;
  }
  for (let n = 0; n < steps; n++) {
    // The crank, pushed by the pressure of a moment ago.
    const at = places(state.angle, state.swing),
      sweep = area * at.displacerSlope,
      push = (state.pressure - room.pascal) * area * at.pistonSlope,
      held = settings.hand?.(state.angle, state.speed) ?? 0,
      pumping = (settings.mesh ? hold.mesh : hold.bare) * sweep * sweep,
      resists = brake + drag + pumping,
      old = state.speed;
    let speed = (old + (dt * (push + held)) / inertia) / (1 + (dt * resists) / inertia);
    // The piston rubs with its weight and with what its slanting rod presses it aside.
    const aside = (Math.abs(push * Math.sin(state.angle)) * state.swing) / stirling.rod,
      slows =
        (dt * (rub + piston.friction * (piston.mass * 9.81 * Math.abs(at.pistonSlope) + aside))) / inertia;
    speed = Math.abs(speed) < slows ? 0 : speed - Math.sign(speed) * slows;
    const turn = ((old + speed) / 2) * dt;
    state.speed = speed;
    state.angle += turn;
    const braked = brake * speed * turn,
      pumped = pumping * speed * turn,
      gained = (inertia * (speed * speed - old * old)) / 2;
    books.hand += held * turn;
    books.brake += braked;

    // The air: heat from the walls, then the pressure that all of it comes to, then what flows from cell to cell.
    state.swing += Math.max(-resets * dt, Math.min(resets * dt, settings.swing - state.swing));
    const next = volumesOf(state.angle, state.swing),
      grown = next[0] + next[1] - before[0] - before[1];
    let given = pumped,
      whole = gapVolume + next[0] + next[1];
    volume[0] = before[0];
    volume[gasCells - 1] = before[1];
    for (let i = 0; i < gasCells; i++) {
      const wall = i < 2 ? state.hot : i > gasCells - 3 ? state.cold : mesh[i - 2],
        holds = mass[i] * cp,
        share = -Math.expm1(
          (-dt * touches(i, gas[i], volume[i], settings.mesh, speed, state.pressure)) / holds,
        );
      heat[i] = holds * share * (wall - gas[i]);
      given += heat[i];
    }
    const lost = leak * (Math.abs(speed) < creeps ? hurry : 1) * (state.pressure - room.pascal) * dt,
      carried = lost * cp * (lost > 0 ? gas[gasCells - 1] : room.kelvin),
      less = gamma - 1,
      p = state.pressure,
      now = (p * (whole - grown) + less * (given - carried - (p * grown) / 2)) / (whole + (less * grown) / 2),
      mean = (p + now) / 2,
      work = mean * grown;
    // What the mesh holds against the air warms it there.
    let flow = 0;
    for (let i = 0; i < gasCells; i++) {
      const was = volume[i],
        is = i === 0 ? next[0] : i === gasCells - 1 ? next[1] : was,
        into = heat[i] + (i > 1 && i < gasCells - 2 ? pumped / meshCells : 0);
      // What a cell gets and does not keep or push with goes on to the next.
      const on = i === gasCells - 1 ? 0 : flow + into - mean * (is - was) - (now * is - p * was) / less;
      const moved = on === 0 ? 0 : on / (cp * (on > 0 ? gas[i] : gas[i + 1]));
      mass[i] -= moved;
      if (i < gasCells - 1) {
        mass[i + 1] += moved;
      }
      flow = on;
      volume[i] = is;
    }
    mass[gasCells - 1] -= lost;
    for (let i = 0; i < gasCells; i++) {
      gas[i] = (now * volume[i]) / (mass[i] * gasConstant);
    }
    state.pressure = now;
    before = next;

    // The walls.
    const { hot, cold } = state,
      toHot = heat[0] + heat[1],
      toCold = heat[gasCells - 1] + heat[gasCells - 2],
      through = (along + shuttle * conducts((hot + cold) / 2)) * (hot - cold) * dt,
      from =
        dt *
        ((under === 'flame'
          ? (flame.watts * (flame.kelvin - hot)) / (flame.kelvin - room.kelvin)
          : under === 'ice'
            ? ice.conductance * (ice.kelvin - hot)
            : 0) -
          capAir * (hot - room.kelvin) -
          capGlow * (hot ** 4 - room.kelvin ** 4)),
      away = dt * fins * (room.kelvin - cold);
    state.hot += (from - toHot - through) / capacity.hot;
    state.cold += (away - toCold + through) / capacity.cold;
    for (let i = 0; i < meshCells; i++) {
      mesh[i] -= heat[i + 2] / capacity.mesh;
    }
    books.hot += toHot;
    books.cold += toCold;
    books.gas += work;
    // Heat from outside less the air that leaks out and the work on the room's air.
    books.outside += from + away - carried - room.pascal * grown;
    books.rubbed += push * turn + held * turn - braked - pumped - gained;
    each?.(state, whole, work);
  }
}

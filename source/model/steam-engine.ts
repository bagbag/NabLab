import { pistonAt } from './engine-crank';
import { createEngineGas, type GasRoom } from './engine-gas';

/**
 * A steam engine's cylinder cut open: a slide valve and a piston with steam on both sides, gas on a grid (engine-gas.ts), and
 * the metal round them. The size here is that of Dixwell's tests (8 by 24 inches, 60 turns a minute; Peabody,
 * Thermodynamics of the Steam-Engine, table XXV), so that its measured numbers check it.
 */
export const steamMachine = {
  bore: 0.2032,
  stroke: 0.6096,
  /** Wet steam that expands keeps p v^1.135 (Zeuner and Rankine; Encyclopaedia Britannica 1911, Steam Engine). */
  gamma: 1.135,
  /** bar: of the air outside, and what the exhaust pipe holds against the steam. */
  back: 1.08,
  /** Part of the piston that its rod, 38 mm thick, covers on the right. */
  rodTakes: (0.038 / 0.2032) ** 2,
  /** The connecting rod, four cranks long. */
  rod: 1.2192,
  /** °C of the water that goes into the boiler. */
  feed: 15,
} as const;

/** Of saturated steam, p in bar: °C by Clausius and Clapeyron through steam table points, kg/m³ by Rankine's p v^(16/15), J/kg. */
export const boilingAt = (p: number) => {
  const rise = Math.log(p / 1.01325);
  return 1 / (1 / 373.15 - rise / 4977.3 - 2.402e-6 * rise * rise) - 273.15;
};
export const steamDensity = (p: number) => p ** 0.9375 / 1.694;
export const steamHeat = (p: number) => 2.676e6 + 4.55e4 * Math.log(p / 1.013);
/** Heat a kilogram of water holds above 0 °C. */
export const waterHeat = (celsius: number) => 4200 * celsius;

/** A cylinder with its valve: m, the part of the piston that its rod covers, and m of the connecting rod. */
export type SteamSize = Readonly<{ bore: number; stroke: number; rodTakes: number; rod: number }>;
export type SteamSetup = Readonly<{
  /** Half the cells across a port; the stroke is 24 times as many. */
  fineness: number;
  /** m/s: the steam is made so much heavier that its sound is as slow as this. Pressure, heat and work stay as they are. */
  sound: number;
  /** Whether steam turns to water on the cylinder's metal and back. */
  walls: boolean;
  /** Whether some slips under the valve. */
  slips: boolean;
  angle: number;
}>;
/** Iron: heat conducted, W/(m K), and held, J/(m³ K). */
export const iron = { conducts: 50, holds: 3.9e6 },
  /** m: the metal behind each patch, in layers that get thicker with depth. */
  layers = Array.from({ length: 8 }, (_, k) => 0.00025 * 1.5 ** k),
  /**
   * W/(m² K) that steam gives to colder metal as it turns to water, and takes back as the water boils off: 0.74 BTU a second,
   * square foot and °F (H. L. Callendar and J. T. Nicolson, On the Law of Condensation of Steam, Min. Proc. ICE 131, 1897).
   */
  wets = 15000,
  /** Set: W/(m² K) through the lagging into air of 20 °C. */
  lagging = 3,
  /** Of steam: W/(m K) that it conducts, and Pa s of its toughness. */
  steamFlow = { conducts: 0.027, tough: 1.3e-5 },
  /** Steps of the gas between two of the metal: an even number, for the chip's two buffers. */
  soaks = 6,
  /** J/kg: what the books add to the gas's own p/((γ - 1) ρ), so that a kilogram of steam counts about its true heat. */
  hidden = 5e5,
  /**
   * kg/s for each bar: what slips past a slide valve at work from the chest into the exhaust, for a rim as long as its lap is
   * wide. 0.02 pounds an hour for each pound per square inch, measured by the same two (Peabody, p. 235). At rest it is tight.
   */
  slips = 3.66e-5;

/**
 * The gear that moves the valve, in the port's half widths, x to the right and y up from the cylinder's lowest row. The
 * crosshead wags the foot of the combination lever, which gives the valve its lap and lead. An eccentric a quarter turn off
 * the crank rocks the link; the lever lifts or drops the radius rod in it, and so sets how much of that the valve gets, and
 * which way round (E. Walschaerts, 1844). The rods' small swing up and down is left out.
 */
export const valveGear = {
  /** Height of the bore's middle and of the shaft, which lies the connecting rod's length beyond the crosshead's middle. */
  axis: 4,
  /** The pin in the crosshead with the piston half way. */
  crosshead: 56,
  /** Heights on the combination lever: the valve's rod, the radius rod and the foot. */
  valve: 13.6,
  radius: 11.7,
  foot: -3.5,
  /** Where the link hangs, how far below that the eccentric's rod takes it, and how far up or down the lever can move the block. */
  link: 76,
  tail: 8,
  reach: 6,
  /** The eccentric's throw. */
  throws: 3.55,
} as const;
/** Sideways: how far each part is from its middle, and the slope of the link, for a connecting rod this long. */
export function gearAt(angle: number, lever: number, connecting: number) {
  const { axis, valve, radius, foot, link, tail, reach, throws } = valveGear,
    shaft = valveGear.crosshead + connecting,
    crosshead = pistonAt({ radius: 12, rod: connecting }, angle) - 12,
    /** The eccentric is a quarter turn off the crank as the link sees it. */
    level = Math.atan2(axis - radius + tail, shaft - link),
    pin = { x: shaft - throws * Math.sin(angle - level), y: axis - throws * Math.cos(angle - level) },
    dx = pin.x - link,
    dy = pin.y - radius,
    far = Math.hypot(dx, dy),
    /** As long as leaves the link upright at both ends of the stroke. */
    rod = Math.hypot(shaft - link, axis - radius + tail, throws),
    /** The tail lies on a circle round the link's hanger and on one round the eccentric. */
    along = (tail ** 2 + far ** 2 - rod ** 2) / (2 * far),
    aside = Math.sqrt(tail ** 2 - along ** 2),
    /** From the hanger to the tail, as a direction. */
    tx = (along * dx + aside * dy) / (far * tail),
    ty = (along * dy - aside * dx) / (far * tail),
    block = -lever * reach * tx,
    up = (valve - radius) / (radius - foot);
  return { eccentric: pin, tail: { x: tx, y: ty }, block, valve: block + (block - crosshead) * up };
}

/** W/(m² K) between a wall and steam of this density that runs along it at u m/s in a channel as wide as `across` m: Dittus and Boelter, 1930. */
export const convects = (density: number, u: number, across: number) =>
  0.023 * ((density * u * across) / steamFlow.tough) ** 0.8 * (steamFlow.conducts / across);
/** J/kg that steam at p bar gives metal of this temperature as it turns to water on it, and takes as that boils off. */
export const wetting = (p: number, celsius: number) =>
  steamHeat(p) - (p * 1e5) / steamDensity(p) - waterHeat(celsius);

/**
 * One cylinder cut open, its slide valve in the chest above it and the metal round it. It is told where the crank is and
 * what presses on it from the boiler and from the exhaust pipe, and answers with the force on its piston. `atStart` is where the valve's lever is before the first step.
 */
export function createSteamCylinder(
  setup: SteamSetup,
  { bore, stroke, rodTakes, rod: connecting }: SteamSize = steamMachine,
  atStart = 1,
) {
  const { fineness: q, sound } = setup,
    { gamma, back } = steamMachine,
    rows = 8 * q,
    cell = stroke / (24 * q),
    area = (Math.PI * bore ** 2) / 4,
    /** The cut is a slab: as deep as gives the piston its true area. */
    depth = area / (rows * cell),
    volume = cell * cell * depth,
    /** J in a bar times a cell. */
    joule = 1e5 * volume,
    fresh = Math.sqrt((gamma * 4.5e5) / steamDensity(4.5)),
    /** The gas counts in bar and cells a second: a kilogram a cubic metre is this much there. */
    heavy = (1e-5 * (fresh * cell) ** 2) / sound ** 2,
    // In cells, all measured by the port. The valve has a cell of room at the ends of its way.
    columns = 45 * q,
    middle = 22.5 * q,
    left = 8 * q,
    gap = q,
    thick = 3 * q,
    right = left + 2 * gap + thick + 24 * q,
    /** The valve slides on this height; its ports lie between these distances from the middle. */
    seat = rows + q,
    port = [14.5 * q, 16.5 * q] as const,
    lap = (4 / 3) * q,
    lead = q / 6,
    /** By so much the valve's hollow is longer than the ports are apart: else the steam left behind is squeezed too far. */
    hollow = q / 3,
    /** From end to end of the valve's rim, by the width of its lap: along both its ends and both its sides. */
    rim = (4 * (port[1] + lap) + (2 * depth) / cell) / lap;
  const rod = { radius: stroke / 2, rod: connecting };
  const valveAt = (angle: number, lever: number) =>
    q * gearAt(angle, lever, (24 * connecting) / stroke).valve;
  const placed = (angle: number, lever: number) => {
    const piston = left + gap + pistonAt(rod, angle) / cell,
      valve = middle + valveAt(angle, lever);
    return [
      { left, right: piston },
      { left: piston + thick, right },
      { left: 0, right: valve - port[1] - lap },
      { left: valve - port[0] - hollow, right: valve + port[0] + hollow },
      { left: valve + port[1] + lap, right: columns },
    ];
  };
  const start = placed(setup.angle, atStart),
    rooms: GasRoom[] = start.map((ends, k) => ({
      ...ends,
      from: k < 2 ? 0 : seat,
      to: k < 2 ? rows : seat + 2 * q,
      roofed: k < 2 || k === 3,
      share: k === 1 ? 1 - rodTakes : 1,
    })),
    across = (x: number) => Math.abs(x + 0.5 - middle),
    isExhaust = (x: number, y: number) => y >= rows && y < seat && across(x) < 2 * q,
    // Over the valve, below its middle, and from its ports into the cylinder's ends.
    passage = (x: number, y: number) =>
      y >= seat + 2 * q ||
      isExhaust(x, y) ||
      (y >= rows - 2 * q && y < seat && across(x) > port[0] && across(x) < port[1]),
    height = seat + 2 * q + Math.ceil(1.5 * q),
    cells = (which: (x: number, y: number) => boolean) =>
      Array.from({ length: columns * height }, (_, c) => c).filter((c) =>
        which(c % columns, Math.floor(c / columns)),
      ),
    inlet = cells((_, y) => y >= seat + 2 * q),
    outlet = cells(isExhaust),
    supply = { cells: inlet, area: 0, density: 1, pressure: 1 },
    exhaust = {
      cells: outlet,
      area: (4 * q) / outlet.length,
      density: steamDensity(back) * heavy,
      pressure: back as number,
    },
    /** A cock at each end of the bore, which lets water and some steam out into the air. */
    drains = { cells: [left, right - 1], area: 0, density: steamDensity(1.013) * heavy, pressure: 1.013 },
    gas = createEngineGas({
      columns,
      rows: height,
      gamma,
      passage,
      rooms,
      mouths: [supply, exhaust, drains],
      density: steamDensity(back) * heavy,
      pressure: back,
    });
  /**
   * The metal round the cylinder: the bore by columns, a cover and the piston's face on each side, and the two ports. The
   * layers behind each patch, °C, and the water on it, kg/m².
   */
  const patches = columns + 6,
    metal = new Float32Array(patches * layers.length).fill(boilingAt(back) + 15),
    film = new Float32Array(patches),
    /** The parts of its mass and of its heat that each cell loses to the metal now; below 0 where it gains. */
    takes = new Float32Array(2 * columns * height),
    /** The part of the bore that a slab's two edges are not. */
    boreShare = (Math.PI * bore) / (2 * depth);
  const portCells = [0, 1].map((k) =>
      cells((x, y) => y < seat && across(x) > port[0] && x < middle === (k === 0) && passage(x, y)),
    ),
    /** m² of a port's walls: its floor, its two sides less the way into the cylinder, and what a round one has more. */
    portWalls = 6 * q * cell * depth + 2 * portCells[0].length * cell * cell;
  /** kg and J since the start: through the throttle, slipped past the valve, out, work of the steam, into the metal, out of the cocks. */
  const sums = {
    steam: 0,
    slipped: 0,
    heatSlipped: 0,
    out: 0,
    heatIn: 0,
    heatOut: 0,
    work: 0,
    valve: 0,
    metal: 0,
    drained: 0,
    heatDrained: 0,
    /** kg of water blown out of the cylinder. */
    water: 0,
  };

  /** The cells and the m² of a patch now; none where the piston covers the bore. */
  function patchAt(patch: number): { list: readonly number[]; metres: number } {
    if (patch >= columns + 4) {
      return { list: portCells[patch - columns - 4], metres: portWalls };
    }
    if (patch < columns) {
      return gas.region[patch] < 2
        ? { list: [], metres: 0 }
        : {
            list: [patch, (rows - 1) * columns + patch],
            metres: 2 * boreShare * gas.width[patch] * cell * depth,
          };
    }
    const { first, last } = gas.ends[patch < columns + 2 ? 0 : 1],
      x = (patch - columns) % 2 ? last : first;
    return { list: Array.from({ length: rows }, (_, y) => y * columns + x), metres: area };
  }
  /** Steam turns to water on metal below its boiling point, and the water back to steam on metal above it. */
  function soak(seconds: number) {
    gas.pace();
    takes.fill(0);
    for (let patch = 0; patch < patches; patch++) {
      const { list, metres } = patchAt(patch),
        top = patch * layers.length;
      let heat = 0;
      if (list.length) {
        let p = 0,
          density = 0,
          speed = 0,
          mass = 0,
          warmth = 0;
        for (const c of list) {
          p += gas.state[4 * c + 3] / list.length;
          density += gas.state[4 * c] / heavy / list.length;
          speed += (Math.hypot(gas.state[4 * c + 1], gas.state[4 * c + 2]) * cell) / list.length;
          const share = gas.region[c] === 3 ? 1 - rodTakes : 1;
          mass += (gas.held[4 * c] / heavy) * volume * share;
          warmth += (gas.state[4 * c + 3] / (gamma - 1)) * gas.width[c] * joule * share;
        }
        const own = warmth / mass,
          gives = wetting(p, metal[top]),
          warmer = boilingAt(p) - metal[top],
          // No more water than is there, and no more steam than a fifth of what a cell holds.
          turns = Math.min((0.2 * mass) / metres, Math.max(-film[patch], (wets * warmer * seconds) / gives)),
          brushes = convects(density, speed, patch < columns + 4 ? bore : 4 * q * cell) * warmer * seconds;
        film[patch] += turns;
        heat = turns * gives + brushes;
        for (const c of list) {
          takes[2 * c] += (turns * metres) / mass;
          takes[2 * c + 1] += ((turns * own + brushes) * metres) / warmth;
        }
        // The books count what the gas lost; what water holds beyond that is the difference of two steam tables.
        sums.metal += (turns * (own + hidden) + brushes) * metres;
      }
      for (let k = 0; k < layers.length; k++) {
        const on =
          k < layers.length - 1
            ? ((iron.conducts * (metal[top + k] - metal[top + k + 1])) /
                (0.5 * (layers[k] + layers[k + 1]))) *
              seconds
            : lagging * (metal[top + k] - 20) * seconds;
        metal[top + k] += (heat - on) / (layers[k] * iron.holds);
        heat = on;
      }
    }
    for (let c = 0; c < columns * height; c++) {
      if (takes[2 * c] || takes[2 * c + 1]) {
        const i = 4 * c,
          share = takes[2 * c],
          // What turns to steam comes in at rest, and what turns to water takes its speed along.
          stays = 1 - Math.max(0, share),
          moves = (gas.held[i + 1] ** 2 + gas.held[i + 2] ** 2) / (2 * gas.held[i]);
        gas.held[i + 3] -= takes[2 * c + 1] * (gas.held[i + 3] - moves);
        gas.held[i] *= 1 - share;
        gas.held[i + 1] *= stays;
        gas.held[i + 2] *= stays;
      }
    }
  }
  /** Steam slips under the moving valve from the chest straight into the exhaust pipe. */
  function slip(seconds: number, speed: number, pipe: number) {
    const chest = [2, 4].flatMap((k) => {
        const { first, last } = gas.ends[k];
        return Array.from(
          { length: (last - first + 1) * 2 * q },
          (_, n) => (seat + (n % (2 * q))) * columns + first + Math.floor(n / (2 * q)),
        );
      }),
      room = rooms[2].right + columns - rooms[4].left,
      p = gas.state[4 * chest[0] + 3],
      mass =
        (Math.min(1, Math.abs(speed)) * slips * rim * Math.max(0, p - pipe) * seconds * heavy) /
        (volume * room * 2 * q);
    for (const c of chest) {
      const i = 4 * c,
        lost = Math.min(0.2, (mass * gas.width[c]) / gas.held[i]),
        // It takes its heat along, and the push of the steam behind it.
        energy = lost * (gas.held[i + 3] + gas.state[i + 3] * gas.width[c]);
      sums.slipped += ((lost * gas.held[i]) / heavy) * volume;
      sums.heatSlipped += energy * joule + ((lost * gas.held[i]) / heavy) * volume * hidden;
      gas.held[i] *= 1 - lost;
      gas.held[i + 1] *= 1 - lost;
      gas.held[i + 2] *= 1 - lost;
      gas.held[i + 3] -= energy;
    }
  }

  /**
   * One step to this angle of the crank, with the boiler's steam behind a throttle that is open so far, against this
   * pressure in the exhaust pipe. Returns the force on the piston to the right, N.
   */
  function step(
    dt: number,
    angle: number,
    lever: number,
    steam: { pressure: number; open: number },
    pipe: number = back,
    cocks = 0,
  ) {
    supply.pressure = steam.pressure;
    supply.density = steamDensity(steam.pressure) * heavy;
    supply.area = steam.open * ((1.2 * q) / inlet.length);
    exhaust.pressure = pipe;
    exhaust.density = steamDensity(pipe) * heavy;
    drains.area = cocks;
    const before = rooms[0].right,
      valve = rooms[3].left;
    gas.step(dt, placed(angle, lever));
    const force = (gas.pushes[0].right - gas.pushes[1].left) * 1e5 * cell * depth - 1.013e5 * area * rodTakes;
    sums.work += force * (rooms[0].right - before) * cell;
    // The valve is pushed evenly from all sides: what it takes is next to nothing, and the wheel is not charged for it.
    sums.valve +=
      (gas.pushes[2].right - gas.pushes[3].left + gas.pushes[3].right - gas.pushes[4].left) *
      (rooms[3].left - valve) *
      joule;
    const [came, went, drained] = gas.flows,
      kg = volume / heavy;
    sums.steam += came.mass * kg;
    sums.heatIn += came.energy * joule + came.mass * kg * hidden;
    sums.out -= went.mass * kg;
    sums.heatOut -= went.energy * joule + went.mass * kg * hidden;
    sums.drained -= drained.mass * kg;
    sums.heatDrained -= drained.energy * joule + drained.mass * kg * hidden;
    return force;
  }
  /** What the metal and the leaks do in so many seconds, every few steps. */
  function rest(seconds: number, speed: number, pipe: number = back) {
    gas.pace();
    if (setup.slips) {
      slip(seconds, speed, pipe);
    }
    if (setup.walls) {
      soak(seconds);
    }
  }

  /** bar in the valve's chest. */
  const chest = () => gas.state[4 * (seat * columns + gas.ends[2].first) + 3];
  /**
   * Spreads so many kg of water that came with the steam over the covers, the piston and the ports, and blows out what
   * stands there too deep, or all of it through open cocks. Returns the kg blown out.
   */
  function wash(kilograms: number, seconds: number, cocks: number) {
    let out = 0;
    for (let patch = columns; patch < patches; patch++) {
      const { metres } = patchAt(patch);
      film[patch] += kilograms / 6 / metres;
      // Set: half a millimetre of water stays; the rest goes in a third of a second, and with open cocks in half a one.
      const goes = Math.min(
        film[patch],
        (3 * Math.max(0, film[patch] - 0.5) + 2 * cocks * film[patch]) * seconds,
      );
      film[patch] -= goes;
      out += goes * metres;
    }
    sums.water += out;
    return out;
  }

  /** bar on a side of the piston, and the part of the stroke that this side has. */
  const sideOf = (k: 0 | 1) => {
    const { energy, mass, volume: room } = gas.total(k),
      { left: from, right: to } = rooms[k];
    return {
      pressure: ((gamma - 1) * energy) / room,
      kilograms: (mass / heavy) * volume,
      stroke: (to - from - gap) / (24 * q),
      litres: 1000 * room * volume,
    };
  };
  /** kg of water on the metal round a side of the piston and in its port. */
  const filmOf = (k: 0 | 1) => {
    let kg = 0;
    for (let patch = 0; patch < patches; patch++) {
      const own =
        patch < columns
          ? gas.region[patch] - 2
          : patch < columns + 4
            ? Math.floor((patch - columns) / 2)
            : patch - columns - 4;
      if (own === k) {
        kg += film[patch] * patchAt(patch).metres;
      }
    }
    return kg;
  };
  return {
    gas,
    rooms,
    sums,
    metal,
    layers,
    film,
    patchAt,
    valveAt,
    step,
    rest,
    chest,
    wash,
    sideOf,
    filmOf,
    /** What the gas counts as 1 is so many kg. */
    kilogram: volume / heavy,
    /** J that the steam holds now. */
    holds: () => {
      const { energy, mass } = gas.total();
      return energy * joule + (mass / heavy) * volume * hidden;
    },
    /** Where things are, in cells. */
    layout: {
      q,
      rows,
      columns,
      height,
      seat,
      middle,
      port,
      left,
      right,
      gap,
      thick,
      lap,
      lead,
      hollow,
      cell,
      depth,
    },
    /** What the same engine on the graphics chip is given (runtime/steam-grid.ts), in the units of the gas. */
    measures: {
      heavy,
      volume,
      joule,
      area,
      /** m² of the bore for each cell along it, and of a port's walls with its cells. */
      barrel: 2 * boreShare * cell * depth,
      portWalls,
      portCells: portCells[0].length,
      ports: portCells.map(([first]) => first % columns),
      slips: slips * rim,
      inlet: (1.2 * q) / inlet.length,
      outlet: (4 * q) / outlet.length,
    },
  };
}

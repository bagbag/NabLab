import { normal, type IonSink, type Random } from './cloud-chamber-particles';

/** The vapour of a diffusion cloud chamber and the droplets that grow in it: what the graphics chip
 * (runtime/cloud-chamber-grid.ts) and the reference of the tests share. Isopropyl alcohol from the warm lid sinks towards
 * the cold floor and is too much for the air on its way; it condenses on ions. Lengths in cm, masses in g, seconds, °C;
 * z is up from the floor. */

const gasConstant = 8.314; // J/(mol K)
const molar = 60.1; // g/mol
export const alcohol = {
  /** The liquid near −30 °C, g/cm³. */
  density: 0.82,
  /** cm²/s in cold air: 0.099 at 25 °C, with the usual power 1.75 of the temperature. */
  diffusion: 0.073,
  /** Heat set free by condensing, J/g. */
  heat: 750,
} as const;
export const coldAir = {
  /** g/cm³, at −25 °C. */
  density: 1.42e-3,
  viscosity: 1.58e-4, // g/(cm s)
  heatDiffusion: 0.16, // cm²/s
  heatCapacity: 1.005, // J/(g K)
} as const;
export const gravity = 981;

/** The most alcohol that air holds, g/cm³. Antoine's formula, fitted from −26 to 83 °C. */
export function alcoholSaturation(celsius: number) {
  const pascal = 133.322 * 10 ** (8.8783 - 2010.32 / (celsius + 252.636));
  return (pascal * molar) / (gasConstant * (celsius + 273.15)) / 1e6;
}

/** How many times saturation it takes before a droplet forms: classical theory, on an ion after Thomson. `barrier` is the
 * hill in units of kT that chance still climbs. */
export function condensingLimit(
  celsius: number,
  barrier: number,
  charged: boolean,
  liquid = {
    volume: molar / alcohol.density / 6.02214e23 / 1e6, // m³ per molecule
    tension: 0.0217 - 7.9e-5 * (celsius - 20), // N/m
    permittivity: 20 - 0.12 * (celsius - 20),
  },
) {
  const kT = 1.380649e-23 * (celsius + 273.15),
    charge = charged ? (1.602e-19 ** 2 / (8 * Math.PI * 8.854e-12)) * (1 - 1 / liquid.permittivity) : 0;
  let low = 0,
    high = 4;
  for (let n = 0; n < 30; n++) {
    const log = (low + high) / 2;
    let valley = charged ? Infinity : 0,
      hill = 0;
    for (let r = 2e-10; r < 6e-9; r += 1e-11) {
      const energy =
        (4 * Math.PI * r * r * liquid.tension -
          ((4 / 3) * Math.PI * r ** 3 * kT * log) / liquid.volume +
          charge / r) /
        kT;
      valley = Math.min(valley, energy);
      hill = Math.max(hill, energy - valley);
    }
    if (hill > barrier) {
      low = log;
    } else {
      high = log;
    }
  }
  return Math.exp(high);
}

/** Width, depth and height, and the vapour's grid. As small as a school's, so that trails of a few cm are large. */
export const chamberSize = [20, 11.2, 5] as const;
export const chamberCells = [100, 56, 20] as const;
/** The floor as with dry ice under it, the lid warmed as builders do, for more vapour. Set. */
export const chamberFloor = -30;
export const chamberLid = 30;
/** Seconds a step. */
export const chamberStep = 1 / 60;
/** The air rises and sinks no faster, cm/s: beyond 9.6 a step would carry it so far that its warmth could grow by itself.
 * A chamber full of alphas reaches 8. */
export const mostRise = 9;

export const ions = {
  /** How long one that finds no vapour stays: a voltage across the chamber sweeps it out. Set. */
  life: 0.4,
  /** How fast it wanders, cm²/s, from its mobility of 1.3 cm²/(V s). */
  diffusion: 0.028,
  /** Born everywhere in air by the rays of the ground, pairs per cm³ and second. Set: the ground alone makes 2 to 10, and
   * dust and vapour that condenses by itself add to the fine rain of a real chamber. */
  stray: 30,
} as const;
/** Ion pairs in one droplet of an alpha's trail. Other trails have a droplet for each pair. */
export const alphaShare = 4;
/** Sideways spread of an alpha's ions, by its short knock-on electrons and the first swirl of the air. Set. */
const alphaSpread = 0.028;
/** A droplet's radius when it is born, cm. */
export const seedRadius = 1e-5;
/** How fast the smallest swirls spread droplets, cm²/s. Set. */
export const swirl = 0.0016;
/** Droplets stand in lines far thinner than a cell: vapour must first get to the line. Per second, for one 0.1 mm wide. */
export const toLine = (dx: number, dy: number, dz: number) =>
  (2 * Math.PI * alcohol.diffusion) / (Math.log(dx / 2 / 0.01) * dy * dz);

/** What the chamber's `nz` levels are at rest, from the floor up. */
export function chamberLevels(nz: number, height: number, floor = chamberFloor, lid = chamberLid) {
  const celsius = Array.from({ length: nz }, (_, k) => floor + ((lid - floor) * (k + 0.5)) / nz),
    full = celsius.map(alcoholSaturation),
    // Per kelvin.
    fullRise = celsius.map((t) => alcoholSaturation(t + 0.5) / alcoholSaturation(t - 0.5) - 1),
    // An ion gets a droplet within about a millisecond, plain air one per cm³ and second.
    onIons = celsius.map((t) => condensingLimit(t, 15, true)),
    inAir = celsius.map((t) => condensingLimit(t, 52, false)),
    lidVapour = alcoholSaturation(lid),
    floorVapour = alcoholSaturation(floor),
    // Straight from lid to floor, but nowhere more than turns to mist by itself.
    rest = [...full];
  for (let n = 0; n < 40 * nz * nz; n++) {
    for (let k = 0; k < nz; k++) {
      const below = k > 0 ? rest[k - 1] : 2 * floorVapour - rest[0],
        above = k < nz - 1 ? rest[k + 1] : 2 * lidVapour - rest[nz - 1];
      rest[k] = Math.min((below + above) / 2, inAir[k] * full[k]);
    }
  }
  const ready = rest.map((vapour, k) => vapour > onIons[k] * full[k]),
    dz = height / nz;
  return {
    celsius,
    full,
    fullRise,
    onIons,
    inAir,
    rest,
    lidVapour,
    floorVapour,
    /** Between which heights ions get droplets. */
    layer: [ready.indexOf(true) * dz, (ready.lastIndexOf(true) + 1) * dz] as const,
  };
}
export type ChamberLevels = ReturnType<typeof chamberLevels>;

/** Turns a particle's ions into the bare ions of a list, leaving out those too far from the layer to get there. */
export function spreadIons(
  { layer: [low, high] }: ChamberLevels,
  random: Random,
  add: (x: number, y: number, z: number, pairs: number) => void,
): IonSink {
  return (x, y, z, pairs, kind) => {
    if (z < low - 0.3 || z > high + 0.3) {
      return;
    }
    if (kind === 'alpha') {
      for (let n = Math.floor(pairs / alphaShare + random()); n > 0; n--) {
        add(
          x + alphaSpread * normal(random),
          y + alphaSpread * normal(random),
          z + alphaSpread * normal(random),
          alphaShare,
        );
      }
      return;
    }
    // A clump of ions is a fast electron's curled-up way.
    const spread = pairs > 1 ? Math.min(0.02, 0.0015 * pairs) : 0.005;
    for (let n = 0; n < pairs; n++) {
      add(x + spread * normal(random), y + spread * normal(random), z + spread * normal(random), 1);
    }
  };
}

/** The air's slow turning over the floor: swirls by their waves per cm along x and y, their pace and their speed in
 * cm/s. Set, by eye; none of them gathers air anywhere. */
export const swirls = [
  [0.21, 0.13, 0.11, 0.13],
  [-0.12, 0.27, -0.09, 0.11],
  [0.75, -0.42, 0.23, 0.07],
  [0.38, 0.93, -0.31, 0.06],
  [2.3, 1.4, 0.5, 0.035],
  [-1.6, 2.9, 0.7, 0.03],
] as const;
export function drift(x: number, y: number, z: number, time: number): readonly [number, number] {
  let vx = 0,
    vy = 0;
  for (const [kx, ky, pace, speed] of swirls) {
    const wave = speed * Math.sin(kx * x + ky * y + 1.3 * z + pace * time + 9 * kx),
      long = Math.hypot(kx, ky);
    vx += (wave * ky) / long;
    vy -= (wave * kx) / long;
  }
  return [vx, vy];
}

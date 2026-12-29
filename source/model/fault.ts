/**
 * Two plates that are pushed past each other, seen from above: they stick along a fault, bend, and slip. Kilometres,
 * seconds, megapascals; the ground moves by metres.
 *
 * The ground is the elastic solver's staggered grid (fields/grid-elastic.wgsl, Virieux 1986) with two additions:
 * - A plate rests on ground that moves on steadily and pulls it along, the more the farther it lags behind, so only a
 *   strip about as wide as the plate is thick bends (the coupling of Myers, Shaw and Langer, PRL 77, 972, 1996).
 * - The shear stress on the fault's row of corners stays under what friction holds; what is cut off there is slip
 *   (the stress-glut method; Dalguer and Day, BSSA 96, 1764, 2006, compare it with others).
 *
 * The load of plates that stick everywhere is known exactly, so the grid holds only what slips and waves change of it.
 * It is at rest until something slips.
 */
export const faultGround = {
  /** Rock: the stiffness against shear in GPa, and the speeds of its waves in km/s for a thin plate of Poisson's ratio 0.25. */
  shear: 32,
  vs: 3.5,
  vp: 3.5 * Math.sqrt(8 / 3),
  /** How thick a plate is. */
  thick: 12,
  /** What moving friction holds, and how much more a middling spot holds at rest, in MPa. */
  moving: 10,
  hold: 10,
  /** What presses the two sides together, in MPa: friction holds in proportion to it. */
  squeezed: 40,
  /** How fast friction falls once a spot slips, in MPa per metre, and how long it rests until it holds again. */
  weakens: 33,
  heals: 3,
  /** How much more of the squeeze water takes off, or less, in a year. */
  soaks: 0.02,
  /** A click's jolt: how fast the ground then moves on either side of it, in m/s, and how wide it is in km. */
  jolt: 1.5,
  joltWide: 2,
} as const;

/** The rock's viscosity, as its time in slices (the elastic solver's Kelvin-Voigt loss). */
export const faultAhead = 0.3;

/** How fast a spot slips, in m/s, when it counts as a quake. */
export const quakeSlip = 0.05;
/** The years stand still during a quake and for so many seconds after, while its waves run out. */
export const quakeCalm = 8;

export type FaultOptions = Readonly<{
  /** Cells along the fault and across it, and a cell's side in km. */
  columns: number;
  rows: number;
  cell: number;
  seed: number;
  /** Km at either end where the fault creeps along without sticking and waves are swallowed; 0 joins the ends to a ring. */
  ends: number;
}>;

/** Seconds a slice: 0.75 of what the scheme can take at most, which leaves room for the viscosity. */
export const faultStep = (cell: number) => (0.75 * Math.SQRT1_2 * cell) / faultGround.vp;

/** What each step leaves of a speed: all but a little, and less towards the edges. */
export function faultKeeps({ columns, rows, cell, ends }: Omit<FaultOptions, 'seed'>) {
  const keeps = new Float32Array(columns * rows),
    /** How far the waves are swallowed at the two sides across the fault, in km. */
    edge = Math.min(24, 0.2 * rows * cell);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const side = ends ? Math.max(0, 1 - (Math.min(i, columns - 1 - i) * cell) / ends) : 0,
        far = Math.max(0, 1 - (Math.min(j, rows - 1 - j) * cell) / edge);
      keeps[j * columns + i] = Math.exp(
        -faultStep(cell) * (0.02 + (12 * faultGround.vp * (side ** 2 + far ** 2)) / edge),
      );
    }
  }
  return keeps;
}

/** 1 where the fault sticks, 0 where it creeps along, and between them half as long as the end creeps. */
export const faultSticks = (columns: number, cell: number, ends: number) =>
  Float32Array.from({ length: columns }, (_, i) =>
    ends ? Math.max(0, Math.min(1, 2 * ((Math.min(i, columns - 1 - i) * cell) / ends - 1))) : 1,
  );

/** Numbers from 0 to 1 that a seed fixes (mulberry32). */
function numbers(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How the strength varies along the fault: waves from its whole length down to 1.5 km, all about as strong, spread 1. */
export function faultRoughness(columns: number, cell: number, seed: number) {
  const next = numbers(seed),
    length = columns * cell,
    rough = new Float32Array(columns),
    most = Math.floor(length / 1.5);
  let power = 0;
  for (let k = 2; k <= most; k++) {
    const phase = next() * 2 * Math.PI,
      size = Math.sqrt(-Math.log(1 - next()) / k);
    power += (size * size) / 2;
    for (let i = 0; i < columns; i++) {
      rough[i]! += size * Math.cos((2 * Math.PI * k * i) / columns + phase);
    }
  }
  return rough.map((value) => value / Math.sqrt(power));
}

/**
 * What a stress of 1 MPa on a fault that sticks does to each row of the grid: the stress of its corners, and how far
 * its nodes lag behind the ground below, in metres. It is worked out by the grid's own steps from either edge, so a
 * grid that holds a multiple of it stays at rest.
 */
export function faultProfile(rows: number, cell: number) {
  const { shear, thick } = faultGround,
    row = rows / 2 - 1,
    stress = new Float64Array(rows),
    lag = new Float64Array(rows),
    /** Metres of lag that a difference of 1 MPa from one row to the next holds. */
    holds = thick ** 2 / (shear * cell);
  stress[1] = 1;
  for (let j = 1; j <= row; j++) {
    lag[j] = holds * (stress[j]! - stress[j - 1]!);
    stress[j + 1] = stress[j]! + (lag[j]! + (stress[j]! * cell) / shear) / holds;
  }
  const above = stress[row]!;
  for (let j = 1; j <= row; j++) {
    stress[j]! /= above;
    lag[j]! /= above;
  }
  stress[rows - 2] = 1;
  for (let j = rows - 2; j > row; j--) {
    lag[j] = lag[j + 1]! - (stress[j]! * cell) / shear;
    stress[j - 1] = stress[j]! - lag[j]! / holds;
  }
  const below = stress[row]!;
  for (let j = row + 1; j < rows; j++) {
    stress[j]! /= below;
    lag[j]! /= below;
  }
  stress[row] = 1;
  /** Metres that the plates are ahead of a fault that sticks, on either side. */
  return { stress, lag, ahead: (lag[row]! - lag[row + 1]! + cell / shear) / 2 };
}

/**
 * The moment magnitude of a break of some km by some metres. It is taken to be as deep as it is long, but no deeper than
 * the plate is thick.
 */
export const faultMagnitude = (length: number, slip: number) =>
  (2 / 3) *
  (Math.log10(faultGround.shear * 1e15 * slip * length * Math.min(length, faultGround.thick)) - 9.1);

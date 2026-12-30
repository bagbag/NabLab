import { assemblies, coreLaw } from './reactor-nodes';

/**
 * What the picture needs of the reactor, as one block of 32-bit numbers that the worker sends for each frame
 * (runtime/reactor-worker.ts). This file is the only place that says what stands where.
 *
 * Boxes are counted by assembly, in the order of `assemblies` in model/reactor-nodes.ts (row by row, x from left to right,
 * y from back to front), and within one from the foot up: box = 24 · assembly + height.
 */
export const stateHeights = coreLaw.heights,
  stateAssemblies = assemblies.length,
  stateBoxes = stateAssemblies * stateHeights;

/** For every box, `stateBoxes` numbers each. */
export const boxFields = [
  /** Heat of splits and fission products together, against the mean box at full power. */
  'power',
  /** Share of that heat that comes from splits now, which alone make the blue light bright. */
  'glow',
  /** °C, means over the pellet and over the cladding. */
  'fuel',
  'clad',
  /** Share of the water's room that is steam; 1 where the box stands dry. */
  'steam',
  /** Xenon against its mean after long work at full power. */
  'xenon',
  /** 0 whole, 1 its cladding has failed, 2 molten; never falls. */
  'damage',
] as const;
export type BoxField = (typeof boxFields)[number];

/** Assemblies with a rod, as numbers of `assemblies`; the block has the height of each rod's tip in this order. */
export const rodAssemblies: readonly number[] = assemblies.flatMap(({ group }, k) => (group < 0 ? [] : [k]));

/** Single values, one number each. */
export const plantFields = [
  /** Seconds of the reactor's own clock, and how many of them pass in one of ours just now. */
  'time',
  'pace',
  /** Shares of full power: splits, and fission products. */
  'power',
  'decay',
  /** Round the loop, as a share of what the pumps do, and how often its water has gone round so far. */
  'flow',
  'rounds',
  /** Shares: of the fuel's height that stands in water, of the room above the fuel that is full, and of the steam generators' water. */
  'covered',
  'above',
  'boilers',
  /** °C of the loop's water behind and before the core. */
  'hot',
  'cold',
  /** Bar in the steam generators; steam to the turbine and past it as shares of full. */
  'pressure',
  'steam',
  'dumped',
  /** The shaft against 1,500 turns a minute, and its turns so far. */
  'speed',
  'turned',
  /** MW that the city gets and wants, and that the river takes. */
  'supplied',
  'wanted',
  'river',
] as const;
export type PlantField = (typeof plantFields)[number];

const rodsFrom = boxFields.length * stateBoxes,
  plantFrom = rodsFrom + rodAssemblies.length;
export const stateFloats = plantFrom + plantFields.length;

export type ReactorState = Readonly<{
  block: Float32Array<ArrayBuffer>;
  /** Views into the block, no copies. */
  boxes: Readonly<Record<BoxField, Float32Array<ArrayBuffer>>>;
  /** Height of each rod's tip in the fuel: 0 at its foot, 1 all out. */
  rods: Float32Array<ArrayBuffer>;
  plant: (field: PlantField) => number;
}>;
/** Reads a block, or makes an empty one. */
export function reactorState(block = new Float32Array(stateFloats)): ReactorState {
  return {
    block,
    boxes: Object.fromEntries(
      boxFields.map((name, n) => [name, block.subarray(n * stateBoxes, (n + 1) * stateBoxes)]),
    ) as Record<BoxField, Float32Array<ArrayBuffer>>,
    rods: block.subarray(rodsFrom, plantFrom),
    plant: (field) => block[plantFrom + plantFields.indexOf(field)],
  };
}
/** Puts the single values into a block. */
export const setPlant = (block: Float32Array, values: Readonly<Record<PlantField, number>>) =>
  plantFields.forEach((name, n) => (block[plantFrom + n] = values[name]));

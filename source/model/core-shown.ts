import { assemblies, rodGroups } from './reactor-nodes';
import { stateAssemblies, stateBoxes, stateHeights, rodAssemblies, type ReactorState } from './reactor-state';

/**
 * What the picture shows of the core. The numbers of each box are counted as in model/reactor-state.ts: by assembly in the
 * order of `assemblies` (model/reactor-nodes.ts), and within one by the 24 heights from the foot, box = 24 · assembly +
 * height.
 */
export type CoreShown = Readonly<{
  /** All heat, of splits and fission products, against the mean box at full power. */
  power: Float32Array;
  /** The part of it from splits now, which alone makes the blue light bright. */
  fission: Float32Array;
  /** °C of the cladding. */
  clad: Float32Array;
  /** Share of steam in the water; 0 where the box stands dry. */
  steam: Float32Array;
  /** 1 where the box stands above the water. */
  dry: Float32Array;
  /** 0 whole, 1 the cladding has failed, 2 the fuel is molten. */
  damage: Float32Array;
  /** How far each of the four groups of rods is in, as a share of its way. */
  depths: readonly number[];
  /** Where the water ends, in the picture's metres. */
  level: number;
}>;

/** The picture's metres: where the fuel begins and ends, and where the water stands in a full vessel. */
export const shownMetres = { from: 3.2, to: 6.86, full: 13 } as const;

/** A place in `rodAssemblies` for each group: the rods of a group move as one. */
const rodOfGroup = Array.from({ length: rodGroups }, (_, group) =>
  rodAssemblies.findIndex((k) => assemblies[k].group === group),
);

/** `power`, `clad` and `damage` are views into the state's block, no copies. */
export function coreShown({ boxes, rods, plant }: ReactorState): CoreShown {
  const fission = new Float32Array(stateBoxes),
    steam = new Float32Array(stateBoxes),
    dry = new Float32Array(stateBoxes),
    covered = plant('covered'),
    /** The solver's own rule: a box stands in water if it starts below the water's end. */
    wetTo = covered * stateHeights,
    { from, to, full } = shownMetres;
  for (let k = 0; k < stateAssemblies; k++) {
    for (let n = 0; n < stateHeights; n++) {
      const i = k * stateHeights + n;
      fission[i] = boxes.power[i] * boxes.glow[i];
      dry[i] = Number(n >= wetTo);
      steam[i] = dry[i] ? 0 : boxes.steam[i];
    }
  }
  return {
    power: boxes.power,
    fission,
    clad: boxes.clad,
    steam,
    dry,
    damage: boxes.damage,
    depths: rodOfGroup.map((rod) => 1 - rods[rod]),
    level: covered < 1 ? from + covered * (to - from) : to + plant('above') * (full - to),
  };
}

import type { GridDefinition } from './grid-field';
import { holdsWing, pivotPlace } from './naca-wing';

/**
 * The test section that the wing and the cars stand in, as fields/field-wind.wgsl draws it. Its unit is the grid's, y down, the
 * middle of the tunnel at (0.5, 0.43); a hundredth of a metre is 0.015.
 */
export const windLab = {
  middle: { x: 0.5, y: 0.43 },
  /** The glass runs from `west` to `east` and from the ceiling at 0 down to the floor, though the air's own tunnel is longer. */
  west: -0.13,
  east: 1,
  floor: 0.86,
  /** Where the smoke leaves its rake. */
  rake: -0.088,
  /** The mouth of the pitot tube; pressures are measured against the still holes in its side. */
  pitot: { x: 0.028, y: 0.085 },
  /** What stands deeper in the section shrinks towards this point: the back wall to `wall` of its size, the wing's mount to `mount`. */
  eye: { x: 0.42, y: 0.25 },
  wall: 0.93,
  mount: 0.965,
  centimetre: 0.015,
  /** The back wall's scale starts under the wing's nose. */
  zero: 0.225,
} as const;
export const wingHub = { x: windLab.middle.x + pivotPlace.x, y: windLab.middle.y + pivotPlace.y } as const;

/** The smoke lines of the rake, one a centimetre for the wing: where the first and the last one leave it. */
export const smokeRakes = {
  wing: { from: 0.13, to: 0.73, lines: 41 },
  cars: { from: 0.298, to: 0.838, lines: 37 },
} as const;

/** The section and its frame fill the window's height. */
export const labCamera = { x: 0.5, y: 0.46, zoom: 1 } as const;

/** Which of the two set-ups stands in the section; a tunnel without wing or road is no laboratory. */
export const labSetup = (grid: GridDefinition): 'wing' | 'cars' | undefined =>
  holdsWing(grid) ? 'wing' : grid.solver === 'lbm' && grid.params.road > 0 ? 'cars' : undefined;

/** Where something in the depth of the section shows, `share` of its size there. */
export const seenAt = (x: number, y: number, share: number) => ({
  x: windLab.eye.x + (x - windLab.eye.x) * share,
  y: windLab.eye.y + (y - windLab.eye.y) * share,
});

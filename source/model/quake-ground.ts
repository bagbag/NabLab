import type { CompositionFrame } from '../composition';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { gridCellTransform } from './grid-field';
import type { ViewPoint } from './view-transform';

/** The elastic solver's `ground` kinds (fields/quake-ground.wgsl). */
export const quakeGround = { uniform: 0, town: 1, earth: 2 } as const;
/** The Earth's place in its grid, in world units from the extent's top left corner, and its layers in shares of it. */
export const quakeEarth = {
  centre: { x: 0.5, y: 0.5 },
  radius: 0.375,
  innerCore: 0.19173,
  core: 0.54622,
  crust: 0.984,
} as const;
/** Real seconds per scene second on the Earth, whose fastest mantle P wave (13.7166 km/s) runs at the P speed. */
export const earthSeconds = (pSpeed: number) => (pSpeed / 13.7166) * (6371 / quakeEarth.radius);

const smoothstep = (low: number, high: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - low) / (high - low)));
  return t * t * (3 - 2 * t);
};
/** The town's surface: `town_surface` in fields/quake-ground.wgsl. */
export const townSurface = (x: number) =>
  0.232 - 0.036 * (1 - smoothstep(0.2, 0.4, x)) + 0.03 * Math.exp(-(((x - 0.46) / 0.032) ** 2));

/** How deep sand and clay reach below that surface: `town_sand` and `town_clay`. */
export function townSoft(x: number, softDepth: number) {
  const clay = softDepth * smoothstep(0.5, 0.67, x);
  return { clay, sand: 0.42 * clay * smoothstep(0.55, 0.7, x) };
}

/** The grid a scene's quake things belong to. */
export const quakeGrid = (root: FieldGroupDefinition): GridFieldObject | undefined =>
  root.children.find(
    (node): node is GridFieldObject =>
      node.kind === 'grid' && node.grid.solver === 'elastic' && node.grid.params.ground > 0,
  );

/** A world point in the grid's own units, from its extent's top left corner. */
export function quakeGroundPoint(
  grid: GridFieldObject,
  frame: CompositionFrame,
  world: ViewPoint,
): ViewPoint {
  const [a, b, c, d, e, f] = gridCellTransform(grid, frame);
  return {
    x: (a * world.x + b * world.y + c + 0.5) / grid.grid.size,
    y: (d * world.x + e * world.y + f + 0.5) / grid.grid.size,
  };
}

/** How high above its foot each thing's centre stands. */
const standing = { 'quake-house': 0.022, 'quake-tower': 0.071, 'quake-seismograph': 0.006 } as const;
const isStanding = (appearance: string | undefined): appearance is keyof typeof standing =>
  appearance !== undefined && appearance in standing;

/**
 * Where a dragged quake thing comes to rest, in world units: buildings and the seismograph on the ground, the origin
 * inside it, and on the Earth no deeper than real quakes. Undefined for anything else.
 */
export function quakeRest(
  root: FieldGroupDefinition,
  node: FieldObjectDefinition,
  wanted: ViewPoint,
): ViewPoint | undefined {
  const { appearance } = node;
  if (appearance !== 'quake-origin' && !isStanding(appearance)) {
    return undefined;
  }
  const grid = quakeGrid(root);
  if (!grid || !root.children.some(({ id }) => id === node.id)) {
    return undefined;
  }
  const { x, y } = quakeGroundPoint(grid, grid.frame, wanted);
  const shift = { x: wanted.x - x, y: wanted.y - y };
  const at = (px: number, py: number) => ({ x: px + shift.x, y: py + shift.y });
  if (grid.grid.params.ground === quakeGround.town) {
    return isStanding(appearance)
      ? at(x, townSurface(x) - standing[appearance])
      : at(x, Math.max(y, townSurface(x) + 0.03));
  }
  const { centre, radius } = quakeEarth;
  const far = Math.hypot(x - centre.x, y - centre.y) || 1;
  const kept = Math.max(0.89, Math.min(0.975, far / radius)) * (radius / far);
  return at(centre.x + (x - centre.x) * kept, centre.y + (y - centre.y) * kept);
}

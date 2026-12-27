import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import { blastGround } from './gas-blast-scene';
import { boomGround, boomListens } from './gas-boom-scene';
import { stormFloor } from './growth-scenes';
/** The microphone as an object of a scene, and where a drag can take it. */
import { cityFloor } from './microphone';
import type { ObjectAppearance } from './scene-presentation';
import { valleyFloor } from './thunder-scene';
import type { ViewPoint } from './view-transform';

export const microphoneOf = (root: FieldGroupDefinition): FieldObjectDefinition | undefined =>
  root.children.find(({ appearance, enabled }) => enabled && appearance === 'microphone');

/** The highest and lowest y of the world it can hang at in each kind of scene, where the drag has brought it to `x`. */
const reach: Partial<
  Record<
    ObjectAppearance,
    (
      root: FieldGroupDefinition,
      grid: FieldObjectDefinition,
      x: number,
    ) => Readonly<{ high?: number; low: number }>
  >
> = {
  'city-block': (_, { frame }) => ({ low: cityFloor(frame) }),
  'storm-valley': (root, _, x) => ({ low: valleyFloor(root, x) }),
  'growth-scene': () => ({ low: stormFloor }),
  'blast-field': () => ({ low: blastGround }),
  'boom-field': () => ({ high: boomGround - boomListens.highest, low: boomGround - boomListens.height }),
};

/** The world's length that it keeps from the ends of the air. */
const edge = 0.02;

/** How far a drag moves the microphone; without one, how far the land under it has pushed it up. Anything else moves as it is dragged. */
export function microphoneMove(root: FieldGroupDefinition, id: string, move: ViewPoint): ViewPoint {
  const node = microphoneOf(root),
    grid = root.children.find(({ appearance }) => appearance && reach[appearance]);
  if (node?.id !== id || grid?.kind !== 'grid') {
    return move;
  }
  const { x, y } = node.frame,
    aside = (grid.grid.extent.width * grid.frame.size) / 2 - edge,
    // Under a jet it runs past with the town, wherever it is let go.
    to =
      grid.appearance === 'boom-field'
        ? x
        : Math.max(grid.frame.x - aside, Math.min(grid.frame.x + aside, x + move.x)),
    { high = -Infinity, low } = reach[grid.appearance!]!(root, grid, to);
  return { x: to - x, y: Math.max(high, Math.min(low, y + move.y)) - y };
}

/** Where in the world a scene's microphone hangs, if it is there: over the land that may have moved under it. */
export function microphonePlaced(root: FieldGroupDefinition): ViewPoint | undefined {
  const node = microphoneOf(root),
    move = node && microphoneMove(root, node.id, { x: 0, y: 0 });
  return move && { x: node.frame.x + move.x, y: node.frame.y + move.y };
}

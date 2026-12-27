import { bridgeHeard } from './bridge-scenes';
import { bridgeListener } from './bridge-sound';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { fireMicrophone } from './fire-sound';
import { blastGround } from './gas-blast-scene';
import { boomGround, boomListens } from './gas-boom-scene';
import { stormFloor } from './growth-scenes';
/** The microphone as an object of a scene, and where a drag can take it. */
import {
  cityFloor,
  pictureFloor,
  placeInCity,
  placeInPicture,
  type HeardPicture,
  type MicrophonePlace,
} from './microphone';
import { cityListener } from './rubble-sound';
import type { ObjectAppearance } from './scene-presentation';
import { valleyFloor } from './thunder-scene';
import { towerHeard } from './tower-scene';
import { towerListener } from './tower-sound';
import { treeHeard } from './tree-scene';
import type { ViewPoint } from './view-transform';

export const microphoneOf = (root: FieldGroupDefinition): FieldObjectDefinition | undefined =>
  root.children.find(({ appearance, enabled }) => enabled && appearance === 'microphone');

type Reach = (
  root: FieldGroupDefinition,
  grid: GridFieldObject,
  x: number,
) => Readonly<{ high?: number; low: number }>;
/** All of the grid but its edges. */
const whole: Reach = (_, { frame, grid }) => {
  const half = (grid.extent.height * frame.size) / 2 - edge;
  return { high: frame.y - half, low: frame.y + half };
};
/** The highest and lowest y of the world it can hang at in each kind of scene, where the drag has brought it to `x`. */
const reach: Partial<Record<ObjectAppearance, Reach>> = {
  'city-block': (_, grid) => ({ low: cityFloor(grid) }),
  'storm-valley': (root, _, x) => ({ low: valleyFloor(root, x) }),
  'growth-scene': () => ({ low: stormFloor }),
  'open-space': whole,
  campfire: (...scene) => ({ ...whole(...scene), low: fireMicrophone.y }),
  bridge: (...scene) => ({ ...whole(...scene), low: pictureFloor(scene[1].frame, bridgeHeard) }),
  towers: (...scene) => ({ ...whole(...scene), low: pictureFloor(scene[1].frame, towerHeard) }),
  // Not in the ground.
  tree: (...scene) => {
    const { frame } = scene[1],
      { width, height, bottom } = treeHeard;
    return { ...whole(...scene), low: frame.y + ((height / 2 + bottom - 0.5) * frame.size) / width };
  },
  'blast-field': () => ({ low: blastGround }),
  'boom-field': () => ({ high: boomGround - boomListens.highest, low: boomGround - boomListens.height }),
};

/** The world's length that it keeps from the ends of the air. */
const edge = 0.02;

/** The grid whose air it hangs in; an open sea has no appearance of its own. */
const reachOf = (node: FieldObjectDefinition): Reach | undefined =>
  node.appearance
    ? reach[node.appearance]
    : node.kind === 'grid' && node.grid.solver === 'shallow-water'
      ? whole
      : undefined;

/** How far a drag moves the microphone; without one, how far the land under it has pushed it up. Anything else moves as it is dragged. */
export function microphoneMove(root: FieldGroupDefinition, id: string, move: ViewPoint): ViewPoint {
  const node = microphoneOf(root),
    grid = root.children.find(reachOf);
  if (node?.id !== id) {
    return move;
  }
  // Without a grid it stays in the unit field.
  if (grid?.kind !== 'grid') {
    const within = (at: number) => Math.max(edge, Math.min(1 - edge, at));
    return {
      x: within(node.frame.x + move.x) - node.frame.x,
      y: within(node.frame.y + move.y) - node.frame.y,
    };
  }
  const { x, y } = node.frame,
    aside = (grid.grid.extent.width * grid.frame.size) / 2 - edge,
    // Under a jet it runs past with the town, wherever it is let go.
    to =
      grid.appearance === 'boom-field'
        ? x
        : Math.max(grid.frame.x - aside, Math.min(grid.frame.x + aside, x + move.x)),
    { high = -Infinity, low } = reachOf(grid)!(root, grid, to);
  return { x: to - x, y: Math.max(high, Math.min(low, y + move.y)) - y };
}

/** Where in the world a scene's microphone hangs, if it is there: over the land that may have moved under it. */
export function microphonePlaced(root: FieldGroupDefinition): ViewPoint | undefined {
  const node = microphoneOf(root),
    move = node && microphoneMove(root, node.id, { x: 0, y: 0 });
  return move && { x: node.frame.x + move.x, y: node.frame.y + move.y };
}

const labelled = (place: MicrophonePlace | undefined, first: number, near: string) => {
  const away = place?.away ?? first;
  return away > 5 ? `${away < 100 ? Math.round(away) : 5 * Math.round(away / 5)} m` : near;
};
/** What tells where the microphone at a place of the world stands, in a scene that has a front. */
export function microphoneLabel(root: FieldGroupDefinition, at: ViewPoint): string | undefined {
  for (const node of root.children) {
    const inPicture = (picture: HeardPicture) => placeInPicture(at, node.frame, picture);
    switch (node.kind === 'grid' && node.appearance) {
      case 'city-block':
        return labelled(placeInCity(at, node as GridFieldObject), cityListener, 'In the street');
      case 'towers':
        return labelled(inPicture(towerHeard), towerListener.away, 'In the street');
      case 'bridge':
        return labelled(inPicture(bridgeHeard), bridgeListener.away, 'At the bridge');
    }
  }
  return undefined;
}

import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import { microphoneAt } from './microphone';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';
import type { Strike } from './strike';
import type { ViewPoint } from './view-transform';

export const thunderSceneId = 'thunder-valley';

/** Metres in a world unit. The picture runs in true time, so a front needs 6 seconds for one. */
export const thunderMetres = 2000;
/** Metres a second in still air of 20 °C. */
export const thunderSoundSpeed = 343;
/** The world's y of the flat ground. */
export const thunderGround = 0.9;

/** The peaks of a mountain of size 1: metres from its middle, height and half the width at the foot. */
const peaks = [
  { x: 0, height: 900, half: 430 },
  { x: 250, height: 640, half: 370 },
  { x: -230, height: 560, half: 300 },
  { x: 470, height: 330, half: 260 },
] as const;
/** A mountain's place: metres to the right of the picture's middle, and its size against `peaks`. */
export type Mountain = Readonly<{ x: number; size: number }>;

/**
 * Cliffs with ledges between them: a slope under 45° throws a front from beside it up into the sky, a cliff throws it
 * back. The same as `sound_carve` in fields/grid-sound.wgsl. Metres to take off a smooth slope at a place.
 */
export function carve(x: number, up: number): number {
  const low = up + 40 * Math.sin(x / 163 + 0.6) + 9 * Math.sin(x / 41 + 1.7),
    at = (low + 30 * Math.sin(low / 83)) / 118,
    part = at - Math.floor(at),
    // Down to the foot of a cliff the rock steps out, along a ledge it steps back in.
    step = part < 0.72 ? 1 - part / 0.72 : (part - 0.72) / 0.28,
    rough = 4 * Math.sin(x / 31 + up / 43) + 2 * Math.sin(x / 11 - up / 15) + Math.sin(x / 5.3 + up / 6.1);
  return Math.min(1, Math.max(0, up / 20)) * (30 * step + 8 + rough);
}

/** How deep a place lies in the rock, in metres; below 0 in the air. */
export function rockDepth(mountains: readonly Mountain[], x: number, up: number): number {
  let smooth = -up;
  for (const { x: middle, size } of mountains) {
    for (const peak of peaks) {
      const height = peak.height * size,
        half = peak.half * size,
        slope = Math.hypot(height, half);
      // Exact along the flanks, which is all that shapes them.
      smooth = Math.max(
        smooth,
        ((height - up) * half - Math.abs(x - middle - peak.x * size) * height) / slope,
      );
    }
  }
  return smooth - carve(x, up);
}

/** The height of the land in metres. */
export function landHeight(mountains: readonly Mountain[], x: number): number {
  for (let up = Math.max(0, ...mountains.map(({ size }) => 900 * size)); up > 0; up -= 1) {
    if (rockDepth(mountains, x, up) > 0) {
      return up;
    }
  }
  return 0;
}

/**
 * The places of one strike, all in the picture's plane and in metres: x to the right of the picture's middle, y above
 * the flat ground. What picture and sound both read; time runs from the flash.
 */
export type ThunderPlaces = Readonly<{
  soundSpeed: number;
  strike: Strike;
  mountains: readonly Mountain[];
  listener: readonly [x: number, y: number];
}>;

export function thunderPlaces(
  strike: Strike,
  mountains: readonly Mountain[],
  listener: ThunderPlaces['listener'],
): ThunderPlaces {
  return {
    soundSpeed: thunderSoundSpeed,
    strike,
    mountains,
    listener,
  };
}
/** Where the microphone hears from that is drawn at a place of the world: never in the rock. */
export const listenerPlace = (
  mountains: readonly Mountain[],
  { x, y }: ViewPoint = valleyMicrophone,
): ThunderPlaces['listener'] => {
  // To a tenth of a metre.
  const [right, up] = [thunderX(x), (thunderGround - y) * thunderMetres].map((v) => Math.round(10 * v) / 10);
  return [right, Math.max(landHeight(mountains, right) + listenerHeight, up)];
};

/** The land's outline from left to right in the places' metres, cliffs and ledges included. */
export const landOutline = (mountains: readonly Mountain[]): readonly (readonly [x: number, y: number])[] =>
  Array.from({ length: 1151 }, (_, k) => [4 * k - 2300, landHeight(mountains, 4 * k - 2300)]);

/** Metres above the land that the microphone hangs at least, where even the lowest cells of the grid are air. */
export const listenerHeight = 6;

/** Between the world and metres of the places. */
export const thunderX = (x: number) => (x - 0.5) * thunderMetres;
const worldX = (metres: number) => 0.5 + metres / thunderMetres;
/** Where in the world the microphone starts, on the flat ground. */
const valleyMicrophone = { x: worldX(760), y: thunderGround - listenerHeight / thunderMetres } as const;

function mountain(id: string, name: string, x: number, size: number): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    // Its frame stands on the ground, so that it grows from there.
    frame: { x: worldX(x), y: thunderGround, size, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'group',
    aggregate: {
      kind: 'scalar',
      method: 'union',
      units: 'world',
      gain: 1,
      offset: 0,
      blend: { width: 0, profile: 'circular' },
    },
    memberMotion: { mode: 'still' },
    children: peaks.map((peak, k) => ({
      ...scalarObjectDefaults(`${id}-${k + 1}`),
      name: `Peak ${k + 1}`,
      frame: {
        x: 0.5 + peak.x / thunderMetres,
        // As deep under the ground as it is high above, so that no foot shows.
        y: 0.5,
        size: peak.height / thunderMetres,
        rotation: 0,
      },
      motion: { mode: 'still' },
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: { kind: 'shape', shape: 'triangle', aspect: (2 * peak.half) / peak.height },
    })),
    appearance: 'mountain',
  };
}

const box = (id: string, name: string, y: number, size: number, aspect: number): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame: { x: 0.5, y, size, rotation: 0 },
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'shape', shape: 'box', aspect },
});

/** A strike over a valley at night, whose thunder runs over the land in true time. */
export function thunderScene(): Readonly<{
  grid: GridFieldObject;
  others: readonly FieldObjectDefinition[];
  look: Look;
}> {
  const defaults = defaultGridDefinition('sound'),
    top = -0.3,
    bottom = 0.92,
    land: FieldGroupDefinition = {
      ...mountain('land', 'Land', 0, 1),
      appearance: undefined,
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      children: [
        box('valley-floor', 'Ground', thunderGround + 0.5, 0.5, 8),
        mountain('mountain-left', 'Left mountain', -1650, 1),
        mountain('mountain-right', 'Right mountain', 1560, 1.15),
      ],
    };
  return {
    others: [land, microphoneAt(valleyMicrophone.x, valleyMicrophone.y)],
    grid: {
      ...scalarObjectDefaults(`${thunderSceneId}-grid`),
      name: 'Air',
      appearance: 'storm-valley',
      frame: { x: 0.5, y: (top + bottom) / 2, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaults,
        size: 1000,
        extent: { width: 2.44, height: bottom - top },
        edges: 'open',
        params: {
          ...defaults.params,
          ground: thunderGround - (top + bottom) / 2,
        },
        inputs: { walls: { object: land.id, mapping: { level: 0 } } },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}

export const thunderSceneCatalogue = [
  {
    id: thunderSceneId,
    fixed: ['valley-floor'],
    name: 'Thunder in the mountains',
    group: 'Gas dynamics grid',
    description:
      'Click, and a bolt strikes there. Its thunder runs over the land in true time: 343 metres in a second. The bright lines are the fronts of the sound: where the pressure changes fastest, not how loud it is. The cells carry only waves longer than about 20 metres, too deep to hear. The part of the bolt that is heard at this moment glows again. What you hear is worked out from every branch and slope you see, with near and far brought closer together. A flash may strike twice or more within a second. Everything lies in one plane, the microphone is drawn far too large, and the bolt grows down much slower than a real one.',
    tryThis:
      'Click the land, or up in the clouds for a flash between them. Then drag the microphone, behind a mountain too, and let the same strike come again.',
    play: {
      sliders: [
        {
          label: 'Mountains',
          role: 'size',
          of: ['mountain-left', 'mountain-right'],
          range: [0.4, 1.4],
          ends: ['low', 'high'],
          wordsOnly: true,
        },
      ],
      switches: [
        { label: 'Left mountain', of: 'mountain-left' },
        { label: 'Right mountain', of: 'mountain-right' },
        { label: 'Storm', role: '@grid.params.storm' },
      ],
      events: [{ buttons: [{ label: 'Same strike again', event: 'again' }] }],
    } satisfies ScenePlay,
  },
] as const;

const at = (root: FieldGroupDefinition, appearance: string): FieldObjectDefinition[] =>
  root.children.flatMap((node) =>
    node.appearance === appearance ? [node] : node.kind === 'group' ? at(node, appearance) : [],
  );

/** The lowest y of the world that a microphone can hang at over the valley's land. */
export function valleyFloor(root: FieldGroupDefinition, x: number): number {
  const mountains = at(root, 'mountain').flatMap(({ enabled, frame }) =>
    enabled ? [{ x: thunderX(frame.x), size: frame.size }] : [],
  );
  return thunderGround - (landHeight(mountains, thunderX(x)) + listenerHeight) / thunderMetres;
}

/** How far a drag moves an object of the valley: mountains stay on the ground. */
export const valleyMove = (root: FieldGroupDefinition, id: string, move: ViewPoint): ViewPoint =>
  at(root, 'mountain').some((node) => node.id === id) ? { x: move.x, y: 0 } : move;

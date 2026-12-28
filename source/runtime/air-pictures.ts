import type { CompositionFrame } from '../composition';
import { layerOf, on, type Look } from '../looks';
import type { FieldDocument, FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import type { FieldRef } from '../model/field-output';
import { tubeLayout, tubeSolution } from '../model/gas-tube-scene';
import { stormFeet, stormMetres } from '../model/growth-scenes';
import { microphoneOf } from '../model/microphone-object';
import { antennaUp, vanAtta } from '../model/radar';
import { vanAttaRow } from '../model/radar-scene';
import type { ObjectAppearance } from '../model/scene-presentation';
import { strikeDistance } from '../model/strike';
import { facePoints } from '../model/thunder-echo';
import {
  listenerPlace,
  thunderMetres,
  thunderSoundSpeed,
  thunderX,
  type ThunderPlaces,
} from '../model/thunder-scene';
import type { ViewPoint, ViewTransform } from '../model/view-transform';
import { flashOf, leaderSeconds, shownStrikes, type StormPicture } from './storm-grid';

type Four = readonly [number, number, number, number];
/** The picture a gas shows by its appearance. */
export const airKinds = {
  'blast-field': 'blast',
  district: 'district',
  'glass-tube': 'tube',
  flight: 'bullet',
  'storm-valley': 'thunder',
  'radar-range': 'radar',
  'boom-field': 'boom',
  'shock-tube-window': 'bubble',
  'storm-plain': 'lightning',
  campfire: 'campfire',
} as const satisfies Partial<Record<ObjectAppearance, string>>;
export type AirKind = (typeof airKinds)[keyof typeof airKinds];
export const airKind = (appearance: ObjectAppearance | undefined): AirKind | undefined =>
  airKinds[appearance as keyof typeof airKinds];

const airShows = ['gas', 'knife', 'field', 'pressure'] as const;
export type AirShows = (typeof airShows)[number];
export const airShowsWord = (shows: AirShows) => airShows.indexOf(shows);
/** What the picture of a gas shows while the view's Field shows `field`; undefined where the Field takes its place. */
export function airShown(
  node: GridFieldObject,
  look: Look,
  field: FieldRef | undefined,
): Readonly<{ kind: AirKind; shows: AirShows }> | undefined {
  const kind = ['gas-dynamics', 'sound', 'radar', 'growth', 'fluid'].includes(node.grid.solver)
    ? airKind(node.appearance)
    : undefined;
  if (!kind || look.frame?.objects !== 'skins') {
    return undefined;
  }
  const drawn = layerOf(look, 'field');
  if (!on(drawn) || (kind === 'campfire' && drawn?.draw === 'fire' && field?.output === 'value')) {
    return { kind, shows: look.frame.skinView === 'pressure' ? 'pressure' : 'gas' };
  }
  if (field?.object === node.id && field.output === 'named' && field.name === 'schlieren') {
    return { kind, shows: 'knife' };
  }
  return kind === 'tube' ? { kind, shows: 'field' } : undefined;
}

/** A gas to show (Air in fields/field-air.wgsl): the maps world to native cells with the node counts in w. */
export type AirPicture = Readonly<{
  kind: AirKind;
  x: Four;
  y: Four;
  /** The first words of the density and pressure planes, or of a bolt's light and its lines. */
  words: readonly [number, number];
  /** Of the gas at rest. */
  density: number;
  pressure: number;
  /** The world's y of the ground. */
  ground: number;
  /** Its own colours, the grey of a knife-edge camera, its pressure, or the view's colours in the vessel that holds it. */
  shows: AirShows;
  /** Scene seconds since Restart. */
  time: number;
  /** Up to 12, whose meaning is the picture's. */
  things: readonly Four[];
  /** Where a town's gauges stand. */
  gauges?: readonly Readonly<{ id: string; name: string; x: number; y: number }>[];
  /** Which published state it shows, where the grid says so: with all else the same, the picture stays. */
  state?: number;
}>;

const nothing: Four = [0, 0, 0, 0];

/** The enabled objects a gas takes as its walls. */
function walls({ grid }: GridFieldObject, index: ReadonlyMap<string, FieldObjectDefinition>) {
  const solids = grid.inputs.walls && index.get(grid.inputs.walls.object);
  return solids?.kind === 'group' && solids.enabled ? solids.children.filter(({ enabled }) => enabled) : [];
}

/** The wall and the house, middle and half sizes of each box, zeros where there is none; then how humid the air is. */
/** The middle of a box in the world and its half sizes. */
export function boxOf(
  shape: FieldObjectDefinition | undefined,
  frames: ReadonlyMap<string, CompositionFrame>,
): Four {
  const frame = shape?.enabled && frames.get(shape.id);
  return frame && shape.kind === 'field' && shape.producer.kind === 'shape' && shape.producer.shape === 'box'
    ? [frame.x, frame.y, frame.size * shape.producer.aspect, frame.size]
    : nothing;
}

function blastThings(
  grid: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): Pick<AirPicture, 'things' | 'ground'> {
  const box = (appearance: ObjectAppearance): Four => {
    const thing = walls(grid, index).find((node) => node.appearance === appearance),
      shape = thing?.kind === 'group' ? thing.children[0] : thing;
    return boxOf(shape, frames);
  };
  const [, y, , half] = box('blast-field');
  return {
    things: [box('blast-wall'), box('blast-house'), [grid.grid.params.humidity, 0, 0, 0]],
    ground: half ? y - half : 1e3,
  };
}

/** `time` is in scene seconds since Restart. */
function tubeThings(grid: GridFieldObject, frame: CompositionFrame, time: number): readonly Four[] {
  const { params, extent } = grid.grid,
    { screen } = tubeLayout,
    { size } = frame,
    burst = time - params.hold,
    exact = tubeSolution(grid),
    x = (speed: number) => frame.x + size * speed * Math.max(0, burst),
    shown = exact ? Math.max(0, Math.min(1, 1 + (exact.ends - burst) / 0.3)) : 0,
    box: Four = [frame.x, frame.y, (extent.width / 2) * size, (extent.height / 2) * size],
    plot: Four = [
      frame.x + (screen.x - 0.5) * size,
      frame.y + (screen.y - 0.5) * size,
      screen.halfWidth * size,
      screen.halfHeight * size,
    ];
  if (!exact) {
    return [box, plot, nothing, [1, 1, 1, 1], [1, 1, 1, 1], [frame.x, burst < 0 ? 1 : 0, 0, 1]];
  }
  const { star, speeds, left, right } = exact;
  return [
    box,
    plot,
    [x(speeds.head), x(speeds.tail), x(speeds.contact), x(speeds.shock)],
    [left.pressure / right.pressure, star.pressure / right.pressure, 1, left.pressure / right.pressure],
    [left.density / right.density, star.left / right.density, star.right / right.density, 1],
    [frame.x, burst < 0 ? 1 : 0, shown, Math.max(left.density, star.right, right.density) / right.density],
  ];
}

const bodies: readonly ObjectAppearance[] = ['flight-bullet', 'flight-wedge', 'flight-ball'];
/** The jet, then where the shock stands on the ground, how far the land has run past and how fast; then how humid the air is. */
function boomThings(
  grid: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  { flown, speed, front }: AirRun,
): Pick<AirPicture, 'things' | 'ground'> {
  const at = (appearance: ObjectAppearance) => {
      const node = walls(grid, index).find((item) => item.appearance === appearance);
      return node && frames.get(node.id);
    },
    jet = at('boom-jet'),
    field = at('boom-field');
  return {
    things: [
      jet ? [jet.x, jet.y, jet.rotation, 1] : nothing,
      [front ?? 1e3, 0, flown, Math.max(speed, 1e-3)],
      [grid.grid.params.humidity, 0, 0, 0],
    ],
    ground: field ? field.y - field.size : 1e3,
  };
}

/** How far the cloud was moved, then where the mast, the church and the tree stand, how they are turned and how large they are. */
function lightningThings(
  { grid: { inputs } }: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): Pick<AirPicture, 'things' | 'ground'> {
  const partsOf = (role: string) => {
      const source = inputs[role] && index.get(inputs[role].object);
      return source?.kind === 'group' && source.enabled ? source.children : [];
    },
    land = partsOf('ground'),
    earth = land.find(({ appearance }) => !appearance),
    ground = earth && frames.get(earth.id),
    thing = (parts: readonly FieldObjectDefinition[], appearance: ObjectAppearance) => {
      const node = parts.find((item) => item.enabled && item.appearance === appearance),
        // By its first part, which of the things on the ground is the lowest.
        part = node?.kind === 'group' ? node.children[0] : node,
        frame = part && frames.get(part.id);
      return frame && { frame, first: part.frame };
    },
    stands = (appearance: ObjectAppearance, half: number): Four => {
      const frame = thing(land, appearance)?.frame;
      return frame ? [frame.x, frame.y, frame.rotation, frame.size / half] : nothing;
    },
    cloud = thing(partsOf('conductor'), 'storm-cloud');
  return {
    things: [
      cloud ? [cloud.frame.x - cloud.first.x, cloud.frame.y - cloud.first.y, 0, 0] : nothing,
      stands('radio-mast', stormFeet.mast),
      stands('church', stormFeet.church),
      stands('tree', stormFeet.tree),
      [
        stormMetres * stormFeet.mast,
        stormMetres * stormFeet.church,
        stormMetres * stormFeet.tree,
        stormMetres,
      ],
    ],
    ground: ground ? ground.y - ground.size : 1e3,
  };
}

/** The logs of a campfire, which burns at the lower edge of its grid. */
function campfireThings(
  { frame: { size }, grid: { inputs, extent }, id }: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): Pick<AirPicture, 'things' | 'ground'> {
  const source = inputs.dyeSource && index.get(inputs.dyeSource.object),
    logs = (source?.kind === 'group' && source.enabled ? source.children : [])
      .filter(({ enabled }) => enabled)
      .slice(0, 3)
      .map((log) => {
        const wood = log.kind === 'group' ? log.children[0] : log,
          [x, y, long, half] = boxOf(wood, frames);
        return { at: [x, y, half ? frames.get(wood.id)!.rotation : 0, half] as const, long };
      }),
    { y, size: shown } = frames.get(id)!;
  return {
    things: [
      ...[0, 1, 2].map((k): Four => logs[k]?.at ?? nothing),
      [logs[0]?.long ?? 0, logs[1]?.long ?? 0, logs[2]?.long ?? 0, 0],
    ],
    ground: y + (extent.height * shown) / (2 * size),
  };
}

/** The tube's ceiling and floor, then the rings that bubbles are blown in. */
function bubbleThings(
  grid: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): Pick<AirPicture, 'things' | 'ground'> {
  const [ceiling, floor] = walls(grid, index).map(({ id }) => frames.get(id)!),
    source = grid.grid.inputs.density && index.get(grid.grid.inputs.density.object),
    rings =
      source?.kind === 'group' && source.enabled ? source.children.filter(({ enabled }) => enabled) : [];
  return {
    things: [
      [ceiling ? ceiling.y + ceiling.size : -1e3, floor ? floor.y - floor.size : 1e3, 0, 0],
      ...rings.slice(0, 7).map(({ id }): Four => {
        const { x, y, size } = frames.get(id)!;
        return [x, y, size, 1];
      }),
    ],
    ground: 1e3,
  };
}

/** The middle of a radar's row, the length of a wave and the number of emitters; then the grid's middle and half sizes; then whether its waves
 * run too fast to follow; then a Van
 * Atta row's middle, the way from one antenna to the next, and how many there are. */
function radarThings(
  { id, grid: { params, extent, inputs } }: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  { quick }: AirRun,
): readonly Four[] {
  const { x, y, size } = frames.get(id)!,
    bar = inputs.row && index.get(inputs.row.object)?.enabled && frames.get(inputs.row.object),
    answers = bar && vanAttaRow(bar);
  const wave = params.wavelength * size;
  return [
    [x, y + (extent.height * size) / 2 - antennaUp * wave, wave, params.emitters],
    [x, y, (extent.width * size) / 2, (extent.height * size) / 2],
    [quick ? 1 : 0, answers ? vanAtta.antennas : 0, 0, 0],
    answers ? [answers.x, answers.y, answers.along.x, answers.along.y] : nothing,
  ];
}

/** How a gas has run so far: scene seconds since Restart, how far it has gone and how fast, and where a jet's shock is on the ground. */
export type AirRun = Readonly<{
  time: number;
  flown: number;
  speed: number;
  front?: number;
  /** A radar's waves run too fast to follow. */
  quick?: boolean;
}>;

export function airThings(
  kind: AirKind,
  grid: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  run: AirRun,
): Pick<AirPicture, 'things' | 'ground' | 'gauges'> {
  switch (kind) {
    case 'boom':
      return boomThings(grid, index, frames, run);
    case 'lightning':
      return lightningThings(grid, index, frames);
    case 'campfire':
      return campfireThings(grid, index, frames);
    case 'bubble':
      return bubbleThings(grid, index, frames);
    case 'blast':
      return blastThings(grid, index, frames);
    case 'district':
      return {
        things: walls(grid, index)
          .slice(0, 12)
          .flatMap((house): Four[] => {
            const frame = frames.get(house.id)!;
            return house.kind === 'field' && house.producer.kind === 'shape' && house.producer.shape === 'box'
              ? [[frame.x, frame.y, frame.size * house.producer.aspect, frame.size]]
              : [];
          }),
        ground: 1e3,
        gauges: [...index.values()].flatMap(({ id, name, appearance, enabled }) => {
          const frame = enabled && appearance === 'pressure-gauge' && frames.get(id);
          return frame ? [{ id, name, x: frame.x, y: frame.y }] : [];
        }),
      };
    case 'radar':
      return { things: radarThings(grid, index, frames, run), ground: 1e3 };
    case 'thunder':
      throw Error('A valley takes its things from thunderPicture');
    case 'tube':
      return { things: tubeThings(grid, frames.get(grid.id)!, run.time), ground: 1e3 };
    case 'bullet': {
      const body = walls(grid, index).find(({ appearance }) => appearance && bodies.includes(appearance)),
        frame = body && frames.get(body.id);
      return {
        things: frame
          ? [[frame.x, frame.y, frame.rotation, 1 + bodies.indexOf(body.appearance!)]]
          : [nothing],
        ground: 1e3,
      };
    }
  }
}

const noEcho = Array.from({ length: 2 * facePoints }, (): Four => [0, 0, -1, -1]);
const noChannel = Array.from({ length: 8 }, (): Four => [0, 0, 0, 0]);
/** What a valley's picture shows of its strikes; `listener` is the microphone, in the places' metres. */
export function thunderPicture(
  { grid: { params, size }, frame }: GridFieldObject,
  { strikes, since }: Pick<StormPicture, 'strikes' | 'since'>,
  { mountains, listener }: Pick<ThunderPlaces, 'mountains' | 'listener'>,
): Pick<AirPicture, 'things' | 'ground'> {
  const ground = frame.y + params.ground,
    ears = ([x, y]: readonly [number, number]) =>
      [0.5 + x / thunderMetres, ground - y / thunderMetres] as const;
  const counted = strikes.length ? countedStrike(strikes) : undefined,
    there = counted ? since - counted.at - counted.metres / thunderSoundSpeed : -1;
  return {
    ground,
    things: [
      [params.speed, thunderMetres, params.dropWidth * size, leaderSeconds],
      [...ears(listener), there < 0 ? 0 : Math.exp(-there / 1.2), 0],
      ...Array.from({ length: shownStrikes }, (_, slot) => {
        const strike = strikes.findLast((one) => one.slot === slot);
        if (!strike) {
          return [0, 0, -1, 0] as const;
        }
        const age = since - strike.sound.at;
        return [
          0.5 + strike.light[0] / thunderMetres,
          strike.light[1] / thunderMetres,
          age,
          flashOf(strike.sound.of.places.strike, age),
        ] as const;
      }),
      ...Array.from({ length: shownStrikes }, (_, slot): Four => {
        const strike = strikes.findLast((one) => one.slot === slot);
        return strike ? [...strike.foot, strike.leap, 0] : [0, 0, 0, 0];
      }),
      ...[0, 1].map((k): Four => [mountains[k]?.x ?? 0, mountains[k]?.size ?? 0, 0, 0]),
      ...Array.from(
        { length: shownStrikes },
        (_, slot) => strikes.findLast((one) => one.slot === slot)?.channel ?? noChannel,
      ).flat(),
      ...Array.from(
        { length: shownStrikes },
        (_, slot) => strikes.findLast((one) => one.slot === slot)?.echo ?? noEcho,
      ).flat(),
    ],
  };
}

/** The strike one counts the seconds for: the latest that was asked for, when it flashed and how far it was from the microphone. */
export function countedStrike(strikes: StormPicture['strikes']) {
  const { sound } = strikes.findLast(({ first }) => first) ?? strikes.at(-1)!,
    { places } = sound.of,
    metres = distances.get(places) ?? strikeDistance(places.strike, places.listener);
  distances.set(places, metres);
  return { at: sound.at, metres };
}
/** Every frame asks, and a strike has some two thousand pieces. */
const distances = new WeakMap<ThunderPlaces, number>();

/** How a picture drawn for one view is laid under another: a pixel times `scale` and shifted is its place in it. */
export type Laid = Readonly<{ scale: number; x: number; y: number }>;
/** A share of the view that may stay uncovered, and how much larger a kept picture may be shown, before it is drawn afresh. */
const bareShare = 0.04;
const mostGrown = 1.6;
/** Undefined where the picture drawn `from` a view no longer does for the other. */
export function laidUnder(from: ViewTransform, to: ViewTransform): Laid | undefined {
  const { width, height, cssWidth, cssHeight } = to.raster;
  if (from.tilt || to.tilt || from.raster.width !== width || from.raster.height !== height) {
    return undefined;
  }
  const scale = from.pixelsPerWorld / to.pixelsPerWorld,
    shift = (axis: 'x' | 'y', dense: number) =>
      dense *
      (from.center[axis] +
        (to.camera[axis] - from.camera[axis]) * from.pixelsPerWorld -
        to.center[axis] * scale),
    x = shift('x', width / cssWidth),
    y = shift('y', height / cssHeight),
    bare = Math.max(-x / width, -y / height, x / width + scale - 1, y / height + scale - 1);
  return bare > bareShare * scale || scale < 1 / mostGrown ? undefined : { scale, x, y };
}

/** Where a valley's mountains and the microphone in it stand. */
export function valleyPlaces(
  grid: GridFieldObject,
  { root }: FieldDocument,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): Pick<ThunderPlaces, 'mountains' | 'listener'> {
  const mountains = walls(grid, index).flatMap(({ id, appearance }) => {
    const place = appearance === 'mountain' ? frames.get(id) : undefined;
    return place ? [{ x: thunderX(place.x), size: place.size }] : [];
  });
  return { mountains, listener: listenerPlace(mountains, microphoneOf(root)?.frame) };
}

/** The foremost point of the body in flight; the air comes from the left. */
export function flightNose({ things: [[x, y, turn, kind]] }: AirPicture): ViewPoint {
  const reach = [0, 0.14, 0.1, 0.05][kind];
  return { x: x - reach * Math.cos(turn), y: y - reach * Math.sin(turn) };
}

/** The word in a plane of the cell at a world point. */
function cellWord({ x, y }: AirPicture, worldX: number, worldY: number): number {
  const cell = ([a, b, c, n]: Four) => Math.max(0, Math.min(n - 1, Math.round(a * worldX + b * worldY + c)));
  return cell(y) * x[3] + cell(x);
}
/** The word of the latest front in the cell at the listener's ears, `things[1]`; the picture has two nodes to a cell. */
export function listenerWord({ x, y, words, things: [, [right, down]] }: AirPicture): number {
  const cell = ([a, b, c, n]: Four) =>
    Math.max(0, Math.min(n / 2 - 1, Math.floor((a * right + b * down + c + 0.5) / 2)));
  return words[0] + (x[3] * y[3]) / 4 + (cell(y) * x[3]) / 2 + cell(x);
}
/** The words of the pressure at a place in a town and of the highest there so far, whose plane is the third after it. */
export function townWords(air: AirPicture, { x, y }: ViewPoint): readonly [now: number, highest: number] {
  const word = air.words[1] + cellWord(air, x, y);
  return [word, word + 3 * air.x[3] * air.y[3]];
}

/** The pressure's words just outside the house, half up its two sides. */
export function houseGaugeWords({ x, y, words, things }: AirPicture): readonly number[] {
  const [left, middle, half] = things[1];
  return [-1, 1].map((side) => {
    const at = [left + side * half, middle],
      column = Math.round(x[0] * at[0] + x[1] * at[1] + x[2]) + 3 * side,
      row = Math.round(y[0] * at[0] + y[1] * at[1] + y[2]);
    return words[1] + Math.max(0, Math.min(y[3] - 1, row)) * x[3] + Math.max(0, Math.min(x[3] - 1, column));
  });
}

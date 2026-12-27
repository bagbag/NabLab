import type { CompositionFrame } from '../composition';
import { layerOf, scaleOf, schlierenSettings, type Look } from '../looks';
import { chipLayout } from '../model/chip-scene';
import type { FieldDocument, FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import { gridCellAxes } from '../model/grid-field';
import { houseMetres, houseSpot, houseSteam, isLit, openIn } from '../model/house-scene';
import { panLayout } from '../model/pan-scene';
import {
  roomAc,
  roomOpenings,
  roomWindow,
  type BeachDepths,
  type PoissonPlateRole,
} from '../model/scene-presentation';
import { schlierenLayout } from '../model/schlieren-scene';
import { clearEdges, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { fieldPalette } from '../palettes';
import type { FieldLensFocusObservation, FieldSubmittedView } from '../runtime/field-session';
import { spatialWorldFrames, type SpatialRuntimeState } from '../runtime/spatial-state';
import type { CampfireSkin } from './campfire-skin';
import type { ChipSkin } from './chip-skin';
import type { CloakSkin } from './cloak-skin';
import type { FlybySkin } from './flyby-skin';
import { growthThings, type GrowthPart, type GrowthSkin, type GrowthThing } from './growth-skin';
import { shownReading, type HouseSkin } from './house-skin';
import { planLagrange, type LagrangeSkin } from './lagrange-skin';
import type { LiquidsSkin } from './liquids-skin';
import type { RoomDevice, RoomSkin } from './room-skin';
import type { SchlierenSkin } from './schlieren-skin';
import type { StoveSkin } from './stove-skin';
import { planTide, type TideSkin } from './tide-skin';
import type { WaterLensSkin } from './water-lens-skin';
import type { WaterBody, WaterSkin } from './water-skin';
import type { WindowSkin } from './window-skin';

export function scenePresentationObjects(
  document: FieldDocument,
  subtree: string,
  state: Pick<SpatialRuntimeState, 'poses'>,
) {
  const enabled = new Map<string, FieldObjectDefinition>();
  let hasPoisson = false;
  const visit = (node: FieldObjectDefinition, active: boolean) => {
    active = active && node.enabled && !state.poses[node.id]?.removed;
    if (active) {
      enabled.set(node.id, node);
    }
    if (node.kind === 'grid' && node.grid.solver === 'poisson') {
      hasPoisson = true;
    }
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, active));
    }
  };
  const branch =
    document.root.id === subtree ? document.root : document.root.children.find(({ id }) => id === subtree);
  if (branch) {
    visit(branch, document.root.enabled && !state.poses[document.root.id]?.removed);
  }
  return { enabled, hasPoisson };
}

type PresentationObjects = ReturnType<typeof scenePresentationObjects>;
const plateRoles: readonly PoissonPlateRole[] = ['conductor', 'ground'];

function poissonPlate(
  grid: FieldObjectDefinition | undefined,
  role: PoissonPlateRole,
  objects: PresentationObjects,
) {
  if (grid?.kind !== 'grid' || grid.grid.solver !== 'poisson') {
    return undefined;
  }
  const input = grid.grid.inputs[role];
  const object = input && objects.enabled.get(input.object);
  if (!input || !object) {
    return undefined;
  }
  const potential = role === 'ground' ? 0 : input.mapping.held;
  return Number.isFinite(potential) ? { object, potential } : undefined;
}

export function boundPlateMaterials(objects: PresentationObjects): ReadonlySet<string> | undefined {
  if (!objects.hasPoisson) {
    return undefined;
  }
  const targets = new Set<string>();
  for (const grid of objects.enabled.values()) {
    if (grid.kind === 'grid' && grid.grid.solver === 'poisson') {
      for (const role of plateRoles) {
        const plate = poissonPlate(grid, role, objects);
        if (plate?.object.appearance === 'metal-plate') {
          targets.add(plate.object.id);
        }
      }
    }
  }
  return targets;
}

export type SceneCalloutSprite = Readonly<{
  id: string;
  text: string;
  point: ViewPoint;
  opacity: number;
  ground?: true;
  preferLeft?: true;
}>;
/** What a scene paints over its field besides the objects' own markers. */
export type SceneSprite =
  | SceneCalloutSprite
  | Readonly<{ flyby: FlybySkin }>
  | Readonly<{ lagrange: LagrangeSkin }>
  | Readonly<{ tide: TideSkin }>
  | Readonly<{ waterLens: WaterLensSkin }>
  | Readonly<{ room: RoomSkin }>
  | Readonly<{ house: HouseSkin }>
  | Readonly<{ campfire: CampfireSkin }>
  | Readonly<{ growth: GrowthSkin }>
  | Readonly<{ water: WaterSkin }>
  | Readonly<{ liquids: LiquidsSkin }>
  | Readonly<{ stove: StoveSkin }>
  | Readonly<{ window: WindowSkin }>
  | Readonly<{ chip: ChipSkin }>
  | Readonly<{ cloak: CloakSkin }>
  | Readonly<{ schlieren: SchlierenSkin }>;

function visibleCallout(
  view: ViewTransform,
  id: string,
  text: string,
  point: ViewPoint | undefined,
  options: Pick<SceneCalloutSprite, 'ground' | 'preferLeft'> = {},
): SceneCalloutSprite[] {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return [];
  }
  const { left, right } = clearEdges(view.raster);
  const edge = Math.min(point.x - left, point.y, right - point.x, view.raster.cssHeight - point.y);
  return edge > 0 ? [{ id, text, point, opacity: Math.min(1, edge / 24), ...options }] : [];
}

export function projectedPlateBox(node: FieldObjectDefinition, frame: CompositionFrame, view: ViewTransform) {
  if (node.kind !== 'field' || node.producer.kind !== 'shape' || node.producer.shape !== 'box') {
    return undefined;
  }
  const halfHeight = frame.size * view.pixelsPerWorld;
  const halfWidth = halfHeight * node.producer.aspect;
  return Number.isFinite(halfWidth) && Number.isFinite(halfHeight) && halfWidth > 0 && halfHeight > 0
    ? { halfWidth, halfHeight, rotation: frame.rotation }
    : undefined;
}

function onPlate(
  node: FieldObjectDefinition,
  objects: PresentationObjects,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): ViewPoint | undefined {
  if (!objects.enabled.has(node.id)) {
    return undefined;
  }
  if (node.kind === 'group') {
    for (const child of node.children) {
      const point = onPlate(child, objects, frames, view);
      if (point) {
        return point;
      }
    }
    return undefined;
  }
  const frame = frames.get(node.id);
  const box = frame && projectedPlateBox(node, frame, view);
  if (!frame || !box) {
    return undefined;
  }
  // The bound group can be at the scene origin even though the editable plate is a displaced child.
  // Put the label on the long edge of the actual supported box rather than the group origin.
  const { halfWidth, halfHeight, rotation } = box;
  const x = halfWidth >= halfHeight ? halfWidth : 0;
  const y = x ? 0 : -halfHeight;
  const cos = Math.cos(rotation),
    sin = Math.sin(rotation);
  const center = viewWorldToCss(view, frame);
  return { x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos };
}

function findObject(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  if (node.id === id) {
    return node;
  }
  for (const child of node.kind === 'group' ? node.children : []) {
    const found = findObject(child, id);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/** Reads the whole document, since a device that is switched off is still in the room. */
function planRoom(
  document: FieldDocument,
  node: GridFieldObject,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): RoomSkin {
  const { inputs, extent } = node.grid;
  const device = (role: string, kind: RoomDevice['kind'], works: boolean, level: number): RoomDevice[] => {
    const bound = inputs[role] && findObject(document.root, inputs[role].object);
    const frame = bound && frames.get(bound.id);
    const box = frame && projectedPlateBox(bound, frame, view);
    return box
      ? [
          {
            id: bound.id,
            kind,
            on: works && enabled.has(bound.id),
            level,
            ...viewWorldToCss(view, frame),
            ...box,
          },
        ]
      : [];
  };
  const { vents, leaks, heat } = inputs;
  const { top, bottom, wall, outdoors } = roomWindow;
  const frame = frames.get(node.id)!;
  const scale = (frame.size / node.frame.size) * view.pixelsPerWorld;
  // The room ends at its right-hand wall; the grid goes on with the outdoor air.
  const right = frame.x + extent.width / 2 - wall - outdoors;
  const opening = roomOpenings.find((name) => enabled.has(roomWindow.sashes[name])) ?? 'open';
  const size = view.pixelsPerWorld;
  return {
    id: node.id,
    ...viewWorldToCss(view, { x: frame.x - (wall + outdoors) / 2, y: frame.y }),
    halfWidth: ((extent.width - wall - outdoors) * scale) / 2,
    beyond: (wall + outdoors) * scale,
    halfHeight: (extent.height * scale) / 2,
    rotation: frame.rotation,
    cell: scale / node.grid.size,
    outside: leaks?.mapping.outside ?? 0,
    devices: [
      {
        id: roomWindow.sashes[opening],
        kind: 'window',
        on: opening !== 'shut',
        opening,
        level: leaks?.mapping.outside ?? 0,
        ...viewWorldToCss(view, { x: right + wall / 2, y: (top + bottom) / 2 }),
        halfWidth: (wall * size) / 2,
        halfHeight: ((bottom - top) * size) / 2,
        rotation: 0,
      },
      ...device('heat', 'radiator', !!heat?.mapping.rate, 1),
      // The unit is drawn beside its outlet, which is the bound shape.
      ...device('vents', 'air conditioner', true, vents?.mapping.supply ?? 0).map((unit) => ({
        ...unit,
        x: unit.x - roomAc.outlet.x * scale,
        y: unit.y - roomAc.outlet.y * scale,
        halfWidth: roomAc.halfWidth * scale,
        halfHeight: roomAc.halfHeight * scale,
        rotation: 0,
      })),
    ],
  };
}

function planCampfire(
  node: GridFieldObject,
  objects: PresentationObjects,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): CampfireSkin {
  const { inputs, extent } = node.grid;
  const frame = frames.get(node.id)!;
  const scale = (frame.size / node.frame.size) * view.pixelsPerWorld;
  const logs: CampfireSkin['logs'][number][] = [];
  const unseen: string[] = inputs.leaks ? [inputs.leaks.object] : [];
  const visit = (object: FieldObjectDefinition | undefined) => {
    if (!object || !objects.enabled.has(object.id)) {
      return;
    }
    if (object.kind === 'group') {
      object.children.forEach(visit);
      return;
    }
    const at = frames.get(object.id)!;
    const box = projectedPlateBox(object, at, view);
    if (box) {
      logs.push({ id: object.id, ...viewWorldToCss(view, at), ...box });
    } else {
      unseen.push(object.id);
    }
  };
  visit(inputs.dyeSource && objects.enabled.get(inputs.dyeSource.object));
  return {
    id: node.id,
    ...viewWorldToCss(view, frame),
    halfWidth: (extent.width * scale) / 2,
    halfHeight: (extent.height * scale) / 2,
    rotation: frame.rotation,
    logs,
    unseen,
  };
}

function planGrowth(
  node: GridFieldObject,
  objects: PresentationObjects,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): GrowthSkin {
  const covers = [node.id];
  const things: GrowthSkin['things'][number][] = [];
  const partsOf = (object: FieldObjectDefinition): GrowthPart[] => {
    if (!objects.enabled.has(object.id)) {
      return [];
    }
    covers.push(object.id);
    if (object.kind === 'group') {
      return object.children.flatMap(partsOf);
    }
    if (object.kind !== 'field' || object.producer.kind !== 'shape') {
      return [];
    }
    const frame = frames.get(object.id)!;
    const radius = frame.size * view.pixelsPerWorld;
    const box = projectedPlateBox(object, frame, view) ?? {
      halfWidth: radius,
      halfHeight: radius,
      rotation: frame.rotation,
    };
    return [
      { id: object.id, round: object.producer.shape === 'circle', ...viewWorldToCss(view, frame), ...box },
    ];
  };
  const visit = (object: FieldObjectDefinition | undefined) => {
    if (!object || !objects.enabled.has(object.id)) {
      return;
    }
    const kind = growthThings.find((thing): thing is GrowthThing => thing === object.appearance);
    if (kind || object.kind !== 'group') {
      things.push({ id: object.id, kind: kind ?? 'ground', parts: partsOf(object) });
    } else {
      covers.push(object.id);
      object.children.forEach(visit);
    }
  };
  for (const role of ['ground', 'conductor']) {
    const input = node.grid.inputs[role];
    visit(input && objects.enabled.get(input.object));
  }
  things.sort((a, b) => growthThings.indexOf(a.kind) - growthThings.indexOf(b.kind));
  return { covers, scale: view.pixelsPerWorld, things };
}

const waterBodies: readonly WaterBody['kind'][] = ['table', 'drinking-glass', 'crate', 'beach-ball', 'tap'];

/** Reads the whole document, since a tap that is shut off still hangs there. */
function planWater(
  document: FieldDocument,
  node: GridFieldObject,
  enabled: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): WaterSkin {
  const { inputs, extent } = node.grid;
  const frame = frames.get(node.id)!;
  const scale = (frame.size / node.frame.size) * view.pixelsPerWorld;
  const bodies: WaterBody[] = [];
  const visit = (object: FieldObjectDefinition | undefined, shut: boolean) => {
    if (object?.kind === 'group') {
      object.children.forEach((child) => visit(child, shut));
      return;
    }
    const kind = waterBodies.find((candidate) => candidate === object?.appearance);
    const at = object && frames.get(object.id);
    const on = object !== undefined && enabled.has(object.id);
    if (
      !object ||
      !kind ||
      !at ||
      !(on || shut) ||
      object.kind !== 'field' ||
      object.producer.kind !== 'shape'
    ) {
      return;
    }
    const round = at.size * view.pixelsPerWorld;
    const box = projectedPlateBox(object, at, view) ?? {
      halfWidth: round,
      halfHeight: round,
      rotation: at.rotation,
    };
    bodies.push({ id: object.id, kind, on, ...viewWorldToCss(view, at), ...box });
  };
  visit(inputs.walls && findObject(document.root, inputs.walls.object), false);
  visit(inputs.ball && findObject(document.root, inputs.ball.object), false);
  visit(inputs.tap && findObject(document.root, inputs.tap.object), true);
  return {
    id: node.id,
    ...viewWorldToCss(view, frame),
    halfWidth: (extent.width * scale) / 2,
    halfHeight: (extent.height * scale) / 2,
    rotation: frame.rotation,
    tank: node.grid.edges === 'reflect',
    bodies: bodies.toSorted((a, b) => waterBodies.indexOf(a.kind) - waterBodies.indexOf(b.kind)),
    unseen: inputs.initial ? [inputs.initial.object] : [],
  };
}

/** The colour of a palette's low end as red, green and blue. */
const coldest = (palette: string | undefined) => palette && fieldPalette(palette).rgba.slice(0, 3).join();

export function planSceneCallouts(
  document: FieldDocument,
  state: SpatialRuntimeState,
  view: ViewTransform,
  objects: PresentationObjects,
  focus?: FieldLensFocusObservation,
  beach?: BeachDepths,
  heat?: Pick<FieldSubmittedView, 'pans' | 'temperatures' | 'house'>,
  look?: Look,
): SceneSprite[] {
  const light = look && layerOf(look, 'field');
  let frames: ReturnType<typeof spatialWorldFrames> | undefined;
  const callouts: SceneSprite[] = (document.callouts ?? []).flatMap(({ id, text, anchor }) => {
    let point: ViewPoint | undefined;
    let ground: true | undefined;
    let preferLeft: true | undefined;
    if (anchor.kind === 'world') {
      point = viewWorldToCss(view, anchor.point);
    } else if (anchor.kind === 'object') {
      const object = objects.enabled.get(anchor.object);
      if (object) {
        frames ??= spatialWorldFrames(document.root, state);
        const frame = frames.get(anchor.object);
        point = frame && viewWorldToCss(view, frame);
        if (frame && object.appearance === 'gravity-planet') {
          const star = [...objects.enabled.values()].find(({ appearance }) => appearance === 'gravity-star');
          const starFrame = star && frames.get(star.id);
          preferLeft = starFrame && frame.x < starFrame.x ? true : undefined;
        }
      }
    } else if (anchor.kind === 'lens-focus') {
      if (focus?.grid === anchor.grid) {
        point = viewWorldToCss(view, focus.point);
      }
    } else {
      const plate = poissonPlate(objects.enabled.get(anchor.grid), anchor.role, objects);
      if (plate) {
        frames ??= spatialWorldFrames(document.root, state);
        point = onPlate(plate.object, objects, frames, view);
        text = `${plate.potential > 0 ? '+' : ''}${plate.potential}${anchor.unit ? ` ${anchor.unit}` : ''}${text ? ` · ${text}` : ''}`;
        ground = anchor.role === 'ground' ? true : undefined;
      }
    }
    return visibleCallout(view, id, text, point, {
      ...(ground && { ground }),
      ...(preferLeft && { preferLeft }),
    });
  });
  if (beach) {
    const grid = objects.enabled.get(beach.grid);
    if (grid?.kind === 'grid' && grid.grid.solver === 'shallow-water') {
      frames ??= spatialWorldFrames(document.root, state);
      const { origin, column, row } = gridCellAxes(grid, frames.get(grid.id)!);
      const labels = [
        ['Deep water', beach.deep],
        ['Shallows', beach.shallow],
      ] as const;
      for (const [name, sample] of labels) {
        if (sample) {
          const point = viewWorldToCss(view, {
            x: origin.x + column.x * sample.column + row.x * beach.row,
            y: origin.y + column.y * sample.column + row.y * beach.row,
          });
          callouts.push(
            ...visibleCallout(view, `beach:${name}`, `${name} · depth ${sample.depth.toFixed(3)}`, point),
          );
        }
      }
    }
  }
  const tide = planTide(document.root, state, view);
  if (tide) {
    callouts.push({ tide });
  }
  const lagrange = planLagrange(document.root, state, view);
  if (lagrange) {
    callouts.push({ lagrange });
  }
  for (const grid of objects.enabled.values()) {
    if (grid.kind === 'grid' && grid.appearance === 'furnished-room' && grid.grid.solver === 'fluid') {
      frames ??= spatialWorldFrames(document.root, state);
      callouts.push({ room: planRoom(document, grid, objects.enabled, frames, view) });
    }
    if (grid.kind === 'grid' && grid.appearance === 'house' && grid.grid.solver === 'house') {
      const { inputs, params } = grid.grid,
        bound = Object.values(inputs).flatMap((input) => {
          const group = input && findObject(document.root, input.object);
          return group?.kind === 'group' ? [group.id, ...group.children.map(({ id }) => id)] : [];
        }),
        air =
          light && !light.hidden && light.quantity && 'output' in light.quantity ? light.quantity : undefined;
      callouts.push({
        house: {
          id: grid.id,
          ...viewWorldToCss(view, houseSpot(0, 0)),
          scale: view.pixelsPerWorld / houseMetres,
          outside: params.outside,
          open: [...openIn(document)],
          fire: isLit(document),
          steam: houseSteam.flatMap(({ id }) => (params[id] ? [id] : [])),
          shown:
            air?.output === 'value'
              ? 'warmth'
              : air?.output !== 'named'
                ? undefined
                : air.name === 'stale'
                  ? 'fresh'
                  : air.name === 'humidity'
                    ? 'humidity'
                    : undefined,
          ...(heat?.house && shownReading(heat.house, params)),
          covers: [grid.id, ...bound],
        },
      });
    }
    if (grid.kind === 'grid' && grid.appearance === 'campfire' && grid.grid.solver === 'fluid') {
      frames ??= spatialWorldFrames(document.root, state);
      callouts.push({ campfire: planCampfire(grid, objects, frames, view) });
    }
    if (grid.kind === 'grid' && grid.appearance === 'growth-scene' && grid.grid.solver === 'growth') {
      frames ??= spatialWorldFrames(document.root, state);
      callouts.push({ growth: planGrowth(grid, objects, frames, view) });
    }
    if (
      grid.kind === 'grid' &&
      (grid.appearance === 'water-tank' || grid.appearance === 'water-table') &&
      grid.grid.solver === 'splash'
    ) {
      frames ??= spatialWorldFrames(document.root, state);
      callouts.push({ water: planWater(document, grid, objects.enabled, frames, view) });
    }
    if (
      grid.kind === 'grid' &&
      (grid.appearance === 'liquid-jar' || grid.appearance === 'lava-lamp') &&
      grid.grid.solver === 'two-liquids'
    ) {
      frames ??= spatialWorldFrames(document.root, state);
      const frame = frames.get(grid.id)!,
        half = ((frame.size / grid.frame.size) * view.pixelsPerWorld) / 2;
      callouts.push({
        liquids: {
          id: grid.id,
          kind: grid.appearance === 'lava-lamp' ? 'lamp' : 'jar',
          ...viewWorldToCss(view, frame),
          halfWidth: grid.grid.extent.width * half,
          halfHeight: grid.grid.extent.height * half,
          rotation: frame.rotation,
        },
      });
    }
    if (
      grid.kind === 'grid' &&
      grid.appearance &&
      (grid.grid.solver === 'heat' || grid.grid.solver === 'fluid' || grid.grid.solver === 'air')
    ) {
      frames ??= spatialWorldFrames(document.root, state);
      const frame = frames.get(grid.id)!;
      const place = {
        id: grid.id,
        ...viewWorldToCss(view, frame),
        unit: (frame.size / grid.frame.size) * view.pixelsPerWorld,
        rotation: frame.rotation,
      };
      const from = (id: string) => {
        const { x, y } = frames!.get(id) ?? frame;
        return { x: x - frame.x, y: y - frame.y };
      };
      const gain = (id: string) => {
        const node = objects.enabled.get(id);
        return node?.kind === 'group' && node.aggregate?.kind === 'scalar' ? node.aggregate.gain : 0;
      };
      const { inputs } = grid.grid;
      const { held, cooling } = inputs;
      switch (grid.appearance) {
        case 'stove':
          callouts.push({
            stove: {
              ...place,
              burners: panLayout.pans.map(({ metal }) => ({
                ...from(`burner-${metal}-outer`),
                on: objects.enabled.has(`burner-${metal}`),
              })),
              flame: Math.max(0, Math.min(1, ((held?.mapping.scale ?? 0) - 40) / 160)),
              pans: heat?.pans,
            },
          });
          break;
        case 'window':
          callouts.push({
            window: {
              ...place,
              room: Math.round(cooling?.mapping.ambient ?? 0),
              outside: Math.round(held?.mapping.scale ?? 0),
              gap: objects.enabled.has('air-gap'),
              glass: heat?.temperatures,
            },
          });
          break;
        case 'heat-sink':
          callouts.push({
            chip: {
              ...place,
              fins: Object.entries(chipLayout.fins).find(([id]) => objects.enabled.has(id))?.[1] ?? [],
              fan: { ...from('fan'), speed: inputs.fan?.mapping.speed ?? 0 },
              dust: from('dust-ball'),
              time: state.time,
              cold: light && !light.hidden ? coldest(scaleOf(look, light.quantity)?.palette) : undefined,
              temperatures: heat?.temperatures,
            },
          });
          break;
        case 'schlieren-table': {
          // The mirror's middle, which the air's own lies above.
          const middle = { x: frame.x, y: frame.y - schlierenLayout.air.top / 2 - schlierenLayout.table / 2 };
          const parts = {
            candle: 'candle-flame',
            hand: 'hand-palm',
            dryer: 'dryer-mouth',
            glass: 'glass-body',
          };
          const setting = light?.draw === 'schlieren' ? light.schlieren : { filter: 0 };
          callouts.push({
            schlieren: {
              ...place,
              ...viewWorldToCss(view, middle),
              things: Object.fromEntries(
                Object.entries(parts).flatMap(([name, part]) => {
                  const at = objects.enabled.has(part) && frames!.get(part);
                  return at ? [[name, { x: at.x - middle.x, y: at.y - middle.y, id: part }]] : [];
                }),
              ),
              filter: setting?.filter ?? schlierenSettings.filter.value,
              angle: setting?.angle ?? schlierenSettings.angle.value,
              cut: setting?.cut ?? schlierenSettings.cut.value,
            },
          });
          break;
        }
        case 'cloak-plate':
          callouts.push({
            cloak: {
              ...place,
              hot: Math.round(gain('hot-edge')),
              bare: from('bare-box'),
              cloaked: from('cloaked-box-disc'),
              on: objects.enabled.has('cloak-ring'),
            },
          });
      }
    }
  }
  return callouts;
}

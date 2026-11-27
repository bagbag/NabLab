import { sourceColorHex } from '../colors';
import type { CompositionFrame } from '../composition';
import { wallWobble } from '../field';
import type { FieldDocument, FieldObjectDefinition, GridFieldObject } from '../model/field-document';
import {
  elasticSourceCell,
  gridCellAxes,
  gridLattice,
  quantumPacketCell,
  quantumScreenCell,
} from '../model/grid-field';
import { mirrorImages, mirrorPoint } from '../model/symmetry';
import { viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { hatchbacksInTunnel } from '../runtime/hatchback-geometry';
import {
  enabledSourceLeaves,
  spatialStrength,
  spatialWorldFrames,
  type SpatialRuntimeState,
} from '../runtime/spatial-state';
import { elasticRock } from './elastic-skin';
import { emitterSkin, emitterSkinHit } from './emitter-skin';
import { hitsHatchback, projectHatchback, type HatchbackSkin } from './hatchback-skin';
import { boundWaveSkins, emitterBarWidth } from './lens-skin-plan';
import { hitQuantumSkin, hitsOrientedBox } from './quantum-skin';
import { boundPlateMaterials, projectedPlateBox, scenePresentationObjects } from './scene-callout-plan';
import type { SourceMarker } from './scene-presentation-overlay';
import { sodDiaphragm } from './sod-tube-skin';
import { planSolarSkins } from './solar-skin-plan';

/** Source type mark drawn before a marker's number; charges and walls have none. */
const sourceGlyphs: Readonly<Record<string, string>> = {
  sink: '↓',
  vortex: '↻',
  noiseBlob: '~',
  wire: '⊙',
  dipole: '↔',
  well: '•',
  circle: '○',
  box: '□',
  capsule: '⬭',
};
const sourceFormula = (node: Exclude<FieldObjectDefinition, { kind: 'group' }>) =>
  node.kind === 'grid'
    ? undefined
    : node.producer.kind === 'influence'
      ? node.producer.formula
      : node.producer.kind === 'shape'
        ? node.producer.shape
        : undefined;

/**
 * The marked source types among the enabled Living leaves, as [type, mark] in mark-table order, for the marker key.
 * Same leaves as planSourceMarkers draws.
 */
export function sourceMarkTypes(
  document: FieldDocument,
  state: Pick<SpatialRuntimeState, 'poses'> | undefined,
  livingRootId: string,
): (readonly [type: string, glyph: string])[] {
  const enabled = new Set(enabledSourceLeaves(document.root, livingRootId, state).map(({ id }) => id));
  const present = new Set<string>();
  const visit = (node: FieldObjectDefinition): void => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
    } else if (enabled.has(node.id)) {
      present.add(sourceFormula(node) ?? '');
    }
  };
  visit(document.root);
  return Object.entries(sourceGlyphs).filter(([type]) => present.has(type));
}

/** Project a node-relative cell coordinate using the accepted grid's snapped lattice. */
function gridProjection(node: GridFieldObject, frame: CompositionFrame, view: ViewTransform) {
  const { nx, ny, h } = gridLattice(node.grid, node.frame);
  const { origin, column, row } = gridCellAxes(node, frame);
  const point = (i: number, j: number) =>
    viewWorldToCss(view, {
      x: origin.x + i * column.x + j * row.x,
      y: origin.y + i * column.y + j * row.y,
    });
  return { point, nx, ny, cellPixels: frame.size * h * view.pixelsPerWorld };
}

function projectedGridBox(node: GridFieldObject, frame: CompositionFrame, view: ViewTransform) {
  const { point, nx, ny, cellPixels } = gridProjection(node, frame, view);
  return {
    ...point((nx - 1) / 2, (ny - 1) / 2),
    box: { halfWidth: (nx * cellPixels) / 2, halfHeight: (ny * cellPixels) / 2, rotation: frame.rotation },
  };
}

function quantumApparatus(node: GridFieldObject, frame: CompositionFrame, view: ViewTransform) {
  const { point, ny, cellPixels } = gridProjection(node, frame, view);
  const { momentumX, momentumY, fireRepeatedly } = node.grid.params;
  const rotation = frame.rotation + Math.atan2(momentumY, momentumX);
  const muzzle = point(...quantumPacketCell(node.grid));
  return {
    gun: { ...muzzle, rotation, repeats: fireRepeatedly >= 0.5 },
    detector: {
      ...point(quantumScreenCell(node.grid), (ny - 1) / 2),
      rotation: frame.rotation,
      halfHeight: (ny * cellPixels) / 2,
      halfWidth: Math.max(5, cellPixels * 2.5),
    },
  };
}

type BoundSkinKind = 'radiator' | 'quantum-wall' | 'quantum-barrier' | 'gas-partition';
type BoundSkin = {
  kind: BoundSkinKind;
  offset: number;
  cap?: number;
  grid?: GridFieldObject;
};

/** Resolve a positive region through hard unions. Other compositions use their normal markers. */
function boundShapeSkins(enabled: ReadonlyMap<string, FieldObjectDefinition>, state: SpatialRuntimeState) {
  const skins = new Map<string, BoundSkin | null>();
  const visit = (
    object: FieldObjectDefinition,
    kind: BoundSkinKind,
    level: number,
    grid?: GridFieldObject,
    cap?: number,
  ) => {
    if (!enabled.has(object.id)) {
      return;
    }
    if (object.kind === 'group') {
      const aggregate = object.aggregate;
      if (
        aggregate?.kind === 'scalar' &&
        aggregate.method === 'union' &&
        aggregate.gain > 0 &&
        !aggregate.blend?.width
      ) {
        const childLevel = level / aggregate.gain - aggregate.offset;
        object.children.forEach((child) => visit(child, kind, childLevel, grid, cap));
      }
    } else if (object.kind === 'field' && object.appearance === kind) {
      const gain = spatialStrength(state, object.id, object.gain);
      if (gain > 0) {
        const offset = object.offset - level / gain;
        const prior = skins.get(object.id);
        // A shared wall can have different levels or extents in each grid.
        if (prior === null || (prior && grid && prior.grid?.id !== grid.id)) {
          skins.set(object.id, null);
        } else {
          skins.set(object.id, { kind, offset: Math.max(offset, prior?.offset ?? -Infinity), grid, cap });
        }
      }
    }
  };
  for (const object of enabled.values()) {
    if (object.kind !== 'grid') {
      continue;
    }
    const { solver, inputs } = object.grid;
    if (solver === 'fluid' && inputs.dyeSource && inputs.dyeSource.mapping.scale > 0) {
      const source = enabled.get(inputs.dyeSource.object);
      if (source) {
        visit(source, 'radiator', 0);
      }
    } else if (solver === 'quantum' || solver === 'gas') {
      const { walls, potential } = inputs;
      const wallSource = walls && enabled.get(walls.object);
      if (walls && wallSource) {
        visit(wallSource, solver === 'gas' ? 'gas-partition' : 'quantum-wall', walls.mapping.level, object);
      }
      const potentialSource = potential && enabled.get(potential.object);
      if (
        solver === 'quantum' &&
        potential &&
        potentialSource &&
        potential.mapping.scale > 0 &&
        potential.mapping.max > 0
      ) {
        visit(potentialSource, 'quantum-barrier', 0, object, potential.mapping.max);
      }
    }
  }
  return skins;
}

function projectedBoundBox(
  node: FieldObjectDefinition,
  frame: CompositionFrame,
  view: ViewTransform,
  skin: BoundSkin | null | undefined,
  frames: ReadonlyMap<string, CompositionFrame>,
) {
  if (!skin) {
    return undefined;
  }
  const box = projectedPlateBox(node, frame, view);
  const shift = skin.offset * view.pixelsPerWorld;
  if (!box || !Number.isFinite(shift) || Math.min(box.halfWidth, box.halfHeight) + shift <= 0) {
    return undefined;
  }
  const extent = skin.grid && projectedGridBox(skin.grid, frames.get(skin.grid.id)!, view);
  return {
    kind: skin.kind,
    cap: skin.cap,
    clip: extent && { x: extent.x, y: extent.y, ...extent.box },
    halfWidth: box.halfWidth + shift,
    halfHeight: box.halfHeight + shift,
    rotation: box.rotation,
    cornerRadius: Math.max(0, shift),
  };
}

function boundPoolDrips(enabled: ReadonlyMap<string, FieldObjectDefinition>) {
  const drips = new Set<string>();
  const visit = (object: FieldObjectDefinition) => {
    if (!enabled.has(object.id)) {
      return;
    }
    if (object.kind === 'group') {
      object.children.forEach(visit);
    } else if (
      object.kind === 'complex-field' &&
      object.producer.kind === 'emitter' &&
      object.appearance === 'pool-drip'
    ) {
      drips.add(object.id);
    }
  };
  for (const grid of enabled.values()) {
    if (grid.kind === 'grid' && grid.grid.solver === 'wave' && grid.appearance === 'pool-floor') {
      const binding = grid.grid.inputs.emitters;
      const source = binding && enabled.get(binding.object);
      if (source) {
        visit(source);
      }
    }
  }
  return drips;
}

/** Parent owns active mode and layer visibility; geometry uses accepted runtime poses. */
export function planSourceMarkers(
  document: FieldDocument,
  state: SpatialRuntimeState,
  livingRootId: string,
  selection: readonly string[],
  view: ViewTransform,
  faint = false,
  skins = false,
  objects = skins ? scenePresentationObjects(document, livingRootId, state) : undefined,
): SourceMarker[] {
  const frames = spatialWorldFrames(document.root, state);
  const materials = objects && boundPlateMaterials(objects);
  const drips = objects && boundPoolDrips(objects.enabled);
  const dripMirrors = drips?.size && document.symmetry ? mirrorImages(document.symmetry).slice(1) : [];
  const boundSkins = objects && !document.symmetry ? boundShapeSkins(objects.enabled, state) : undefined;
  const waveSkins =
    objects && boundWaveSkins(objects.enabled, frames, view, state, Boolean(document.symmetry));
  const cars = new Map<string, HatchbackSkin>();
  const elasticRocks = new Map<string, NonNullable<ReturnType<typeof elasticRock>>>();
  const skinnedRocks = new Set<string>();
  if (objects && !document.symmetry) {
    for (const grid of objects.enabled.values()) {
      if (grid.kind === 'grid' && grid.grid.solver === 'lbm' && grid.appearance === 'wind-tunnel') {
        for (const body of hatchbacksInTunnel(grid, objects.enabled, frames, state).bodies) {
          cars.set(body.id, projectHatchback(body, view));
        }
      }
      if (
        grid.kind === 'grid' &&
        grid.grid.solver === 'elastic' &&
        (grid.appearance === 'layered-ground' || grid.appearance === 'elastic-cross-section')
      ) {
        const rock = elasticRock(grid, objects.enabled, frames, state, view);
        if (rock) {
          elasticRocks.set(grid.id, rock);
          skinnedRocks.add(rock.id);
        }
      }
    }
  }
  const solar = objects && planSolarSkins(document.root, objects.enabled, frames, state, view);
  const selected = new Set(selection);
  const markers: SourceMarker[] = [];
  let ordinal = 0;
  const visit = (
    node: FieldObjectDefinition,
    enabled: boolean,
    covered: boolean,
    living: boolean,
    metal: boolean,
    skinnedGroup: boolean,
  ): void => {
    // An object a merge removed is gone with its subtree until Reset, like a disabled one, ordinals kept.
    enabled = enabled && node.enabled && !state.poses[node.id]?.removed;
    covered = covered || selected.has(node.id);
    living = living || node.id === livingRootId;
    metal = metal || (skins && (materials ? materials.has(node.id) : node.appearance === 'metal-plate'));
    if (node.kind === 'group') {
      const groupSkin = enabled && living && waveSkins?.get(node.id);
      const car = enabled && living && cars.get(node.id);
      if (groupSkin) {
        markers.push({
          ...groupSkin,
          id: node.id,
          selected: covered,
          label: '',
          color: sourceColorHex(node),
        });
      }
      if (car) {
        markers.push({
          ...viewWorldToCss(view, frames.get(node.id)!),
          id: node.id,
          selected: covered,
          label: '',
          color: sourceColorHex(node),
          car,
        });
      }
      node.children.forEach((child) =>
        visit(child, enabled, covered, living, metal, skinnedGroup || !!groupSkin || !!car),
      );
    } else if (living) {
      // Disabled leaves retain their ordinal, matching legacy numbering and avoiding enable-toggle renumbering.
      ordinal++;
      if (enabled && ((!skinnedGroup && !skinnedRocks.has(node.id)) || selected.has(node.id))) {
        const frame = frames.get(node.id)!;
        const formula = sourceFormula(node);
        const marker: SourceMarker = {
          id: node.id,
          ...viewWorldToCss(view, { x: frame.x, y: frame.y }),
          color: sourceColorHex(node),
          selected: covered,
          ...(faint ? { faint } : {}),
          label: String(ordinal),
          ...(formula && formula in sourceGlyphs ? { glyph: sourceGlyphs[formula] } : {}),
        };
        const waveSkin = waveSkins?.get(node.id);
        if (waveSkin) {
          markers.push({ ...marker, ...waveSkin, label: '' });
          return;
        }
        const metalPlate = metal ? projectedPlateBox(node, frame, view) : undefined;
        const boundBox = projectedBoundBox(node, frame, view, boundSkins?.get(node.id), frames);
        const bodySkin = solar?.get(node.id);
        const device = skins ? emitterSkin(document.root, node, frame) : undefined;
        const magneticStrength =
          skins && node.kind === 'field' && (formula === 'wire' || formula === 'dipole')
            ? spatialStrength(state, node.id, node.gain)
            : undefined;
        if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'elastic' &&
          (node.appearance === 'layered-ground' || node.appearance === 'elastic-cross-section')
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          const { point, nx, ny } = gridProjection(node, frame, view);
          const [i, j] = elasticSourceCell(node.grid);
          const params = node.grid.params;
          const source =
            params.sourceStrength !== 0 && i < nx - 0.5 && j < ny - 0.5
              ? { ...point(i, j), label: params.sourceKind >= 0.5 ? 'Fault slip' : 'Explosion' }
              : undefined;
          markers.push({
            ...marker,
            x,
            y,
            elastic: {
              terrain: { x, y, ...box },
              layered: node.appearance === 'layered-ground',
              source,
              ambient: params.pSpeed,
              ambientLiquid: params.sSpeed === 0,
              rock: elasticRocks.get(node.id),
            },
          });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'lbm' &&
          node.appearance === 'wind-tunnel'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          markers.push({ ...marker, x, y, tunnel: { x, y, ...box, inflow: node.grid.params.inflow } });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'gas-dynamics' &&
          node.appearance === 'glass-tube'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          const diaphragm = objects && sodDiaphragm(node, frame, objects.enabled, frames, state);
          const center = viewWorldToCss(view, frame);
          const snappedOffset =
            (x - center.x) * Math.cos(box.rotation) + (y - center.y) * Math.sin(box.rotation);
          markers.push({
            ...marker,
            x,
            y,
            glassTube: {
              ...box,
              gaugeMax: Math.max(node.grid.params.pressure, node.grid.inputs.pressure?.mapping.value ?? 0),
              ...(diaphragm !== undefined && { diaphragm: diaphragm * view.pixelsPerWorld - snappedOffset }),
            },
          });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'gray-scott' &&
          node.appearance === 'petri-dish'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          markers.push({
            ...marker,
            x,
            y,
            petriDish: { ...box, feed: node.grid.params.feed, kill: node.grid.params.kill },
          });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'fluid' &&
          node.grid.edges === 'reflect' &&
          node.appearance === 'heater-room'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          markers.push({ ...marker, x, y, heaterRoom: box });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'gas' &&
          node.appearance === 'gas-box'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          markers.push({ ...marker, x, y, gasBox: { ...box, count: node.grid.params.count } });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'quantum' &&
          node.appearance === 'quantum-apparatus'
        ) {
          markers.push({ ...marker, quantum: quantumApparatus(node, frame, view) });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'wave' &&
          node.appearance === 'pool-floor'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          markers.push({ ...marker, x, y, poolRim: box });
        } else if (drips?.has(node.id)) {
          const dripImages: ViewPoint[] = [];
          for (const image of dripMirrors) {
            const point = viewWorldToCss(view, mirrorPoint(frame, image));
            const alreadyDrawn = [marker, ...dripImages].some(
              ({ x, y }) => Math.hypot(x - point.x, y - point.y) < 0.5,
            );
            if (!alreadyDrawn) {
              dripImages.push(point);
            }
          }
          markers.push({ ...marker, drip: true, dripImages });
        } else if (boundBox) {
          const { kind, clip, ...box } = boundBox;
          if (kind === 'radiator') {
            markers.push({ ...marker, radiator: box });
          } else if (clip) {
            markers.push({ ...marker, boundWall: { ...box, kind, clip } });
          }
        } else if (device) {
          markers.push({ ...marker, device });
        } else if (metalPlate) {
          markers.push({ ...marker, metalPlate });
        } else if (bodySkin) {
          markers.push({ ...marker, solar: bodySkin });
        } else if (formula === 'wire' && magneticStrength !== undefined) {
          markers.push({ ...marker, wireCurrent: magneticStrength });
        } else if (formula === 'dipole' && magneticStrength) {
          const size = frame.size * view.pixelsPerWorld;
          markers.push({
            ...marker,
            magnet: {
              halfWidth: Math.max(12, size * 0.45),
              halfHeight: Math.max(6, size * 0.14),
              rotation: frame.rotation,
              northAtPositiveX: magneticStrength > 0,
            },
          });
        } else if (formula === 'wall') {
          // Same segment as the field: half-length 2.2 sizes, aimed by the frame plus the wobble.
          const angle = frame.rotation + wallWobble(state.time),
            reach = 2.2 * frame.size;
          const end = (sign: number) =>
            viewWorldToCss(view, {
              x: frame.x + sign * reach * Math.cos(angle),
              y: frame.y + sign * reach * Math.sin(angle),
            });
          markers.push({ ...marker, wall: [end(-1), end(1)] });
        } else {
          markers.push(marker);
        }
      }
    }
  };
  visit(document.root, true, false, false, false, false);
  return markers;
}

function hitGroupSkin(marker: SourceMarker, point: ViewPoint): boolean {
  if (marker.emitterBar) {
    const [a, b] = marker.emitterBar;
    const x = b.x - a.x,
      y = b.y - a.y;
    const along = Math.max(0, Math.min(1, ((point.x - a.x) * x + (point.y - a.y) * y) / (x * x + y * y)));
    return Math.hypot(point.x - a.x - along * x, point.y - a.y - along * y) <= emitterBarWidth / 2 + 1;
  }
  const outline = marker.glassLens?.outline;
  return (
    !!outline &&
    outline.every((a, index) => {
      const b = outline[(index + 1) % outline.length];
      return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) >= 0;
    })
  );
}

/** Hit markers and skins at their drawn CSS geometry, independent of backing DPR. */
export function hitSourceMarker(
  markers: readonly SourceMarker[],
  view: ViewTransform,
  cssPoint: ViewPoint,
): string | undefined {
  const { cssWidth, cssHeight } = view.raster;
  if (
    !Number.isFinite(cssPoint.x) ||
    !Number.isFinite(cssPoint.y) ||
    cssPoint.x < 0 ||
    cssPoint.x > cssWidth ||
    cssPoint.y < 0 ||
    cssPoint.y > cssHeight
  ) {
    return undefined;
  }
  let nearest: string | undefined,
    distanceSquared = 14 * 14;
  let hitSkin = false;
  let topPainted: string | undefined;
  for (const marker of markers) {
    const x = cssPoint.x - marker.x,
      y = cssPoint.y - marker.y;
    const distance = x ** 2 + y ** 2;
    if (marker.elastic) {
      const { source, rock, terrain } = marker.elastic;
      if (source && Math.hypot(cssPoint.x - source.x, cssPoint.y - source.y) <= 12) {
        hitSkin = true;
        topPainted = marker.id;
      } else if (
        rock &&
        hitsOrientedBox(cssPoint, terrain) &&
        (rock.circle
          ? Math.hypot(cssPoint.x - rock.box.x, cssPoint.y - rock.box.y) <= rock.box.halfWidth
          : hitsOrientedBox(cssPoint, rock.box))
      ) {
        hitSkin = true;
        topPainted = rock.id;
      }
      continue;
    }
    if (marker.car) {
      if (hitsHatchback(marker.car, cssPoint)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.tunnel) {
      const { halfWidth, halfHeight, rotation } = marker.tunnel;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      const u = x * cos + y * sin;
      const v = -x * sin + y * cos;
      if (
        (Math.abs(u) <= halfWidth && Math.abs(Math.abs(v) - halfHeight) <= 6) ||
        Math.hypot(u + halfWidth - 23, v) <= 16
      ) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.glassLens || marker.emitterBar) {
      if (hitGroupSkin(marker, cssPoint)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.device) {
      if (emitterSkinHit(marker.device, x, y)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.quantum) {
      if (hitQuantumSkin(cssPoint, marker.quantum)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.boundWall && !hitsOrientedBox(cssPoint, marker.boundWall.clip)) {
      continue;
    }
    const plate =
      marker.metalPlate ??
      marker.glassTube ??
      marker.petriDish ??
      marker.heaterRoom ??
      marker.gasBox ??
      marker.poolRim ??
      marker.radiator ??
      marker.boundWall ??
      marker.magnet;
    if (plate) {
      const cos = Math.cos(plate.rotation),
        sin = Math.sin(plate.rotation);
      const u = Math.abs(x * cos + y * sin),
        v = Math.abs(-x * sin + y * cos);
      const radius = marker.radiator?.cornerRadius ?? marker.boundWall?.cornerRadius ?? 0;
      const inside = radius
        ? Math.hypot(Math.max(0, u - plate.halfWidth + radius), Math.max(0, v - plate.halfHeight + radius)) <=
          radius
        : u <= plate.halfWidth && v <= plate.halfHeight;
      const rim =
        marker.glassTube || marker.petriDish || marker.heaterRoom || marker.gasBox || marker.poolRim;
      const insideRim =
        u >= plate.halfWidth - (marker.glassTube ? 12 : 5) ||
        v >= plate.halfHeight - (marker.glassTube ? 4 : 5);
      const inOuterRim =
        marker.petriDish &&
        Math.hypot(Math.max(0, u - plate.halfWidth), Math.max(0, v - plate.halfHeight)) <= 6;
      const onRoomWall = marker.heaterRoom && u <= plate.halfWidth + 6 && v <= plate.halfHeight + 6;
      if ((inside || inOuterRim || onRoomWall) && (!rim || insideRim)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      if (!rim || !marker.selected) {
        continue;
      }
    }
    if (marker.solar) {
      if (distance <= marker.solar.radius ** 2) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.drip) {
      if (distance <= 13 ** 2) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.wireCurrent !== undefined && distance <= 14 ** 2) {
      hitSkin = true;
      topPainted = marker.id;
    }
    if (distance <= (marker.faint ? 5 : 11) ** 2) {
      topPainted = marker.id;
    }
    if (distance <= distanceSquared) {
      nearest = marker.id;
      distanceSquared = distance;
    }
  }
  return hitSkin ? topPainted : nearest;
}

/**
 * What a canvas press on `leafId` does under the climb rule (docs/architecture.md, canvas editing). The chain runs from
 * the piece up through its groups, stopping below the living root. `covered`: the selection already holds one of them,
 * so a press keeps it and a click selects `next`, the next group out, or the piece again past the outermost group.
 * Otherwise a press selects the piece.
 */
export function climbSelection(
  document: FieldDocument,
  livingRootId: string,
  leafId: string,
  selection: readonly string[],
): { covered: boolean; next: string } {
  const living = document.root.children.find(({ id }) => id === livingRootId);
  const path = (node: FieldObjectDefinition): string[] | undefined => {
    if (node.id === leafId) {
      return [node.id];
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const found = path(child);
        if (found) {
          return [...found, node.id];
        }
      }
    }
    return undefined;
  };
  const below = (living && path(living)?.slice(0, -1)) ?? [];
  const chain = below.length ? below : [leafId];
  const held = chain.findIndex((id) => selection.includes(id));
  return held < 0 ? { covered: false, next: leafId } : { covered: true, next: chain[held + 1] ?? chain[0] };
}

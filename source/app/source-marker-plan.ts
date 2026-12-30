import { sourceColorHex } from '../colors';
import { compositionTransformPoint, inverseCompositionFrame, type CompositionFrame } from '../composition';
import { wallWobble } from '../field';
import { shapeDistance } from '../fields/shape-field';
import { gaugeHigh } from '../model/district-scene';
import {
  sceneGrids,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type GridFieldObject,
} from '../model/field-document';
import { blastSight } from '../model/gas-blast-scene';
import { gridCellAxes, gridLattice, quantumPacketCell, quantumScreenCell } from '../model/grid-field';
import { stormCloudEdge } from '../model/growth-scenes';
import { quakeGrid, type TownFelt } from '../model/quake-ground';
import type { ShapeProducer } from '../model/scalar-document';
import { mirrorImages, mirrorPoint } from '../model/symmetry';
import { landHeight, thunderGround, thunderMetres, thunderX } from '../model/thunder-scene';
import { surfaceLine, surfaceMark, surfacePole } from '../model/view-tilt';
import { viewCssToWorld, viewWorldToCss, type ViewPoint, type ViewTransform } from '../model/view-transform';
import { crystalCount } from '../runtime/grid-solvers/crystal';
import type { GridPoke } from '../runtime/grid-webgpu';
import {
  createSpatialState,
  enabledSourceLeaves,
  spatialStrength,
  spatialWorldFrames,
  type SpatialRuntimeState,
} from '../runtime/spatial-state';
import { windBodies, type WindBody } from '../runtime/wind-bodies';
import { emitterSkin, emitterSkinHit } from './emitter-skin';
import { boundWaveSkins, emitterBarWidth } from './lens-skin-plan';
import { hitsOptic, type OpticSkin } from './optic-skin';
import { quakeSkin } from './quake-skin';
import { hitQuantumSkin, hitsOrientedBox } from './quantum-skin';
import { boundPlateMaterials, projectedPlateBox, scenePresentationObjects } from './scene-callout-plan';
import type { SourceMarker } from './scene-presentation-overlay';
import { planSolarSkins } from './solar-skin-plan';
import { hitsWindBody, projectWindBody, windTunnelGrid } from './wind-skin';

/** Source type mark drawn before a marker's number; blobs and walls have none. */
const sourceGlyphs: Readonly<Record<string, string>> = {
  sink: '↓',
  vortex: '↻',
  noiseBlob: '~',
  wire: '⊙',
  dipole: '↔',
  well: '•',
  charge: '±',
  circle: '○',
  box: '□',
  capsule: '⬭',
  triangle: '△',
  lens: '⬮',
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
 * The marked source types among the enabled source leaves, as [type, mark] in mark-table order, for the marker key.
 * Same leaves as planSourceMarkers draws.
 */
export function sourceMarkTypes(
  document: FieldDocument,
  state: Pick<SpatialRuntimeState, 'poses'> | undefined,
  subtreeId: string,
): (readonly [type: string, glyph: string])[] {
  const enabled = new Set(enabledSourceLeaves(document.root, subtreeId, state).map(({ id }) => id));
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

const gasBoxCaption = (grid: GridFieldObject['grid']) =>
  grid.solver === 'crystal'
    ? `Glass box · ${crystalCount(grid).toLocaleString()} atoms`
    : `Glass box · ${grid.params.count.toLocaleString()} atoms`;

type BoundSkinKind = 'radiator' | 'quantum-wall' | 'quantum-barrier' | 'gas-partition' | 'hot-plate';
type BoundSkin = {
  kind: BoundSkinKind;
  offset: number;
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
        object.children.forEach((child) => visit(child, kind, childLevel, grid));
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
          skins.set(object.id, { kind, offset: Math.max(offset, prior?.offset ?? -Infinity), grid });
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
    } else if (solver === 'crystal' && inputs.heat) {
      const source = enabled.get(inputs.heat.object);
      if (source) {
        visit(source, 'hot-plate', inputs.heat.mapping.level, object);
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
        visit(potentialSource, 'quantum-barrier', 0, object);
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
    clip: extent && { x: extent.x, y: extent.y, ...extent.box },
    halfWidth: box.halfWidth + shift,
    halfHeight: box.halfHeight + shift,
    rotation: box.rotation,
    cornerRadius: Math.max(0, shift),
  };
}

/** A metal circle as a plate with round ends all the way, or a ring where another circle is cut out of it. */
function projectedMetalDisc(
  node: FieldObjectDefinition,
  frame: CompositionFrame,
  view: ViewTransform,
  cut?: CompositionFrame,
): SourceMarker['metalPlate'] {
  if (!isCircle(node)) {
    return undefined;
  }
  const radius = frame.size * view.pixelsPerWorld;
  return {
    halfWidth: radius,
    halfHeight: radius,
    rotation: 0,
    cornerRadius: radius,
    ...(cut && { hole: cut.size * view.pixelsPerWorld }),
  };
}

const isCircle = (node: FieldObjectDefinition) =>
  node.kind === 'field' && node.producer.kind === 'shape' && node.producer.shape === 'circle';

/** A circle with another cut out of its middle. */
function cutRing({ children }: FieldGroupDefinition, frames: ReadonlyMap<string, CompositionFrame>) {
  if (children.length !== 2 || !children.every((child) => child.enabled && isCircle(child))) {
    return undefined;
  }
  const [outer, inner] = children.map(({ id }) => ({ id, frame: frames.get(id)! }));
  const apart = Math.hypot(outer.frame.x - inner.frame.x, outer.frame.y - inner.frame.y);
  return apart < 1e-6 && inner.frame.size < outer.frame.size
    ? { outer: outer.id, inner: inner.id, hole: inner.frame }
    : undefined;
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

/** What each shape a Light grid binds is on the table; a group's members all are what the group is bound as. */
function boundOptics(root: FieldObjectDefinition): ReadonlyMap<string, OpticSkin['optic']> {
  const roles = new Map<string, OpticSkin['optic']>(),
    optics = new Map<string, OpticSkin['optic']>();
  const bind = (node: FieldObjectDefinition) => {
    if (node.kind === 'grid' && node.grid.solver === 'light') {
      const { glass, mirrors, lamp } = node.grid.inputs;
      for (const [input, optic] of [
        [glass, 'glass'],
        [mirrors, 'mirror'],
        [lamp, 'lamp'],
      ] as const) {
        if (input) {
          roles.set(input.object, optic);
        }
      }
    }
    if (node.kind === 'group') {
      node.children.forEach(bind);
    }
  };
  const visit = (node: FieldObjectDefinition, above?: OpticSkin['optic']) => {
    const optic = roles.get(node.id) ?? above;
    if (node.kind === 'group') {
      node.children.forEach((child) => visit(child, optic));
    } else if (optic) {
      optics.set(node.id, optic);
    }
  };
  bind(root);
  visit(root);
  return optics;
}

/** Parent owns active mode and layer visibility; geometry uses accepted runtime poses. */
export function planSourceMarkers(
  document: FieldDocument,
  state: SpatialRuntimeState,
  subtreeId: string,
  selection: readonly string[],
  view: ViewTransform,
  faint = false,
  skins = false,
  objects = skins ? scenePresentationObjects(document, subtreeId, state) : undefined,
  town?: TownFelt,
  forces = false,
): SourceMarker[] {
  const frames = spatialWorldFrames(document.root, state);
  const materials = objects && boundPlateMaterials(objects);
  const drips = objects && boundPoolDrips(objects.enabled);
  const dripMirrors = drips?.size && document.symmetry ? mirrorImages(document.symmetry).slice(1) : [];
  const boundSkins = objects && !document.symmetry ? boundShapeSkins(objects.enabled, state) : undefined;
  const waveSkins =
    objects && boundWaveSkins(objects.enabled, frames, view, state, Boolean(document.symmetry));
  const wind = new Map<string, WindBody>();
  // Objects the shader's own picture already shows: the land of a sea, and the town's and the Earth's own things, on
  // the moving ground.
  const pictured = new Set<string>();
  if (objects && !document.symmetry) {
    for (const grid of objects.enabled.values()) {
      const tunnel = windTunnelGrid(grid);
      if (tunnel) {
        windBodies(tunnel, objects.enabled, frames).forEach((body) => wind.set(body.id, body));
      }
    }
  }
  for (const node of objects?.enabled.values() ?? []) {
    if (node.kind === 'grid' && node.grid.solver === 'shallow-water') {
      const { ground } = node.grid.inputs;
      const appearance = ground && objects?.enabled.get(ground.object)?.appearance;
      if (ground && (appearance === 'beach' || appearance === 'turntable')) {
        pictured.add(node.id).add(ground.object);
      }
    }
  }
  for (const node of objects?.enabled.values() ?? []) {
    if (
      node.kind === 'grid' &&
      (node.appearance === 'filings-paper' || node.appearance === 'brake-lanes') &&
      node.grid.inputs.pieces
    ) {
      pictured.add(node.id).add(node.grid.inputs.pieces?.object ?? '');
    }
  }
  for (const node of objects?.enabled.values() ?? []) {
    if (
      node.kind === 'grid' &&
      [
        'nuclei-sheet',
        'reactor-core',
        'petrol-engine',
        'city-block',
        'bridge',
        'cooling-circuit',
        'towers',
        'tree',
        'strings',
        'tornado',
        'avalanche',
        'sand',
        'piston',
        'cloud-chamber',
        'ship',
        'glass-pane',
        'wine-glass',
        'glass-drop',
        'stressed-plastic',
        'electric-machine',
        'stirling-engine',
        'tokamak',
        'building',
        'plates',
        'steam-train',
        'machine-room',
        'earth-in-wind',
        'weather',
        'harbour',
        'storm-land',
      ].includes(node.appearance ?? '')
    ) {
      pictured.add(node.id);
    }
    if (
      node.appearance === 'mountain' ||
      node.appearance === 'microphone' ||
      node.appearance === 'pressure-gauge' ||
      node.appearance === 'storm-valley' ||
      node.appearance === 'radar-range'
    ) {
      pictured.add(node.id);
    }
    if (node.kind === 'grid' && (node.appearance === 'weather' || node.appearance === 'storm-land')) {
      pictured.add(node.grid.inputs.showers?.object ?? '');
    }
    if (node.kind === 'grid' && node.appearance === 'storm-plain') {
      pictured
        .add(node.id)
        .add(node.grid.inputs.conductor?.object ?? '')
        .add(node.grid.inputs.ground?.object ?? '');
    }
    if (node.kind === 'grid' && (node.appearance === 'storm-valley' || node.appearance === 'radar-range')) {
      pictured.add(node.grid.inputs.walls?.object ?? '');
    }
  }
  const quakes = objects && !document.symmetry ? quakeGrid(document.root) : undefined;
  if (quakes && objects?.enabled.has(quakes.id)) {
    for (const { id, appearance } of document.root.children) {
      if (appearance?.startsWith('quake-')) {
        pictured.add(id);
      }
    }
  }
  const solar = objects && planSolarSkins(document.root, objects.enabled, frames, state, view);
  const optics = skins ? boundOptics(document.root) : undefined;
  const selected = new Set(selection);
  const markers: SourceMarker[] = [];
  let ordinal = 0;
  // The outer circle of each ring that a Cut leaves of two, with where the inner one is.
  const rings = new Map<string, CompositionFrame>();
  const visit = (
    node: FieldObjectDefinition,
    enabled: boolean,
    covered: boolean,
    inSubtree: boolean,
    metal: boolean,
    skinnedGroup: boolean,
  ): void => {
    // An object a merge removed is gone with its subtree until Reset, like a disabled one, ordinals kept.
    enabled = enabled && node.enabled && !state.poses[node.id]?.removed;
    covered = covered || selected.has(node.id);
    inSubtree = inSubtree || node.id === subtreeId;
    const glassBody = enabled && inSubtree && waveSkins?.bodies.get(node.id);
    if (glassBody) {
      markers.push({
        id: node.id,
        x: glassBody.place[4],
        y: glassBody.place[5],
        selected: covered,
        label: '',
        color: sourceColorHex(node),
        glassBody,
      });
      if (node.kind !== 'group') {
        ordinal++;
        return;
      }
    }
    metal = metal || (skins && (materials ? materials.has(node.id) : node.appearance === 'metal-plate'));
    if (node.kind === 'group') {
      if (metal && node.aggregate?.kind === 'scalar' && node.aggregate.method === 'cut') {
        const ring = cutRing(node, frames);
        // Another cut has no metal picture: its first shape alone would cover what is cut out.
        metal = !!ring;
        if (ring) {
          rings.set(ring.outer, ring.hole);
          pictured.add(ring.inner);
        }
      }
      const groupSkin = enabled && inSubtree && waveSkins?.objects.get(node.id);
      const body = enabled && inSubtree && wind.get(node.id);
      if (groupSkin) {
        markers.push({
          ...groupSkin,
          id: node.id,
          selected: covered,
          label: '',
          color: sourceColorHex(node),
        });
      }
      if (body) {
        markers.push({
          ...viewWorldToCss(view, body.frame),
          id: node.id,
          selected: covered,
          label: '',
          color: sourceColorHex(node),
          wind: projectWindBody(body, view, covered),
        });
      }
      node.children.forEach((child) =>
        visit(
          child,
          enabled,
          covered,
          inSubtree,
          metal,
          skinnedGroup || !!groupSkin || !!body || pictured.has(node.id),
        ),
      );
    } else if (inSubtree) {
      // Disabled leaves retain their ordinal, matching legacy numbering and avoiding enable-toggle renumbering.
      ordinal++;
      if (enabled && ((!skinnedGroup && !pictured.has(node.id)) || selected.has(node.id))) {
        const frame = frames.get(node.id)!;
        const formula = sourceFormula(node);
        const sign =
          formula === 'charge' && node.kind === 'field'
            ? Math.sign(spatialStrength(state, node.id, node.gain))
            : undefined;
        const marker: SourceMarker = {
          id: node.id,
          ...surfaceMark(view, frame),
          color: sourceColorHex(node),
          selected: covered,
          ...(faint ? { faint } : {}),
          label: String(ordinal),
          ...(formula && formula in sourceGlyphs ? { glyph: sourceGlyphs[formula] } : {}),
          // A number behind its sign would read as how strong it is.
          ...(sign !== undefined && { label: '', glyph: sign < 0 ? '−' : sign > 0 ? '+' : '0' }),
          ...(skins && sign !== undefined && { charge: sign }),
        };
        const optic = optics?.get(node.id);
        if (optic && node.kind === 'field' && node.producer.kind === 'shape') {
          markers.push({
            ...marker,
            label: '',
            optic: {
              optic,
              shape: node.producer.shape,
              aspect: shapeAspect(node.producer),
              size: frame.size * view.pixelsPerWorld,
              rotation: frame.rotation,
            },
          });
          return;
        }
        // The light table itself is not a thing on it.
        if (skins && node.kind === 'grid' && node.grid.solver === 'light') {
          return;
        }
        const waveSkin = waveSkins?.objects.get(node.id);
        if (waveSkin) {
          markers.push({ ...marker, ...waveSkin, label: '' });
          return;
        }
        const metalPlate = metal
          ? (projectedPlateBox(node, frame, view) ??
            projectedMetalDisc(node, frame, view, rings.get(node.id)))
          : undefined;
        const boundBox = projectedBoundBox(node, frame, view, boundSkins?.get(node.id), frames);
        const bodySkin = solar?.get(node.id);
        const device = skins ? emitterSkin(document.root, node, frame, view) : undefined;
        const tunnel = skins ? windTunnelGrid(node) : undefined;
        const magneticStrength =
          skins && node.kind === 'field' && (formula === 'wire' || formula === 'dipole')
            ? spatialStrength(state, node.id, node.gain)
            : undefined;
        if (node.kind === 'grid' && node === quakes) {
          const { point, cellPixels } = gridProjection(node, frame, view);
          const { size } = node.grid;
          markers.push({
            ...marker,
            label: '',
            quake: quakeSkin(
              node,
              objects!.enabled,
              frames,
              (x, y) => point(x * size - 0.5, y * size - 0.5),
              cellPixels * size,
              forces,
              town,
            ),
          });
        } else if (tunnel) {
          // Its walls stand outside the picture, or in it (runtime/field-wind.ts).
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
            petriDish: box,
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
          (node.grid.solver === 'gas' || node.grid.solver === 'crystal') &&
          node.appearance === 'gas-box'
        ) {
          const { x, y, box } = projectedGridBox(node, frame, view);
          markers.push({ ...marker, x, y, gasBox: { ...box, caption: gasBoxCaption(node.grid) } });
        } else if (
          skins &&
          node.kind === 'grid' &&
          node.grid.solver === 'quantum' &&
          (node.appearance === 'quantum-apparatus' || node.appearance === 'quantum-stripes')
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
        } else if (skins && node.appearance === 'storm-cloud' && isCircle(node)) {
          markers.push({ ...marker, cloud: frame.size * view.pixelsPerWorld });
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

function segmentDistance(point: ViewPoint, [a, b]: readonly [ViewPoint, ViewPoint]): number {
  const x = b.x - a.x,
    y = b.y - a.y;
  const along = Math.max(0, Math.min(1, ((point.x - a.x) * x + (point.y - a.y) * y) / (x * x + y * y)));
  return Math.hypot(point.x - a.x - along * x, point.y - a.y - along * y);
}

function hitGroupSkin(marker: SourceMarker, point: ViewPoint): boolean {
  if (marker.emitterBar) {
    return segmentDistance(point, marker.emitterBar.ends) <= emitterBarWidth / 2 + 1;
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
    if (marker.quake) {
      continue;
    }
    if (marker.wind) {
      if (hitsWindBody(marker.wind, cssPoint)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.glassBody) {
      continue;
    }
    if (marker.glassLens || marker.emitterBar) {
      if (hitGroupSkin(marker, cssPoint)) {
        hitSkin = true;
        topPainted = marker.id;
      }
      continue;
    }
    if (marker.optic) {
      if (hitsOptic(marker.optic, x, y)) {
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
      const radius =
        marker.metalPlate?.cornerRadius ??
        marker.radiator?.cornerRadius ??
        marker.boundWall?.cornerRadius ??
        0;
      const inside = radius
        ? Math.hypot(Math.max(0, u - plate.halfWidth + radius), Math.max(0, v - plate.halfHeight + radius)) <=
          radius
        : u <= plate.halfWidth && v <= plate.halfHeight;
      const rim = marker.petriDish || marker.heaterRoom || marker.gasBox || marker.poolRim;
      const insideRim = u >= plate.halfWidth - 5 || v >= plate.halfHeight - 5;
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
    const body = marker.solar?.radius ?? marker.cloud;
    if (body !== undefined) {
      if (distance <= body ** 2) {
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

/** How far from a point source's centre, and from a body's edge, a press still takes it, in CSS pixels. */
const pointGrabCss = 22;
const bodyGrabCss = 6;
/** The hover ring stands this far off what it surrounds. */
const ringGapCss = 5;
const outlineRays = 96;

/** What a drag in the default tool moves, and the ring that shows it. All in CSS pixels. */
export type Grab = Readonly<{ id: string; ring: GrabRing }>;
export type GrabRing =
  | Readonly<{
      kind: 'box';
      x: number;
      y: number;
      halfWidth: number;
      halfHeight: number;
      rotation: number;
      cornerRadius: number;
    }>
  | Readonly<{ kind: 'outline' | 'line'; points: readonly ViewPoint[] }>;

const roundRing = ({ x, y }: ViewPoint, radius: number): GrabRing => ({
  kind: 'box',
  x,
  y,
  halfWidth: radius,
  halfHeight: radius,
  rotation: 0,
  cornerRadius: radius,
});

/** A box ring laid on the tilted surface: its sides in CSS pixels, its place in the world. */
function surfaceBox(
  view: ViewTransform,
  { x, y, rotation }: CompositionFrame,
  halfWidth: number,
  halfHeight: number,
  round: number,
) {
  const cos = Math.cos(rotation) / view.pixelsPerWorld,
    sin = Math.sin(rotation) / view.pixelsPerWorld;
  return surfaceLine(view, (share) => {
    const angle = 2 * Math.PI * share,
      across = Math.sign(Math.cos(angle)) * (halfWidth - round) + round * Math.cos(angle),
      down = Math.sign(Math.sin(angle)) * (halfHeight - round) + round * Math.sin(angle);
    return { x: x + across * cos - down * sin, y: y + across * sin + down * cos };
  });
}

/** Fields that fill the view, so there is no thing to take hold of; a grid's simulation stays put too. */
function fillsView(node: Exclude<FieldObjectDefinition, FieldGroupDefinition>): boolean {
  if (node.kind === 'grid') {
    return true;
  }
  const { producer } = node;
  return (
    producer.kind === 'painted' ||
    (producer.kind === 'influence' &&
      ['noise', 'fractal', 'wave', 'reverseWave', 'verticalWave'].includes(producer.formula)) ||
    (producer.kind === 'velocity' && (producer.kernel === 'uniform' || producer.kernel === 'curl')) ||
    (producer.kind === 'complex-wave' && producer.geometry === 'plane')
  );
}

const shapeAspect = (shape: ShapeProducer) => (shape.shape === 'circle' ? 1 : shape.aspect);
const combineOf = (node: FieldGroupDefinition | undefined) =>
  node?.aggregate?.kind === 'scalar' ? node.aggregate.method : undefined;

/** World distance into a shape or a hard combination of shapes, negative outside; undefined for anything else. */
function bodyDepth(
  node: FieldObjectDefinition,
  frames: ReadonlyMap<string, CompositionFrame>,
  world: ViewPoint,
): number | undefined {
  if (node.kind === 'group') {
    const depths = node.children
      .filter(({ enabled }) => enabled)
      .map((child) => bodyDepth(child, frames, world));
    if (!depths.length || !depths.every((depth) => depth !== undefined)) {
      return undefined;
    }
    switch (combineOf(node)) {
      case 'union':
        return Math.max(...depths);
      case 'intersection':
        return Math.min(...depths);
      case 'cut':
        return Math.min(depths[0], ...depths.slice(1).map((depth) => -depth));
      default:
        return undefined;
    }
  }
  if (node.kind !== 'field' || node.producer.kind !== 'shape') {
    return undefined;
  }
  const { producer } = node,
    frame = frames.get(node.id)!,
    local = compositionTransformPoint(inverseCompositionFrame(frame), world.x, world.y);
  return (
    frame.size * shapeDistance(producer.shape, shapeAspect(producer), local.x - 0.5, local.y - 0.5) +
    node.offset
  );
}

/** The discs in a group that count, however deep. */
function discsIn(node: FieldGroupDefinition): readonly FieldObjectDefinition[] {
  return node.children
    .filter(({ enabled }) => enabled)
    .flatMap((child) =>
      child.kind === 'group'
        ? discsIn(child)
        : child.kind === 'field' && child.producer.kind === 'shape' && child.producer.shape === 'circle'
          ? [child]
          : [],
    );
}

type Bounds = Readonly<{ left: number; right: number; top: number; bottom: number }>;
function bodyBounds(node: FieldObjectDefinition, frames: ReadonlyMap<string, CompositionFrame>): Bounds {
  if (node.kind === 'group') {
    const parts = node.children.filter(({ enabled }) => enabled).map((child) => bodyBounds(child, frames));
    const method = combineOf(node);
    if (method === 'cut') {
      return parts[0];
    }
    const [low, high] = method === 'intersection' ? [Math.max, Math.min] : [Math.min, Math.max];
    return {
      left: low(...parts.map(({ left }) => left)),
      right: high(...parts.map(({ right }) => right)),
      top: low(...parts.map(({ top }) => top)),
      bottom: high(...parts.map(({ bottom }) => bottom)),
    };
  }
  const { x, y, size } = frames.get(node.id)!;
  const reach =
    node.kind === 'field' && node.producer.kind === 'shape'
      ? size * (node.producer.shape === 'circle' ? 1 : Math.hypot(1, shapeAspect(node.producer)))
      : size;
  return { left: x - reach, right: x + reach, top: y - reach, bottom: y + reach };
}

/** The low part of a storm cloud as it is drawn, wherever its discs were moved: they reach far past the view. */
function cloudOutline(
  disc: FieldObjectDefinition,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): GrabRing {
  const { x, y } = frames.get(disc.id)!;
  return {
    kind: 'outline',
    points: stormCloudEdge.map((at) =>
      viewWorldToCss(view, { x: at.x + x - disc.frame.x, y: at.y + y - disc.frame.y }),
    ),
  };
}

/**
 * A mountain's edge as it is drawn: its cliffs and ledges, down to the ground. Its shapes are smooth and go on below.
 */
function mountainOutline({ x, size }: CompositionFrame, view: ViewTransform): GrabRing {
  const mountain = [{ x: thunderX(x), size }];
  // Wider than any foot; only what stands above the ground is kept.
  const heights = Array.from({ length: 201 }, (_, k) => {
    const at = mountain[0].x + (8 * k - 800) * size;
    return { at, up: landHeight(mountain, at) };
  });
  const first = heights.findIndex(({ up }) => up > 0),
    last = heights.findLastIndex(({ up }) => up > 0);
  return {
    kind: 'outline',
    points: heights
      .slice(first - 1, last + 2)
      .map(({ at, up }) =>
        viewWorldToCss(view, { x: at / thunderMetres + 0.5, y: thunderGround - up / thunderMetres }),
      ),
  };
}

/** A combined body's outer edge, found by stepping in from outside along rays to its middle. */
function bodyOutline(
  node: FieldGroupDefinition,
  frames: ReadonlyMap<string, CompositionFrame>,
  view: ViewTransform,
): GrabRing {
  if (node.appearance === 'mountain') {
    return mountainOutline(frames.get(node.id)!, view);
  }
  if (node.appearance === 'storm-cloud') {
    return cloudOutline(node.children[0], frames, view);
  }
  const { left, right, top, bottom } = bodyBounds(node, frames);
  const x = (left + right) / 2,
    y = (top + bottom) / 2,
    pixel = 1 / view.pixelsPerWorld;
  const points: ViewPoint[] = [];
  for (let ray = 0; ray < outlineRays; ray++) {
    const angle = (2 * Math.PI * ray) / outlineRays,
      cos = Math.cos(angle),
      sin = Math.sin(angle);
    let radius = Math.hypot(right - left, bottom - top) / 2;
    while (radius > 0) {
      const gap = -bodyDepth(node, frames, { x: x + radius * cos, y: y + radius * sin })!;
      if (gap <= 0) {
        break;
      }
      radius -= Math.max(gap, pixel);
    }
    if (radius > 0) {
      const edge = radius + ringGapCss * pixel;
      points.push(viewWorldToCss(view, { x: x + edge * cos, y: y + edge * sin }));
    }
  }
  return { kind: 'outline', points };
}

/** What a scene says about dragging its objects, by id; see `grabAt`. */
export type GrabRules = Readonly<{ fixed?: readonly string[]; whole?: readonly string[] }>;

/**
 * The object a drag in the default tool takes at `cssPoint`. It reads the scene rather than its markers, so it also
 * works when the Look hides objects; `markers` only adds the reach of drawn skins. A built-up body (a lens, a wing, a
 * car) and a wave front of more than two emitters move whole. `fixed` names what the scene keeps in place, `whole` its
 * groups of discs about one middle that move as one. While a drag holds `held`, the answer is that object wherever the
 * pointer is.
 */
export function grabAt(
  document: FieldDocument,
  state: Pick<SpatialRuntimeState, 'poses' | 'update' | 'time'>,
  view: ViewTransform,
  cssPoint: ViewPoint,
  markers: readonly SourceMarker[] = [],
  { fixed = [], whole = [] }: GrabRules = {},
  held?: string,
): Grab | undefined {
  const frames = spatialWorldFrames(document.root, state);
  const world = viewCssToWorld(view, cssPoint);
  const centre = (id: string) => surfaceMark(view, frames.get(id)!);
  const fromCentre = (id: string) => {
    const { x, y } = centre(id);
    return Math.hypot(cssPoint.x - x, cssPoint.y - y);
  };
  // How deep the pointer is in a body, also in what is drawn of it behind the plane it lies in.
  const depthIn = (node: FieldObjectDefinition) => {
    const depths = blastSight(node.appearance, world).flatMap((at) => bodyDepth(node, frames, at) ?? []);
    return depths.length ? Math.max(...depths) : undefined;
  };
  let nearest = Infinity;
  let found: { id: string; ring: () => GrabRing } | undefined;
  // Later objects draw on top, so they win a tie; inside a body or skin the gap is 0.
  const offer = (id: string, gap: number, reach: number, ring: () => GrabRing) => {
    if (held === undefined ? gap <= reach && gap <= nearest : id === held) {
      nearest = gap;
      found = { id, ring };
    }
  };
  const visit = (node: FieldObjectDefinition, parent?: FieldGroupDefinition): void => {
    if (!node.enabled || state.poses[node.id]?.removed || fixed.includes(node.id)) {
      return;
    }
    if (view.tilt && node.appearance === 'pressure-gauge') {
      // A house may hide its foot, so its head is what one takes.
      const { head } = surfacePole(view, frames.get(node.id)!, gaugeHigh);
      const gap = Math.hypot(cssPoint.x - head.x, cssPoint.y - head.y);
      // It stands before the houses.
      offer(node.id, gap <= pointGrabCss ? 0 : gap, pointGrabCss, () => roundRing(head, 9 + ringGapCss));
      return;
    }
    if (node.kind === 'group') {
      const method = combineOf(node);
      // A union lists separate things, such as the walls beside a slit; one inside another union is one of them.
      if (
        method === 'cut' ||
        method === 'intersection' ||
        (method === 'union' && combineOf(parent) === 'union')
      ) {
        const depth = depthIn(node);
        if (depth !== undefined) {
          offer(node.id, Math.max(0, -depth * view.pixelsPerWorld), bodyGrabCss, () =>
            bodyOutline(node, frames, view),
          );
          return;
        }
      }
      // Drips are drawn as separate things, so they move one by one.
      const front = node.children.filter(
        (child) =>
          child.enabled &&
          child.kind === 'complex-field' &&
          child.producer.kind === 'emitter' &&
          child.appearance !== 'pool-drip',
      );
      if (front.length > 2) {
        offer(node.id, Math.min(...front.map(({ id }) => fromCentre(id))), pointGrabCss, () => ({
          kind: 'line',
          points: front.map(({ id }) => centre(id)),
        }));
        return;
      }
      const discs = whole.includes(node.id) ? discsIn(node) : [];
      if (discs.length) {
        const widest = discs.reduce((a, b) => (frames.get(a.id)!.size >= frames.get(b.id)!.size ? a : b));
        const radius = frames.get(widest.id)!.size * view.pixelsPerWorld;
        offer(node.id, Math.max(0, fromCentre(widest.id) - radius), bodyGrabCss, () =>
          roundRing(centre(widest.id), radius + ringGapCss),
        );
        return;
      }
      node.children.forEach((child) => visit(child, node));
      return;
    }
    if (fillsView(node)) {
      return;
    }
    const frame = frames.get(node.id)!;
    if (node.kind === 'field' && node.producer.kind === 'shape') {
      const { shape } = node.producer;
      const halfWidth = frame.size * shapeAspect(node.producer) + node.offset,
        halfHeight = frame.size + node.offset;
      // A shape sunk below its own edge has no body to press; its centre stands for it.
      if (halfWidth > 0 && halfHeight > 0) {
        const depth = depthIn(node)!;
        offer(node.id, Math.max(0, -depth * view.pixelsPerWorld), bodyGrabCss, () => {
          const width = halfWidth * view.pixelsPerWorld + ringGapCss,
            height = halfHeight * view.pixelsPerWorld + ringGapCss,
            round = shape === 'circle' || shape === 'capsule' ? Math.min(width, height) : ringGapCss,
            onSurface = surfaceBox(view, frame, width, height, round);
          if (onSurface) {
            return { kind: 'outline', points: onSurface };
          }
          return {
            kind: 'box',
            ...centre(node.id),
            halfWidth: width,
            halfHeight: height,
            rotation: frame.rotation,
            cornerRadius: round,
          };
        });
        return;
      }
    }
    const marker = markers.find(({ id }) => id === node.id);
    if (marker?.wall) {
      const wall = marker.wall;
      offer(node.id, segmentDistance(cssPoint, wall), bodyGrabCss, () => ({ kind: 'line', points: wall }));
      return;
    }
    const onSkin = marker && hitSourceMarker([marker], view, cssPoint) === node.id;
    offer(node.id, onSkin ? 0 : fromCentre(node.id), pointGrabCss, () =>
      marker?.magnet
        ? {
            kind: 'box',
            x: marker.x,
            y: marker.y,
            rotation: marker.magnet.rotation,
            halfWidth: marker.magnet.halfWidth + ringGapCss,
            halfHeight: marker.magnet.halfHeight + ringGapCss,
            cornerRadius: ringGapCss,
          }
        : roundRing(
            centre(node.id),
            Math.max(marker?.solar?.radius ?? 0, marker?.device ? 16 : 9) + ringGapCss,
          ),
    );
  };
  visit(document.root);
  return found && { id: found.id, ring: found.ring() };
}

/** What a grid reads only when it starts, so moving it shows after a restart. A quantum packet has long since passed
 * its walls and potential, so those count too. */
const startRoles: Readonly<Partial<Record<GridFieldObject['grid']['solver'], readonly string[]>>> = {
  'gas-dynamics': ['density', 'pressure'],
  quantum: ['walls', 'potential'],
  elastic: ['quake'],
};
const anyStartRoles: readonly string[] = ['initial', 'seed', 'excited', 'refractory'];

/** The grids to restart after `id` moved for the move to show. */
export function gridsStartedBy(document: FieldDocument, id: string): string[] {
  const nodes: FieldObjectDefinition[] = [];
  // Everything the move carries, and every group whose value it changes.
  const moved = new Set<string>();
  const visit = (node: FieldObjectDefinition, carried: boolean): boolean => {
    nodes.push(node);
    carried ||= node.id === id;
    const holds = node.kind === 'group' && node.children.map((child) => visit(child, carried)).includes(true);
    if (carried || holds) {
      moved.add(node.id);
    }
    return carried || holds;
  };
  visit(document.root, false);
  return nodes.flatMap((node) =>
    node.kind === 'grid' &&
    // A gas with a shock fills its density region again before each.
    !node.grid.params.shock &&
    [...anyStartRoles, ...(startRoles[node.grid.solver] ?? [])].some((role) =>
      moved.has(node.grid.inputs[role]?.object ?? ''),
    )
      ? [node.id]
      : [],
  );
}

/** The rings of a gas with a shock that `id` is or carries: the gas, and a bubble as large as each. */
export function bubblesMovedBy(
  document: FieldDocument,
  id: string,
): readonly Readonly<{ grid: string; pokes: readonly GridPoke[] }>[] {
  const frames = spatialWorldFrames(document.root, createSpatialState(document.root)),
    moved = new Set(enabledSourceLeaves(document.root, id).map((leaf) => leaf.id));
  return sceneGrids(document).flatMap(({ node, running }) => {
    const { inputs, params } = node.grid,
      rings =
        running && params.shock && inputs.density
          ? enabledSourceLeaves(document.root, inputs.density.object)
          : [],
      pokes = rings
        .filter((ring) => moved.has(ring.id))
        .map((ring) => {
          const { x, y, size } = frames.get(ring.id)!;
          return { x, y, amplitude: size / params.burstRadius };
        });
    return pokes.length ? [{ grid: node.id, pokes }] : [];
  });
}

/**
 * What a canvas press on `leafId` does under the climb rule (docs/architecture.md, canvas editing). The chain runs from
 * the piece up through its groups, stopping below the scene root. `covered`: the selection already holds one of them,
 * so a press keeps it and a click selects `next`, the next group out, or the piece again past the outermost group.
 * Otherwise a press selects the piece.
 */
export function climbSelection(
  document: FieldDocument,
  leafId: string,
  selection: readonly string[],
): { covered: boolean; next: string } {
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
  const below = path(document.root)?.slice(0, -1) ?? [];
  const chain = below.length ? below : [leafId];
  const held = chain.findIndex((id) => selection.includes(id));
  return held < 0 ? { covered: false, next: leafId } : { covered: true, next: chain[held + 1] ?? chain[0] };
}

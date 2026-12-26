import { validateCompositionFrame, type CompositionFrame } from '../composition';
import type { FieldObjectDefinition } from './field-document';
import type { ViewPoint } from './view-transform';

export const objectAppearances = [
  { id: 'metal-plate', name: 'Metal plate' },
  { id: 'glass-tube', name: 'Glass tube' },
  { id: 'beach', name: 'Beach' },
  { id: 'glass-lens', name: 'Glass skin' },
  { id: 'emitter-bar', name: 'Emitter bar' },
  { id: 'gravity-star', name: 'Star' },
  { id: 'gravity-planet', name: 'Planet' },
  { id: 'petri-dish', name: 'Petri dish' },
  { id: 'heater-room', name: 'Room' },
  { id: 'furnished-room', name: 'Furnished room' },
  { id: 'radiator', name: 'Radiator' },
  { id: 'campfire', name: 'Campfire' },
  { id: 'growth-scene', name: 'Storm or frost' },
  { id: 'storm-cloud', name: 'Storm cloud' },
  { id: 'lightning-rod', name: 'Lightning rod' },
  { id: 'house', name: 'House' },
  { id: 'tree', name: 'Tree' },
  { id: 'ice-seed', name: 'Ice seed' },
  { id: 'quantum-apparatus', name: 'Electron gun and detector' },
  { id: 'quantum-wall', name: 'Stone wall' },
  { id: 'quantum-barrier', name: 'Glowing barrier' },
  { id: 'emitter-device', name: 'Radio or speaker' },
  { id: 'gas-box', name: 'Glass box' },
  { id: 'gas-partition', name: 'Metal partition' },
  { id: 'hot-plate', name: 'Hot plate' },
  { id: 'pool-floor', name: 'Tiled pool' },
  { id: 'pool-drip', name: 'Drip' },
  { id: 'ising-sites', name: 'Ising sites' },
  { id: 'wind-tunnel', name: 'Wind tunnel' },
  { id: 'stirred-bowl', name: 'Stirred bowl' },
  { id: 'filings-paper', name: 'Iron filings on paper' },
  { id: 'bar-magnet', name: 'Bar magnet' },
  { id: 'compass', name: 'Compass' },
  { id: 'quake-origin', name: 'Quake origin' },
  { id: 'quake-house', name: 'House' },
  { id: 'quake-tower', name: 'Tall building' },
  { id: 'quake-seismograph', name: 'Seismograph' },
  { id: 'turntable', name: 'Tank on a turntable' },
  { id: 'water-tank', name: 'Water tank' },
  { id: 'water-table', name: 'Tap and table' },
  { id: 'liquid-jar', name: 'Jar' },
  { id: 'lava-lamp', name: 'Lava lamp' },
  { id: 'stove', name: 'Stove' },
  { id: 'window', name: 'Window' },
  { id: 'heat-sink', name: 'Heat sink' },
  { id: 'cloak-plate', name: 'Metal plate' },
  { id: 'crate', name: 'Crate' },
  { id: 'beach-ball', name: 'Beach ball' },
  { id: 'drinking-glass', name: 'Drinking glass' },
  { id: 'table', name: 'Table' },
  { id: 'tap', name: 'Tap' },
  { id: 'wind-wing', name: 'Wing' },
  { id: 'wind-post', name: 'Post' },
  { id: 'wind-van', name: 'Box van' },
  { id: 'wind-car', name: 'Smooth car' },
  { id: 'wind-ball', name: 'Spinning ball' },
] as const;
export type ObjectAppearance = (typeof objectAppearances)[number]['id'];

export const decorKinds = [
  { id: 'battery', name: 'Battery' },
  { id: 'wires', name: 'Wires' },
] as const;
export type DecorKind = (typeof decorKinds)[number]['id'];
export type DecorProp = Readonly<{
  id: string;
  name: string;
  kind: DecorKind;
  frame: CompositionFrame;
  /** Ordered points in the wire's local frame. */
  route?: readonly ViewPoint[];
}>;

/** The room skin's °C for a Fluid grid's temperature, -1..1; 0 is comfortable. */
export const roomCelsius = { zero: 22, perUnit: 14, chilly: 18, hot: 26 } as const;
/** The room skin's figure and seat in shares of the air's width; heights stand on the floor. */
export const roomLayout = {
  person: { height: 0.3, seatedHeight: 0.24, headToChest: 0.09 },
  sofa: { x: 0.5, width: 0.36, height: 0.152, seat: 0.12 },
} as const;
/** Where the room's person feels the air, standing on its floor or seated on the sofa at world `x`. */
export function roomPersonSpot(
  air: Readonly<{ left: number; right: number; floor: number }>,
  x: number,
): Readonly<{ x: number; y: number; seated: boolean }> {
  const width = air.right - air.left;
  const { person, sofa } = roomLayout;
  const inside = Math.max(air.left + 0.05 * width, Math.min(air.right - 0.05 * width, x));
  const seated = Math.abs((inside - air.left) / width - sofa.x) < sofa.seat;
  const height = (seated ? person.seatedHeight : person.height) - person.headToChest;
  return { x: inside, y: air.floor - height * width, seated };
}

export type PoissonPlateRole = 'conductor' | 'ground';
export const sodFronts = ['expansion', 'contact', 'shock'] as const;
export type SodFront = (typeof sodFronts)[number];
/** Tube-relative pressure taps along the centreline. */
export const sodGaugePositions = [0.11, 0.89] as const;
export type SodPressure = Readonly<{ grid: string; values: readonly [number, number] }>;
export type BeachDepths = Readonly<{
  grid: string;
  row: number;
  deep?: Readonly<{ column: number; depth: number }>;
  shallow?: Readonly<{ column: number; depth: number }>;
}>;
export type SceneCallout = Readonly<{
  id: string;
  text: string;
  anchor:
    | Readonly<{ kind: 'world'; point: ViewPoint }>
    | Readonly<{ kind: 'object'; object: string }>
    | Readonly<{ kind: 'sod-front'; grid: string; front: SodFront }>
    | Readonly<{ kind: 'lens-focus'; grid: string }>
    | Readonly<{ kind: 'poisson-plate'; grid: string; role: PoissonPlateRole; unit?: 'V' }>;
}>;

const finitePoint = (value: ViewPoint): boolean =>
  !!value && Number.isFinite(value.x) && Number.isFinite(value.y);

export function calloutObject(callout: SceneCallout): string | undefined {
  const { anchor } = callout;
  return anchor.kind === 'object' ? anchor.object : 'grid' in anchor ? anchor.grid : undefined;
}

export function validateSceneCallouts(
  callouts: readonly SceneCallout[],
  sceneObject: (id: string) => FieldObjectDefinition | undefined,
): void {
  if (!Array.isArray(callouts) || callouts.length > 3) {
    throw Error('A scene allows up to three ordered callouts');
  }
  const ids = new Set<string>();
  for (const callout of callouts) {
    const { id, text, anchor } = callout ?? {};
    if (
      !id ||
      typeof id !== 'string' ||
      id.length > 128 ||
      ids.has(id) ||
      typeof text !== 'string' ||
      text.length > 128 ||
      !anchor
    ) {
      throw Error('Invalid scene callout');
    }
    ids.add(id);
    switch (anchor.kind) {
      case 'world':
        if (!finitePoint(anchor.point) || !text.trim()) {
          throw Error('Invalid fixed callout');
        }
        break;
      case 'object':
        if (typeof anchor.object !== 'string' || !sceneObject(anchor.object) || !text.trim()) {
          throw Error('Callout must refer to a scene object');
        }
        break;
      case 'poisson-plate':
        if (
          typeof anchor.grid !== 'string' ||
          sceneObject(anchor.grid)?.kind !== 'grid' ||
          (anchor.role !== 'conductor' && anchor.role !== 'ground') ||
          (anchor.unit !== undefined && anchor.unit !== 'V')
        ) {
          throw Error('Invalid Poisson plate callout');
        }
        break;
      case 'lens-focus': {
        const grid = sceneObject(anchor.grid);
        if (grid?.kind !== 'grid' || grid.grid.solver !== 'wave' || !text.trim()) {
          throw Error('Invalid lens focus callout');
        }
        break;
      }
      case 'sod-front':
        if (
          typeof anchor.grid !== 'string' ||
          sceneObject(anchor.grid)?.kind !== 'grid' ||
          !sodFronts.includes(anchor.front) ||
          !text.trim()
        ) {
          throw Error('Invalid Sod front callout');
        }
        break;
      default:
        throw Error('Unknown scene callout anchor');
    }
  }
}

export function copySceneCallout(
  { id, text, anchor }: SceneCallout,
  ids?: ReadonlyMap<string, string>,
): SceneCallout {
  switch (anchor.kind) {
    case 'world':
      return { id, text, anchor: { kind: 'world', point: { x: anchor.point.x, y: anchor.point.y } } };
    case 'object':
      return { id, text, anchor: { kind: 'object', object: ids?.get(anchor.object) ?? anchor.object } };
    case 'poisson-plate':
      return {
        id,
        text,
        anchor: {
          kind: 'poisson-plate',
          grid: ids?.get(anchor.grid) ?? anchor.grid,
          role: anchor.role,
          ...(anchor.unit === undefined ? {} : { unit: anchor.unit }),
        },
      };
    case 'lens-focus':
      return { id, text, anchor: { ...anchor, grid: ids?.get(anchor.grid) ?? anchor.grid } };
    case 'sod-front':
      return {
        id,
        text,
        anchor: { kind: 'sod-front', grid: ids?.get(anchor.grid) ?? anchor.grid, front: anchor.front },
      };
  }
}

export function validateObjectAppearance(value: ObjectAppearance): void {
  if (!objectAppearances.some(({ id }) => id === value)) {
    throw Error('Unknown object appearance');
  }
}

export function validateDecorProp(prop: DecorProp): void {
  if (
    !prop ||
    typeof prop.id !== 'string' ||
    prop.id.trim() !== prop.id ||
    !prop.id ||
    prop.id.length > 128 ||
    typeof prop.name !== 'string' ||
    !prop.name.trim() ||
    prop.name.length > 256 ||
    !decorKinds.some(({ id }) => id === prop.kind)
  ) {
    throw Error('Invalid decorative prop');
  }
  validateCompositionFrame(prop.frame);
  if (
    prop.route !== undefined &&
    (prop.kind !== 'wires' ||
      !Array.isArray(prop.route) ||
      prop.route.length < 2 ||
      prop.route.length > 8 ||
      !prop.route.every(finitePoint))
  ) {
    throw Error('A wire route requires two to eight finite points');
  }
}

export function validateDecorProps(props: readonly DecorProp[]): void {
  if (!Array.isArray(props)) {
    throw Error('Decorative props must be ordered');
  }
  const ids = new Set<string>();
  for (const prop of props) {
    validateDecorProp(prop);
    if (ids.has(prop.id)) {
      throw Error('Duplicate decorative prop id');
    }
    ids.add(prop.id);
  }
}

export function copyDecorProp({ id, name, kind, frame, route }: DecorProp): DecorProp {
  const { x, y, size, rotation } = frame;
  return {
    id,
    name,
    kind,
    frame: { x, y, size, rotation },
    ...(route && { route: route.map(({ x, y }) => ({ x, y })) }),
  };
}

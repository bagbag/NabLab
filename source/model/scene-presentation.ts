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
  { id: 'small-body', name: 'Small body' },
  { id: 'dark-body', name: 'Dark body' },
  { id: 'flyby', name: 'Flyby' },
  { id: 'lagrange-points', name: 'Lagrange points' },
  { id: 'tidal-moon', name: 'Loose moon' },
  { id: 'petri-dish', name: 'Petri dish' },
  { id: 'heater-room', name: 'Room' },
  { id: 'furnished-room', name: 'Furnished room' },
  { id: 'house', name: 'House cut open' },
  { id: 'radiator', name: 'Radiator' },
  { id: 'campfire', name: 'Campfire' },
  { id: 'growth-scene', name: 'Frost' },
  { id: 'storm-plain', name: 'Plain under a storm' },
  { id: 'storm-cloud', name: 'Storm cloud' },
  { id: 'radio-mast', name: 'Radio mast' },
  { id: 'church', name: 'Church' },
  { id: 'ice-seed', name: 'Ice seed' },
  { id: 'quantum-apparatus', name: 'Electron gun and detector' },
  { id: 'quantum-stripes', name: 'Electron gun and stripes' },
  { id: 'quantum-wall', name: 'Stone wall' },
  { id: 'quantum-barrier', name: 'Glowing barrier' },
  { id: 'emitter-device', name: 'Radio or speaker' },
  { id: 'antenna', name: 'Antenna' },
  { id: 'speaker', name: 'Speaker' },
  { id: 'gas-box', name: 'Glass box' },
  { id: 'gas-partition', name: 'Metal partition' },
  { id: 'hot-plate', name: 'Hot plate' },
  { id: 'pool-floor', name: 'Tiled pool' },
  { id: 'pool-drip', name: 'Drip' },
  { id: 'water-lens', name: 'Hump of water' },
  { id: 'ising-sites', name: 'Ising sites' },
  { id: 'wind-tunnel', name: 'Wind tunnel' },
  { id: 'open-space', name: 'Open space' },
  { id: 'stirred-bowl', name: 'Stirred bowl' },
  { id: 'piston', name: 'Cylinder with a piston' },
  { id: 'city-block', name: 'City block' },
  { id: 'bridge', name: 'Bridge' },
  { id: 'glass-pane', name: 'Glass pane' },
  { id: 'wine-glass', name: 'Wine glass' },
  { id: 'glass-drop', name: 'Glass drop' },
  { id: 'stressed-plastic', name: 'Clear plastic' },
  { id: 'stirling-engine', name: 'Stirling engine' },
  { id: 'tokamak', name: 'Fusion reactor' },
  { id: 'electric-machine', name: 'Electric machine' },
  { id: 'building', name: 'Building' },
  { id: 'plates', name: 'Two plates' },
  { id: 'steam-train', name: 'Steam train' },
  { id: 'machine-room', name: 'Room with two machines' },
  { id: 'earth-in-wind', name: 'Earth in the solar wind' },
  { id: 'cooling-circuit', name: 'Cooling circuit' },
  { id: 'towers', name: 'Towers' },
  { id: 'tree', name: 'Tree' },
  { id: 'strings', name: 'Strings' },
  { id: 'tornado', name: 'Tornado' },
  { id: 'sand', name: 'Sand' },
  { id: 'avalanche', name: 'Snow on a slope' },
  { id: 'ship', name: 'Ship and sea' },
  { id: 'weather', name: 'Land under rain' },
  { id: 'storm-land', name: 'Land with a storm' },
  { id: 'filings-paper', name: 'Iron filings on paper' },
  { id: 'bar-magnet', name: 'Bar magnet' },
  { id: 'nuclei-sheet', name: 'Sheet of nuclei' },
  { id: 'reactor-core', name: 'Reactor core' },
  { id: 'petrol-engine', name: 'Combustion engine' },
  { id: 'cloud-chamber', name: 'Cloud chamber' },
  { id: 'compass', name: 'Compass' },
  { id: 'blast-field', name: 'Open field' },
  { id: 'district', name: 'Town from above' },
  { id: 'pressure-gauge', name: 'Pressure gauge' },
  { id: 'blast-wall', name: 'Brick wall' },
  { id: 'blast-house', name: 'House' },
  { id: 'storm-valley', name: 'Valley at night' },
  { id: 'radar-range', name: 'Radar range' },
  { id: 'harbour', name: 'Harbour in fog' },
  { id: 'mountain', name: 'Mountain' },
  { id: 'microphone', name: 'Microphone' },
  { id: 'boom-field', name: 'Farmland' },
  { id: 'boom-jet', name: 'Jet' },
  { id: 'shock-tube-window', name: 'Shock tube window' },
  { id: 'flight', name: 'Knife-edge picture' },
  { id: 'flight-bullet', name: 'Bullet' },
  { id: 'flight-wedge', name: 'Wedge' },
  { id: 'flight-ball', name: 'Ball' },
  { id: 'brake-lanes', name: 'Lanes to fall down' },
  { id: 'copper-strip', name: 'Copper strip' },
  { id: 'aluminium-strip', name: 'Aluminium strip' },
  { id: 'plastic-strip', name: 'Plastic strip' },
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
  { id: 'schlieren-table', name: 'Schlieren table' },
  { id: 'test-block', name: 'Test block' },
  { id: 'float', name: 'Float' },
  { id: 'drinking-glass', name: 'Drinking glass' },
  { id: 'table', name: 'Table' },
  { id: 'tap', name: 'Tap' },
  { id: 'wind-wing', name: 'Wing' },
  { id: 'wind-post', name: 'Post' },
  { id: 'wind-van', name: 'Panel van' },
  { id: 'wind-ahmed', name: 'Ahmed body' },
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
export const roomCelsius = { zero: 22, perUnit: 14 } as const;
/** Metres to a world unit in the room, which makes its air 5.8 m wide and 3.1 m high. The air moves in true time. */
export const roomMetres = 3.28125;
/** How deep the room is, which its picture does not show, in metres. */
export const roomDepth = 4;
/**
 * The room's temperature changes this many times faster than a real one's, so that it can be watched: the radiator and
 * the air conditioner are that much stronger than a real 1.5 kW and 1.7 kW, and each kelvin lifts the air that much
 * less, which leaves the air's speeds those of a real room. What is shown in m³/h and kW is a real unit's.
 */
export const roomHaste = 3;
/** Metres over the floor at which the armchair's sensors measure, as ISO 7726 has them for someone who sits: ankles and head. */
export const roomSeat = { heights: [0.1, 1.1], probe: 1.1 } as const;
/**
 * The room's window in world units: the gap in the right-hand wall, the wall's thickness and the outdoor air the grid
 * holds beyond it. Its three sashes take each other's place, so exactly one is on.
 */
export const roomWindow = {
  top: 0.29,
  bottom: 0.67,
  wall: 0.035,
  outdoors: 0.4,
  sashes: { shut: 'room-sash-shut', tilted: 'room-sash-tilted', open: 'room-sash-open' },
} as const;
export type RoomOpening = keyof typeof roomWindow.sashes;
/** From shut to wide open: a click on the window goes on along these, and round. */
export const roomOpenings = ['shut', 'tilted', 'open'] as const satisfies readonly RoomOpening[];
/** Where the point probe is while it is the armchair's upper sensor, at world `x`. */
export function roomSeatSpot(
  air: Readonly<{ left: number; right: number; floor: number }>,
  x: number,
): Readonly<{ x: number; y: number }> {
  const margin = 0.05 * (air.right - air.left);
  return {
    x: Math.max(air.left + margin, Math.min(air.right - margin, x)),
    y: air.floor - roomSeat.probe / roomMetres,
  };
}

/**
 * The room's air conditioner in world units: the unit as drawn, and how far its outlet, the slot the cold air leaves
 * by, lies from the unit's middle.
 */
export const roomAc = { halfWidth: 0.165, halfHeight: 0.052, outlet: { x: 0.07, y: 0.07 } } as const;

export type PoissonPlateRole = 'conductor' | 'ground';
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

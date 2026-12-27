import type { CompositionFrame } from '../composition';
import { shapeOutline } from '../fields/shape-field';
import type { Look } from '../looks';
import type { FieldGroupDefinition, FieldObjectDefinition, GridFieldObject } from './field-document';
import { defaultGridDefinition, type GridDefinition } from './grid-field';
import { antennaBack, antennaUp, farthestAim, plateHalf, vanAtta } from './radar';
import { scalarObjectDefaults, type ShapeProducer } from './scalar-document';
import type { ScenePlay, SceneSlider } from './scene-play';

export type RadarSceneId = 'grid-radar' | 'grid-radar-stealth' | 'grid-radar-answer' | 'grid-radar-speed';

/** World units of a wave as the scene opens, so that sixty stand above each other in the picture. */
const wave = 1 / 60;
const extent = { width: 64 * wave, height: 1 } as const;
/** The world's y of the row of emitters. */
const row = 1 - antennaUp * wave;
const degree = Math.PI / 180;

/** World units to the right of the air that the radar's screen takes. */
export const radarScreen = 0.62;

/** Where a place in the world is for a radar: radians to the right of straight ahead, and waves from its row. */
export function radarSees(
  { x, y, size }: CompositionFrame,
  { extent: { height }, params: { wavelength } }: GridDefinition,
  to: Readonly<{ x: number; y: number }>,
): Readonly<{ aim: number; distance: number }> {
  const right = to.x - x,
    ahead = y + (height / 2 - antennaUp * wavelength) * size - to.y;
  return { aim: Math.atan2(right, ahead), distance: Math.hypot(right, ahead) / (wavelength * size) };
}
/** The beam towards a place in the world, in whole degrees. */
export const radarAim = (...of: Parameters<typeof radarSees>): number =>
  Math.round(Math.max(-farthestAim, Math.min(farthestAim, radarSees(...of).aim)) / degree);

/** Waves to the right of the antenna's middle and ahead of it. */
type Place = readonly [right: number, ahead: number];
const at = ([right, ahead]: Place, size: number, turn = 0): CompositionFrame => ({
  x: 0.5 + right * wave,
  y: row - ahead * wave,
  size,
  rotation: turn,
});

/** How thick a plate is, in waves. */
const thick = 0.3;
const shape = (
  id: string,
  name: string,
  frame: CompositionFrame,
  producer: ShapeProducer,
): FieldObjectDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame,
  motion: { mode: 'still' },
  kind: 'field',
  gain: 1,
  offset: 0,
  producer,
});
/** A plate `long` waves long whose near side is at a place, turned by degrees. */
const plate = (id: string, name: string, [right, ahead]: Place, long: number, turn = 0) =>
  shape(id, name, at([right, ahead + thick / 2], (thick / 2) * wave, turn * degree), {
    kind: 'shape',
    shape: 'box',
    aspect: long / thick,
  });
const metal = (
  id: string,
  name: string,
  frame: CompositionFrame,
  children: readonly FieldObjectDefinition[],
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  name,
  frame,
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
  children,
});
/** Two plates at a right angle, `leg` waves long inside. Its frame is at the corner, which opens towards the antenna. */
function corner(place: Place, leg: number): FieldGroupDefinition {
  const side = (id: string, sign: 1 | -1) =>
    shape(
      id,
      sign > 0 ? 'Right side' : 'Left side',
      {
        // Along the plate, past the corner by its thickness, and out of the open angle by half of it.
        x: 0.5 + (sign * Math.SQRT1_2 * wave * leg) / 2,
        y: 0.5 + Math.SQRT1_2 * wave * (leg / 2 - thick),
        size: (thick / 2) * wave,
        rotation: (sign * Math.PI) / 4,
      },
      { kind: 'shape', shape: 'box', aspect: (leg + thick) / thick },
    );
  return metal('corner', 'Corner reflector', at(place, 1, Math.atan2(...place)), [
    side('corner-left', -1),
    side('corner-right', 1),
  ]);
}

/**
 * An arrowhead 7 waves long and wide with a notch in its back: every edge is slanted to what looks at its nose. The nose
 * points to the antenna.
 */
function arrowhead(id: string, name: string, place: Place): FieldGroupDefinition {
  const part = (which: string, called: string, middle: number, half: number, aspect: number) =>
    shape(
      `${id}-${which}`,
      called,
      { x: 0.5, y: 0.5 + middle * wave, size: half * wave, rotation: Math.PI },
      { kind: 'shape', shape: 'triangle', aspect },
    );
  const whole = metal(id, name, at(place, 1, Math.round(Math.atan2(...place) / degree) * degree), [
    part('body', 'Body', 0, 3.5, 1),
    // It reaches past the back, so that nothing of the back stays.
    part('notch', 'Notch', -2.7, 1.2, 3.5),
  ]);
  return { ...whole, aggregate: { ...whole.aggregate!, method: 'cut' } as typeof whole.aggregate };
}

const things: Readonly<Record<RadarSceneId, readonly FieldObjectDefinition[]>> = {
  'grid-radar': [
    // Shorter, and at 20 degrees its first side lobes still answer with more than a tenth.
    plate('plate', 'Plate', [0, 40], 7),
    shape('ball', 'Ball', at([-17, 25], 3 * wave), { kind: 'shape', shape: 'circle' }),
    corner([18, 32], 4),
  ],
  'grid-radar-stealth': [
    arrowhead('arrow', 'Arrowhead', [0, 38]),
    arrowhead('coated', 'Arrowhead with a skin', [-19, 29]),
    shape('ball', 'Ball', at([19, 29], 3.5 * wave), { kind: 'shape', shape: 'circle' }),
  ],
  'grid-radar-answer': [
    plate('answer', 'Van Atta row', [0, 40], 6.6, 25),
    plate('plate', 'Plate', [-17, 32], 6.6, -53),
  ],
  'grid-radar-speed': [
    {
      ...shape('mover', 'Moving ball', at([0, 42], 3 * wave), { kind: 'shape', shape: 'circle' }),
      // To and fro between 21 and 49 waves from the antenna.
      motion: { mode: 'drift' },
      initialVelocity: { x: 0, y: 1.5 * wave },
      domain: { x: 0.5, y: row - 35 * wave, size: 34 * wave, rotation: 0 },
    },
    shape('ball', 'Ball that stands', at([-19, 30], 3 * wave), { kind: 'shape', shape: 'circle' }),
  ],
};
const roles: Readonly<Partial<Record<RadarSceneId, GridDefinition['inputs']>>> = {
  'grid-radar-stealth': { loss: { object: 'coated', mapping: { scale: 240, skin: wave } } },
  'grid-radar-answer': { row: { object: 'answer', mapping: {} } },
};
/** A long pulse has enough waves to tell how high it sounds. */
const params: Readonly<Partial<Record<RadarSceneId, GridDefinition['params']>>> = {
  'grid-radar-speed': { pulse: 12 },
};

/** A radar at the lower edge that looks up, and something for it to see. */
export function radarScene(id: RadarSceneId): Readonly<{
  grid: GridFieldObject;
  others: readonly FieldObjectDefinition[];
  look: Look;
  /** The air and the screen beside it. */
  camera: Readonly<{ x: number; y: number; zoom: number }>;
}> {
  const all = metal('metal', 'Metal', { x: 0.5, y: 0.5, size: 1, rotation: 0 }, [
    plate('antenna', 'Antenna', [0, -antennaBack - thick], 2 * plateHalf),
    ...things[id],
  ]);
  return {
    others: [all],
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Air',
      appearance: 'radar-range',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('radar'),
        params: { ...defaultGridDefinition('radar').params, ...params[id] },
        // What moves by itself waits for the first pulse.
        ...(id === 'grid-radar-speed' && { waits: true }),
        size: 480,
        extent,
        edges: 'open',
        inputs: { walls: { object: all.id, mapping: { level: 0 } }, ...roles[id] },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
    camera: { x: 0.5 + radarScreen / 2, y: 0.5, zoom: 0.8 },
  };
}

const beam = {
  label: 'Beam',
  role: '@grid.params.aim',
  range: [-60, 60],
  unit: '°',
} as const satisfies SceneSlider;
const turn = (label: string, of: string, most: number) =>
  ({ label, role: 'rotation', of, range: [-most, most], unit: '°' }) as const satisfies SceneSlider;
const card = {
  events: [
    {
      buttons: [
        { label: 'Send a pulse', event: 'pulse' },
        { label: 'Sweep', event: 'sweep' },
      ],
    },
  ],
} as const satisfies Partial<ScenePlay>;

export const radarSceneCatalogue = [
  {
    id: 'grid-radar',
    fixed: ['antenna'],
    whole: ['corner'],
    name: 'Radar',
    group: 'Wave experiments',
    description:
      'A radar sends a short pulse of waves (blue), then listens for echoes (orange). The delay gives the distance. The screen is drawn only from what the antenna hears, so it knows nothing of the things in the picture.',
    tryThis: 'Send a pulse: the plate echoes like a ball some 100 waves wide. Turn it and send another.',
    play: { ...card, sliders: [beam, turn('Turn the plate', 'plate', 45)] },
  },
  {
    id: 'grid-radar-stealth',
    fixed: ['antenna'],
    whole: ['arrow', 'coated'],
    name: 'Radar: stealth',
    group: 'Wave experiments',
    description:
      'Slanted edges throw radar waves aside, and the left arrowhead also has a skin that soaks them up. Seen from the front, an arrowhead as long as the ball looks smaller than one wave. With an edge facing the antenna, it flashes brighter than the ball.',
    tryThis: 'Send a pulse: little comes back. Turn the arrowhead by 63° and send another.',
    play: {
      ...card,
      sliders: [beam, turn('Turn the arrowhead', 'arrow', 90), turn('Turn the coated one', 'coated', 90)],
    },
  },
  {
    id: 'grid-radar-answer',
    fixed: ['antenna'],
    name: 'Radar: Van Atta',
    group: 'Wave experiments',
    description:
      'A Van Atta array sends a wave straight back to where it came from. Each antenna is cabled to its mirror partner, so the end that is hit first answers last. The bare plate on the left just throws the wave aside.',
    tryThis: 'Send a pulse: a strong echo comes straight back. Turn the antennas, and it still does.',
    play: {
      ...card,
      sliders: [beam, turn('Turn the antennas', 'answer', 60), turn('Turn the plate', 'plate', 60)],
    },
  },
  {
    id: 'grid-radar-speed',
    fixed: ['antenna'],
    name: 'Radar: speed and noise',
    group: 'Wave experiments',
    description:
      'A ball coming closer squeezes the waves of its echo, so the echo sounds higher, and that gives its speed. Receiver noise can drown an echo, but adding up 16 pulses pushes the noise down by 12 decibels.',
    tryThis: 'Send a pulse: the nearing ball’s echo sounds higher. Stop it, then add up pulses.',
    play: {
      ...card,
      sliders: [
        {
          label: 'Ball',
          role: 'fall',
          of: 'mover',
          range: [-2 * wave, 2 * wave],
          times: 60,
          ends: ['leaves', 'comes closer'],
        },
        beam,
        { label: 'Noise', role: '@grid.params.noise', ends: ['none', 'loud'] },
        { label: 'Pulses added up', role: '@grid.params.pulses', ends: ['one', 'many'] },
      ],
    },
  },
] as const satisfies readonly (Readonly<{ id: RadarSceneId; play: ScenePlay }> &
  Readonly<Record<string, unknown>>)[];

/** Where the antennas of a Van Atta row stand, from the bar of metal behind them: their middle and the way from one to the next. */
export function vanAttaRow({ x, y, size, rotation }: CompositionFrame): Readonly<{
  x: number;
  y: number;
  along: Readonly<{ x: number; y: number }>;
}> {
  const unit = size / (thick / 2),
    c = Math.cos(rotation) * unit,
    s = Math.sin(rotation) * unit,
    ahead = thick / 2 + vanAtta.before;
  return { x: x - s * ahead, y: y + c * ahead, along: { x: c * vanAtta.pitch, y: s * vanAtta.pitch } };
}

/**
 * A thing in a radar's air as it stands in the world: its middle and how far it reaches at its longest. `pose` changes
 * whenever it is moved or turned.
 */
export type RadarThing = Readonly<{ id: string; x: number; y: number; long: number; pose: string }>;
/** What stands in a radar's air besides its own antenna. */
export function radarThings(
  { grid }: GridFieldObject,
  index: ReadonlyMap<string, FieldObjectDefinition>,
  frames: ReadonlyMap<string, CompositionFrame>,
): readonly RadarThing[] {
  const walls = grid.inputs.walls && index.get(grid.inputs.walls.object);
  return (walls?.kind === 'group' && walls.enabled ? walls.children : []).flatMap((thing) => {
    const points = thing.enabled && thing.id !== 'antenna' ? corners(thing, frames) : [];
    if (!points.length) {
      return [];
    }
    const [x, y] = [0, 1].map((k) => {
      const all = points.map((point) => point[k]);
      return (Math.min(...all) + Math.max(...all)) / 2;
    });
    return [
      {
        id: thing.id,
        x,
        y,
        pose: `${points[0]} ${points.at(-1)}`,
        long: Math.max(...points.flatMap((a) => points.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])))),
      },
    ];
  });
}
/** Points on the edge of a thing in the world, its corners among them. */
function corners(
  thing: FieldObjectDefinition,
  frames: ReadonlyMap<string, CompositionFrame>,
): readonly (readonly [number, number])[] {
  if (thing.kind === 'group') {
    // What a group cuts away adds nothing.
    const parts =
      thing.aggregate?.kind === 'scalar' && thing.aggregate.method === 'cut'
        ? thing.children.slice(0, 1)
        : thing.children;
    return parts.flatMap((child) => corners(child, frames));
  }
  const frame = frames.get(thing.id);
  if (!frame || thing.kind !== 'field' || thing.producer.kind !== 'shape') {
    return [];
  }
  const { producer } = thing,
    c = Math.cos(frame.rotation) * frame.size,
    s = Math.sin(frame.rotation) * frame.size;
  return (
    producer.shape === 'circle'
      ? Array.from({ length: 24 }, (_, k) => [Math.cos((k * Math.PI) / 12), Math.sin((k * Math.PI) / 12)])
      : shapeOutline(producer.shape, producer.aspect).flatMap((piece) =>
          piece.kind === 'line'
            ? [[piece.ax, piece.ay]]
            : [-1, 0, 1].map((k) => [
                piece.x + piece.r * Math.cos(piece.mid + k * piece.half),
                piece.y + piece.r * Math.sin(piece.mid + k * piece.half),
              ]),
        )
  ).map(([x, y]) => [frame.x + c * x - s * y, frame.y + s * x + c * y] as const);
}

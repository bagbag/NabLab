import { defaultEmitterDetail } from './emitter';
import type {
  FieldDocument,
  FieldGroupDefinition,
  GridFieldObject,
  ScalarFieldObject,
} from './field-document';
import { defaultGridDefinition, waveSpeed } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import { lightColour, startEvent } from './scene-play';
import { glassAppearance } from './wave-glass';

export const photonicCrystalSceneIds = {
  pass: 'grid-photonic-crystal-pass',
  stop: 'grid-photonic-crystal-stop',
  bend: 'grid-photonic-crystal-bend',
} as const;
export type PhotonicCrystalSceneId = (typeof photonicCrystalSceneIds)[keyof typeof photonicCrystalSceneIds];

export const photonicCrystalCatalogue = [
  {
    id: photonicCrystalSceneIds.pass,
    name: 'Photonic crystal · Pass',
    group: 'Wave experiments',
    description: 'A pulse of light meets a regular grid of glass rods. This colour gets through.',
    tryThis: 'Send a pulse and watch it pass through the rods. Change its colour until they stop it.',
    play: {
      events: [{ buttons: [{ label: 'Send a pulse', event: startEvent }] }],
      sliders: [
        { ...lightColour('crystal-launch', [0.2, 0.7]), replay: true },
        {
          label: 'Rods',
          role: 'strength',
          of: 'crystal-index',
          range: [0, 1.5],
          ends: ['thin', 'dense'],
          replay: true,
        },
      ],
    },
  },
  {
    id: photonicCrystalSceneIds.stop,
    name: 'Photonic crystal · Stop',
    group: 'Wave experiments',
    description:
      'The same glass rods with a shorter wave: what the rows send back adds up, and most of the light returns.',
    tryThis: 'Send a pulse and watch the rods turn it back. Change its colour until it gets through.',
    play: {
      events: [{ buttons: [{ label: 'Send a pulse', event: startEvent }] }],
      sliders: [
        { ...lightColour('crystal-launch', [0.2, 0.7]), replay: true },
        {
          label: 'Rods',
          role: 'strength',
          of: 'crystal-index',
          range: [0, 1.5],
          ends: ['thin', 'dense'],
          replay: true,
        },
      ],
    },
  },
  {
    id: photonicCrystalSceneIds.bend,
    name: 'Photonic crystal · Bend',
    group: 'Wave experiments',
    description:
      'The rods let this colour go nowhere, so the light has to stay on the path where they are missing, even round a sharp corner.',
    tryThis: 'Send a pulse and watch it follow the path between the rods.',
    play: {
      events: [{ buttons: [{ label: 'Send a pulse', event: startEvent }] }],
      sliders: [
        { ...lightColour('crystal-emitter-12', [0.2, 0.7]), replay: true },
        {
          label: 'Rods',
          role: 'strength',
          of: 'crystal-index',
          range: [0, 1.5],
          ends: ['thin', 'dense'],
          replay: true,
        },
      ],
    },
  },
] as const;

export const photonicCrystalPeriod = 0.1875;
const period = photonicCrystalPeriod;
const center = { x: 0.5, y: 0.5 };
export const photonicCrystalReceiverX = center.x + 5.5 * period;
export const photonicCrystalBendReceiver = { x: center.x, y: center.y - 4.5 * period };
const size = 64;
const samples = 1025;
const paintSpan = 3;
const bendPaintSpan = 8;
const bandCells = 72;
const launchDuration = 36;
const bendLaunchDuration = 48;
const slabLaunchX = center.x - 5.5 * period;
const bendLaunchX = center.x - 6 * period;
const launchWidth = 20 * period;
const launchCount = 25;
const taperEdge = 0.25 / 2;
const rodRadius = 0.2 * period;
const normalizedFrequency = {
  [photonicCrystalSceneIds.pass]: 0.25,
  [photonicCrystalSceneIds.stop]: 0.38,
  [photonicCrystalSceneIds.bend]: 0.38,
} satisfies Record<PhotonicCrystalSceneId, number>;

/** Index added at a paint sample: 2 inside a rod, with a rim one sample wide so its outline is round. */
function rodIndex(distanceSquared: number, span: number): number {
  const depth = ((rodRadius - Math.sqrt(distanceSquared)) * (samples - 1)) / span;
  return Math.floor(200 * Math.min(1, Math.max(0, depth + 0.5))) / 100;
}

function axisDistances(origin: number, count: number) {
  const centers = Array.from({ length: count }, (_, i) => origin + (i - (count - 1) / 2) * period);
  return Array.from({ length: samples }, (_, i) => {
    const coordinate = origin + (i / (samples - 1) - 0.5) * paintSpan;
    return Math.min(...centers.map((at) => (coordinate - at) ** 2));
  });
}

let rodValues: readonly number[] | undefined;
function binaryRods(): readonly number[] {
  if (rodValues) {
    return rodValues;
  }
  // The nearest rod factorizes on the two axes of the rectangular array.
  const horizontal = axisDistances(center.x, 6);
  const vertical = axisDistances(center.y, 16);
  rodValues = vertical.flatMap((y) => horizontal.map((x) => rodIndex(x + y, paintSpan)));
  return rodValues;
}

let bendRodValues: readonly number[] | undefined;
function bendRods(): readonly number[] {
  if (bendRodValues) {
    return bendRodValues;
  }
  const axis = Array.from({ length: samples }, (_, i) => {
    const position = (i / (samples - 1) - 0.5) * bendPaintSpan;
    const site = Math.round(position / period);
    return { site, distance: (position - site * period) ** 2 };
  });
  bendRodValues = axis.flatMap((y) =>
    axis.map((x) => {
      const channel = (y.site === 0 && x.site <= 0) || (x.site === 0 && y.site <= 0);
      const inside = Math.abs(x.site) <= 13 && Math.abs(y.site) <= 13;
      return inside && !channel ? rodIndex(x.distance + y.distance, bendPaintSpan) : 0;
    }),
  );
  return bendRodValues;
}

export function photonicCrystal(id: PhotonicCrystalSceneId) {
  const frequency = (normalizedFrequency[id] * waveSpeed) / period;
  const bend = id === photonicCrystalSceneIds.bend;
  const launchX = bend ? bendLaunchX : slabLaunchX;
  const duration = bend ? bendLaunchDuration : launchDuration;
  const centerEmitter = (launchCount - 1) / 2;
  const emitterIndices = bend ? [centerEmitter] : Array.from({ length: launchCount }, (_, i) => i);
  const launch: FieldGroupDefinition = {
    ...scalarObjectDefaults('crystal-launch'),
    name: 'Light pulse',
    kind: 'group',
    ...(!bend && { appearance: 'emitter-bar' }),
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
    children: emitterIndices.map((i) => {
      const u = i / (launchCount - 1);
      const taper =
        u < taperEdge
          ? 0.5 - 0.5 * Math.cos((Math.PI * u) / taperEdge)
          : u > 1 - taperEdge
            ? 0.5 - 0.5 * Math.cos((Math.PI * (1 - u)) / taperEdge)
            : 1;
      return {
        ...scalarObjectDefaults(`crystal-emitter-${i}`),
        name: bend ? 'Launch emitter' : `Element ${i + 1}`,
        frame: { x: launchX, y: center.y + (u - 0.5) * launchWidth, size: 1, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'emitter',
          waveform: { kind: 'burst', cycles: frequency * duration },
          frequency,
          amplitude: [0.25 * taper, 0],
          phaseRate: 0,
          start: 0,
          detail: defaultEmitterDetail,
        },
      };
    }),
  };
  const index: ScalarFieldObject = {
    ...scalarObjectDefaults('crystal-index'),
    name: 'Glass rods',
    appearance: glassAppearance,
    frame: { ...center, size: bend ? bendPaintSpan : paintSpan, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values: bend ? bendRods() : binaryRods() },
  };
  const defaults = defaultGridDefinition('wave');
  const grid: GridFieldObject = {
    ...scalarObjectDefaults('crystal-wave'),
    name: 'Wave grid',
    appearance: 'open-space',
    frame: { ...center, size: 1, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaults,
      size,
      // The shape of a 16:9 view; the rods run on past its upper and lower edges.
      extent: { width: 25 * period, height: 14 * period },
      units: 'scaled',
      edges: 'open',
      // Band width is in carrier wavelengths. All presets use the same number of padded cells.
      params: { ...defaults.params, bandWidth: (bandCells - 0.5) / ((waveSpeed / frequency) * size) },
      reference: launch.children[bend ? 0 : centerEmitter].id,
      inputs: { index: { object: index.id, mapping: {} }, emitters: { object: launch.id, mapping: {} } },
    },
  };
  const callouts: FieldDocument['callouts'] = [
    { id: 'launch', text: 'Light goes in', anchor: { kind: 'world', point: { x: launchX, y: center.y } } },
    {
      id: bend ? 'bend' : 'slab',
      text: bend ? 'Bend' : 'Glass rods',
      anchor: { kind: 'world', point: center },
    },
    {
      id: 'receiver',
      text: bend ? 'Light comes out' : 'Behind the rods',
      anchor: {
        kind: 'world',
        point: bend ? photonicCrystalBendReceiver : { x: photonicCrystalReceiverX, y: center.y },
      },
    },
  ];
  return { grid, index, launch, callouts };
}

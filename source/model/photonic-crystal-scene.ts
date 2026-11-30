import { defaultEmitterDetail } from './emitter';
import type {
  FieldDocument,
  FieldGroupDefinition,
  GridFieldObject,
  ScalarFieldObject,
} from './field-document';
import { defaultGridDefinition, waveSpeed } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';

export const photonicCrystalSceneIds = {
  pass: 'grid-photonic-crystal-pass',
  stop: 'grid-photonic-crystal-stop',
} as const;
export type PhotonicCrystalSceneId = (typeof photonicCrystalSceneIds)[keyof typeof photonicCrystalSceneIds];

export const photonicCrystalCatalogue = [
  {
    id: photonicCrystalSceneIds.pass,
    name: 'Photonic crystal · Pass',
    group: 'Wave grid',
    description: 'A packet of light passes through a periodic array of dielectric rods.',
    tryThis:
      'Watch the packet reach Receiver, then compare with Photonic crystal · Stop. Restart time replays it.',
  },
  {
    id: photonicCrystalSceneIds.stop,
    name: 'Photonic crystal · Stop',
    group: 'Wave grid',
    description: 'The same array of rods blocks most of the shorter-wavelength packet.',
    tryThis:
      'Watch the packet stop at the slab, then compare with Photonic crystal · Pass. Restart time replays it.',
  },
] as const;

export const photonicCrystalPeriod = 0.1875;
const period = photonicCrystalPeriod;
const center = { x: 0.5, y: 0.5 };
export const photonicCrystalReceiverX = center.x + 5.5 * period;
const size = 64;
const samples = 1025;
const paintSpan = 3;
const bandCells = 72;
const launchDuration = 36;
const launchX = center.x - 5.5 * period;
const launchWidth = 20 * period;
const launchCount = 25;
const taperEdge = 0.25 / 2;
const rodRadiusSquared = (0.2 * period) ** 2;
const normalizedFrequency = {
  [photonicCrystalSceneIds.pass]: 0.25,
  [photonicCrystalSceneIds.stop]: 0.38,
} satisfies Record<PhotonicCrystalSceneId, number>;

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
  const vertical = axisDistances(center.y, 12);
  rodValues = vertical.flatMap((y) => horizontal.map((x) => (x + y < rodRadiusSquared ? 2 : 0)));
  return rodValues;
}

export function photonicCrystal(id: PhotonicCrystalSceneId) {
  const frequency = (normalizedFrequency[id] * waveSpeed) / period;
  const launch: FieldGroupDefinition = {
    ...scalarObjectDefaults('crystal-launch'),
    name: 'Packet launch',
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
    children: Array.from({ length: launchCount }, (_, i) => {
      const u = i / (launchCount - 1);
      const taper =
        u < taperEdge
          ? 0.5 - 0.5 * Math.cos((Math.PI * u) / taperEdge)
          : u > 1 - taperEdge
            ? 0.5 - 0.5 * Math.cos((Math.PI * (1 - u)) / taperEdge)
            : 1;
      return {
        ...scalarObjectDefaults(`crystal-emitter-${i}`),
        name: `Element ${i + 1}`,
        frame: { x: launchX, y: center.y + (u - 0.5) * launchWidth, size: 1, rotation: 0 },
        motion: { mode: 'still' },
        kind: 'complex-field',
        producer: {
          kind: 'emitter',
          waveform: { kind: 'burst', cycles: frequency * launchDuration },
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
    name: 'Dielectric rods',
    frame: { ...center, size: paintSpan, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples, values: binaryRods() },
  };
  const defaults = defaultGridDefinition('wave');
  const grid: GridFieldObject = {
    ...scalarObjectDefaults('crystal-wave'),
    name: 'Wave grid',
    frame: { ...center, size: 1, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'grid',
    grid: {
      ...defaults,
      size,
      extent: { width: 16 * period, height: 27 * period },
      units: 'scaled',
      edges: 'open',
      // Band width is in carrier wavelengths. Both presets use the same number of padded cells.
      params: { ...defaults.params, bandWidth: (bandCells - 0.5) / ((waveSpeed / frequency) * size) },
      reference: launch.children[(launchCount - 1) / 2].id,
      inputs: { index: { object: index.id, mapping: {} }, emitters: { object: launch.id, mapping: {} } },
    },
  };
  const callouts: FieldDocument['callouts'] = [
    { id: 'launch', text: 'Launch', anchor: { kind: 'world', point: { x: launchX, y: center.y } } },
    { id: 'slab', text: 'Crystal slab', anchor: { kind: 'world', point: center } },
    {
      id: 'receiver',
      text: 'Receiver',
      anchor: { kind: 'world', point: { x: photonicCrystalReceiverX, y: center.y } },
    },
  ];
  return { grid, index, launch, callouts };
}

import type { EmitterProducer } from './complex-field';
import { defaultEmitterDetail } from './emitter';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  GridFieldObject,
  ScalarFieldObject,
} from './field-document';
import { defaultGridDefinition } from './grid-field';
import { coupledWaveguideLaunchProfile } from './optical-waveguides';
import { scalarObjectDefaults } from './scalar-document';
import { lightColour } from './scene-play';

export const opticalRingSceneIds = {
  drop: 'grid-optical-ring-drop',
  through: 'grid-optical-ring-through',
} as const;
export type OpticalRingSceneId = (typeof opticalRingSceneIds)[keyof typeof opticalRingSceneIds];

const frequencies = {
  [opticalRingSceneIds.drop]: 3.072,
  [opticalRingSceneIds.through]: 3.104,
} satisfies Record<OpticalRingSceneId, number>;

export const opticalRingCatalogue = [
  {
    id: opticalRingSceneIds.drop,
    name: 'Ring resonator · Drop',
    group: 'Wave experiments',
    description: `At ${frequencies[opticalRingSceneIds.drop]} scene Hz, light builds up in the ring and emerges from the lower guide.`,
    tryThis: 'Change the colour of light and watch the ring fill or empty.',
    play: {
      sliders: [lightColour('ring-launch', [2.9, 3.3])],
      switches: [{ label: 'Ring', of: 'racetrack' }],
    },
  },
  {
    id: opticalRingSceneIds.through,
    name: 'Ring resonator · Through',
    group: 'Wave experiments',
    description: `At ${frequencies[opticalRingSceneIds.through]} scene Hz, most light continues along the upper guide.`,
    tryThis: 'Change the colour of light until the ring catches it.',
    play: {
      sliders: [lightColour('ring-launch', [2.9, 3.3])],
      switches: [{ label: 'Ring', of: 'racetrack' }],
    },
  },
] as const;

const size = 320;
const center = 0.5;
const upper = -120;
const lower = 120;
const launchColumn = -224;
const straightHalfLength = 0.21;
const guideHalfWidth = 0.03;

function point(column: number, row: number) {
  return { x: center + column / size, y: center + row / size };
}

function group(
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'],
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate,
    children,
  };
}

function guide(
  id: string,
  name: string,
  shape: 'box' | 'capsule',
  row: number,
  radius: number,
  halfLength: number,
): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    name,
    kind: 'field',
    frame: { ...point(0, row), rotation: 0, size: radius },
    gain: 1,
    offset: 0,
    producer: { kind: 'shape', shape, aspect: halfLength / radius },
  };
}

function shapeGroup(
  id: string,
  name: string,
  method: 'cut' | 'union',
  children: readonly FieldObjectDefinition[],
) {
  return group(id, name, children, {
    kind: 'scalar',
    units: 'world',
    method,
    gain: 1,
    offset: 0,
    softness: 1 / (8 * size),
    blend: { width: 0, profile: 'cubic' },
  });
}

export function opticalRing(id: OpticalRingSceneId) {
  const outerRadius = 0.33;
  const innerRadius = 0.27;
  const racetrack = shapeGroup('racetrack', 'Racetrack', 'cut', [
    guide('outer-racetrack', 'Outer curve', 'capsule', 0, outerRadius, straightHalfLength + outerRadius),
    guide('inner-racetrack', 'Inner curve', 'capsule', 0, innerRadius, straightHalfLength + innerRadius),
  ]);
  const guides = shapeGroup('guides', 'Ring and guides', 'union', [
    guide('upper-bus', 'Through guide', 'box', upper, guideHalfWidth, 1.2),
    guide('lower-bus', 'Drop guide', 'box', lower, guideHalfWidth, 1.2),
    racetrack,
  ]);
  const index = group('ring-index', 'Guide index', [guides], {
    kind: 'scalar',
    method: 'sum',
    units: 'dimensionless',
    gain: 0.5,
    offset: 0,
    childOutputs: { [guides.id]: { output: 'value', derive: [{ op: 'shape-influence' }] } },
  });

  const input = point(launchColumn, upper);
  const launch: FieldGroupDefinition = {
    ...group(
      'ring-launch',
      'Launch',
      coupledWaveguideLaunchProfile().map(({ offset, amplitude }, i) => {
        const producer: EmitterProducer = {
          kind: 'emitter',
          waveform: { kind: 'steady' },
          frequency: frequencies[id],
          amplitude: [amplitude, 0],
          phaseRate: 0,
          start: 0,
          detail: defaultEmitterDetail,
        };
        return {
          ...scalarObjectDefaults(`ring-launch-${i}`),
          name: `Launch emitter ${i + 1}`,
          kind: 'complex-field',
          frame: { ...input, y: input.y + offset, size: 1, rotation: 0 },
          producer,
        };
      }),
      { kind: 'coherent-amplitude', units: 'dimensionless' },
    ),
    appearance: 'emitter-bar',
  };
  const defaults = defaultGridDefinition('wave');
  const grid: GridFieldObject = {
    ...scalarObjectDefaults('ring-wave'),
    name: 'Wave grid',
    kind: 'grid',
    motion: { mode: 'still' },
    grid: {
      ...defaults,
      size,
      extent: { width: 1.85, height: 1.12 },
      units: 'scaled',
      edges: 'open',
      params: { ...defaults.params, bandWidth: 2, dropWidth: 0.011 },
      reference: launch.children[12].id,
      inputs: { index: { object: index.id, mapping: {} }, emitters: { object: launch.id, mapping: {} } },
    },
  };
  const { x, y } = launch.children[0].frame;
  const callouts: FieldDocument['callouts'] = [
    { id: 'launch', text: 'Launch', anchor: { kind: 'world', point: { x, y } } },
    { id: 'through', text: 'Through', anchor: { kind: 'world', point: point(211, upper) } },
    { id: 'drop', text: 'Drop', anchor: { kind: 'world', point: point(-211, lower) } },
  ];
  return { grid, index, launch, callouts };
}

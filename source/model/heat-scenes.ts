import type { FieldGroupDefinition, FieldObjectDefinition } from './field-document';
import type { GridDefinition } from './grid-field';
import { scalarObjectDefaults } from './scalar-document';
import { lines } from './scene-play';

export const heatSceneCatalogue = [
  {
    id: 'grid-heat-sink-fins',
    name: 'Heat-sink fins',
    group: 'Reaction-diffusion grid',
    description: 'A hot base feeds five aluminium fins, which lose heat along their length to cooler air.',
    tryThis: 'Watch the heat climb the fins. Cool them and it stops lower.',
    play: {
      sliders: [
        {
          label: 'Cooling air',
          role: '@input:cooling.mapping.gain',
          range: [0, 0.25],
          ends: ['none', 'strong'],
        },
        { label: 'Base', role: '@input:held.mapping.scale', range: [0, 2], ends: ['cold', 'hot'] },
      ],
    },
  },
  {
    id: 'grid-heat-copper-pan',
    name: 'Copper-core pan',
    group: 'Reaction-diffusion grid',
    description: 'A hot ring feeds a copper disc, which spreads heat into the surrounding steel.',
    tryThis: 'Watch the heat race through the copper and slow down at the steel rim.',
    play: {
      sliders: [
        { label: 'Burner', role: '@input:held.mapping.scale', range: [0, 2], ends: ['low', 'high'] },
        lines(),
      ],
    },
  },
  {
    id: 'grid-heat-double-glazing',
    name: 'Double glazing',
    group: 'Reaction-diffusion grid',
    description:
      'Two glass panes with an air gap carry less heat than a single pane of the same overall thickness.',
    tryThis: 'Turn off the air gap and watch the heat escape through the lower window.',
    play: {
      sliders: [
        { label: 'Rooms', role: '@input:held.mapping.scale', range: [0, 2], ends: ['alike', 'far apart'] },
      ],
      switches: [{ label: 'Air gap', of: 'air-gap' }],
    },
  },
  {
    id: 'grid-heat-thermal-cloak',
    name: 'Thermal cloak',
    group: 'Reaction-diffusion grid',
    description:
      'A conducting outer ring guides heat around an insulated core, preserving the temperature gradient outside.',
    tryThis: 'Turn off a ring and watch the heat reach the hidden middle.',
    play: {
      sliders: [
        { label: 'Sides', role: '@input:held.mapping.scale', range: [0, 2], ends: ['alike', 'far apart'] },
      ],
      switches: [
        { label: 'Inner ring', of: 'cloak-inner-ring' },
        { label: 'Outer ring', of: 'cloak-outer-ring' },
      ],
    },
  },
] as const;

export type HeatSceneId = (typeof heatSceneCatalogue)[number]['id'];

type HeatSceneMedium = Readonly<{
  role: 'conductivity' | 'capacity' | 'held' | 'initial' | 'cooling';
  medium: FieldGroupDefinition;
  mapping: Readonly<Record<string, number>>;
}>;

type HeatSceneMedia = Readonly<{
  size: number;
  params: Pick<GridDefinition['params'], 'diffusivity'>;
  inputs: readonly HeatSceneMedium[];
  maxFlux: number;
}>;

function materialGroup(
  id: string,
  name: string,
  children: readonly FieldObjectDefinition[],
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    name,
    motion: { mode: 'still' },
    kind: 'group',
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
    memberMotion: { mode: 'still' },
    children,
  };
}

function sampledMaterial(
  id: string,
  name: string,
  size: number,
  valueAt: (x: number, y: number) => number,
): FieldGroupDefinition {
  const samples = size + 1;
  return materialGroup(id, name, [
    {
      ...scalarObjectDefaults(`${id}-map`),
      name,
      motion: { mode: 'still' },
      kind: 'field',
      gain: 1,
      offset: 0,
      producer: {
        kind: 'painted',
        samples,
        values: Array.from({ length: samples ** 2 }, (_, index) =>
          valueAt(index % samples, Math.floor(index / samples)),
        ),
      },
    },
  ]);
}

function fins(): HeatSceneMedia {
  const size = 128;
  const baseY = 94;
  const cooling = 0.25;
  // Map the exact material at each Heat node. The first non-metal neighbour blocks the face at the half-cell tip.
  const geometry = [
    { left: 29, top: 31 },
    { left: 44, top: 24 },
    { left: 60, top: 19 },
    { left: 76, top: 24 },
    { left: 92, top: 31 },
  ];
  const onBase = (x: number, y: number) => x >= 24 && x <= 104 && y >= baseY && y <= 102;
  const onFin = (x: number, y: number) =>
    y < baseY && geometry.some(({ left, top }) => x >= left && x < left + 8 && y >= top);
  const air = sampledMaterial('insulating-air', 'Insulating air', size, (x, y) =>
    Number(!onBase(x, y) && !onFin(x, y)),
  );
  const aluminium = sampledMaterial('aluminium-fins', 'Aluminium fins', size, (x, y) => Number(onFin(x, y)));
  const base = sampledMaterial('hot-base', 'Hot base', size, (x, y) => Number(onBase(x, y)));

  return {
    size,
    params: { diffusivity: 0.012 },
    maxFlux: 0.055,
    inputs: [
      { role: 'conductivity', medium: air, mapping: { gain: -1, min: 0, max: 1 } },
      { role: 'held', medium: base, mapping: { level: 0.5, scale: 1 } },
      { role: 'capacity', medium: aluminium, mapping: { gain: 0.25, min: 1, max: 1.25 } },
      { role: 'cooling', medium: aluminium, mapping: { gain: cooling, max: cooling, ambient: 0 } },
    ],
  };
}

function copperCorePan(): HeatSceneMedia {
  const size = 128;
  const radius = (x: number, y: number) => Math.hypot(x - 65, y - 65);
  const isCopper = (x: number, y: number) => radius(x, y) < 28;
  const steel = sampledMaterial('steel-rim', 'Steel rim', size, (x, y) =>
    !isCopper(x, y) && radius(x, y) < 42 ? 0.925 : 0,
  );
  const air = sampledMaterial('pan-insulation', 'Insulating air', size, (x, y) => Number(radius(x, y) >= 42));
  const conductivity = materialGroup('pan-conductivity', 'Pan conductivity', [steel, air]);
  const copper = sampledMaterial('copper-core', 'Copper core', size, (x, y) => Number(isCopper(x, y)));
  const burner = sampledMaterial('hot-ring', 'Held hot ring', size, (x, y) => {
    const r = radius(x, y);
    return Number(r >= 13 && r < 18);
  });
  return {
    size,
    params: { diffusivity: 0.02 },
    maxFlux: 0.32,
    inputs: [
      { role: 'conductivity', medium: conductivity, mapping: { gain: -1, min: 0, max: 1 } },
      { role: 'capacity', medium: copper, mapping: { gain: 0.4, min: 1, max: 1.4 } },
      { role: 'held', medium: burner, mapping: { level: 0.5, scale: 1 } },
    ],
  };
}

function doubleGlazing(): HeatSceneMedia {
  const size = 128;
  const insideSample = (x: number, y: number) =>
    x >= 39 && x <= 89 && ((y >= 32 && y <= 57) || (y >= 76 && y <= 101));
  const insideAirGap = (x: number, y: number) => y >= 76 && y <= 101 && x >= 59 && x <= 69;
  const air = sampledMaterial('air-gap', 'Air gap', size, (x, y) => (insideAirGap(x, y) ? 0.93 : 0));
  const insulation = sampledMaterial('trim-insulation', 'Insulating surround', size, (x, y) =>
    Number(!insideSample(x, y)),
  );
  const conductivity = materialGroup('glazing-conductivity', 'Glazing conductivity', [air, insulation]);
  const glass = sampledMaterial('window-glass', 'Window glass', size, (x, y) =>
    Number(insideSample(x, y) && !insideAirGap(x, y)),
  );
  const rooms = sampledMaterial('room-temperatures', 'Warm and cold rooms', size, (x, y) =>
    insideSample(x, y) && x <= 45 ? 1 : insideSample(x, y) && x >= 83 ? 0 : -1,
  );
  return {
    size,
    params: { diffusivity: 0.023 },
    maxFlux: 0.085,
    inputs: [
      { role: 'conductivity', medium: conductivity, mapping: { gain: -1, min: 0, max: 1 } },
      { role: 'capacity', medium: glass, mapping: { gain: 0.35, min: 1, max: 1.35 } },
      { role: 'held', medium: rooms, mapping: { level: -1e-6, scale: 1 } },
    ],
  };
}

function thermalCloak(): HeatSceneMedia {
  const size = 128;
  const center = 65;
  const hot = 8;
  const cold = 122;
  const a = 13;
  const b = 21;
  const c = 34;
  const background = 0.4;
  // Han et al., Physical Review Letters 112, 054302 (2014), 2D with the inner layer perfectly insulating.
  const shellK = (background * (c ** 2 + b ** 2)) / (c ** 2 - b ** 2);
  const radius = (x: number, y: number) => Math.hypot(x - center, y - center);
  const inner = sampledMaterial('cloak-inner-ring', 'Insulating inner ring', size, (x, y) => {
    const r = radius(x, y);
    return Number(r >= a && r < b);
  });
  const outer = sampledMaterial('cloak-outer-ring', 'Conducting outer ring', size, (x, y) => {
    const r = radius(x, y);
    return r >= b && r < c ? 1 - shellK : 0;
  });
  const host = sampledMaterial('cloak-host', 'Host solid and core', size, (x, y) => {
    const r = radius(x, y);
    return r < a || r >= c ? 1 - background : 0;
  });
  const conductivity = materialGroup('cloak-media', 'Bilayer conductivity', [inner, outer, host]);
  const core = sampledMaterial('cloak-core', 'Protected core', size, (x, y) => Number(radius(x, y) < a));
  const ends = sampledMaterial('cloak-edge-baths', 'Warm and cold edges', size, (x) =>
    x <= hot ? 1 : x >= cold ? 0 : -1,
  );
  // Start from the continuum field. Its exterior is linear, and the annulus solves the insulating condition at b.
  const initial = sampledMaterial('cloak-temperature', 'Established temperature gradient', size, (x, y) => {
    const r = radius(x, y);
    if (x <= hot) {
      return 1;
    }
    if (x >= cold) {
      return 0;
    }
    if (r < b) {
      return 0.5;
    }
    const gradient = (x - center) / (cold - hot);
    return r < c ? 0.5 - ((gradient * c ** 2) / (c ** 2 + b ** 2)) * (1 + b ** 2 / r ** 2) : 0.5 - gradient;
  });
  return {
    size,
    params: { diffusivity: 0.013 },
    maxFlux: 0.02,
    inputs: [
      { role: 'conductivity', medium: conductivity, mapping: { gain: -1, min: 0, max: 1 } },
      { role: 'capacity', medium: core, mapping: { gain: 1.4, min: 1, max: 2.4 } },
      { role: 'held', medium: ends, mapping: { level: -1e-6, scale: 1 } },
      { role: 'initial', medium: initial, mapping: { scale: 1 } },
    ],
  };
}

export function heatSceneMedia(id: HeatSceneId): HeatSceneMedia {
  switch (id) {
    case 'grid-heat-sink-fins':
      return fins();
    case 'grid-heat-copper-pan':
      return copperCorePan();
    case 'grid-heat-double-glazing':
      return doubleGlazing();
    case 'grid-heat-thermal-cloak':
      return thermalCloak();
  }
}

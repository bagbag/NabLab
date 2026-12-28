import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { takesInjection } from './gas-injection';
import { defaultGridDefinition } from './grid-field';
import {
  boilingPoint,
  compressorKinds,
  fillWarmCoil,
  heatPumpMachine,
  otherCompressors,
  propaneIn,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  stored,
  type CompressorKind,
  type HeatPump,
  type HeatPumpInputs,
  type HeatPumpReading,
} from './heat-pump';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

/** What the machine heats or cools indoors: water for the floor or for radiators, which cool as fan coils, the room's air, or while it heats the water of a tank. */
export const indoorKinds = ['floor', 'radiator', 'air', 'tank'] as const;
export type Indoors = (typeof indoorKinds)[number];
/**
 * The buffer tank beside the machine, a slice of water of 0.48 by 1.28 m (runtime/heat-tank.ts). The machine draws from its
 * bottom, and its pump finds the flow that warms the water by `lift` kelvin on each way round.
 */
export const heatTank = {
  litres: 100,
  /** Of the slice, in cells of 5 mm. */
  cells: [96, 256],
  cell: 0.005,
  /** Openings in its walls are so many cells high, and so many from the roof and the floor. */
  openings: { high: 16, from: 2 },
  /** °C of all of it as it is filled, and of what comes in while the tap draws so many litres a minute. */
  start: 15,
  cold: 10,
  draws: 20,
  lift: 8,
  /**
   * A coil in it, for a machine whose water stays by itself: a tube of `tube` metres across in so many turns, `pitch` cells
   * under each other down to the lower opening. The slice cuts each turn at `left` and at `right`, in cells. That makes
   * 1.4 m², or 0.25 m² for each kW of the machine; makers ask for 0.2 or more (Kensa's guide to cylinders).
   */
  coil: { tube: 0.028, inside: 0.024, turns: 15, pitch: 10, left: 14, right: 82 },
  /** Its time runs so many times faster than the machine's. */
  faster: 20,
} as const;
/** The card's settings that only one of the two ways, or of the two machines, has. */
const whenFull = { role: '@grid.params.simple', value: 0 } as const,
  whenSimple = { role: '@grid.params.simple', value: 1 } as const,
  whenWinter = { role: '@grid.params.season', value: 0 } as const,
  whenSummer = { role: '@grid.params.season', value: 1 } as const,
  whenTank = { role: '@grid.params.indoors', value: indoorKinds.indexOf('tank') } as const;

const heats = [
  {
    label: 'Floor',
    value: 0,
    sets: { '@grid.params.waterIn': 30, '@grid.params.waterOut': 35, '@grid.params.pump': 1 },
  },
  {
    label: 'Radiator',
    value: 1,
    sets: { '@grid.params.waterIn': 47, '@grid.params.waterOut': 55, '@grid.params.pump': 1 },
    tryThis: 'Hotter water, less heat for the same electricity.',
  },
  { label: 'Air', value: 2, tryThis: 'Make the room warmer, or the outside colder.' },
] as const;
/** The season, with the way round that belongs to it. A click on the four-way valve turns only that. */
const houseGets = [
  {
    label: 'Heating',
    value: 0,
    sets: {
      '@grid.params.cools': 0,
      '@grid.params.indoors': 0,
      '@grid.params.outside': 7,
      '@grid.params.waterIn': 30,
      '@grid.params.waterOut': 35,
      '@grid.params.room': 22,
      '@grid.params.pump': 1,
    },
  },
  {
    label: 'Cooling',
    value: 1,
    sets: {
      '@grid.params.cools': 1,
      '@grid.params.indoors': 0,
      '@grid.params.outside': 32,
      '@grid.params.waterIn': 23,
      '@grid.params.waterOut': 18,
      '@grid.params.room': 26,
      '@grid.params.pump': 1,
    },
  },
] as const;
export const heatPumpSceneCatalogue = [
  {
    id: 'fridge-cycle',
    name: 'How a heat pump works',
    group: 'Machines',
    description:
      'A heat pump cut open: propane boils in the cold air outside, gets squeezed, and turns liquid where it warms the house water. Heat never goes from cold to warm by itself, but the boiling point of propane follows its pressure, and that does the trick.',
    tryThis: 'Click the valve over the compressor: gas rushes across, and the machine turns round.',
    play: {
      choices: [
        {
          label: 'Machine',
          role: '@grid.params.simple',
          list: 'tight',
          options: [
            {
              label: 'Simple',
              value: 1,
              // The full one's compressor, propane and injection wait as they are (`simplified`).
              sets: {
                '@grid.params.season': 0,
                '@grid.params.cools': 0,
                '@grid.params.indoors': 0,
                '@grid.params.waterIn': 30,
                '@grid.params.waterOut': 35,
                '@grid.params.pump': 1,
                '@grid.params.auto': 1,
              },
              tryThis: 'Follow the propane: it boils below and turns liquid above.',
            },
            { label: 'Full', value: 0 },
          ],
        },
        { label: 'Heats', role: '@grid.params.indoors', when: whenSimple, options: heats },
        {
          label: 'The house gets',
          role: '@grid.params.season',
          when: whenFull,
          options: houseGets,
          apart: [
            {
              when: [whenWinter, { role: '@grid.params.cools', value: 1 }],
              tryThis:
                'Cooling in winter: heat runs downhill out of the house, as when a real one thaws its outer coil.',
            },
            {
              when: [whenSummer, { role: '@grid.params.cools', value: 0 }],
              tryThis: 'Heating in summer: heat runs downhill into the house.',
            },
          ],
        },
        {
          label: 'Heats',
          role: '@grid.params.indoors',
          when: [whenFull, whenWinter],
          options: [
            ...heats,
            {
              label: 'Tank',
              value: 3,
              sets: { '@grid.params.pump': 1, '@grid.params.tap': 0 } as Readonly<Record<string, number>>,
              tryThis: 'Watch the warm water gather on top, then open the tap.',
            },
          ],
        },
        {
          label: 'Cools',
          role: '@grid.params.indoors',
          when: whenSummer,
          options: [
            {
              label: 'Floor',
              value: 0,
              sets: { '@grid.params.waterIn': 23, '@grid.params.waterOut': 18, '@grid.params.pump': 1 },
              tryThis: 'Make the outside hotter: less cold for the same electricity.',
            },
            {
              label: 'Fan coil',
              value: 1,
              sets: { '@grid.params.waterIn': 12, '@grid.params.waterOut': 7, '@grid.params.pump': 1 },
              tryThis: 'Colder water, less cold for the same electricity.',
            },
            { label: 'Air', value: 2, tryThis: 'Make the outside hotter: it gets harder.' },
          ],
        },
        {
          label: 'Into the tank',
          role: '@grid.params.coil',
          when: [whenFull, whenWinter, whenTank],
          list: 'tight',
          options: [
            { label: 'Direct', value: 0 },
            {
              label: 'Coil',
              value: 1,
              tryThis: 'Only heat gets through the coil: the machine must run hotter. Watch the COP.',
            },
          ],
        },
        {
          label: 'Propane',
          role: '@grid.params.filling',
          when: whenFull,
          list: 'tight',
          options: [
            { label: 'Too little', value: 0.12 },
            { label: 'Right', value: 0.36 },
            { label: 'Too much', value: 0.7 },
          ],
        },
      ],
      switches: [
        {
          label: 'Tap open',
          role: '@grid.params.tap',
          when: whenTank,
        },
        {
          label: 'Injection',
          role: '@grid.params.injection',
          when: whenFull,
          tryThis: 'The colder outside, the more injection brings: go down to −15 °C.',
        },
      ],
      sliders: [
        { label: 'Water in', role: '@grid.params.waterIn', unit: '°C', range: [15, 65], when: whenWinter },
        { label: 'Water out', role: '@grid.params.waterOut', unit: '°C', range: [20, 70], when: whenWinter },
        { label: 'Room air', role: '@grid.params.room', unit: '°C', range: [15, 60], when: whenWinter },
        {
          label: 'Outside air',
          role: '@grid.params.outside',
          unit: '°C',
          range: [-20, 20],
          when: whenWinter,
        },
        { label: 'Water in', role: '@grid.params.waterIn', unit: '°C', range: [8, 30], when: whenSummer },
        { label: 'Water out', role: '@grid.params.waterOut', unit: '°C', range: [5, 25], when: whenSummer },
        { label: 'Room air', role: '@grid.params.room', unit: '°C', range: [16, 35], when: whenSummer },
        {
          label: 'Outside air',
          role: '@grid.params.outside',
          unit: '°C',
          range: [20, 45],
          when: whenSummer,
        },
        {
          label: 'Compressor',
          role: '@grid.params.speed',
          unit: 'turns/s',
          when: whenSimple,
        },
        {
          label: 'Compressor',
          role: '@grid.params.speed',
          unit: 'turns/s',
          when: whenFull,
          kinds: {
            label: 'Kind of compressor',
            role: '@grid.params.compressor',
            options: [
              { label: 'Rolling', value: 0 },
              { label: 'Piston', value: 1 },
              { label: 'Scroll', value: 2 },
              { label: 'Turbo', value: 3 },
            ],
          },
        },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type HeatPumpSceneId = (typeof heatPumpSceneCatalogue)[number]['id'];

/**
 * The machine cut open with what stands round it, in its own units: x to the right, y down. While it heats, the propane
 * goes round against the clock, and the other way while it cools.
 */
export const cutaway = {
  width: 1942,
  height: 985,
  /** The casing's outer edges and the ground it stands on. */
  casing: { left: 200, right: 1750, top: 16, bottom: 888, shell: 16, ground: 935 },
  shelf: 596,
  /** The propane's channel in each heat exchanger. */
  coil: { left: 364, right: 1384, half: 43, wall: 8, fin: 32 },
  /** The middles of the channels: the one indoors with the house's water or air above, the one with the air outside below. */
  upper: 190,
  lower: 740,
  /** The water's channel round the upper one: how far from its middle it and its shell reach, and its pipes; the pump stays clear of the buttons over the closed card. */
  water: { half: 82, shell: 93, pipe: 15, y: 68, in: 460, out: 1334, pump: 368 },
  fans: [544, 874, 1204],
  /** Its middle and its foot. Its hose goes to the liquid's pipe at `port`. */
  bottle: { x: 336, y: 384, half: 16, high: 84, port: 284 },
  valve: { x: 274, y: 480, scale: 0.7 },
  /**
   * Its own measures are in units of its own, `scale` of the machine's. Its pipes run at `pipe`, through the ends of
   * the chamber.
   */
  compressor: { x: 1489, y: 480, scale: 0.7, chamber: 100, housing: 132, piston: 64, pipe: 1534 },
  /**
   * The four-way valve over it, by the inside of its chamber. The compressor's pipe comes in from below. In the roof are
   * the pipes to the upper coil, back to the compressor and to the lower coil, and under two of them hangs the slider, a
   * cup that joins them. The two on the right come up behind the chamber and bend over into it at `bend`. The middle one
   * goes down into the liquid separator.
   */
  fourWay: {
    left: 1504,
    right: 1720,
    top: 282,
    bottom: 356,
    wall: 7,
    upper: 1534,
    back: 1612,
    lower: 1690,
    port: 20,
    cup: { half: 67, deep: 44, wall: 8 },
    bend: 236,
  },
  /**
   * The vessel below the compressor that catches liquid, by its inside. The gas comes in through its roof. The bent pipe
   * to the compressor stands in it with its open end up, at `open`: down there, round at `turns` and up again. The model
   * says at which height that end is.
   */
  separator: { left: 1510, right: 1647, top: 592, bottom: 696, wall: 7, open: 1574, turns: 653 },
  /**
   * Half widths inside: of the pipes of liquid and squeezed gas, and of the wider ones for what boils at low pressure. Both
   * between the four-way valve and the coils are wide, as each has cold gas while the other has hot. The `bent` one
   * in the separator has less room.
   */
  pipe: { high: 18, low: 24, bent: 16, corner: 46 },
  /** Where the heat goes up into the compressor and out of it, and how wide a kW of it is. */
  heat: { x: 1470, corner: 74, wide: 11 },
  /**
   * What gas injection adds. Behind the upper coil a small pipe leaves the main one at `tee` and goes down at `feed`
   * through a valve of its own into the double pipe: a `jacket` round the main pipe, which is narrower in there. The
   * branch comes up in it, against the main liquid, and goes on at `pipe` and down at `down` into the compressor.
   */
  injection: {
    tee: 258,
    feed: 229,
    valve: 334,
    jacket: { top: 295, bottom: 417, inside: 12, half: 25, wall: 5 },
    pipe: 306,
    down: 1425,
    half: 6,
    thin: 4,
    wall: 3,
  },
  /**
   * The tank beside it, by its inside, and its wall. The machine's water goes up at `riser`, over the casing's roof at `over`
   * and in at `down`; the warm water comes back through a slotted pipe, `slots` out from the wall. On the other side a pipe
   * goes from its top to the tap, whose water falls into a basin, and one brings cold water in below.
   */
  tank: {
    left: 2028,
    right: 2308,
    top: 153,
    bottom: 900,
    wall: 14,
    riser: 1985,
    over: -34,
    down: 290,
    slots: 14,
    tap: { x: 2362, y: 505, basin: 700 },
  },
} as const;
/** What part of the machine's plane the picture shows: with the tank there is more beside it, so all is drawn smaller. */
export function stageOf(indoors: Indoors) {
  const { width, height } = cutaway,
    wide = 2532;
  return indoors === 'tank'
    ? { x: -62, y: -168, width: wide, height: (wide * height) / width }
    : { x: 0, y: 0, width, height };
}

/** The middle of the four-way valve's cup, for where its slider stands: 0 over the lower coil's pipe, 1 over the upper one's. */
export const cupAt = (slider: number) => {
  const { upper, back, lower } = cutaway.fourWay;
  return (back + lower) / 2 + (slider * (upper - lower)) / 2;
};

/** kW/K that a litre of water a minute carries: 4.18 kJ/kg·K, 0.994 kg to the litre. */
export const litre = (4.18 * 0.994) / 60;
/** Litres a minute of the pump at its slowest and at its fastest. */
export const pumpRange = [3, 40] as const;

type CircuitParams = Readonly<Record<string, number>>;
/** The settings as the machine has them: the simple one only heats, with a rolling piston and the right filling, whatever the full one is set to. */
export const simplified = <Params extends CircuitParams>(params: Params): Params =>
  params.simple
    ? {
        ...params,
        season: 0,
        cools: 0,
        compressor: 0,
        filling: heatPumpMachine.charge,
        injection: 0,
        indoors: indoorKinds[params.indoors] === 'tank' ? 0 : params.indoors,
      }
    : params;
/** The scene's machine with the pump of the house's water. */
export type Circuit = { pump: HeatPump; litres: number };
/** A tank is for warm water only: in summer the machine has a floor's water. */
export const indoorsOf = ({ indoors, season }: CircuitParams): Indoors =>
  season && indoorKinds[indoors] === 'tank' ? 'floor' : indoorKinds[indoors];
/** With a tank the water comes in as warm as at its bottom. Turned round, the machine takes its heat, and stops before it freezes. */
export const fromTank = (params: CircuitParams, bottom: number): CircuitParams => ({
  ...params,
  waterIn: bottom,
  waterOut: bottom + heatTank.lift,
  speed: params.speed * (params.cools ? Math.max(0, Math.min(1, (bottom - 3) / 3)) : 1),
});
/** Why gas injection cannot be had now: not every compressor has room for its port, and while the machine cools, what gets to the double pipe has boiled already. */
export const injectionWaits = ({ cools, compressor }: CircuitParams) =>
  cools
    ? 'Only while the machine heats'
    : takesInjection(compressorKinds[compressor])
      ? undefined
      : 'Only with Rolling or Scroll';
export const circuitInputs = (params: CircuitParams, litres: number): HeatPumpInputs => ({
  outdoor: { temperature: params.outside, flow: 1, medium: 'air' },
  indoor:
    indoorsOf(params) === 'air'
      ? { temperature: params.room, flow: 1, medium: 'air' }
      : { temperature: params.waterIn, flow: litre * litres, medium: 'water' },
  heating: !params.cools,
  compressor: compressorKinds[params.compressor],
  speed: params.speed,
  superheat: params.superheat,
  charge: params.filling,
  injection: params.injection > 0 && !injectionWaits(params),
  ...(params.auto === 0 && { valve: params.valve }),
});
export function runCircuit(circuit: Circuit, params: CircuitParams, seconds: number) {
  const steps = Math.ceil(seconds / 0.1),
    dt = seconds / steps,
    [slowest, fastest] = pumpRange;
  for (let step = 0; step < steps; step++) {
    const inputs = circuitInputs(params, circuit.litres);
    stepHeatPump(circuit.pump, inputs, dt);
    if (indoorsOf(params) !== 'air') {
      // By itself it moves the water that carries the heat between the two temperatures, a step at a time. While it heats,
      // that is what comes in: going by what goes out it would come too late, and slow water hold up a machine that
      // starts again.
      // Turned round by hand, the water changes by as much the other way.
      const { heating, heatIn, power } = readHeatPump(circuit.pump, inputs),
        heat = Math.abs(heating ? heatIn + power : heatIn),
        wanted = params.pump ? heat / Math.abs(params.waterOut - params.waterIn) / litre : params.flow;
      circuit.litres +=
        (Math.max(slowest, Math.min(fastest, wanted)) - circuit.litres) * (params.pump ? 0.2 : 2) * dt;
    }
  }
}
/** The weather and what comes in from the house do not jump with the season: these come to their settings in so many seconds. */
const drifting = ['outside', 'waterIn', 'room'] as const;
export const seasonTakes = 17;
/** By how much each was off as the season changed, and the seconds since. */
export type Season = Readonly<{ off: readonly number[]; since: number }>;
export const seasonFrom = (shown: CircuitParams, next: CircuitParams): Season => ({
  off: drifting.map((key) => shown[key] - next[key]),
  since: 0,
});
/** The settings on the way there. */
export function inSeason<Params extends CircuitParams>(params: Params, season: Season | undefined): Params {
  if (!season || season.since >= seasonTakes) {
    return params;
  }
  const t = season.since / seasonTakes,
    left = 1 - t * t * (3 - 2 * t);
  return {
    ...params,
    ...Object.fromEntries(drifting.map((key, k) => [key, params[key] + left * season.off[k]])),
  };
}
/** The machine as it stands after minutes with these settings. */
export function settledCircuit(params: CircuitParams): Circuit {
  const inside = indoorsOf(params) === 'air' ? params.room : params.waterIn,
    pump = restingHeatPump(
      params.outside,
      inside,
      params.filling,
      compressorKinds[params.compressor],
      !params.cools,
      !params.simple,
    ),
    circuit = {
      pump: params.speed > 0 ? fillWarmCoil(pump) : pump,
      litres: params.pump ? 15 : params.flow,
    };
  runCircuit(circuit, params, 150);
  return circuit;
}

/** The Look leaves the picture to the machine. */
export function heatPumpSceneParts(id: HeatPumpSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Heat pump',
      appearance: 'cooling-circuit',
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' },
      kind: 'grid',
      grid: {
        ...defaultGridDefinition('heat-pump'),
        size: 160,
        extent: { width: 1, height: cutaway.height / cutaway.width },
      },
    },
    look: { layers: [], frame: { objects: 'skins' } },
  };
}

/** What a temperature in °C looks like, in the picture and on its plates. */
export const heatColours: readonly (readonly [celsius: number, red: number, green: number, blue: number])[] =
  [
    [-45, 116, 92, 226],
    [-22, 66, 104, 224],
    [-5, 58, 146, 232],
    [10, 122, 194, 236],
    [22, 238, 220, 178],
    [36, 255, 182, 78],
    [52, 248, 116, 44],
    [72, 226, 60, 40],
    [110, 196, 36, 56],
    [260, 255, 64, 110],
  ];
/** What a pressure in bar looks like in the Pressure view: brighter is higher, in hues that neither heat nor cold has. */
export const pressureColours: typeof heatColours = [
  [1, 14, 52, 70],
  [2.5, 14, 86, 98],
  [5, 24, 124, 116],
  [9, 60, 176, 124],
  [14, 138, 222, 118],
  [22, 212, 246, 140],
  [36, 252, 255, 214],
];
export const heatColour = (celsius: number) => colourAt(heatColours, celsius);
export const pressureColour = (bar: number) => colourAt(pressureColours, bar);
function colourAt(stops: typeof heatColours, value: number): string {
  const k = stops.findIndex(([at]) => at > value);
  if (k <= 0) {
    return `rgb(${stops.at(k)!.slice(1).join(' ')})`;
  }
  const [low, high] = [stops[k - 1], stops[k]],
    share = (value - low[0]) / (high[0] - low[0]);
  return `rgb(${[1, 2, 3].map((i) => Math.round(low[i] + share * (high[i] - low[i]))).join(' ')})`;
}

/** A share of the full room, or of the way from a turbo's hub outward, and the bar there. */
export type IndicatorPoint = readonly [share: number, bar: number];
/** Pressure over room in the compressor, as its gas has gone through it in the last turns, and where it is now. */
export type PumpIndicator = Readonly<{ line: readonly IndicatorPoint[]; now: readonly IndicatorPoint[] }>;

export const pumpParts = ['valve', 'evaporator', 'compressor', 'condenser'] as const;
/** The four parts in the order a drop passes them, from the valve on. */
export type PumpPart = (typeof pumpParts)[number];
/** What can be pointed at, and have a number and a sentence of its own. */
export type PumpPlace = PumpPart | 'separator' | 'pump' | 'tank' | 'injection';
export type PumpMistake =
  | 'locked'
  | 'liquid'
  | 'unguarded'
  | 'caught'
  | 'little'
  | 'starved'
  | 'much'
  | 'stalled'
  | 'off'
  | 'even'
  | 'limit'
  | 'hot'
  | 'slowest'
  | 'fastest';
/** The machine as one frame shows it. */
export type PumpState = Readonly<{
  reading: HeatPumpReading;
  /** Turns a second, the valve's opening and the water's litres a minute as they are, which follow their settings. */
  speed: number;
  valve: number;
  litres: number;
  /** The share of the liquid separator that liquid fills in the picture, where it needs a moment to get there. */
  caught: number;
  /** kg of propane in the machine, and as asked for. */
  propane: number;
  filling: number;
  indoors: Indoors;
  /** °C of the tank's water by row, from the top down, and of what the tap draws or would, whether that is open, and the litres that it has drawn. */
  tank:
    | Readonly<{
        rows: ArrayLike<number>;
        warmest: number;
        open: boolean;
        poured: number;
        /** With a coil, by how much the water in it is warmer than the tank's round it, in the middle. */
        gap: number | undefined;
      }>
    | undefined;
  /** With gas injection, the same machine without it. */
  without: HeatPumpReading | undefined;
  /** °C of the air outside, and of the water or the air that comes in from the house. */
  outside: number;
  inside: number;
  /** While the four-way valve waits for pressure to move, and from its move on what the machine is at until the pressures have built up again. */
  turn: PumpTurn | undefined;
  mistake: PumpMistake | undefined;
  /** The drop to follow. */
  drop: Readonly<{ x: number; y: number; part: PumpPart; enthalpy: number; pressure: number }>;
  indicator: PumpIndicator;
}>;

/** The upper coil and the lower one, whichever of them is warm. */
export const coilsOf = ({ heating, condenser, evaporator }: HeatPumpReading) =>
  heating ? ([condenser, evaporator] as const) : ([evaporator, condenser] as const);

/** What lies in each coil's pipe to the liquid's valve: what comes through, or what stands in the coil's end there. */
export function atValve(reading: HeatPumpReading) {
  const { heating, condenser, evaporator, flash, valveFlow } = reading,
    // Just after the four-way valve has turned, it goes from the cold coil to the warm one.
    into = valveFlow > 1e-4 ? evaporator : valveFlow < -1e-4 ? condenser : undefined;
  return coilsOf({ ...reading, heating }).map((coil) => (coil === into ? flash : coil.pipes.valve));
}

/** °C and state of the gas in each coil's pipe to the four-way valve: the squeezed gas where that goes, else what the coil gives. */
export function atTurner(reading: HeatPumpReading) {
  const { pressed } = reading.turner;
  return coilsOf(reading).map((coil, k) =>
    (k ? pressed.outdoor : pressed.indoor) > 0 ? reading.discharge : coil.pipes.compressor,
  );
}

/** The slider waits, slides, has slid while the pressures still even out, or they build up the other way. */
export type PumpTurn = 'waits' | 'rushes' | 'evens' | 'builds';
/** How far the machine is with what is asked of the four-way valve. */
export function pumpTurn(
  reading: HeatPumpReading,
  { cools, speed }: CircuitParams,
  before: PumpTurn | undefined,
): PumpTurn | undefined {
  const { slider, heating, condenser, evaporator } = reading;
  if (slider % 1) {
    return 'rushes';
  }
  if (slider !== cools) {
    return 'waits';
  }
  // Switched off, nothing builds up again: what stands in the coils pushed the slider.
  if (!before || !speed) {
    return;
  }
  if (heating === !!cools) {
    return 'evens';
  }
  // Where heat runs downhill anyway they stay close to each other.
  const built = condenser.pressure - evaporator.pressure > heatPumpMachine.slider.least;
  return built || stored(reading).settled ? undefined : 'builds';
}
export const turnTexts: Readonly<Record<PumpTurn, string>> = {
  waits: 'Not switched yet: the four-way valve waits for the compressor’s pressure to push it.',
  rushes: 'The valve slides: squeezed gas rushes into the cold coil.',
  evens: 'Switched: the pressures even out, and the compressor has hardly anything to squeeze against.',
  builds: 'The pressures have met. Now they build up the other way.',
};
/** What the propane does in the upper coil or the lower one. While the machine turns round, that hangs on whether its metal is still warmer than boiling propane. */
export function coilDoes({ reading, turn }: PumpState, upper: boolean): 'boils' | 'turns liquid' | undefined {
  const coil = coilsOf(reading)[upper ? 0 : 1];
  if (!turn || turn === 'waits') {
    return coil === reading.evaporator ? 'boils' : 'turns liquid';
  }
  const wet = coil.cells.flatMap(({ vapour }, k) =>
      vapour > 0 && vapour < 1 ? [coil.wall[k] - coil.boiling] : [],
    ),
    over = wet.reduce((sum, kelvin) => sum + kelvin, 0) / wet.length;
  return over > 0.3 ? 'boils' : over < -0.3 ? 'turns liquid' : undefined;
}

/** What went wrong, if anything did. One that shows already stays a little longer, so that it does not flicker. */
export function pumpMistake(
  reading: HeatPumpReading,
  { pump, litres }: Circuit,
  params: CircuitParams,
  before: PumpMistake | undefined,
): PumpMistake | undefined {
  const past = (mistake: PumpMistake, value: number, from: number, until: number) =>
    value > (before === mistake ? until : from);
  if (params.speed < 1) {
    return reading.condenser.pressure / reading.evaporator.pressure < 1.15 ? 'even' : 'off';
  }
  if (reading.locked) {
    return 'locked';
  }
  if (
    reading.compressor === 'turbo' &&
    // It shows on while the wheel starts again and is about to stall once more.
    (reading.wheel.stalled || (before === 'stalled' && reading.wheel.flow < 0.8))
  ) {
    return 'stalled';
  }
  const propane = propaneIn(pump),
    slowed = pump.speed < params.speed - 2,
    // How much further than asked the water is warmed or cooled, whichever of the two it is.
    amiss =
      params.pump && indoorsOf(params) !== 'air'
        ? Math.abs(reading.leaving.indoor - params.waterIn) - Math.abs(params.waterOut - params.waterIn)
        : 0;
  return past(pump.separator ? 'liquid' : 'unguarded', reading.liquidDrawn, 0.1, 0.075)
    ? pump.separator
      ? 'liquid'
      : 'unguarded'
    : pump.separator && past('caught', 1 - reading.evaporator.pipes.compressor.vapour, 0.1, 0.03)
      ? 'caught'
      : propane < 0.3 && past('little', reading.condenser.pipes.valve.vapour, 0.03, 0.01)
        ? 'little'
        : past('starved', reading.superheat, 15, 11)
          ? 'starved'
          : propane > 0.45 && past('much', reading.subcooling, 10, 8)
            ? 'much'
            : past('limit', reading.condenser.pressure, 28, 27.5)
              ? 'limit'
              : slowed && past('hot', reading.squeezed, 131, 129)
                ? 'hot'
                : litres < pumpRange[0] + 0.1 && past('slowest', -amiss, 0.6, 0.4)
                  ? 'slowest'
                  : litres > pumpRange[1] - 0.3 && past('fastest', amiss, 0.6, 0.4)
                    ? 'fastest'
                    : undefined;
}
export const mistakeTexts: Readonly<Record<PumpMistake, readonly [part: PumpPlace, text: string]>> = {
  locked: [
    'compressor',
    'Stopped: liquid got in, which cannot be squeezed. A heater boils it off, then it starts again. Less propane helps.',
  ],
  liquid: [
    'compressor',
    'Liquid gets into the compressor: a scroll’s spirals give way, any other would stop.',
  ],
  unguarded: [
    'compressor',
    'Liquid gets into the compressor, which could break it: the full machine catches that before it.',
  ],
  caught: ['separator', 'Liquid comes back with the gas: the separator catches it before the compressor.'],
  little: ['valve', 'Too little propane: gas bubbles reach the valve, and the cold coil runs short.'],
  starved: [
    'evaporator',
    'Starved: too little comes through the valve, and much of the coil only warms gas.',
  ],
  much: ['condenser', 'Too much propane: liquid takes the room to turn liquid in, and the pressure climbs.'],
  stalled: ['compressor', 'Stalled: the wheel is too slow for this pressure.'],
  off: ['compressor', 'Switched off: the pressures even out.'],
  even: ['compressor', 'Same pressure, same boiling point: no heat climbs.'],
  limit: ['condenser', 'Pressure limit: the compressor slows itself.'],
  hot: ['compressor', 'Gas too hot: the oil would break down, so it slows itself.'],
  slowest: ['pump', 'Pump at its slowest: the water still does not get as far as asked.'],
  fastest: ['pump', 'Pump at its fastest: the water still goes further than asked.'],
};

/** Turns a second as they are, for a compressor's place on the dial: the small turbo wheel makes thousands. */
export const turnsOf = (kind: CompressorKind | undefined, speed: number) =>
  Math.round(speed * (kind === 'turbo' ? otherCompressors.turbo.gear : 1));

const minus = (text: string) => text.replace('-', '−');
export const degrees = (celsius: number) => minus(`${Math.round(celsius) || 0}\u00a0°C`);

/** What passes the warm coil and the cold one, and its °C as it comes. */
export function passes({ reading: { heating }, outside, inside, indoors }: PumpState) {
  const outdoors = { what: 'Air', where: 'the air outside', celsius: outside },
    house =
      indoors === 'air'
        ? { what: 'Air', where: 'the room', celsius: inside }
        : { what: 'Water', where: 'the water', celsius: inside };
  return heating ? { warm: house, cold: outdoors } : { warm: outdoors, cold: house };
}

/** What happens to the propane in a part, true as the machine runs now. */
export function partSentence(part: PumpPlace, state: PumpState): string {
  const { reading, speed, caught } = state,
    { condenser, evaporator } = reading,
    { warm, cold } = passes(state),
    at = ({ what, celsius }: typeof warm) => `${what} at ${degrees(celsius)}`,
    lower = (text: string) => text[0].toLowerCase() + text.slice(1);
  switch (part) {
    case 'valve':
      return condenser.boiling - evaporator.boiling > 3
        ? `The valve drops the pressure. Now it boils at ${degrees(evaporator.boiling)}.`
        : 'The same pressure on both sides: nothing streams through.';
    case 'evaporator':
      return evaporator.boiling < cold.celsius - 0.5 && reading.heatIn > 0.05
        ? `${at(cold)} is warm enough to boil it: it takes the heat in.`
        : `It boils at ${degrees(evaporator.boiling)}: ${lower(at(cold))} does not boil it.`;
    case 'compressor':
      return speed < 1
        ? 'It stands still: nothing is squeezed.'
        : `${reading.compressor === 'turbo' ? 'Thrown outward' : 'Squeezed'}: ${
            condenser.boiling > warm.celsius + 0.5
              ? `it turns liquid already at ${degrees(condenser.boiling)}, warmer than ${warm.where}.`
              : `its boiling point climbs, to ${degrees(condenser.boiling)} now.`
          }`;
    case 'condenser':
      return condenser.boiling > warm.celsius + 0.5 && reading.heatOut > 0.05
        ? `${at(warm)} is cold enough to turn it liquid: it gives the heat off.`
        : `It boils at ${degrees(condenser.boiling)}: ${lower(at(warm))} does not turn it liquid.`;
    case 'separator':
      return caught > 0.005
        ? 'Liquid stays at the bottom: only gas goes on, and a little liquid with the oil through a small hole.'
        : 'Liquid that comes with the gas would stay here: the compressor cannot squeeze it.';
    case 'injection':
      return `A part of the liquid boils at ${degrees(reading.injection?.boiling ?? 0)} and joins half way: more gas for the warm coil, less work for each kg.`;
    case 'pump':
      return 'More water changes its temperature less, less water more: the heat is nearly the same.';
    case 'tank':
      return state.tank?.gap !== undefined
        ? 'Both waters stay apart, so the tank’s could be for drinking. Heat needs a difference to get through the coil.'
        : state.tank?.open
          ? 'The tap takes the warmest water from the top, and cold water comes in below.'
          : 'Warm water is lighter and stays on top: the machine draws the coldest from the bottom.';
  }
}

/** A number of the machine beside it, with a line to its place. */
export type PumpPlate = Readonly<{
  part: PumpPlace;
  value: string;
  what: string;
  /** Its near upper corner: it lies to the left of `x` on the left side, to the right on the right one, or about it. */
  side: 'left' | 'middle' | 'right';
  x: number;
  y: number;
  /** Where its line goes. */
  to: readonly [number, number];
}>;
export function pumpPlates(state: PumpState): readonly PumpPlate[] {
  const { reading, speed, valve, litres, caught, outside, inside, indoors } = state,
    { heating, discharge, leaving } = reading,
    [above, below] = coilsOf(reading),
    [aboveIs, belowIs] = heating
      ? (['condenser', 'evaporator'] as const)
      : (['evaporator', 'condenser'] as const),
    /** What the pressure means there. */
    [aboveDoes, belowDoes] = [true, false].map((upper) => coilDoes(state, upper)),
    { water, coil, casing, fourWay, separator } = cutaway,
    { straight } = reading,
    left = casing.left - 10,
    right = casing.right + 10,
    air = indoors === 'air';
  const plate = (
    part: PumpPlate['part'],
    value: string,
    what: string,
    side: PumpPlate['side'],
    x: number,
    y: number,
    ...to: [number, number]
  ): PumpPlate => ({ part, value, what, side, x, y, to });
  return [
    ...(air
      ? [
          plate(aboveIs, degrees(inside), 'room air', 'left', left, 250, coil.left + 50, 310),
          plate(aboveIs, degrees(leaving.indoor), 'to room', 'right', right, 60, 1310, 26),
          plate(
            aboveIs,
            degrees(above.boiling),
            aboveDoes ?? 'would boil',
            'left',
            left,
            130,
            coil.left + 40,
            200,
          ),
        ]
      : [
          plate(
            aboveIs,
            degrees(inside),
            'water in',
            'left',
            left,
            104,
            indoors === 'tank' ? cutaway.tank.down : 150,
            indoors === 'tank' ? 22 : water.y,
          ),
          ...(straight
            ? []
            : [
                plate(
                  'pump',
                  `${litres.toFixed(1)} l/min`,
                  'water pump',
                  'left',
                  left,
                  216,
                  water.pump - 28,
                  water.y + 26,
                ),
              ]),
          plate(aboveIs, degrees(leaving.indoor), 'water out', 'right', right, 118, right + 44, water.y),
          plate(
            aboveIs,
            `${aboveDoes === 'boils' ? 'Boils' : aboveDoes ? 'Turns liquid' : 'Would boil'} at ${degrees(above.boiling)}`,
            '',
            'middle',
            834,
            34,
            834,
            176,
          ),
        ]),
    plate(
      'valve',
      `${Math.round(100 * valve)} % open`,
      'valve',
      'left',
      left,
      440,
      cutaway.valve.x - 36,
      480,
    ),
    ...(reading.injection
      ? [
          plate(
            'injection',
            degrees(reading.injection.boiling),
            'branch boils',
            'left',
            left,
            344,
            cutaway.injection.feed - 9,
            cutaway.injection.valve,
          ),
        ]
      : []),
    plate(belowIs, degrees(outside), 'outside air', 'left', left, 616, coil.left + 40, 624),
    ...(straight
      ? []
      : [plate(belowIs, degrees(leaving.outdoor), 'air leaves', 'left', left, 820, 262, 912)]),
    plate(
      'compressor',
      degrees(discharge.temperature),
      'hot gas',
      'right',
      right,
      262,
      ...((straight ? [fourWay.upper + 6, 300] : [fourWay.right - 8, fourWay.bottom - 12]) as [
        number,
        number,
      ]),
    ),
    plate(
      'compressor',
      // Four digits with their unit would reach the tank's pipe.
      ...((indoors === 'tank' && reading.compressor === 'turbo'
        ? [`${turnsOf(reading.compressor, speed)}/s`, 'wheel turns']
        : [`${turnsOf(reading.compressor, speed)} turns/s`, 'compressor']) as [string, string]),
      'right',
      right,
      616,
      cutaway.compressor.x + 84,
      512,
    ),
    ...(straight
      ? []
      : [
          plate(
            'separator',
            caught > 0.005 ? `${Math.round(100 * caught)} % liquid` : 'no liquid',
            'separator',
            'right',
            right,
            712,
            separator.right - 14,
            separator.bottom - 40,
          ),
        ]),
    // Beside the machine: under the coil it would cover a fan.
    plate(belowIs, degrees(below.boiling), belowDoes ?? 'would boil', 'left', left, 716, coil.left + 40, 760),
  ];
}

/** The balance in hundredths of a kW that add up as they are read, also with what the machine keeps while it changes. */
export function pumpBalance(reading: HeatPumpReading) {
  const { heating, heatIn, heatOut, power, electric, efficiency, leaving } = reading,
    exact = (value: number) => Math.round(100 * value) / 100 || 0,
    { keeps, settled } = stored(reading),
    into = exact(heatIn),
    drive = exact(power),
    out = settled ? exact(into + drive) : exact(heatOut);
  return {
    into,
    drive,
    out,
    /** What the machine keeps, or below 0 gives back. */
    keeps: settled ? 0 : exact(keeps),
    // What fan, pump and control take stays the same, so it is not left to the last digit.
    electric: electric > 0 ? exact(drive + exact(heatPumpMachine.extras)) : 0,
    settled,
    efficiency,
    /** The same with what the metal keeps counted in: a tank's water never stands still, and so it does not jump. */
    lasting: electric > 0 ? (heatIn + power) / electric : 0,
    /** Of a perfect machine between the air outside and what goes back into the house. */
    best: (outside: number) => {
      const climb = (leaving.indoor - outside) * (heating ? 1 : -1);
      return climb > 1 ? (leaving.indoor + 273.15) / climb : undefined;
    },
  };
}

/** A place along a heat exchanger, 0 at its left end to 1 at its right one, and the °C there. */
export type CurvePoint = readonly [at: number, celsius: number];
/**
 * °C along the upper or the lower heat exchanger: of the propane and of what passes it. `wet` and `dry` are where the propane is all
 * liquid and all gas, or its nearer end; between them it boils or turns liquid.
 */
export function coilCurve({ reading, indoors, inside: came }: PumpState, upper: boolean) {
  const which = upper ? 0 : 1,
    side = coilsOf(reading)[which],
    { cells, after, boiling } = side,
    [from, to] = [atValve(reading)[which], atTurner(reading)[which]],
    last = cells.length - 1,
    water = upper && indoors !== 'air';
  // From the left end to the right one, as the picture has them.
  const places = [
    { at: 0, ...from },
    ...cells.map((_, k) => ({ at: (k + 0.5) / cells.length, ...cells[last - k] })),
    { at: 1, ...to },
  ];
  // Gas lies to the right in both.
  const crossing = (share: number) => {
    const k = places.findIndex(({ vapour }) => vapour > share);
    if (k <= 0) {
      return k < 0 ? 1 : 0;
    }
    const [a, b] = [places[k - 1], places[k]];
    return a.at + ((share - a.vapour) / (b.vapour - a.vapour)) * (b.at - a.at);
  };
  const [wet, dry] = [crossing(0), crossing(1)],
    corners = [wet, dry].filter((at) => at > 0 && at < 1).map((at): CurvePoint => [at, boiling]),
    propane = [...places.map(({ at, temperature }): CurvePoint => [at, temperature]), ...corners].toSorted(
      ([a], [b]) => a - b,
    );
  return {
    propane,
    /** The water, which runs to the right, or the air that has passed. */
    passing: [
      [0, water ? came : after[last]],
      // Water has passed a cell at its right edge, air all along it.
      ...after
        .map((celsius, k): CurvePoint => [1 - (k + (water ? 0 : 0.5)) / cells.length, celsius])
        .toReversed(),
      [1, after[0]],
    ] satisfies readonly CurvePoint[],
    wet,
    dry,
  };
}

/**
 * The way of the gas in the diagram where a second stream joins it: the enthalpy at the middle pressure before both have
 * mixed, and after. The work is shared between the two stretches as the pressure climbs.
 */
export function joins({
  injection,
  compressorFlow,
  power,
  suction,
  evaporator,
  condenser,
}: Pick<HeatPumpReading, 'injection' | 'compressorFlow' | 'power' | 'suction' | 'evaporator' | 'condenser'>) {
  if (!injection || compressorFlow <= 0) {
    return;
  }
  const { pressure, injected, enters } = injection,
    all = compressorFlow + injected,
    [first, second] = [
      Math.log(pressure / evaporator.pressure),
      Math.max(0, Math.log(condenser.pressure / pressure)),
    ],
    before = suction + (power * first) / (compressorFlow * first + all * second);
  return { before, after: (compressorFlow * before + injected * enters) / all };
}

/** The diagram's edges: kJ/kg to the right and bar upwards. A starved machine runs out of it on the right. */
export const diagramRange = { enthalpy: [90, 860], pressure: [0.85, 50] } as const;
/** The place of a state in the diagram, 0 to 1 from its lower left corner. */
export const diagramPlace = (enthalpy: number, pressure: number) => {
  const [least, most] = diagramRange.enthalpy,
    [low, high] = diagramRange.pressure;
  return { x: (enthalpy - least) / (most - least), y: Math.log(pressure / low) / Math.log(high / low) };
};
/** Where liquid and gas are both there: along the liquid's side up, and down the gas's. */
export const diagramDome = (() => {
  const points = Array.from({ length: 67 }, (_, k) => boilingPoint(-44 + 2 * k)),
    side = (key: 'liquid' | 'vapour') => points.map((point) => diagramPlace(point[key], point.pressure)),
    [up, down] = [side('liquid'), side('vapour').toReversed()],
    [from, to] = [up.at(-1)!, down[0]],
    // Both sides meet at 97 °C and 42.5 bar, closer to there than the property table goes.
    top = diagramPlace(555, 42.5);
  // A curve between them that passes there.
  const over = { x: 2 * top.x - (from.x + to.x) / 2, y: 2 * top.y - (from.y + to.y) / 2 },
    cap = Array.from({ length: 9 }, (_, k) => {
      const t = (k + 1) / 10,
        at = (key: 'x' | 'y') => (1 - t) ** 2 * from[key] + 2 * t * (1 - t) * over[key] + t ** 2 * to[key];
      return { x: at('x'), y: at('y') };
    });
  return [...up, ...cap, ...down];
})();

import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import {
  boilingPoint,
  heatPumpMachine,
  otherCompressors,
  type CompressorKind,
  type HeatPumpReading,
} from './heat-pump';
import { scalarObjectDefaults } from './scalar-document';
import type { ScenePlay } from './scene-play';

export const heatPumpSceneCatalogue = [
  {
    id: 'fridge-cycle',
    name: 'How a fridge makes cold',
    group: 'Machines',
    description:
      'Heat never goes from cold to warm by itself. A fridge carries it there with propane, whose boiling point follows its pressure: at low pressure the cold air boils it, at high pressure the warm air turns it liquid again. An air conditioner and a heat pump are the same machine; this one has the size of theirs. All of it is calculated: the propane goes round as 7200 parcels of equal mass, which boil and turn liquid where heat passes. The liquid is drawn higher, the pipes wider and the compressor at least 80 times slower than they are, and the marked parcel takes its time around the compressor.',
    tryThis: 'Follow the drop, then turn the valve.',
    play: {
      choices: [
        {
          label: 'Compressor',
          role: '@grid.params.compressor',
          options: [
            { label: 'Rolling', value: 0 },
            { label: 'Piston', value: 1, tryThis: 'Watch its two flaps: only the pressure moves them.' },
            { label: 'Scroll', value: 2, tryThis: 'Follow the gas from the rim to the middle.' },
            { label: 'Turbo', value: 3, tryThis: 'Make the warm side hot: the wheel stalls.' },
          ],
        },
      ],
      sliders: [
        { label: 'Speed', role: '@grid.params.speed', unit: 'turns/s' },
        {
          label: 'Valve',
          role: '@grid.params.valve',
          range: [0.02, 1],
          scale: 'log',
          unit: '%',
          times: 100,
        },
        { label: 'Cold side', role: '@grid.params.cold', unit: '°C' },
        { label: 'Warm side', role: '@grid.params.warm', unit: '°C' },
      ],
      switches: [
        { label: 'Valve sets itself', role: '@grid.params.auto' },
        { label: 'Diagram', role: '@grid.params.diagram' },
      ],
    } satisfies ScenePlay,
  },
] as const;
export type HeatPumpSceneId = (typeof heatPumpSceneCatalogue)[number]['id'];

/** The machine cut open, in its own units: x to the right, y down, the propane going round against the clock. */
export const cutaway = {
  width: 1600,
  height: 1000,
  coil: { left: 260, right: 1310, half: 62, wall: 14, fin: 34 },
  /** The middles of the coils: the warm one above, the cold one below. */
  warm: 235,
  cold: 765,
  valve: { x: 150, y: 500 },
  /** Its pipes run at `pipe`, through the ends of the chamber. */
  compressor: { x: 1400, y: 500, chamber: 100, housing: 132, piston: 64, pipe: 1477 },
  /** Half widths inside: liquid and squeezed gas, and what boils at low pressure. */
  pipe: { high: 18, low: 24, corner: 46 },
} as const;

/** The Look leaves the picture to the machine. */
export function heatPumpSceneParts(id: HeatPumpSceneId): Readonly<{ grid: GridFieldObject; look: Look }> {
  return {
    grid: {
      ...scalarObjectDefaults(`${id}-grid`),
      name: 'Cooling circuit',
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
    [20, 238, 216, 172],
    [31, 255, 178, 82],
    [55, 246, 104, 44],
    [110, 220, 58, 44],
    [260, 255, 64, 110],
  ];
export function heatColour(celsius: number): string {
  const k = heatColours.findIndex(([at]) => at > celsius);
  if (k <= 0) {
    return `rgb(${heatColours.at(k)!.slice(1).join(' ')})`;
  }
  const [low, high] = [heatColours[k - 1], heatColours[k]],
    share = (celsius - low[0]) / (high[0] - low[0]);
  return `rgb(${[1, 2, 3].map((i) => Math.round(low[i] + share * (high[i] - low[i]))).join(' ')})`;
}

export const pumpParts = ['valve', 'evaporator', 'compressor', 'condenser'] as const;
/** The four parts in the order a drop passes them, from the valve on. */
export type PumpPart = (typeof pumpParts)[number];
export type PumpMistake = 'liquid' | 'starved' | 'stalled' | 'off' | 'even' | 'limit';
/** The machine as one frame shows it. */
export type PumpState = Readonly<{
  reading: HeatPumpReading;
  /** Turns a second and the valve's opening as they are, which follow their settings. */
  speed: number;
  valve: number;
  cold: number;
  warm: number;
  mistake: PumpMistake | undefined;
  /** The drop to follow. */
  drop: Readonly<{ x: number; y: number; part: PumpPart; enthalpy: number; pressure: number }>;
}>;

/** What lies in the pipe behind the valve: what came through, or what stands in the coil's end once nothing comes. */
export function behindValve({ flash, evaporator, valveFlow }: HeatPumpReading) {
  return valveFlow > 1e-4 ? flash : evaporator.pipes.valve;
}

/** What went wrong, if anything did. One that shows already stays a little longer, so that it does not flicker. */
export function pumpMistake(
  reading: HeatPumpReading,
  speed: number,
  before: PumpMistake | undefined,
): PumpMistake | undefined {
  const past = (mistake: PumpMistake, value: number, from: number, until: number) =>
    value > (before === mistake ? until : from);
  if (speed < 1) {
    return reading.condenser.pressure / reading.evaporator.pressure < 1.15 ? 'even' : 'off';
  }
  if (reading.compressor === 'turbo' && reading.wheel.stalled) {
    return 'stalled';
  }
  return past('liquid', reading.liquidDrawn, 0.1, 0.04)
    ? 'liquid'
    : past('starved', reading.superheat, 15, 11)
      ? 'starved'
      : past('limit', reading.condenser.pressure, 28, 27.5)
        ? 'limit'
        : undefined;
}
export const mistakeTexts: Readonly<Record<PumpMistake, readonly [part: PumpPart, text: string]>> = {
  liquid: ['compressor', 'Liquid in the compressor: it cannot be squeezed.'],
  starved: ['evaporator', 'Starved: too little comes through the valve to boil.'],
  stalled: ['compressor', 'Stalled: the wheel is too slow for this pressure.'],
  off: ['compressor', 'Switched off: the pressures even out.'],
  even: ['compressor', 'Same pressure, same boiling point: no heat climbs.'],
  limit: ['condenser', 'Pressure limit: the compressor slows itself.'],
};

/** Turns a second as they are, for a compressor's place on the dial: the small turbo wheel makes thousands. */
export const turnsOf = (kind: CompressorKind | undefined, speed: number) =>
  Math.round(speed * (kind === 'turbo' ? otherCompressors.turbo.gear : 1));

const minus = (text: string) => text.replace('-', '−');
export const degrees = (celsius: number) => minus(`${Math.round(celsius) || 0}\u00a0°C`);

/** What happens to the propane in a part, true as the machine runs now. */
export function partSentence(part: PumpPart, { reading, speed, cold, warm }: PumpState): string {
  const { condenser, evaporator } = reading;
  switch (part) {
    case 'valve':
      return condenser.boiling - evaporator.boiling > 3
        ? `The valve drops the pressure. Now it boils at ${degrees(evaporator.boiling)}.`
        : 'The same pressure on both sides: nothing streams through.';
    case 'evaporator':
      return evaporator.boiling < cold - 0.5 && reading.heatIn > 0.05
        ? `Air at ${degrees(cold)} is warm enough to boil it: it takes the heat in.`
        : `It boils at ${degrees(evaporator.boiling)}: air at ${degrees(cold)} does not boil it.`;
    case 'compressor':
      return speed < 1
        ? 'It stands still: nothing is squeezed.'
        : `${reading.compressor === 'turbo' ? 'Thrown outward' : 'Squeezed'}: now it boils at ${degrees(condenser.boiling)}.`;
    case 'condenser':
      return condenser.boiling > warm + 0.5 && reading.heatOut > 0.05
        ? `Air at ${degrees(warm)} is cold enough to turn it liquid: it gives the heat off.`
        : `It boils at ${degrees(condenser.boiling)}: air at ${degrees(warm)} does not turn it liquid.`;
  }
}

/** The propane at a place: how warm it is, where it boils at its pressure, and what it is doing. */
export type PumpPlate = Readonly<{
  part: PumpPart;
  /** The upper left corner. */
  x: number;
  y: number;
  is: number;
  boils: number;
  what: string;
}>;
export function pumpPlates({ reading }: PumpState): readonly PumpPlate[] {
  const { condenser, evaporator, discharge } = reading,
    last = heatPumpMachine.cells - 1,
    within = 4;
  const at = (
    part: PumpPart,
    x: number,
    y: number,
    side: Readonly<{ pressure: number; boiling: number }>,
    { temperature, vapour }: Readonly<{ temperature: number; vapour: number }>,
    heat: number,
  ): PumpPlate => ({
    part,
    x,
    y,
    is: temperature,
    boils: side.boiling,
    what: `${
      vapour <= 0
        ? 'liquid'
        : vapour >= 1
          ? temperature > 45
            ? 'hot gas'
            : 'gas'
          : Math.abs(heat) < 0.004
            ? 'liquid and gas'
            : heat > 0
              ? 'boiling'
              : 'turning liquid'
    }, ${side.pressure.toFixed(1)} bar`,
  });
  return [
    at('valve', 262, 572, evaporator, evaporator.cells[last], evaporator.heat[last]),
    at('evaporator', 1040, 572, evaporator, evaporator.cells[0], evaporator.heat[0]),
    at('compressor', 1372, 108, condenser, discharge, 0),
    at('condenser', 1040, 350, condenser, condenser.cells[within], condenser.heat[within]),
    at('condenser', 262, 350, condenser, condenser.cells[last], condenser.heat[last]),
  ];
}

/** The balance in tenths of a kW that add up as they are read, once the machine has settled. */
export function pumpBalance({ heatIn, heatOut, power }: HeatPumpReading) {
  const tenth = (value: number) => Math.round(10 * value) / 10 || 0,
    into = tenth(heatIn),
    drive = tenth(power);
  return {
    into,
    drive,
    out: Math.abs(heatIn + power - heatOut) < 0.06 ? tenth(into + drive) : tenth(heatOut),
  };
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

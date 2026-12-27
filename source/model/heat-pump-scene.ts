import type { Look } from '../looks';
import type { GridFieldObject } from './field-document';
import { defaultGridDefinition } from './grid-field';
import {
  boilingPoint,
  compressorKinds,
  heatPumpMachine,
  otherCompressors,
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

/** What the warm side can heat. */
export const heated = ['floor', 'radiator', 'air'] as const;
export type Heated = (typeof heated)[number];

export const heatPumpSceneCatalogue = [
  {
    id: 'fridge-cycle',
    name: 'How a heat pump works',
    group: 'Machines',
    description:
      'Heat never goes from cold to warm by itself. A heat pump carries it there with propane, whose boiling point follows its pressure: at low pressure the cold air outside boils it, at high pressure the water for the house turns it liquid again. A fridge and an air conditioner are the same machine. All of it is calculated, for a machine of the size of a small house’s: the propane goes round as thousands of parcels of 0.05 g, which boil and turn liquid where heat passes. A valve in good order leaves the gas a few degrees above its boiling point, and the right filling leaves the liquid a few degrees below it: superheated and subcooled. Filling or emptying the machine takes about ten seconds here, a real one takes minutes. The metal is coloured by its own temperature: the compressor warms up in half a minute, as its metal holds a tenth of a real one’s heat. One channel of each heat exchanger is drawn, and much larger than it is: real ones are stacks of thin plates and long thin pipes. The liquid is drawn higher, in the cold coil up to 3.5 times its volume and pulled along at the calculated pace, the compressor with its pipes at least 80 times slower, and the marked parcel takes its time around it. The best possible COP is that of a perfect machine between the outside air and the water that leaves. The model agrees with real machines from −7 to 35 °C outside and with water up to 55 °C; beyond that it is a guess. Frost is left out: below about 5 °C outside a real one ices up and has to thaw itself now and then.',
    tryThis: 'Make the water hotter: the same electricity brings less heat.',
    play: {
      choices: [
        {
          label: 'Heats',
          role: '@grid.params.heats',
          options: [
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
          ],
        },
        {
          label: 'Propane',
          role: '@grid.params.filling',
          list: 'tight',
          options: [
            { label: 'Too little', value: 0.12 },
            { label: 'Right', value: 0.36 },
            { label: 'Too much', value: 0.7 },
          ],
        },
      ],
      sliders: [
        { label: 'Water in', role: '@grid.params.waterIn', unit: '°C' },
        { label: 'Water out', role: '@grid.params.waterOut', unit: '°C' },
        { label: 'Room air', role: '@grid.params.warm', unit: '°C' },
        { label: 'Outside air', role: '@grid.params.cold', unit: '°C' },
        {
          label: 'Compressor',
          role: '@grid.params.speed',
          unit: 'turns/s',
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
 * The machine cut open with what stands round it, in its own units: x to the right, y down, the propane going round
 * against the clock.
 */
export const cutaway = {
  width: 1780,
  height: 985,
  /** The casing's outer edges and the ground it stands on. */
  casing: { left: 200, right: 1588, top: 16, bottom: 888, shell: 16, ground: 935 },
  shelf: 596,
  /** The propane's channel in each heat exchanger. */
  coil: { left: 364, right: 1384, half: 43, wall: 8, fin: 32 },
  /** The middles of the channels: the warm one above, the cold one below. */
  warm: 190,
  cold: 740,
  /** The water's channel round the warm one: how far from its middle it and its shell reach, and its pipes. */
  water: { half: 82, shell: 93, pipe: 15, y: 68, in: 414, out: 1334, pump: 310 },
  fans: [544, 874, 1204],
  /** Its middle and its foot. Its hose goes to the liquid's pipe at `port`. */
  bottle: { x: 336, y: 392, half: 16, high: 92, port: 284 },
  valve: { x: 274, y: 480, scale: 0.7 },
  /**
   * Its own measures are in units of its own, `scale` of the machine's. Its pipes run at `pipe`, through the ends of
   * the chamber.
   */
  compressor: { x: 1489, y: 480, scale: 0.7, chamber: 100, housing: 132, piston: 64, pipe: 1534 },
  /** Half widths inside: liquid and squeezed gas, and what boils at low pressure. */
  pipe: { high: 18, low: 24, corner: 46 },
  /** Where the heat goes up into the compressor and out of it, and how wide a kW of it is. */
  heat: { x: 1470, corner: 74, wide: 11 },
} as const;

/** kW/K that a litre of water a minute carries: 4.18 kJ/kg·K, 0.994 kg to the litre. */
export const litre = (4.18 * 0.994) / 60;
/** Litres a minute of the pump at its slowest and at its fastest. */
export const pumpRange = [3, 40] as const;

type CircuitParams = Readonly<Record<string, number>>;
/** The scene's machine with the pump on its warm side. */
export type Circuit = { pump: HeatPump; litres: number };
const heats = (params: CircuitParams) => heated[params.heats];
export const circuitInputs = (params: CircuitParams, litres: number): HeatPumpInputs => ({
  outdoor: { temperature: params.cold, flow: 1, medium: 'air' },
  indoor:
    heats(params) === 'air'
      ? { temperature: params.warm, flow: 1, medium: 'air' }
      : { temperature: params.waterIn, flow: litre * litres, medium: 'water' },
  heating: true,
  compressor: compressorKinds[params.compressor],
  speed: params.speed,
  superheat: params.superheat,
  charge: params.filling,
  ...(params.auto === 0 && { valve: params.valve }),
});
export function runCircuit(circuit: Circuit, params: CircuitParams, seconds: number) {
  const steps = Math.ceil(seconds / 0.1),
    dt = seconds / steps,
    [slowest, fastest] = pumpRange;
  for (let step = 0; step < steps; step++) {
    const inputs = circuitInputs(params, circuit.litres);
    stepHeatPump(circuit.pump, inputs, dt);
    if (heats(params) !== 'air') {
      // By itself it moves the water that carries off what comes in between the two temperatures, a step at a time. Going
      // by what goes out it would come too late, and slow water hold up a machine that starts again.
      const { heatIn, power } = readHeatPump(circuit.pump, inputs),
        wanted = params.pump ? (heatIn + power) / (params.waterOut - params.waterIn) / litre : params.flow;
      circuit.litres +=
        (Math.max(slowest, Math.min(fastest, wanted)) - circuit.litres) * (params.pump ? 0.2 : 2) * dt;
    }
  }
}
/** The machine as it stands after minutes with these settings. */
export function settledCircuit(params: CircuitParams): Circuit {
  const warm = heats(params) === 'air' ? params.warm : params.waterIn,
    circuit = {
      pump: restingHeatPump(params.cold, warm, params.filling, compressorKinds[params.compressor]),
      litres: params.pump ? 15 : params.flow,
    };
  runCircuit(circuit, params, 200);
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
export type PumpMistake =
  | 'liquid'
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
  /** kg of propane in the machine, and as asked for. */
  propane: number;
  filling: number;
  heats: Heated;
  /** °C of the air outside, and of the water or the air that comes in at the warm side. */
  cold: number;
  warm: number;
  mistake: PumpMistake | undefined;
  /** The drop to follow. */
  drop: Readonly<{ x: number; y: number; part: PumpPart; enthalpy: number; pressure: number }>;
  indicator: PumpIndicator;
}>;

/** What lies in the pipe behind the valve: what came through, or what stands in the coil's end once nothing comes. */
export function behindValve({ flash, evaporator, valveFlow }: HeatPumpReading) {
  return valveFlow > 1e-4 ? flash : evaporator.pipes.valve;
}

/** What went wrong, if anything did. One that shows already stays a little longer, so that it does not flicker. */
export function pumpMistake(
  reading: HeatPumpReading,
  { pump: { speed, indoor, outdoor }, litres }: Circuit,
  params: CircuitParams,
  before: PumpMistake | undefined,
): PumpMistake | undefined {
  const past = (mistake: PumpMistake, value: number, from: number, until: number) =>
    value > (before === mistake ? until : from);
  if (params.speed < 1) {
    return reading.condenser.pressure / reading.evaporator.pressure < 1.15 ? 'even' : 'off';
  }
  if (
    reading.compressor === 'turbo' &&
    // It shows on while the wheel starts again and is about to stall once more.
    (reading.wheel.stalled || (before === 'stalled' && reading.wheel.flow < 0.8))
  ) {
    return 'stalled';
  }
  const propane = indoor.mass + outdoor.mass,
    slowed = speed < params.speed - 2,
    // How far the water is from what the pump looks for.
    amiss = params.pump && heats(params) !== 'air' ? reading.leaving.indoor - params.waterOut : 0;
  return past('liquid', reading.liquidDrawn, 0.1, 0.04)
    ? 'liquid'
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
export const mistakeTexts: Readonly<Record<PumpMistake, readonly [part: PumpPart | 'pump', text: string]>> = {
  liquid: ['compressor', 'Liquid in the compressor: it cannot be squeezed.'],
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
  slowest: ['pump', 'Pump at its slowest: the water gets no hotter.'],
  fastest: ['pump', 'Pump at its fastest: the water still gets hotter than asked.'],
};

/** Turns a second as they are, for a compressor's place on the dial: the small turbo wheel makes thousands. */
export const turnsOf = (kind: CompressorKind | undefined, speed: number) =>
  Math.round(speed * (kind === 'turbo' ? otherCompressors.turbo.gear : 1));

const minus = (text: string) => text.replace('-', '−');
export const degrees = (celsius: number) => minus(`${Math.round(celsius) || 0}\u00a0°C`);

/** What happens to the propane in a part, true as the machine runs now. */
export function partSentence(part: PumpPart, { reading, speed, cold, warm, heats }: PumpState): string {
  const { condenser, evaporator } = reading,
    what = heats === 'air' ? 'Air' : 'Water';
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
        ? `${what} at ${degrees(warm)} is cold enough to turn it liquid: it gives the heat off.`
        : `It boils at ${degrees(condenser.boiling)}: ${what.toLowerCase()} at ${degrees(warm)} does not turn it liquid.`;
  }
}

/** A number of the machine beside it, with a line to its place. */
export type PumpPlate = Readonly<{
  part: PumpPart | 'pump';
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
  const { reading, speed, valve, litres, cold, warm, heats } = state,
    { condenser, evaporator, discharge, leaving } = reading,
    { water, coil } = cutaway,
    left = 178,
    right = 1606,
    air = heats === 'air';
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
          plate('condenser', degrees(warm), 'room air', 'left', left, 250, coil.left + 50, 310),
          plate('condenser', degrees(leaving.indoor), 'to the room', 'right', right, 60, 1310, 26),
          plate(
            'condenser',
            degrees(condenser.boiling),
            'turns liquid',
            'left',
            left,
            130,
            coil.left + 40,
            200,
          ),
        ]
      : [
          plate('condenser', degrees(warm), 'water in', 'left', left, 104, 150, water.y),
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
          plate('condenser', degrees(leaving.indoor), 'water out', 'right', right, 118, 1650, water.y),
          plate(
            'condenser',
            `Turns liquid at ${degrees(condenser.boiling)}`,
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
    plate('evaporator', degrees(cold), 'outside air', 'left', left, 616, coil.left + 40, 624),
    plate('evaporator', degrees(leaving.outdoor), 'air leaves', 'left', left, 820, 262, 912),
    plate(
      'compressor',
      degrees(discharge.temperature),
      'hot gas',
      'right',
      right,
      262,
      cutaway.compressor.pipe,
      300,
    ),
    plate(
      'compressor',
      `${turnsOf(reading.compressor, speed)} turns/s`,
      'compressor',
      'right',
      right,
      600,
      cutaway.compressor.x + 70,
      540,
    ),
    // Beside the machine: under the coil it would cover a fan.
    plate('evaporator', degrees(evaporator.boiling), 'boils', 'left', left, 716, coil.left + 40, 760),
  ];
}

/** The balance in hundredths of a kW that add up as they are read, also with what the machine keeps while it changes. */
export function pumpBalance(reading: HeatPumpReading) {
  const { heatIn, heatOut, power, electric, efficiency, leaving } = reading,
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
    /** Of a perfect machine between the air outside and what leaves on the warm side. */
    best: (outside: number) =>
      leaving.indoor - outside > 1 ? (leaving.indoor + 273.15) / (leaving.indoor - outside) : undefined,
  };
}

/** A place along a heat exchanger, 0 at its left end to 1 at its right one, and the °C there. */
export type CurvePoint = readonly [at: number, celsius: number];
/**
 * °C along a heat exchanger: of the propane and of what passes it. `wet` and `dry` are where the propane is all
 * liquid and all gas, or its nearer end; between them it boils or turns liquid.
 */
export function coilCurve({ reading, heats, warm: came }: PumpState, warm: boolean) {
  const { condenser, evaporator, discharge, flash } = reading,
    side = warm ? condenser : evaporator,
    { cells, after, boiling } = side,
    [from, to] = warm ? [condenser.pipes.valve, discharge] : [flash, evaporator.pipes.compressor],
    last = cells.length - 1,
    water = warm && heats !== 'air';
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
    /** The water, which gets warmer on its way to the right, or the air that has passed. */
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

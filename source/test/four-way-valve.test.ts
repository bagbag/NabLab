import { describe, expect, it } from 'vite-plus/test';

import { compressorKinds, propaneIn, readHeatPump, type HeatPumpReading } from '../model/heat-pump';
import {
  circuitInputs,
  heatPumpSceneParts,
  inSeason,
  runCircuit,
  seasonFrom,
  settledCircuit,
  type Circuit,
  type Season,
} from '../model/heat-pump-scene';

type Params = Readonly<Record<string, number>>;
const winter: Params = heatPumpSceneParts('fridge-cycle').grid.grid.params,
  summer: Params = { ...winter, season: 1, cools: 1, outside: 32, waterIn: 23, waterOut: 18, room: 26 };
/** What may not jump, by what it is measured in. */
const watched = (now: HeatPumpReading, { indoor, outdoor }: Circuit['pump']) => {
  const { turner, low, heating, heatIn, heatOut, power, compressorFlow, valveFlow } = now;
  return {
    bar: [indoor.pressure, outdoor.pressure, turner.pressure, low],
    flow: [
      turner.pressed.indoor,
      turner.pressed.outdoor,
      turner.drawn.indoor,
      turner.drawn.outdoor,
      compressorFlow,
      valveFlow * (heating ? 1 : -1),
    ],
    heat: heating ? [heatOut, -heatIn] : [-heatIn, heatOut],
    power: [power],
  };
};
type Click = readonly [at: number, params: Params];
const started = new Map<string, Circuit>();
/** The switch, picture by picture: the most that each kind of number moves from one to the next, and where it ends. */
function turned(from: Params, clicks: readonly Click[], pictures: number, seconds: number) {
  const key = JSON.stringify(from);
  if (!started.has(key)) {
    started.set(key, settledCircuit(from));
  }
  const circuit = structuredClone(started.get(key)!),
    most: Record<string, number> = {},
    look = (params: Params) =>
      watched(readHeatPump(circuit.pump, circuitInputs(params, circuit.litres)), circuit.pump);
  let asked = from,
    season: Season | undefined,
    before = look(from),
    kept = 0;
  for (let k = 0; k < seconds * pictures; k++) {
    const click = clicks.find(([at]) => Math.round(at * pictures) === k);
    if (click) {
      const shown = inSeason(asked, season);
      season = click[1].season === asked.season ? season : seasonFrom(shown, click[1]);
      asked = click[1];
    }
    season &&= { ...season, since: season.since + 1 / pictures };
    const params = inSeason(asked, season);
    runCircuit(circuit, params, 1 / pictures);
    const now = look(params);
    for (const [kind, values] of Object.entries(now)) {
      values.forEach((value, n) => {
        most[kind] = Math.max(most[kind] ?? 0, Math.abs(value - before[kind as keyof typeof now][n]));
      });
    }
    before = now;
    kept = Math.max(kept, Math.abs(propaneIn(circuit.pump) - from.filling));
  }
  return { most, kept, circuit, params: inSeason(asked, season) };
}
const byHand = { ...winter, cools: 1 };
const cases: readonly (readonly [string, Params, readonly Click[]])[] = [
  ['to cooling', winter, [[0.1, summer]]],
  ['to heating', summer, [[0.1, winter]]],
  ['only the valve', winter, [[0.1, byHand]]],
  [
    'only the valve, and back as it slides',
    winter,
    [
      [0.1, byHand],
      [0.55, winter],
    ],
  ],
  [
    'to cooling, and off as it slides',
    winter,
    [
      [0.1, summer],
      [0.5, { ...summer, speed: 0 }],
    ],
  ],
];
/** By how much each may move in a thirtieth of a second: bar, kg/s, kW and kW. */
const limits = { bar: 0.65, flow: 0.03, heat: 0.3, power: 0.11 } as const;

describe.each(compressorKinds.map((kind, k) => [kind, k] as const))(
  'the four-way valve, %s',
  (_, compressor) => {
    it.each(cases)('turns without a jump: %s', (_, from, clicks) => {
      const of = (params: Params) => ({ ...params, compressor }),
        [slow, fast] = [30, 120].map((pictures) =>
          turned(
            of(from),
            clicks.map(([at, params]) => [at, of(params)] as const),
            pictures,
            12,
          ),
        );
      for (const [kind, limit] of Object.entries(limits)) {
        expect(slow.most[kind], kind).toBeLessThan(limit);
        // A rush is a quarter as large in a quarter of the time; a jump would stay as large.
        expect(fast.most[kind], kind).toBeLessThan(0.35 * slow.most[kind]);
      }
      for (const { kept, circuit } of [slow, fast]) {
        expect(kept).toBeLessThan(1e-9);
        expect(circuit.pump.slider).toBe(clicks.at(-1)![1].cools);
        // No cell gets hotter or colder than propane is anywhere in the machine.
        for (const enthalpy of [...circuit.pump.indoor.enthalpy, ...circuit.pump.outdoor.enthalpy]) {
          expect(enthalpy).toBeGreaterThan(100);
          expect(enthalpy).toBeLessThan(900);
        }
      }
    });
  },
);

it('changes nothing about the weather by itself, and the season brings that slowly', () => {
  const hand = turned(winter, [[0.1, byHand]], 30, 5);
  expect(hand.params).toEqual(byHand);
  const outside = [1, 9, 18].map((seconds) => turned(winter, [[0, summer]], 30, seconds).params.outside);
  expect(outside[0]).toBeLessThan(8);
  expect(outside[1]).toBeGreaterThan(16);
  expect(outside[1]).toBeLessThan(23);
  expect(outside[2]).toBe(32);
  // Changed back half way it goes on from there.
  const back = turned(
    winter,
    [
      [0, summer],
      [8.5, winter],
    ],
    30,
    8.6,
  );
  expect(back.params.outside).toBeCloseTo(turned(winter, [[0, summer]], 30, 8.5).params.outside, 0);
});

it('turned by hand in winter the machine cools the house downhill, with little work', () => {
  const { circuit, params } = turned(winter, [[0, byHand]], 30, 60),
    now = readHeatPump(circuit.pump, circuitInputs(params, circuit.litres));
  expect(now.heating).toBe(false);
  expect(now.leaving.indoor).toBeLessThan(28);
  expect(now.condenser.pressure - now.evaporator.pressure).toBeLessThan(1.5);
  expect(now.power).toBeLessThan(0.3);
  expect(now.heatIn).toBeGreaterThan(5);
});

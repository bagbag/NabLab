import { expect, test } from 'vite-plus/test';

import {
  fillWarmCoil,
  heatPumpMachine,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type HeatPumpInputs,
} from '../model/heat-pump';
import { coilsOf, cutaway } from '../model/heat-pump-scene';
import { gasPlaces } from '../runtime/compressor-metal';
import { createPumpFlow, grainFloats, grainKinds, levelColumns } from '../runtime/heat-pump-flow';
import { straightGas } from './straight-gas';

const air = (temperature: number) => ({ temperature, flow: 1, medium: 'air' }) as const;
const usual: HeatPumpInputs = { outdoor: air(5), indoor: air(22), heating: true, speed: 60 };
const summer: HeatPumpInputs = { ...usual, heating: false, outdoor: air(32), indoor: air(26) };
/** Switched off, as warm on one side as on the other. */
const off: HeatPumpInputs = { ...usual, speed: 0, outdoor: air(22), valve: 0.3 };
const sum = (values: Iterable<number>) => Array.from(values).reduce((all, value) => all + value, 0);
const running = fillWarmCoil(restingHeatPump(5, 22));
stepHeatPump(running, usual, 150);
const resting = structuredClone(running);
stepHeatPump(resting, off, 600);
/** The machine after minutes of running, or of rest, and the picture's parcels with it. */
function run(settled = running, gas = straightGas()) {
  const pump = structuredClone(settled);
  // The same numbers every time.
  let next = 1;
  const random = () => (next = (next * 16807) % 2147483647) / 2147483647;
  const flow = createPumpFlow(readHeatPump(pump, usual), random);
  flow.start(gas);
  return {
    flow,
    read: (inputs = usual) => readHeatPump(pump, inputs),
    seconds(count: number, inputs = usual) {
      // As on a slow screen: half the steps, for a test that everyone runs.
      for (let k = 0; k < 30 * count; k++) {
        stepHeatPump(pump, inputs, 1 / 30);
        flow.advance(readHeatPump(pump, inputs), pump.speed, pump.valve, 1 / 30);
      }
    },
  };
}

test('the parcels are where the model has its propane, as liquid and as gas, also while it changes', () => {
  const machine = run();
  for (const [seconds, inputs] of [
    [2, usual],
    [3, { ...usual, valve: 0.6 }],
    [4, { ...usual, speed: 0 }],
    [3, usual],
    // Turned round and back while it runs.
    [1, summer],
    [3, summer],
    [6, summer],
    [2, usual],
    [4, usual],
    // Emptied, and filled to the most: that long it takes.
    [9, { ...usual, charge: 0.12 }],
    [21, { ...usual, charge: heatPumpMachine.mostCharge }],
  ] as const) {
    machine.seconds(seconds, inputs);
    const both = coilsOf(machine.read(inputs)),
      [{ stock }] = both;
    const { liquid, gas } = machine.flow.census();
    const there = both.flatMap(({ stock }) => stock.liquid.map((mass, k) => mass + stock.gas[k]));
    // In kilograms: a parcel is 0.05 g. The pipes at the compressor hold what the drawn compressor takes.
    there.forEach(
      (mass, k) => k % stock.gas.length && expect(Math.abs(mass - liquid[k] - gas[k])).toBeLessThan(0.003),
    );
    // All of them together, those pipes left out, are the model's propane to a few parcels.
    const kept = (mass: number, k: number) => (k % stock.gas.length ? mass : 0);
    expect(Math.abs(sum(there.map(kept)) - sum(liquid.map(kept)) - sum(gas.map(kept)))).toBeLessThan(0.001);
    const asGas = sum(both.flatMap(({ stock }) => stock.gas).map(kept));
    expect(Math.abs(sum(gas.map(kept)) / asGas - 1)).toBeLessThan(0.1);
  }
});

test('with injection a part of the parcels goes from the warm coil to the port, and none is lost', () => {
  const injects: HeatPumpInputs = { ...usual, outdoor: air(-10), injection: true };
  const gas = straightGas(),
    join = gas.join;
  let joined = 0,
    injected = 0;
  gas.join = (slot, at, order, carries) => {
    joined += carries;
    join(slot, at, order, carries);
  };
  const machine = run(running, gas);
  // Switched on, then off again.
  for (const [seconds, inputs] of [
    [13, injects],
    [2, usual],
  ] as const) {
    for (let k = 0; k < 30 * seconds; k++) {
      machine.seconds(1 / 30, inputs);
      injected += (machine.read(inputs).injection?.injected ?? 0) / 30 / 5e-5;
    }
    const { liquid, gas: vapour } = machine.flow.census(),
      stocks = coilsOf(machine.read(inputs)).map(({ stock }) => stock),
      kept = (all: readonly number[]) => sum(all.filter((_, k) => k % stocks[0].gas.length)),
      there = kept(stocks.flatMap(({ liquid }) => liquid)) + kept(stocks.flatMap(({ gas }) => gas));
    expect(Math.abs(there - kept([...liquid]) - kept([...vapour]))).toBeLessThan(0.0015);
  }
  expect(injected).toBeGreaterThan(300);
  expect(Math.abs(joined / injected - 1)).toBeLessThan(0.05);
});

test('without a separator the liquid goes on into the compressor, and no parcel is lost', () => {
  const simple = fillWarmCoil(restingHeatPump(5, 22, undefined, undefined, true, false));
  stepHeatPump(simple, usual, 60);
  const machine = run(simple),
    floods: HeatPumpInputs = { ...usual, valve: 1 };
  for (const [seconds, inputs] of [
    [1, usual],
    [5, floods],
    [9, usual],
  ] as const) {
    machine.seconds(seconds, inputs);
    const reading = machine.read(inputs),
      { liquid, gas } = machine.flow.census(),
      stocks = coilsOf(reading).map(({ stock }) => stock),
      kept = (all: readonly number[]) => sum(all.filter((_, k) => k % stocks[0].gas.length)),
      there = kept(stocks.flatMap(({ liquid }) => liquid)) + kept(stocks.flatMap(({ gas }) => gas));
    expect(reading.liquidDrawn > 0.1).toBe(inputs === floods);
    expect(Math.abs(there - kept([...liquid]) - kept([...gas]))).toBeLessThan(0.001);
  }
});

test('as much boils as the heat allows, and drops form in the warm coil', () => {
  const machine = run();
  machine.seconds(3);
  const { evaporator, heatIn } = machine.read();
  // 1 kg takes about 375 kJ to boil.
  const before = sum(evaporator.stock.boiled);
  machine.seconds(5);
  const boiled = sum(machine.read().evaporator.stock.boiled) - before;
  expect((boiled * 375) / (5 * heatIn)).toBeCloseTo(1, 1);
  expect(machine.flow.census().drops).toBeGreaterThan(20);
  const still = run(resting);
  still.seconds(3, off);
  expect(still.flow.census().bubbles).toBe(0);
});

test('the drops behind the valve come in no rows', () => {
  const machine = run(),
    // How many there are in each short piece of their way down, picture by picture.
    pictures: number[][] = [];
  for (let k = 0; k < 90; k++) {
    machine.seconds(1 / 30);
    const { grains, count } = machine.flow,
      pieces = Array<number>(60).fill(0);
    for (let i = 0; i < count(); i++) {
      const [x, y, , , , kind] = grains.subarray(grainFloats * i);
      if (kind === grainKinds.droplet && x < cutaway.coil.left && y > 500 && y < 740) {
        pieces[Math.floor((y - 500) / 4)]++;
      }
    }
    if (k > 20) {
      pictures.push(pieces);
    }
  }
  const pieces = pictures[0].map((_, n) => pictures.map((all) => all[n])),
    mean = (all: readonly number[]) => sum(all) / all.length,
    spread = pieces.map((all) => mean(all.map((many) => (many - mean(all)) ** 2)));
  // By chance alone their number varies by as much as it is.
  expect(sum(pieces.map(mean))).toBeGreaterThan(20);
  expect(sum(spread) / sum(pieces.map(mean))).toBeLessThan(1.25);
});

test('the gas fills the pipe behind the cold coil from wall to wall', () => {
  const machine = run(),
    { lower, coil, fourWay } = cutaway,
    lanes = Array<number>(4).fill(0);
  machine.seconds(8);
  for (let i = 0; i < machine.flow.count(); i++) {
    const [x, y] = machine.flow.grains.subarray(grainFloats * i),
      across = (y - lower + 19) / 38;
    if (x > coil.right && x < fourWay.lower - 60 && across > 0 && across < 1) {
      lanes[Math.floor(4 * across)]++;
    }
  }
  expect(Math.min(...lanes)).toBeGreaterThan(40);
  expect(Math.max(...lanes) / Math.min(...lanes)).toBeLessThan(1.6);
});

test('the liquid lies still at rest and sloshes when the valve is turned', () => {
  const still = run(resting);
  expect(still.flow.levels).toHaveLength(2 * levelColumns);
  still.seconds(1, off);
  const before = still.flow.levels.slice();
  still.seconds(0.5, off);
  before.forEach((level, k) => expect(still.flow.levels[k]).toBeCloseTo(level, 0));
  const again = run();
  again.seconds(5);
  const calm = again.flow.levels.slice(levelColumns);
  again.seconds(2, { ...usual, valve: 0.6 });
  // The liquid that came runs into the cold coil from the valve's end.
  expect(sum(again.flow.levels.slice(levelColumns, levelColumns + 30))).toBeGreaterThan(
    1.3 * sum(calm.slice(0, 30)),
  );
});

test('the pressure drawn in the compressor stays near what the machine has while it is turned round', () => {
  // Rooms with twice as much gas in them as comes in.
  const gas = straightGas(),
    machine = run(running, {
      ...gas,
      news: () => ({ ...gas.news()!, holds: Array<number>(gasPlaces.all).fill(1200) }),
    });
  machine.seconds(3);
  // The pressures of both sides meet on the way.
  for (let k = 0; k < 60; k++) {
    machine.seconds(0.1, summer);
    const { evaporator, condenser } = machine.read(summer);
    for (const [, bar] of machine.flow.indicator().line) {
      expect(bar).toBeLessThan(3 * Math.max(evaporator.pressure, condenser.pressure));
    }
  }
});

test('the squeezed gas goes to its coil: none of it is in the pipe from the four-way valve to the separator', () => {
  const machine = run(),
    { fourWay, pipe, separator } = cutaway;
  for (const [seconds, inputs] of [
    // Also as it has just been filled.
    [0.1, usual],
    [6, usual],
    // Its hot gas flows back for a moment as another compressor starts.
    [0.5, { ...usual, compressor: 'piston' }],
    [1.5, { ...usual, compressor: 'piston' }],
    [30, summer],
  ] as const) {
    machine.seconds(seconds, inputs);
    const { evaporator, discharge } = machine.read(inputs),
      warm = (evaporator.pipes.compressor.temperature + discharge.temperature) / 2;
    let there = 0,
      hot = 0;
    for (let i = 0; i < machine.flow.count(); i++) {
      const grain = machine.flow.grains.subarray(grainFloats * i, grainFloats * (i + 1));
      if (
        Math.abs(grain[0] - fourWay.back) < pipe.low &&
        grain[1] > fourWay.bottom &&
        grain[1] < separator.top
      ) {
        there++;
        hot += +(grain[6] > warm);
      }
    }
    expect(there).toBeGreaterThan(20);
    expect(hot).toBe(0);
  }
});

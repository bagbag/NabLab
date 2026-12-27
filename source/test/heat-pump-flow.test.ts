import { expect, test } from 'vite-plus/test';

import {
  heatPumpMachine,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type HeatPumpInputs,
} from '../model/heat-pump';
import { chamberRoom, pipes } from '../runtime/compressor-metal';
import { createPumpFlow, levelColumns } from '../runtime/heat-pump-flow';

const air = (temperature: number) => ({ temperature, flow: 1, medium: 'air' }) as const;
const usual: HeatPumpInputs = { outdoor: air(5), indoor: air(22), heating: true, speed: 60 };
/** Switched off, as warm on one side as on the other. */
const off: HeatPumpInputs = { ...usual, speed: 0, outdoor: air(22), valve: 0.3 };
const sum = (values: Iterable<number>) => Array.from(values).reduce((all, value) => all + value, 0);
/** The machine after minutes of running, and the picture's parcels with it. */
function run(rested?: HeatPumpInputs) {
  const pump = restingHeatPump(5, 22);
  stepHeatPump(pump, usual, 200);
  if (rested) {
    stepHeatPump(pump, rested, 600);
  }
  // The same numbers every time.
  let next = 1;
  const random = () => (next = (next * 16807) % 2147483647) / 2147483647;
  const flow = createPumpFlow(readHeatPump(pump, usual), random);
  return {
    flow,
    read: (inputs = usual) => readHeatPump(pump, inputs),
    seconds(count: number, inputs = usual) {
      for (let k = 0; k < 60 * count; k++) {
        stepHeatPump(pump, inputs, 1 / 60);
        flow.advance(readHeatPump(pump, inputs), pump.speed, pump.valve, 1 / 60);
      }
    },
  };
}

test('the parcels are where the model has its propane, as liquid and as gas, also while it changes', () => {
  const machine = run();
  for (const [seconds, inputs] of [
    [5, usual],
    [2, { ...usual, valve: 0.6 }],
    [15, { ...usual, valve: 0.6 }],
    [20, { ...usual, speed: 0 }],
    // Filled to the most, and emptied.
    [15, { ...usual, charge: heatPumpMachine.mostCharge }],
    [20, { ...usual, charge: 0.12 }],
  ] as const) {
    machine.seconds(seconds, inputs);
    const { condenser, evaporator } = machine.read(inputs);
    const { liquid, gas } = machine.flow.census();
    const there = [condenser, evaporator].flatMap(({ stock }) =>
      stock.liquid.map((mass, k) => mass + stock.gas[k]),
    );
    // In kilograms: a parcel is 0.05 g. The pipes at the compressor hold what the drawn compressor takes.
    there.forEach(
      (mass, k) =>
        k % condenser.stock.gas.length && expect(Math.abs(mass - liquid[k] - gas[k])).toBeLessThan(0.003),
    );
    // All of them together, those pipes left out, are the model's propane to a few parcels.
    const kept = (mass: number, k: number) => (k % condenser.stock.gas.length ? mass : 0);
    expect(Math.abs(sum(there.map(kept)) - sum(liquid.map(kept)) - sum(gas.map(kept)))).toBeLessThan(0.001);
    if (inputs === usual) {
      // The pipes at the compressor and its chamber hold gas as dense as the model's, on 80 times the room in time.
      const { suctionDensity, discharge } = machine.read(inputs),
        area = (half: number, down: number) => 2 * half * (pipes.x - pipes.mouth + down - 85),
        held =
          suctionDensity * (area(pipes.halfLow, pipes.low) + chamberRoom) +
          discharge.density * area(pipes.halfHigh, pipes.high),
        close = (80 * heatPumpMachine.stroke) / chamberRoom;
      expect(Math.abs(machine.flow.inCompressor() / (held * close) - 1)).toBeLessThan(0.15);
    }
    const asGas = sum([...condenser.stock.gas, ...evaporator.stock.gas]);
    expect(Math.abs(sum(gas) / asGas - 1)).toBeLessThan(0.2);
  }
});

test('bubbles come with the heat that boils, and none without', () => {
  const machine = run();
  machine.seconds(3);
  const { evaporator, heatIn } = machine.read();
  // 1 kg takes about 375 kJ to boil.
  const before = sum(evaporator.stock.boiled);
  machine.seconds(5);
  const boiled = sum(machine.read().evaporator.stock.boiled) - before;
  expect((boiled * 375) / (5 * heatIn)).toBeCloseTo(1, 1);
  expect(machine.flow.census().bubbles).toBeGreaterThan(10);
  expect(machine.flow.census().drops).toBeGreaterThan(20);
  const still = run(off);
  still.seconds(3, off);
  expect(still.flow.census().bubbles).toBe(0);
});

test('the liquid lies still at rest and sloshes when the valve is turned', () => {
  const still = run(off);
  expect(still.flow.levels).toHaveLength(2 * levelColumns);
  still.seconds(4, off);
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

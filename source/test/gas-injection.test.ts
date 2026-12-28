import { describe, expect, it } from 'vite-plus/test';

import { gasInjection } from '../model/gas-injection';
import {
  fillWarmCoil,
  heatPumpMachine,
  propaneAt,
  propaneIn,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type HeatPump,
  type HeatPumpInputs,
} from '../model/heat-pump';

const at = (outside: number, waterIn = 30, more: Partial<HeatPumpInputs> = {}): HeatPumpInputs => ({
  outdoor: { temperature: outside, flow: 1, medium: 'air' },
  indoor: { temperature: waterIn, flow: 0.7, medium: 'water' },
  heating: true,
  speed: 60,
  ...more,
});
function settled(inputs: HeatPumpInputs) {
  const { outdoor, indoor, charge, compressor } = inputs,
    pump = fillWarmCoil(restingHeatPump(outdoor.temperature, indoor.temperature, charge, compressor));
  stepHeatPump(pump, inputs, 300);
  return { pump, now: readHeatPump(pump, inputs) };
}
/** The machine with injection against the same one at the same speed without. */
function gains(inputs: HeatPumpInputs) {
  const [without, having] = [false, true].map((injection) => settled({ ...inputs, injection }).now);
  return {
    heat: having.heatOut / without.heatOut - 1,
    efficiency: having.efficiency / without.efficiency - 1,
    without,
    having,
  };
}
/** kJ in the machine's metal and its propane, without the work of its pressure: a bar times a cubic metre is 100 kJ. */
function kept({ indoor, outdoor, separator, metal: compressor, injection }: HeatPump) {
  const { cells, volume, pipes, metal, body } = heatPumpMachine,
    vessels = [
      { ...separator!, room: heatPumpMachine.separator.volume },
      ...(injection ? [{ ...injection, room: gasInjection.volume }] : []),
    ],
    walls = [...indoor.wall, ...outdoor.wall].reduce((sum, wall) => sum + (wall * metal) / cells, 0),
    pipe = (injection?.metal ?? []).reduce(
      (sum, each) => sum + (each * gasInjection.metal) / gasInjection.cells,
      0,
    );
  return [indoor, outdoor].reduce(
    (sum, { pressure, enthalpy }) =>
      enthalpy.reduce((all, each, k) => {
        const room = k === 0 ? pipes.compressor : k > cells ? pipes.valve : volume / cells;
        return all + room * (propaneAt(pressure, each).density * each - 100 * pressure);
      }, sum),
    vessels.reduce(
      (sum, { mass, enthalpy, pressure, room }) => sum + mass * enthalpy - 100 * pressure * room,
      0,
    ) +
      walls +
      pipe +
      compressor * body.metal,
  );
}

describe('gas injection', () => {
  it('splits the propane over both paths and brings it together again, and so the heat', () => {
    const { pump, now } = settled(at(-15, 30, { injection: true })),
      { injection, condenser, turner, compressorFlow, valveFlow, power, suction } = now,
      { branch, injected, outlet, boiled, enters } = injection!;
    expect(propaneIn(pump)).toBeCloseTo(heatPumpMachine.charge, 9);
    expect(injected).toBeGreaterThan(0.15 * compressorFlow);
    expect(injected / branch).toBeCloseTo(1, 2);
    expect(valveFlow / compressorFlow).toBeCloseTo(1, 2);
    // All of both goes through the warm coil.
    expect(-condenser.stock.liquidFlow.at(-1)! - condenser.stock.gasFlow.at(-1)!).toBeCloseTo(
      -(branch + valveFlow),
      5,
    );
    // The double pipe: what the main liquid loses is what the branch gets.
    expect((valveFlow * (outlet - now.beforeValve)) / (branch * (boiled - outlet))).toBeCloseTo(1, 2);
    // The compressor: both streams and its work come out at the top, into the four-way valve's chamber.
    const out = (compressorFlow * suction + injected * enters + power) / (compressorFlow + injected);
    expect(propaneAt(turner.pressure, out).temperature).toBeCloseTo(now.squeezed, 6);
    expect(now.heatOut / (now.heatIn + power)).toBeCloseTo(1, 2);
  });

  it.each(['rolling', 'scroll'] as const)(
    'keeps mass and heat while it is switched on and off, and settles again: %s',
    (compressor) => {
      const inputs = (injection: boolean) => at(-15, 30, { compressor, injection }),
        { pump, now: before } = settled(inputs(false)),
        heats: number[] = [];
      const run = (injection: boolean, seconds: number) => {
        const rate = () => {
          const { heatIn, power, heatOut } = readHeatPump(pump, inputs(injection));
          return heatIn + power - heatOut;
        };
        let came = 0;
        for (let k = 0; k < 50 * seconds; k++) {
          const first = rate();
          stepHeatPump(pump, inputs(injection), 0.02);
          came += 0.01 * (first + rate());
          const { condenser, evaporator, heatOut, liquidDrawn } = readHeatPump(pump, inputs(injection));
          expect(condenser.pressure).toBeLessThan(15);
          expect(evaporator.pressure).toBeGreaterThan(1.8);
          expect(liquidDrawn).toBeLessThan(0.02);
          heats.push(heatOut);
        }
        return came;
      };
      // The branch gets its first gas from the bottle.
      run(true, 1);
      const held = kept(pump);
      const came = run(true, 20) + run(false, 20) + run(true, 5) + run(false, 5) + run(true, 20);
      expect(Math.abs(kept(pump) - held - came)).toBeLessThan(0.002 * 70 * before.heatOut);
      expect(propaneIn(pump)).toBeCloseTo(heatPumpMachine.charge, 9);
      expect(Math.min(...heats)).toBeGreaterThan(0.95 * before.heatOut);
      stepHeatPump(pump, inputs(false), 150);
      expect(readHeatPump(pump, inputs(false)).heatOut / before.heatOut).toBeCloseTo(1, 2);
    },
  );

  /**
   * Measured with propane, a scroll and this circuit at the same speed with and without injection: Yang, Yang, Shao, Zou
   * and Tian, Energy Proceedings 40 (2024), figures 4, 5 and 7: outside °C, water in that brings the warm coil to their
   * pressure, more heat into the water, more COP, and bar in the middle. Wang et al., Appl. Therm. Eng. 217, 119196
   * (2022), found 25.0 % and 15.3 % at −20 °C.
   */
  it.each([
    [-20, 30, 0.311, 0.109, 4],
    [0, 38, 0.171, 0.068, 5.8],
  ])('gains what a real one does at %s °C', (outside, waterIn, heat, efficiency, middle) => {
    const gain = gains(at(outside, waterIn, { compressor: 'scroll' }));
    expect(Math.abs(gain.heat - heat)).toBeLessThan(0.08);
    expect(Math.abs(gain.efficiency - efficiency)).toBeLessThan(0.03);
    expect(Math.abs(gain.having.injection!.pressure / middle - 1)).toBeLessThan(0.2);
    expect(gain.having.squeezed).toBeLessThan(gain.without.squeezed);
  });

  it('gives clearly more heat on a very cold day and little on a mild one', () => {
    const [cold, mild] = [-15, 7].map((outside) => gains(at(outside)));
    expect(cold.heat).toBeGreaterThan(0.18);
    expect(cold.efficiency).toBeGreaterThan(0.03);
    expect(mild.heat).toBeLessThan(0.08);
    expect(mild.heat).toBeGreaterThan(0);
    expect(mild.efficiency).toBeLessThan(0.03);
  });

  it('is nothing to a piston or a turbo wheel', () => {
    const inputs = at(-7, 30, { compressor: 'piston' });
    const [without, having] = [false, true].map((injection) => {
      const pump = restingHeatPump(-7, 30, undefined, 'piston');
      stepHeatPump(pump, { ...inputs, injection }, 20);
      return pump;
    });
    expect(having).toEqual(without);
  });
});

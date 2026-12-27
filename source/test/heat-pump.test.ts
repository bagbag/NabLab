import { describe, expect, it } from 'vite-plus/test';

import {
  heatPumpMachine,
  propaneAt,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type CoilSide,
  type HeatPump,
  type HeatPumpInputs,
} from '../model/heat-pump';

const air = (temperature: number): CoilSide => ({ temperature, flow: 1, medium: 'air' });
/** Air at 0 °C outside, a room at 22 °C. */
const winter: HeatPumpInputs = { outdoor: air(0), indoor: air(22), heating: true, speed: 60 };
function running(inputs = winter, seconds = 200) {
  const pump = restingHeatPump(inputs.outdoor.temperature, inputs.indoor.temperature);
  stepHeatPump(pump, inputs, seconds);
  return pump;
}
const filling = ({ indoor, outdoor }: ReturnType<typeof running>) => indoor.mass + outdoor.mass;

/**
 * EN 14511 points of one R290 machine (Vaillant aroTHERM plus VWL 35/8.1 A, data sheet) and one R290 split (Mitsubishi
 * MSZ-RZ35VU, Eurovent 202174883, at the standard's temperatures): outdoor air, water coming back and what it gains, or
 * the room's air; kW, efficiency. The machine turns as fast as the heat asks.
 */
const published: readonly [string, number, number, number, 'heat' | 'cool', number, number][] = [
  ['A-7/W35', -7, 30, 5, 'heat', 4.26, 3.04],
  ['A2/W35', 2, 30, 5, 'heat', 3.17, 4.07],
  ['A7/W35', 7, 30, 5, 'heat', 2, 4.92],
  ['A7/W55', 7, 47, 8, 'heat', 2.76, 2.92],
  ['A-7/W55', -7, 47, 8, 'heat', 4.81, 2.14],
  ['A35/W18', 35, 23, 5, 'cool', 4.89, 4.76],
  ['A35/A27', 35, 27, 0, 'cool', 3.5, 4.6],
];

describe('heat pump', () => {
  it.each(published)(
    'is as good as the real one at %s',
    (_, outside, inside, gain, does, heat, efficiency) => {
      const heating = does === 'heat';
      const indoor: CoilSide =
        gain > 0
          ? { temperature: inside, flow: heat / gain, medium: 'water' }
          : { temperature: inside, flow: 0.25, medium: 'air' };
      const pump = restingHeatPump(outside, inside);
      let speed = 50;
      const inputs = () => ({ outdoor: air(outside), indoor, heating, speed });
      for (let second = 0; second < 400; second++) {
        stepHeatPump(pump, inputs(), 1);
        const now = readHeatPump(pump, inputs());
        speed *= second > 40 ? 1 + 0.03 * (1 - (heating ? now.heatOut : now.heatIn) / heat) : 1;
      }
      const now = readHeatPump(pump, inputs());
      expect((heating ? now.heatOut : now.heatIn) / heat).toBeCloseTo(1, 1);
      expect(Math.abs(now.efficiency / efficiency - 1)).toBeLessThan(0.15);
    },
  );

  it('gives off what it takes in and what drives it, and boils below the cold side and above the warm one', () => {
    // Its metal is last to come to rest.
    const now = readHeatPump(running(winter, 260), winter);
    expect(now.heatOut).toBeCloseTo(now.heatIn + now.power, 3);
    expect(now.evaporator.boiling).toBeLessThan(0);
    expect(now.condenser.boiling).toBeGreaterThan(22);
    expect(now.superheat).toBeCloseTo(5, 0);
    expect(now.subcooling).toBeGreaterThan(1);
  });

  it('warms its metal up from cold and cools it with just the heat that its propane, the water and the air miss', () => {
    const { cells, volume, pipes, metal, body } = heatPumpMachine;
    /** kJ in each piece of metal, the compressor's first. */
    const inMetal = ({ indoor, outdoor, metal: compressor }: HeatPump) => [
      compressor * body.metal,
      ...[...indoor.wall, ...outdoor.wall].map((wall) => (wall * metal) / cells),
    ];
    // Its heat without the work of its pressure: a bar times a cubic metre is 100 kJ.
    const inPropane = ({ indoor, outdoor }: HeatPump) =>
      [indoor, outdoor].reduce(
        (sum, { pressure, enthalpy }) =>
          enthalpy.reduce((all, each, k) => {
            const room = k === 0 ? pipes.compressor : k > cells ? pipes.valve : volume / cells;
            return all + room * (propaneAt(pressure, each).density * each - 100 * pressure);
          }, sum),
        0,
      );
    const pump = restingHeatPump(0, 22);
    expect(pump.metal).toBe(0);
    const past = (inputs: HeatPumpInputs, seconds: number) => {
      const before = inMetal(pump),
        propane = inPropane(pump);
      const rate = () => {
        const { heatIn, power, heatOut } = readHeatPump(pump, inputs);
        return heatIn + power - heatOut;
      };
      let came = 0;
      for (let k = 0; k < 50 * seconds; k++) {
        const at = rate();
        stepHeatPump(pump, inputs, 0.02);
        came += 0.01 * (at + rate());
      }
      const took = inMetal(pump).map((kept, k) => kept - before[k]),
        missing = came - (inPropane(pump) - propane),
        sum = (all: readonly number[]) => all.reduce((x, y) => x + y, 0);
      expect(Math.abs(missing - sum(took)) / sum(took.map(Math.abs))).toBeLessThan(0.02);
      return took[0];
    };
    expect(past(winter, 60)).toBeGreaterThan(15);
    expect(pump.metal).toBeGreaterThan(40);
    // The four-way valve turns it round and back while it runs.
    past({ ...winter, heating: false, outdoor: air(32), indoor: air(26) }, 40);
    expect(readHeatPump(pump, winter).heating).toBe(false);
    past(winter, 40);
    expect(readHeatPump(pump, winter).heating).toBe(true);
    expect(past({ ...winter, speed: 0 }, 60)).toBeLessThan(-2);
    // Another compressor is as cold as the air it comes from.
    stepHeatPump(pump, { ...winter, compressor: 'scroll' }, 0.02);
    expect(pump.metal).toBeLessThan(1);
  });

  it('gets worse as the two sides move apart', () => {
    const at = [-20, -10, 0, 10].map((temperature) => {
      const inputs = { ...winter, outdoor: air(temperature) };
      return readHeatPump(running(inputs), inputs).efficiency;
    });
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    expect(at[3]).toBeGreaterThan(1.5 * at[0]);
  });

  it('turns round while it runs and loses no propane', () => {
    const pump = running();
    const before = filling(pump);
    const summer = { ...winter, heating: false, outdoor: air(35), indoor: air(27) };
    stepHeatPump(pump, summer, 200);
    const now = readHeatPump(pump, summer);
    expect(filling(pump)).toBeCloseTo(before, 6);
    expect(pump.outdoor.pressure).toBeGreaterThan(pump.indoor.pressure);
    expect(now.heatIn).toBeGreaterThan(2);
    expect(now.heatOut).toBeCloseTo(now.heatIn + now.power, 2);
  });

  it('stands a cold start and being turned round again and again', () => {
    const pump = restingHeatPump(-20, 22);
    const before = filling(pump);
    for (let turn = 0; turn < 12; turn++) {
      stepHeatPump(pump, { ...winter, outdoor: air(-20), heating: turn % 2 === 0, speed: 120 }, 10);
      for (const { pressure, enthalpy } of [pump.indoor, pump.outdoor]) {
        expect(pressure).toBeGreaterThan(0.8);
        expect(pressure).toBeLessThan(32);
        // Between liquid at -50 °C and gas at 200 °C.
        expect(Math.min(...enthalpy)).toBeGreaterThan(80);
        expect(Math.max(...enthalpy)).toBeLessThan(1000);
      }
    }
    expect(filling(pump)).toBeCloseTo(before, 6);
  });

  it('draws liquid with the valve too far open and starves with it too far shut', () => {
    const right = readHeatPump(running(), winter);
    const [open, shut] = [0.6, 0.03].map((valve) => {
      const inputs = { ...winter, valve };
      return readHeatPump(running(inputs), inputs);
    });
    expect(right.liquidDrawn).toBe(0);
    expect(open.liquidDrawn).toBeGreaterThan(0.2);
    expect(shut.superheat).toBeGreaterThan(20);
    expect(shut.evaporator.pressure).toBeLessThan(right.evaporator.pressure / 2);
    expect(Math.max(open.heatOut, shut.heatOut)).toBeLessThan(right.heatOut);
  });

  it('evens out its pressures when the compressor stops', () => {
    const pump = running();
    stepHeatPump(pump, { ...winter, speed: 0 }, 600);
    expect(pump.indoor.pressure / pump.outdoor.pressure).toBeLessThan(1.1);
  });
});

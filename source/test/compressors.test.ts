import { expect, test } from 'vite-plus/test';

import {
  compressorKinds,
  fillWarmCoil,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type CompressorKind,
  type HeatPumpInputs,
} from '../model/heat-pump';

const air = (temperature: number) => ({ temperature, flow: 1, medium: 'air' }) as const;
function settled(compressor: CompressorKind, cold: number, warm: number) {
  const inputs: HeatPumpInputs = {
    compressor,
    outdoor: air(cold),
    indoor: air(warm),
    heating: true,
    speed: 60,
  };
  const pump = fillWarmCoil(restingHeatPump(cold, warm));
  stepHeatPump(pump, inputs, 150);
  return { pump, inputs, reading: readHeatPump(pump, inputs) };
}
test.each(compressorKinds)(
  'with a %s compressor the heat given off is what comes in and what drives it',
  (kind) => {
    const { reading } = settled(kind, 5, 22);
    expect(reading.heatIn).toBeGreaterThan(3);
    expect(reading.heatOut).toBeCloseTo(reading.heatIn + reading.power, 1);
  },
);

test('dead space costs a piston more gas than a scroll as the pressures move apart', () => {
  const drawn = (kind: CompressorKind) => {
    const [near, far] = [settled(kind, 5, 22), settled(kind, -15, 45)].map(
      // m³ that it draws a second.
      ({ reading }) => reading.compressorFlow / reading.suctionDensity,
    );
    return far / near;
  };
  expect(drawn('piston')).toBeLessThan(drawn('scroll') - 0.05);
});

test.each(compressorKinds)(
  'liquid stops a %s compressor until it has boiled off, but not a scroll',
  (kind) => {
    const { pump, inputs } = settled(kind, 5, 22),
      flooded = { ...inputs, charge: 0.7, valve: 1 },
      ran: boolean[] = [];
    for (let k = 0; k < 60; k++) {
      stepHeatPump(pump, flooded, 1);
      expect(pump.locked && pump.speed > 0).toBe(false);
      if (ran.at(-1) !== !pump.locked) {
        ran.push(!pump.locked);
      }
    }
    expect(ran.slice(0, 3)).toEqual(kind === 'scroll' ? [true] : [true, false, true]);
  },
);

test('the turbo wheel stalls against too high a pressure, and runs again when it falls', () => {
  const { pump, inputs, reading } = settled('turbo', 5, 22);
  expect(pump.wheel.stalled).toBe(false);
  const hot = { ...inputs, indoor: air(45) };
  stepHeatPump(pump, hot, 60);
  expect(pump.wheel.stalled).toBe(true);
  expect(readHeatPump(pump, hot).compressorFlow).toBeLessThan(0.1 * reading.compressorFlow);
  stepHeatPump(pump, inputs, 120);
  expect(pump.wheel.stalled).toBe(false);
  expect(readHeatPump(pump, inputs).heatIn).toBeCloseTo(reading.heatIn, 1);
});

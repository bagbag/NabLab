import { expect, test } from 'vite-plus/test';

import { passage, roomGas, roomSpots, type Spot } from '../model/compressor-rooms';
import {
  compressorKinds,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type CompressorKind,
  type HeatPumpInputs,
} from '../model/heat-pump';
import { cutaway } from '../model/heat-pump-scene';

const air = (temperature: number) => ({ temperature, flow: 1, medium: 'air' }) as const;
function settled(compressor: CompressorKind, cold: number, warm: number, seconds = 250) {
  const inputs: HeatPumpInputs = {
    compressor,
    outdoor: air(cold),
    indoor: air(warm),
    heating: true,
    speed: 60,
  };
  const pump = restingHeatPump(cold, warm);
  stepHeatPump(pump, inputs, seconds);
  return { pump, inputs, reading: readHeatPump(pump, inputs) };
}
const ratio = ({ condenser, evaporator }: ReturnType<typeof readHeatPump>) =>
  condenser.pressure / evaporator.pressure;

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

test('the gas drawn in a compressor is inside it, cool where it comes in and squeezed before it leaves', () => {
  const { compressor } = cutaway;
  for (const kind of ['rolling', 'piston', 'scroll'] as const) {
    const { reading } = settled(kind, 5, 22);
    const gas = roomGas(reading);
    const squeezed: number[] = [];
    for (let turns = 0; turns < 2; turns += 0.05) {
      for (let part = 0.05; part < 1; part += 0.1) {
        for (const spot of roomSpots(part, 0.5, turns, gas)) {
          expect(Math.hypot(spot.x - compressor.x, spot.y - compressor.y)).toBeLessThan(
            compressor.scale * compressor.housing,
          );
          squeezed.push(spot.squeezed);
        }
      }
    }
    expect(Math.min(...squeezed)).toBe(0);
    expect(Math.max(...squeezed)).toBeCloseTo(1, 5);
    expect(squeezed.some((way) => way > 0.2 && way < 0.8)).toBe(true);
    expect(ratio(reading)).toBeGreaterThan(2);
  }
});

test.each(['rolling', 'piston', 'scroll'] as const)(
  'gas goes from one pipe through a %s compressor to the other without a jump',
  (kind) => {
    const { compressor } = cutaway,
      gas = roomGas(settled(kind, 5, 22).reading),
      way: Spot[] = [];
    for (let turns = 0; turns < 5; turns += 0.01) {
      const here = passage(0.4, turns, gas);
      if (typeof here === 'object') {
        way.push(here);
      }
    }
    const [first, last] = [way[0], way.at(-1)!];
    expect(first.x).toBeCloseTo(compressor.pipe, -1);
    expect(first.y).toBeGreaterThan(compressor.y + 60);
    expect(last.x).toBeCloseTo(compressor.pipe, -1);
    expect(last.y).toBeLessThan(compressor.y - 60);
    way.slice(1).forEach(({ x, y }, k) => expect(Math.hypot(x - way[k].x, y - way[k].y)).toBeLessThan(25));
  },
);

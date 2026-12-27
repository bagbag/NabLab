import { expect, test } from 'vite-plus/test';

import {
  compressorKinds,
  heatPumpMachine,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type HeatPumpInputs,
} from '../model/heat-pump';
import { createCompressorGas, mostCarried } from '../runtime/compressor-gas';
import { gasPlaces, near } from '../runtime/compressor-metal';

test.each(compressorKinds)(
  'gas goes through a %s compressor as the same parcels, past its metal, as dense as the model says',
  (kind) => {
    const inputs: HeatPumpInputs = {
        compressor: kind,
        outdoor: { temperature: 5, flow: 1, medium: 'air' },
        indoor: { temperature: 30, flow: 1, medium: 'water' },
        heating: true,
        speed: 60,
      },
      pump = restingHeatPump(5, 30);
    stepHeatPump(pump, inputs, 120);
    const { compressorFlow, suctionDensity, discharge } = readHeatPump(pump, inputs),
      tight = discharge.density / suctionDensity;
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const gas = createCompressorGas(kind, 2500, random),
      parcel = 5e-5,
      drawnSlower = 80,
      // Parcels to a square unit, and as many to a particle as give it 40 units of room.
      close = (suctionDensity * drawnSlower * heatPumpMachine.stroke) / parcel / gas.room,
      bundle = Math.ceil(40 * close),
      flow = compressorFlow / parcel,
      seconds = 1 / 60,
      turns = seconds * (pump.speed / drawnSlower),
      inside = new Set<number>();
    let named = 0,
      turn = 0,
      due = 0,
      out = 0,
      stray = 0,
      hit = 0;
    const some = () => {
      const them = Array.from({ length: bundle }, () => named++);
      them.forEach((one) => inside.add(one));
      return them;
    };
    gas.fill(0, close / bundle, tight, some);
    const mean = { suction: [0, 0], pressed: [0, 0] };
    // A scroll holds several turns' gas and takes longer to settle.
    const settled = kind === 'scroll' ? 1000 : 400,
      last = settled + 300;
    for (let frame = 0; frame < last; frame++) {
      for (due += flow * seconds; due >= bundle; due -= bundle) {
        gas.enter(some(), (2 * random() - 1) * 15, 0);
      }
      gas.advance(turn, turns, seconds, { usual: close / bundle, tight, flow }, (which) => {
        stray += +!inside.delete(which);
        out += +(frame >= settled);
      });
      turn = (turn + turns) % 1;
      const seen = new Set<number>();
      gas.metal.set(turn, pump.speed / drawnSlower);
      for (let n = 0; n < gas.count(); n++) {
        for (let m = 0; m < gas.carries[n]; m++) {
          seen.add(gas.id[mostCarried * n + m]);
        }
        const body = { x: gas.x[n], y: gas.y[n], vx: 0, vy: 0, place: gas.place[n], oldY: gas.y[n] };
        gas.metal.keep(body);
        hit += +(Math.hypot(body.x - gas.x[n], body.y - gas.y[n]) > near);
        const pipe =
          gas.place[n] === gasPlaces.suction
            ? mean.suction
            : gas.place[n] === gasPlaces.pressed
              ? mean.pressed
              : undefined;
        // Past the compressor and what leads through it.
        if (pipe && frame >= settled && Math.abs(gas.y[n]) > 80) {
          pipe[0] += (gas.dense[n] * bundle) / close;
          pipe[1]++;
        }
      }
      stray += +(seen.size !== inside.size || [...seen].some((one) => !inside.has(one)));
    }
    expect({ stray, hit }).toEqual({ stray: 0, hit: 0 });
    expect(out).toBeGreaterThan(0.8 * flow * 300 * seconds);
    expect(mean.suction[0] / mean.suction[1]).toBeGreaterThan(0.7);
    expect(mean.suction[0] / mean.suction[1]).toBeLessThan(1.25);
    expect(mean.pressed[0] / mean.pressed[1] / tight).toBeGreaterThan(0.8);
    expect(mean.pressed[0] / mean.pressed[1] / tight).toBeLessThan(1.25);
  },
);

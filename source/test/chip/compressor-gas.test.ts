import { afterEach, expect, test } from 'vite-plus/test';

import { cylinder, grooveDepth } from '../../model/compressor-rooms';
import {
  compressorKinds,
  fillWarmCoil,
  heatPumpMachine,
  readHeatPump,
  restingHeatPump,
  stepHeatPump,
  type CompressorKind,
  type HeatPumpInputs,
} from '../../model/heat-pump';
import { cutaway } from '../../model/heat-pump-scene';
import { createCompressorGas, type CompressorGas } from '../../runtime/compressor-gas';
import {
  cupIn,
  gasPlaces,
  near,
  pipes,
  placeAt,
  roomsOf,
  surfaceIn,
  valveRoom,
} from '../../runtime/compressor-metal';
import { createPumpFlow, slowed } from '../../runtime/heat-pump-flow';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined, gas: CompressorGas | undefined;
afterEach(() => {
  gas?.dispose();
  context?.dispose();
  gas = context = undefined;
});
const parcelMass = 5e-5;
const air = (temperature: number) => ({ temperature, flow: 1, medium: 'air' }) as const;

/** What `placeAt` leaves out, as it lies behind or inside other parts: the pipes behind the machine, the groove and the head's ports. */
function behindOthers(kind: CompressorKind, x: number, y: number, place: number) {
  const { scale, chamber } = cutaway.compressor,
    up = 66 * scale,
    down = Math.abs(y),
    inPipe = Math.abs(x - pipes.x) < (y > 0 ? pipes.halfLow : pipes.halfHigh),
    inDuct = Math.abs(x * up - down * pipes.x) / Math.hypot(pipes.x, up) < 13 * scale;
  if (kind === 'rolling') {
    // The pipes' mouths are open, too.
    return (
      (inPipe && place === (y > 0 ? gasPlaces.suction : gasPlaces.pressed)) ||
      (y < 0 && x > scale * 80 && Math.hypot(x, y) < scale * (chamber + grooveDepth))
    );
  }
  if (kind === 'piston') {
    return (
      x > scale * (cylinder.head - 2) &&
      x < scale * (cylinder.head + 10) &&
      down > scale * cylinder.port[0] &&
      down < scale * cylinder.port[1]
    );
  }
  // The duct opens into the pipe, and the wheel's housing too.
  return place === (kind === 'scroll' ? gasPlaces.pressed : gasPlaces.suction)
    ? inPipe || inDuct
    : inPipe && (kind === 'turbo' ? y < 0 : place === gasPlaces.suction);
}
async function readAll(from: GPUBuffer) {
  const { device } = context!,
    staging = device.createBuffer({ size: from.size, usage: ['copy_dst', 'copy_src'] }),
    encoder = device.gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(from, 0, staging.gpu, 0, from.size);
  device.gpu.queue.submit([encoder.finish()]);
  const bytes = await staging.read(from.size);
  staging.destroy();
  return bytes;
}

test.each([
  ...compressorKinds.map((compressor) => ({ compressor, heating: true, injection: false, straight: false })),
  { compressor: 'rolling', heating: false, injection: false, straight: false },
  { compressor: 'rolling', heating: true, injection: true, straight: false },
  { compressor: 'scroll', heating: true, injection: true, straight: false },
  { compressor: 'rolling', heating: true, injection: false, straight: true },
] as const)(
  'gas goes through a $compressor compressor, heating: $heating, injection: $injection, straight pipes: $straight: none is lost or in the metal, and it is squeezed as the model says',
  async ({ compressor, heating, injection, straight }) => {
    context = await createWebGpuContext();
    const chip = await createCompressorGas(context);
    /** Parcels that have come in through the port for injection, and those of the model. */
    let joined = 0,
      injected = 0;
    gas = {
      ...chip,
      join(slot, at, order, carries) {
        joined += carries;
        chip.join(slot, at, order, carries);
      },
    };
    const inputs: HeatPumpInputs = {
        outdoor: air(heating ? 5 : 32),
        indoor: air(heating ? 22 : 26),
        heating,
        speed: 60,
        compressor,
        injection,
      },
      pump = fillWarmCoil(restingHeatPump(5, 22, undefined, undefined, heating, !straight)),
      cup = cupIn(heating ? 0 : 1);
    stepHeatPump(pump, inputs, 200);
    let reading = readHeatPump(pump, inputs);
    const flow = createPumpFlow(reading),
      next = () => {
        stepHeatPump(pump, inputs, 1 / 60);
        reading = readHeatPump(pump, inputs);
        flow.advance(reading, pump.speed, pump.valve, 1 / 60);
      };
    // As a scene opens.
    for (let k = 0; k < 180; k++) {
      next();
    }
    flow.start(gas);
    for (let k = 0; k < 1500; k++) {
      next();
      injected += (reading.injection?.injected ?? 0) / parcelMass / 60;
      // The chip is as late as it is on a page.
      if (k % 2) {
        await context.device.gpu.queue.onSubmittedWorkDone();
      }
    }
    const gasNow = async () => {
      const bytes = await readAll(gas!.inspect().particles),
        f = new Float32Array(bytes),
        u = new Uint32Array(bytes);
      return Array.from({ length: f.length / 12 }, (_, i) => ({
        x: f[12 * i],
        y: f[12 * i + 1],
        dense: f[12 * i + 6],
        place: u[12 * i + 10],
        carries: u[12 * i + 11],
      })).filter(({ place }) => place < 101);
    };
    const turn = flow.turns() % 1,
      surface = straight ? undefined : surfaceIn(flow.separator().level),
      all = await gasNow();
    // What the flow has put in and not taken out is there, but for a few that still wait outside.
    const waits =
      Math.round(flow.inCompressor() / parcelMass) - all.reduce((sum, { carries }) => sum + carries, 0);
    expect(waits).toBeGreaterThanOrEqual(0);
    expect(waits).toBeLessThan(16);
    /** Room within the distance that a particle keeps from metal: where that comes together it may lie closer, but never in it. */
    const nearRoom = (x: number, y: number) =>
      Array.from({ length: 1024 }, (_, k) => k).some((k) => {
        const away = (1.1 * near * (k % 16)) / 15,
          angle = k / 10;
        return (
          placeAt(compressor, x + away * Math.cos(angle), y + away * Math.sin(angle), turn, cup, surface) !==
          undefined
        );
      });
    const pressed = all.filter(({ place }) => place < 100),
      hit = pressed.filter(
        ({ x, y, place }) =>
          !behindOthers(compressor, x, y, place) &&
          // It keeps its distance from metal, but where that comes together it may lie closer: never in it.
          !nearRoom(x, y),
      );
    expect(hit).toEqual([]);
    expect(new Uint32Array(await readAll(gas.inspect().tally))[19]).toBe(0);
    const close =
        (reading.suctionDensity * slowed * heatPumpMachine.stroke) / (parcelMass * roomsOf(compressor).room),
      denser = reading.discharge.density / reading.suctionDensity,
      // Past the compressor and what leads through it.
      piped = (where: number, from = pressed) => {
        const there = from.filter(
          ({ y, place }) => place === where && Math.abs(y) > 80 && (straight || y > valveRoom.bottom),
        );
        return there.reduce((sum, { dense, carries }) => sum + dense * carries, 0) / there.length / close;
      },
      hot = piped(gasPlaces.pressed) / denser;
    let cold = piped(gasPlaces.suction);
    if (straight) {
      // No separator evens out the gas before the compressor, which swings by a third with every turn: its mean over one.
      const swing: number[] = [],
        from = flow.turns();
      while (flow.turns() < from + 1) {
        for (let k = 0; k < 6; k++) {
          next();
          await context.device.gpu.queue.onSubmittedWorkDone();
        }
        swing.push(piped(gasPlaces.suction, await gasNow()));
      }
      cold = swing.reduce((sum, each) => sum + each, 0) / swing.length;
    }
    expect(cold).toBeGreaterThan(0.8);
    // Before the piston's narrow port it is held up a little.
    expect(cold).toBeLessThan(compressor === 'piston' ? 1.4 : 1.25);
    expect(hot).toBeGreaterThan(0.85);
    expect(hot).toBeLessThan(1.15);
    if (injection) {
      expect(injected).toBeGreaterThan(300);
      expect(joined / injected).toBeGreaterThan(0.95);
      expect(joined / injected).toBeLessThan(1.05);
    }
    // The turbo has no room that closes, and gas that joins raises the pressure in the others.
    if (compressor !== 'turbo' && !injection) {
      const { pressure: low } = reading.evaporator,
        power = Math.log(reading.condenser.pressure / low) / Math.log(denser),
        // Closed, and squeezed far enough to tell it from the gas that comes in.
        closed = flow.indicator().line.filter(([room, bar]) => room > 0.5 && bar > 1.1 * low);
      expect(closed.length).toBeGreaterThan(3);
      for (const [room, bar] of closed) {
        const off = bar / (low * room ** -power);
        expect(off).toBeGreaterThan(0.9);
        expect(off).toBeLessThan(1.12);
      }
    }
  },
  60_000,
);

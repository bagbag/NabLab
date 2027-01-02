import { expect, test } from 'vite-plus/test';

import { hotBulb, wankel } from '../../model/engine-machine';
import { exhaustStart } from '../../model/exhaust-line';
import { gasRooms, type PetrolFlowAsks } from '../../model/gas-asks';
import { createHotBulbGas } from '../../model/hot-bulb-gas';
import { createPetrolGas } from '../../model/petrol-gas';
import { engineShapes, type EngineShape } from '../../model/petrol-parts';
import { createPetrolPlayback } from '../../model/petrol-playback';
import type { PetrolShown } from '../../model/petrol-shown';
import { petrolGrid } from '../../model/petrol-walls';
import { createPetrolRun, petrolChannels, petrolSettings, type PetrolSettings } from '../../model/petrol-run'; // prettier-ignore
import { createWankelGas } from '../../model/wankel-gas';
import { createPetrolFlow, sumWords, type PetrolFlow } from '../../runtime/petrol-flow';
import type { WebGpuContext } from '../../runtime/webgpu-context';

const hz = 30,
  slow = 40;

test('every room of every engine has the burnt share that the run tells, by mass', async () => {
  const gpu = await (await navigator.gpu.requestAdapter())!.requestDevice(),
    { petrol, diesel, wankel: rotor } = engineShapes.small,
    { bulb } = engineShapes.big,
    boosted = { ...rotor, boost: 'turbo' as const },
    shapes: readonly EngineShape[] = [petrol, diesel, rotor, boosted, bulb],
    flows = await Promise.all(shapes.map((shape) => createPetrolFlow({ device: { gpu } } as unknown as WebGpuContext, shape))), // prettier-ignore
    read = async (buffer: GPUBuffer, at: number, bytes: number) => {
      const to = gpu.createBuffer({ size: bytes, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, at, to, 0, bytes);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const values = new Float32Array(to.getMappedRange().slice(0));
      to.destroy();
      return values;
    },
    step = (flow: PetrolFlow, asks: PetrolFlowAsks) => {
      const encoder = gpu.createCommandEncoder();
      flow.step(encoder, asks);
      gpu.queue.submit([encoder.finish()]);
    };

  /** The run's kept cycle played and shown, and each room's share of burnt gas held against it. The cycle is one
   * `after` so many once the engine is up to `rpm`; `partly`: one whose charge burns only in part; `set`: what is set
   * once it is up. */
  async function follow(
    name: string,
    more: Partial<PetrolSettings>,
    shape: EngineShape,
    gas: { next(shown: PetrolShown, passed: number): PetrolFlowAsks | undefined },
    { rpm, after = 3, partly = false, set }: { rpm: number; after?: number; partly?: boolean; set?: Partial<PetrolSettings> }, // prettier-ignore
  ) {
    const settings = { ...petrolSettings, hold: true, load: 0, ...more },
      run = createPetrolRun(settings),
      playback = createPetrolPlayback(),
      flow = flows[shapes.indexOf(shape)]!,
      { planes } = petrolGrid(shape),
      // `Now.thinner` in fields/petrol-flow.wgsl.
      thinner = 64 + 16 * gasRooms;
    // A two-stroke's blowlamp heats its bulb first.
    for (let k = 0; settings.bulb && k < 640; k++) {
      run.advance(1 / 30);
    }
    run.order('crank');
    let cycles = 0,
      since = Infinity;
    for (let found = false; !found;) {
      run.advance(1 / 30);
      const cycle = run.take();
      if (!cycle) {
        continue;
      }
      cycles++;
      playback.take(cycle);
      let most = 0;
      for (let at = petrolChannels.indexOf('burnt'); at < cycle.samples.length; at += petrolChannels.length) {
        most = Math.max(most, cycle.samples[at]!);
      }
      if (since === Infinity && cycles > 3 && run.moment.state === 'running' && run.moment.rpm > 0.9 * rpm) {
        since = cycles;
        if (set) {
          run.set({ ...settings, ...set });
        }
      }
      found = cycles > since + after && (!partly || (most > 0.2 && most < 0.9));
      expect(cycles, `${name}: no such cycle, at ${run.moment.rpm.toFixed(0)} rpm`).toBeLessThan(400);
    }
    const turns = settings.rotary ? 180 : settings.bulb ? 60 : 120,
      pictures = Math.round((hz * slow * turns) / run.moment.rpm);
    let worst = 0,
      where = '';
    /** Where the run's share of a pipe last jumped, as the picture passed to another cycle: the pipe is seen to get
     * there only as fast as it mixes. */
    const told = [0, 0, 0],
      there = [0, 0, 0];
    for (let picture = 0; picture < 1.3 * pictures; picture++) {
      playback.advance(1 / hz, run.moment.rpm, slow);
      const shown = playback.shown(run.moment, { compression: 8 } as never, 'chamber', undefined, { machine: settings.machine, flywheel: settings.flywheel, camshaft: 'mild', exhaustPipes: exhaustStart, hold: true, load: 0 }), // prettier-ignore
        asks = gas.next(shown, 1 / hz);
      if (!asks) {
        continue;
      }
      step(flow, asks);
      asks.rooms.slice(0, 3).forEach(({ burnt }, k) => {
        if (Math.abs(burnt - told[k]!) > 0.02) {
          there[k] = picture + 0.4 * hz;
        }
        told[k] = burnt;
      });
      if (picture < 0.3 * pictures || picture % 6) {
        continue;
      }
      // A step of no time moves nothing: it sums up the cells as the picture has them.
      step(flow, { ...asks, seconds: 0, pace: 0 });
      const rows = await read(flow.grid, 4 * planes.rows, 4 * sumWords * flow.tiles),
        thin = await read(flow.now, thinner, 4 * gasRooms);
      // As the engine draws in again, the last fire's gas has mixed: burnt gas takes no more room than the rest.
      if (!settings.bulb && !settings.rotary && shown.angle > 2.5 * Math.PI && shown.angle < 3 * Math.PI) {
        expect(Math.abs(thin[3]! - 1), `${name}: ${thin[3]!.toFixed(2)} times as thin`).toBeLessThan(0.15);
      }
      asks.rooms.forEach((room, k) => {
        let cold = 0,
          fire = 0,
          burnt = 0;
        for (let y = 0; y < flow.tiles; y++) {
          cold += rows[sumWords * y + 4 * k]!;
          fire += rows[sumWords * y + 4 * k + 1]!;
          burnt += rows[sumWords * y + 4 * k + 3]!;
        }
        // What the fire has not had, and the burnt share of that.
        cold -= fire;
        burnt -= fire;
        // Where the fire has all of the cut, the little that has not burnt is off it.
        const burning = room.fire > 0;
        if (cold + fire < 30 || (burning && cold < 0.05 * (cold + fire)) || (k < 3 && picture < there[k]!)) {
          return;
        }
        // The room's share by area, and by mass: burnt gas takes `r` times the room of the rest.
        const area = (fire + burnt) / (cold + fire),
          r = thin[k]!,
          mass = (r * area) / (r * area + 1 - area),
          off = Math.max(Math.abs(mass - room.burnt), burning && cold >= 30 ? Math.abs(burnt / cold - room.outside) : 0); // prettier-ignore
        if (off > worst) {
          worst = off;
          where = `${name}, picture ${picture}, room ${k}: ${mass.toFixed(2)} for ${room.burnt.toFixed(2)}`;
        }
      });
    }
    expect(worst, where).toBeLessThan(0.02);
  }

  await follow('petrol', { speed: 3000, throttle: 0.8 }, petrol, createPetrolGas(petrol), { rpm: 3000 });
  await follow('petrol that misfires', { speed: 3000, throttle: 0.5, mixture: 0.7, mixtureOwn: true }, petrol, createPetrolGas(petrol), { rpm: 0, partly: true }); // prettier-ignore
  await follow('petrol on overrun', { speed: 4000, throttle: 0.8 }, petrol, createPetrolGas(petrol), { rpm: 4000, set: { throttle: 0 } }); // prettier-ignore
  await follow('diesel', { speed: 2000, throttle: 0.8, diesel: { start: 10, startOwn: false, injection: 800, compression: 18, glow: false, cold: false } }, diesel, createPetrolGas(diesel), { rpm: 2000 }); // prettier-ignore
  await follow('Wankel', { rotary: true, flywheel: wankel.flywheel, speed: 3000, throttle: 0.8 }, rotor, createWankelGas(), { rpm: 3000 }); // prettier-ignore
  await follow('Wankel with its turbo', { rotary: true, flywheel: wankel.flywheel, boost: 'turbo', boostLimit: 0.4, speed: 5000, throttle: 1 }, boosted, createWankelGas(), { rpm: 5000, after: 60 }); // prettier-ignore
  await follow('two-stroke', { machine: 'big', flywheel: hotBulb.flywheel, speed: 630, hold: false, throttle: 0, bulb: { lamp: true, backwards: false } }, bulb, createHotBulbGas(), { rpm: 150, after: 60, set: { throttle: 1, load: 420 } }); // prettier-ignore
  flows.forEach((flow) => flow.dispose());
  gpu.destroy();
}, 60000);

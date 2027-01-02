import { expect, test } from 'vite-plus/test';

import { hotBulb } from '../../model/engine-machine';
import { exhaustStart } from '../../model/exhaust-line';
import { createHotBulbGas } from '../../model/hot-bulb-gas';
import { hotBulbAt } from '../../model/hot-bulb-parts';
import { engineShapes } from '../../model/petrol-parts';
import { createPetrolPlayback } from '../../model/petrol-playback';
import { createPetrolRun, petrolSettings } from '../../model/petrol-run';
import { petrolGrid } from '../../model/petrol-walls';
import { createPetrolFlow, petrolFlow } from '../../runtime/petrol-flow';
import type { WebGpuContext } from '../../runtime/webgpu-context';

test('the hot bulb’s fire starts on its wall, blows the gas away from there and out through the neck', async () => {
  const gpu = await (await navigator.gpu.requestAdapter())!.requestDevice(),
    shape = engineShapes.big.bulb,
    { planes, size, low, cell, cells } = petrolGrid(shape),
    {
      bulb: [middle],
      bulbAcross: across,
      head,
      neckWide,
    } = hotBulbAt,
    flow = await createPetrolFlow({ device: { gpu } } as unknown as WebGpuContext, shape),
    read = async (buffer: GPUBuffer) => {
      const to = gpu.createBuffer({ size: buffer.size, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, 0, to, 0, buffer.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const values = new Float32Array(to.getMappedRange().slice(0));
      to.destroy();
      return values;
    },
    /** The dots of gas in the bulb: how high over its lowest place each is. */
    dotsIn = (dots: Float32Array) => {
      const words = new Uint32Array(dots.buffer),
        all = new Map<number, number>();
      for (let k = 0; k < petrolFlow.gases; k++) {
        const at = (k * petrolFlow.bytes) / 4,
          [x, y] = [dots[at]!, dots[at + 1]!];
        if (words[at + 2] && Math.hypot(x - middle, y) < across) {
          all.set(k, Math.hypot(x - middle, y + across));
        }
      }
      return all;
    },
    settings = {
      ...petrolSettings,
      machine: 'big' as const,
      flywheel: hotBulb.flywheel,
      load: 0,
      speed: 630,
      throttle: 0,
      bulb: { lamp: true, backwards: false },
    },
    run = createPetrolRun(settings),
    playback = createPetrolPlayback(),
    gas = createHotBulbGas();
  for (let k = 0; k < 640; k++) {
    run.advance(1 / 30);
  }
  run.order('crank');
  for (let cycles = 0, k = 0; cycles < 40; k++) {
    expect(k).toBeLessThan(6000);
    run.advance(1 / 30);
    const cycle = run.take();
    if (cycle) {
      playback.take(cycle);
      if (run.moment.state === 'running' && ++cycles === 1) {
        run.set({ ...settings, throttle: 1, load: 350 });
      }
    }
  }
  const slow = 200,
    turn = Math.round((60 * slow * 60) / run.moment.rpm);
  let before: Float32Array | undefined,
    dots: ReturnType<typeof dotsIn> | undefined,
    /** Of what has burnt in the bulb, in bulbs' radii over its middle as its fire is a few pictures old. */
    height = 0,
    /** Of the dots near where it starts: the mean way they go from there. */
    away = 0,
    /** The most burnt gas a second through the neck, over what fills the bulb. */
    shoots = 0,
    burning = 0;
  for (let picture = 0; picture < 2 * turn && burning < 12; picture++) {
    playback.advance(1 / 60, run.moment.rpm, slow);
    const shown = playback.shown(run.moment, { compression: 8 } as never, 'chamber', undefined, { machine: 'big', flywheel: settings.flywheel, camshaft: 'mild', exhaustPipes: exhaustStart, hold: false, load: 350 }), // prettier-ignore
      asks = gas.next(shown, 1 / 60)!,
      lit = shown.bulb!.rate > 0;
    // The first fire that the picture sees begin.
    if (lit && !burning && !before) {
      continue;
    }
    if (!lit && picture % 20 === 0) {
      before = undefined;
    }
    if (lit && !burning) {
      dots = dotsIn(await read(flow.dots));
    }
    const encoder = gpu.createCommandEncoder();
    flow.step(encoder, asks);
    gpu.queue.submit([encoder.finish()]);
    if (!lit) {
      before ??= await read(flow.grid);
      continue;
    }
    burning++;
    const grid = await read(flow.grid);
    let sum = 0,
      high = 0,
      goes = 0;
    for (let k = 0; k < cells; k++) {
      const x = low[0] + cell * ((k % size[0]) + 0.5),
        y = low[1] + cell * (Math.floor(k / size[0]) + 0.5);
      if (Math.hypot(x - middle, y) < across) {
        const more = Math.max(0, grid[planes.burnt + k]! - before![planes.burnt + k]!);
        sum += more;
        high += (more * y) / across;
      }
      if (Math.abs(x - head + 2 * cell) < cell / 2 && Math.abs(y) < neckWide) {
        goes += Math.max(0, grid[planes.burnt + k]! - before![planes.burnt + k]!) * grid[planes.speed + k]! * cell; // prettier-ignore
      }
    }
    if (burning === 2) {
      height = high / sum;
      const now = dotsIn(await read(flow.dots)),
        near = [...dots!].filter(([k, far]) => far < 0.9 * across && now.has(k));
      expect(near.length).toBeGreaterThan(30);
      away = near.reduce((all, [k, far]) => all + now.get(k)! - far, 0) / near.length;
    }
    shoots = Math.max(shoots, goes / (Math.PI * across ** 2));
  }
  flow.dispose();
  gpu.destroy();
  expect(burning).toBe(12);
  // (With a ball of fire about the middle: 0.00, -0.02 and 0.001.)
  // Low in the bulb, where the fuel lies on its wall, not round its middle.
  expect(height).toBeLessThan(-0.35);
  expect(away).toBeGreaterThan(0.02 * across);
  expect(shoots).toBeGreaterThan(0.03);
}, 20000);

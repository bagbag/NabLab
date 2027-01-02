import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { hotBulb, machines } from '../../model/engine-machine';
import { exhaustStart } from '../../model/exhaust-line';
import { createHotBulbGas } from '../../model/hot-bulb-gas';
import { hotBulbAt, hotBulbCrown } from '../../model/hot-bulb-parts';
import { createPetrolGas } from '../../model/petrol-gas';
import { engineShapes, type EngineShape } from '../../model/petrol-parts';
import { createPetrolPlayback } from '../../model/petrol-playback';
import { createPetrolRun, petrolSettings, type PetrolSettings } from '../../model/petrol-run';
import { createPetrolFlow, petrolFlow } from '../../runtime/petrol-flow';
import type { WebGpuContext } from '../../runtime/webgpu-context';

let gpu: GPUDevice;
beforeAll(async () => {
  gpu = await (await navigator.gpu.requestAdapter())!.requestDevice();
});
afterAll(() => gpu.destroy());

/** Pictures a second; the engine is told thirty times. */
const hz = 60;

/**
 * An engine started as the page starts it, picture by picture. `look` gets every picture after which the gas moved: the
 * numbers of the dots of gas, where the piston is and the picture's number. Ends where `until` says.
 */
async function start(
  settings: PetrolSettings,
  shape: EngineShape,
  gas: Pick<ReturnType<typeof createPetrolGas>, 'next'>,
  look: (dots: () => Promise<[number, number][]>, asked: { crown: number; angle: number }, picture: number) => Promise<void>, // prettier-ignore
  until: (state: string, picture: number) => boolean,
) {
  const run = createPetrolRun(settings),
    playback = createPetrolPlayback(),
    flow = await createPetrolFlow({ device: { gpu } } as unknown as WebGpuContext, shape),
    dots = async () => {
      const to = gpu.createBuffer({ size: flow.dots.size, usage: 9 }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(flow.dots, 0, to, 0, flow.dots.size);
      gpu.queue.submit([encoder.finish()]);
      await to.mapAsync(1);
      const values = to.getMappedRange().slice(0),
        numbers = new Float32Array(values),
        words = new Uint32Array(values);
      to.destroy();
      return Array.from({ length: petrolFlow.gases }, (_, k) => (k * petrolFlow.bytes) / 4)
        .filter((at) => words[at + 2])
        .map((at): [number, number] => [numbers[at]!, numbers[at + 1]!]);
    };
  run.order('crank');
  let stepped = 0;
  for (let picture = 0; !until(run.moment.state, picture); picture++) {
    if (picture % (hz / 30) === 0) {
      run.advance(1 / 30);
      const cycle = run.take();
      if (cycle) {
        playback.take(cycle);
      }
    }
    playback.advance(1 / hz, run.moment.rpm, 40);
    const shown = playback.shown(run.moment, { compression: 8 } as never, 'chamber', undefined, { machine: settings.machine, flywheel: settings.flywheel, camshaft: 'mild', exhaustPipes: exhaustStart, hold: false, load: 0 }), // prettier-ignore
      // The clock of runtime/field-petrol.ts: since the gas last moved.
      asks = gas.next(shown, Math.min(0.034, (picture - stepped) / hz));
    if (!asks) {
      continue;
    }
    stepped = picture;
    const encoder = gpu.createCommandEncoder();
    flow.step(encoder, asks);
    gpu.queue.submit([encoder.finish()]);
    await look(dots, { crown: asks.crown, angle: shown.angle }, picture);
  }
  flow.dispose();
}

/** The fewest dots in a fifth of a room of the cylinder, over the middle one of the fifths: dots may crowd in one place. */
function emptiest(all: readonly number[], from: number, to: number) {
  const fifths = [0, 0, 0, 0, 0];
  for (const at of all) {
    if (at > from && at < to) {
      fifths[Math.floor((5 * (at - from)) / (to - from))]!++;
    }
  }
  return Math.min(...fifths) / fifths.toSorted((a, b) => a - b)[2]!;
}

test('while the hand rocks the two-stroke’s wheel, its gas fills the room that the piston leaves', async () => {
  const least: number[] = [];
  await start(
    {
      ...petrolSettings,
      machine: 'big',
      flywheel: hotBulb.flywheel,
      load: 0,
      // Cold, so that no fire ends the rocking.
      bulb: { lamp: false, backwards: false },
    },
    engineShapes.big.bulb,
    createHotBulbGas(),
    async (dots, { angle }, picture) => {
      // The cylinder lies, from its head to the piston or the ports.
      const head = hotBulbAt.head,
        end = Math.min(hotBulbCrown(angle), hotBulbAt.exhaust, hotBulbAt.transfer);
      if (picture >= hz && end > head && picture % 3 === 0) {
        least.push(emptiest((await dots()).filter(([, y]) => Math.abs(y) < 4 * hotBulb.bore).map(([x]) => x), head, end)); // prettier-ignore
      }
    },
    (state, picture) => picture >= 4 * hz || state !== 'cranking',
  );
  expect(least.length).toBeGreaterThan(10);
  // Near the head a fifth holds only some 34 dots, so chance alone takes one of them down to .42 in twelve runs;
  // gas that falls behind the piston leaves the one on it at .08 or less.
  expect(Math.min(...least)).toBeGreaterThan(0.3);
});

test('as the big engine starts, its gas follows the piston down, however many steps a picture takes', async () => {
  const shape = engineShapes.big.petrol,
    least: number[] = [];
  await start(
    { ...petrolSettings, machine: 'big', flywheel: machines.big.flywheel.petrol, load: 0 },
    shape,
    createPetrolGas(shape),
    async (dots, { crown }, picture) => {
      // The cylinder stands, from the piston's crown to its head at 0.
      if (picture >= hz && -crown >= 0.6 && picture % 4 === 0) {
        least.push(emptiest((await dots()).filter(([x]) => Math.abs(x) < 0.9 * shape.half).map(([, y]) => y), crown, 0)); // prettier-ignore
      }
    },
    (_, picture) => picture >= 3 * hz,
  );
  expect(least.length).toBeGreaterThan(5);
  // With the walls of the grid short of where they are drawn, the fifth on the piston was empty.
  expect(Math.min(...least)).toBeGreaterThan(0.3);
});

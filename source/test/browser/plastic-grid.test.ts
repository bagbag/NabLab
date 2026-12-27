import { afterEach, expect, test } from 'vite-plus/test';

import type { GridFieldObject } from '../../model/field-document';
import { plasticShapes, plasticView, type PlasticShape } from '../../model/plastic';
import { plasticSceneParts } from '../../model/plastic-scene';
import { createPlasticAdapter } from '../../runtime/plastic-grid';
import { readWords } from '../../runtime/read-words';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

const { grid: node } = plasticSceneParts('force-lab'),
  { nx, ny } = plasticView,
  world = { x: 0.5, y: 0.5, size: 1, rotation: 0 };
let context: WebGpuContext | undefined;
afterEach(() => context?.dispose());

async function open(shape: PlasticShape, params: Readonly<Record<string, number>> = {}) {
  const made = await createWebGpuContext();
  context = made;
  const withParams = (next: Readonly<Record<string, number>>): GridFieldObject => ({
      ...node,
      grid: { ...node.grid, params: { ...node.grid.params, shape: plasticShapes.indexOf(shape), ...next } },
    }),
    adapter = await createPlasticAdapter(made, withParams(params)),
    [wide, high] = adapter.nodes,
    outputs = made.device.createBuffer({ size: 4 * wide * high, usage: ['storage', 'copy_src'] }).gpu;
  const frames = async (count: number) => {
    for (let k = 0; k < count; k++) {
      adapter.advance(1 / 60, outputs, 0);
      await made.device.gpu.queue.onSubmittedWorkDone();
    }
    // One more, so that what is read of the pull is what it has come to.
    await new Promise((done) => setTimeout(done, 20));
    adapter.advance(0, outputs, 0);
    await new Promise((done) => setTimeout(done, 20));
  };
  return {
    adapter,
    frames,
    use: (next: Readonly<Record<string, number>>) => adapter.update(withParams({ ...params, ...next })),
    /** The hand, in widths from the picture's lower left corner. */
    hand: (x: number, y: number, holds = true) =>
      adapter.poke([{ x, y: 0.5 + ny / nx / 2 - y, amplitude: 0, holds }], world),
    force: () => adapter.plastic!.reading.force,
    /** How far the plastic at a place has moved, in widths. */
    async moved(x: number, y: number) {
      const i = Math.round(y * nx) * (nx + 1) + Math.round(x * nx),
        [shift, pull] = await Promise.all([
          readWords(made, adapter.plastic!.shift, [{ word: 4 * i, count: 4 }]),
          readWords(made, adapter.plastic!.sums, [{ word: 30, count: 2 }]),
        ]);
      return [(shift[0] * pull[0] + shift[2] * pull[1]) / nx, (shift[1] * pull[0] + shift[3] * pull[1]) / nx];
    },
    /** N/mm² between the greatest and the least pull. */
    async stress(x: number, y: number) {
      const at = Math.round((ny / nx - y) * wide) * wide + Math.round(x * wide);
      return (await readWords(made, outputs, [{ word: at, count: 1 }]))[0];
    },
  };
}

test('the held spot stays under the hand, and swings back to rest', async () => {
  const lab = await open('hook'),
    [x, y] = [0.52, 0.18];
  await lab.frames(6);
  // A light pull waits.
  expect(lab.force()).toBeGreaterThan(0.3);
  expect(lab.adapter.plastic!.reading.waits).toBeDefined();
  lab.hand(x, y);
  await lab.frames(6);
  expect(lab.force()).toBeLessThan(0.05);
  lab.hand(x + 0.01, y - 0.02);
  await lab.frames(1);
  const [right, up] = await lab.moved(x, y);
  expect(right).toBeCloseTo(0.01, 3);
  expect(up).toBeCloseTo(-0.02, 3);
  const force = lab.force();
  expect(force).toBeGreaterThan(1);
  // Twice the thickness takes twice the force for the same way.
  lab.use({ thickness: 2 * node.grid.params.thickness });
  await lab.frames(1);
  expect(lab.force() / force).toBeCloseTo(2, 2);
  lab.hand(x, y, false);
  await lab.frames(60);
  expect(lab.force()).toBe(0);
  expect(Math.hypot(...(await lab.moved(x, y)))).toBe(0);
});

test('the hand stops where the plastic no longer goes up in step', async () => {
  const lab = await open('hook');
  lab.hand(0.52, 0.18);
  await lab.frames(6);
  lab.hand(0.52, -0.22);
  await lab.frames(1);
  expect(lab.adapter.plastic!.reading.most).toBe(true);
  const most = lab.force();
  lab.hand(0.52, -0.32);
  await lab.frames(1);
  expect(lab.force() / most).toBeCloseTo(1, 2);
});

test('gears push with the flank that touches and let go of the other', async () => {
  const lab = await open('gears'),
    spot = [0.85, 0.44] as const,
    // In the root of the tooth of the left gear that lies between two of the right one.
    root = [0.455, 0.375] as const;
  for (const way of [1, -1]) {
    lab.hand(...spot);
    await lab.frames(2);
    lab.hand(spot[0], spot[1] + 0.008 * way);
    await lab.frames(8);
    const [right, up] = await lab.moved(...spot);
    expect(Math.hypot(right, up - 0.008 * way)).toBeLessThan(0.001);
    expect(await lab.stress(...root)).toBeGreaterThan(0.01);
    lab.hand(...spot, false);
    await lab.frames(60);
  }
});

test('a pressed disc carries the known load in its middle, and is not pulled', async () => {
  const lab = await open('disc');
  lab.hand(0.5, 0.65);
  await lab.frames(6);
  lab.hand(0.53, 0.63);
  await lab.frames(1);
  const { thickness } = node.grid.params,
    across = 2 * 0.232 * plasticView.width,
    middle = await lab.stress(0.5, 0.365),
    // The force is read back a moment after its frame.
    known = (8 * lab.force()) / (Math.PI * across * thickness);
  expect(lab.force()).toBeGreaterThan(1);
  expect(middle / known).toBeGreaterThan(0.95);
  expect(middle / known).toBeLessThan(1.05);
  lab.hand(0.5, 0.7);
  await lab.frames(1);
  expect(lab.force()).toBe(0);
});

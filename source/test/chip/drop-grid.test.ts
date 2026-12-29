import { afterEach, expect, test } from 'vite-plus/test';

import { dropSceneParts, dropStage } from '../../model/drop-scene';
import type { GridFieldObject } from '../../model/field-document';
import { createDropAdapter, packDrop } from '../../runtime/drop-grid';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, drop: GridAdapter | undefined;
afterEach(() => {
  drop?.dispose();
  drop = undefined;
  context?.dispose();
});

const { grid: node } = dropSceneParts('glass-drop'),
  withParams = (params: Readonly<Record<string, number>>): GridFieldObject => ({
    ...node,
    grid: { ...node.grid, params: { ...node.grid.params, ...params } },
  });

async function open(params: Readonly<Record<string, number>> = {}) {
  context = await createWebGpuContext();
  const adapter = await createDropAdapter(context, withParams(params)),
    [nx, ny] = adapter.nodes,
    { gpu } = context.device,
    outputs = context.device.createBuffer({ size: 4 * nx * ny, usage: ['storage', 'copy_dst'] }).gpu;
  drop = adapter;
  const reading = () => adapter.drop!.reading,
    run = async (seconds: number, until: () => boolean = () => false) => {
      for (let k = 0; k * 0.02 < seconds && !until(); k++) {
        adapter.advance(0.02, outputs, 0);
        await gpu.queue.onSubmittedWorkDone();
      }
    };
  return {
    adapter,
    reading,
    run,
    /** Waits until it lies on the anvil. */
    async lies() {
      adapter.trigger?.('drop');
      await run(15, () => reading().state === 'ready');
      expect(reading().state).toBe('ready');
    },
    /** How much of each joint has torn, and when it was through. */
    async bonds() {
      const { previous } = adapter.inspect(),
        staging = context.device.createBuffer({ size: previous.size, usage: ['copy_dst', 'copy_src'] }),
        encoder = gpu.createCommandEncoder();
      encoder.copyBufferToBuffer(previous, 0, staging.gpu, 0, previous.size);
      gpu.queue.submit([encoder.finish()]);
      const read = new Float32Array(await staging.read(previous.size)),
        joints = Array.from({ length: read.length / 8 }, (_, k) => ({
          open: read[8 * k + 5],
          born: read[8 * k + 6],
        }));
      staging.destroy();
      return joints;
    },
  };
}
const through = (joints: readonly { open: number }[]) =>
  joints.filter(({ open: part }) => part >= 1).length / joints.length;

test('nothing starts by itself, and out of the water it bears the hardest blow', async () => {
  const { reading, run, lies, adapter, bonds } = await open({ blow: 10 });
  await run(0.5);
  expect(reading().state).toBe('hot');
  await lies();
  // The joints may tear from the blow on: were it out of balance, it would burst now. Blow after blow it bears the same.
  for (let blow = 0; blow < 4; blow++) {
    adapter.trigger?.('hammer');
    await run(12, () => reading().push > 0);
    expect(reading().push).toBeGreaterThan(0);
    await run(12, () => reading().push === 0);
  }
  await run(12, () => reading().state === 'ready');
  expect(reading()).toMatchObject({ state: 'ready', torn: 0 });
  expect(through(await bonds())).toBe(0);
});

test('its snipped tail lets a crack run to the head at the measured speed, and all of it flies as powder', async () => {
  const { reading, run, lies, adapter, bonds } = await open();
  await lies();
  // A click on the tail is a snip there; one beside the drop is nothing.
  const [, { x, y, width }] = dropStage.shots,
    click = (along: number, up: number) =>
      adapter.poke(
        [
          {
            x: 0.5 + (dropStage.bench.head + along - x) / width,
            y: 0.5 - (up - y) / width,
            amplitude: 1,
          },
        ],
        { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      );
  click(34, 24);
  await run(0.5);
  expect(reading().clock).toBeUndefined();
  click(34, 5);
  await run(8, () => reading().state === 'flies');
  expect(reading().state).toBe('flies');
  const joints = await bonds(),
    links = new Float32Array(packDrop().links),
    /** When a twentieth of the joints there had torn. */
    reached = (at: number) => {
      const born = joints
        .filter(({ open: part }, k) => part >= 1 && Math.abs(links[16 * k + 4] - at) < 1)
        .map(({ born: when }) => when)
        .toSorted((a, b) => a - b);
      return born[Math.floor(born.length / 20)];
    },
    speed = 28 / (reached(0) - reached(28));
  expect(through(joints)).toBeGreaterThan(0.99);
  expect(speed).toBeGreaterThan(1.45);
  expect(speed).toBeLessThan(1.9);
  adapter.restart(1);
  expect(reading()).toMatchObject({ state: 'hot', torn: 0, clock: undefined });
  expect(through(await bonds())).toBe(0);
});

test('a drop that cooled slowly only loses its tail, and a blow cracks it', async () => {
  const { reading, run, lies, adapter, bonds } = await open({ slowly: 1, blow: 8 });
  await lies();
  adapter.trigger?.('snip');
  await run(12, () => reading().state === 'cracks');
  await run(12, () => reading().state === 'ready');
  expect(through(await bonds())).toBeLessThan(0.01);
  adapter.trigger?.('hammer');
  await run(12, () => reading().state === 'cracks');
  await run(12, () => reading().state === 'ready');
  const torn = through(await bonds());
  expect(torn).toBeGreaterThan(0.1);
  expect(torn).toBeLessThan(0.7);
});

import { afterEach, expect, test } from 'vite-plus/test';

import { defaultGridDefinition } from '../../model/grid-field';
import { createLocomotive } from '../../model/locomotive';
import { steamNames, steamReading, steamSceneParts } from '../../model/steam-scene';
import { steamFrame } from '../../model/steam-view';
import type { GridAdapter } from '../../runtime/grid-webgpu';
import { readWords } from '../../runtime/read-words';
import { createSteamAdapter } from '../../runtime/steam-grid';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext, engine: GridAdapter | undefined;
afterEach(() => {
  engine?.dispose();
  engine = undefined;
  context?.dispose();
});

const { grid } = steamSceneParts('steam-train'),
  /** All of it left to the crew, where the scene opens with the driver's controls taken. */
  node = { ...grid, grid: { ...grid.grid, params: defaultGridDefinition('steam').params } };
async function open() {
  context = await createWebGpuContext();
  const adapter = await createSteamAdapter(context, node),
    outputs = context.device.createBuffer({
      size: 4 * steamFrame.wide * steamFrame.high,
      usage: ['storage', 'copy_src'],
    }).gpu;
  engine = adapter;
  return {
    adapter,
    async run(slices: number) {
      for (let ahead = slices; ahead > 0;) {
        ahead -= adapter.advance((Math.min(32, ahead) + 1e-3) * adapter.slice, outputs, 0);
        await context.device.gpu.queue.onSubmittedWorkDone();
      }
    },
    set: (params: Readonly<Record<string, number>>) =>
      adapter.update({ ...node, grid: { ...node.grid, params: { ...node.grid.params, ...params } } }),
    read: async () =>
      steamReading(await readWords(context, adapter.steam!.machine, [{ word: 0, count: steamNames.length }])),
  };
}

test('it waits until it is told to go, then runs as the locomotive on the processor', async () => {
  const chip = await open(),
    model = createLocomotive(),
    slices = 2000;
  chip.adapter.advance(1, context.device.createBuffer({ size: 9000, usage: ['storage'] }).gpu, 0);
  expect(chip.adapter.time).toBe(0);
  chip.adapter.trigger!('go');
  await chip.run(slices);
  model.train.goes = true;
  model.run(slices * chip.adapter.slice);
  const { speed, angle, bar, fire, steam, water, whistle } = await chip.read();
  expect(speed / model.train.speed).toBeCloseTo(1, 1);
  expect(angle).toBeCloseTo(model.crank.angle, 1);
  expect(bar).toBeCloseTo(model.boiler.state.bar, 1);
  expect(fire / model.boiler.state.fire).toBeCloseTo(1, 2);
  expect(steam / model.sums.steam).toBeCloseTo(1, 1);
  expect(water / model.boiler.state.water).toBeCloseTo(1, 3);
  expect(whistle).toBe(model.hands.whistle);
});

test('one hand takes a single control, and the crew keeps the others', async () => {
  const chip = await open();
  chip.adapter.trigger!('go');
  chip.set({ ownDamper: 1, damper: 0.3, ownCoal: 1 });
  await chip.run(100);
  const crewed = await chip.read();
  expect(crewed.damper).toBeCloseTo(0.3, 5);
  expect(crewed.throttle).toBeGreaterThan(0.5);
  expect(crewed.thrown).toBe(0);
  chip.adapter.trigger!('coal');
  await chip.run(1);
  expect((await chip.read()).thrown).toBe(4);
  chip.set({});
  await chip.run(1);
  expect((await chip.read()).damper).toBe(1);
});

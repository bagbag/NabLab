// The harbour in fog on the real GPU: a pulse straight ahead lights up the boat that lies there and nothing else, and in
// the running app the hand steers one's own boat.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { fleet } from '../../model/harbour';
import { glowMap } from '../../model/harbour-glow';
import { bayPlace, harbourScene } from '../../model/harbour-scene';
import { createGridAdapter, type GridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { applied } from '../fixtures/frame-pump';

let context: WebGpuContext | undefined, grid: GridAdapter | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined, host: HTMLElement | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  grid?.dispose();
  context?.dispose();
  mounted = host = grid = context = undefined;
});

test(
  'a pulse straight ahead makes the fog glow at the boat that lies there',
  { timeout: 60_000 },
  async () => {
    context = await createWebGpuContext();
    grid = await createGridAdapter(context, harbourScene('radar-harbour').grid, 0);
    const [nx, ny] = grid.nodes,
      target = context.device.createBuffer({ size: 20 * nx * ny, usage: ['storage'] }),
      brightest = (x: number, y: number) => {
        const { glow } = grid!.harbour!;
        let most = 0;
        for (let k = 0; k < glow.length / 2; k++) {
          const px = glowMap.x + (k % glowMap.across) / glowMap.fine,
            py = glowMap.y + Math.floor(k / glowMap.across) / glowMap.fine;
          if (Math.hypot(px - x, py - y) < 2.5) {
            most = Math.max(most, glow[2 * k]);
          }
        }
        return most;
      };
    grid.advance(0, target.gpu, 0);
    grid.trigger!('pulse');
    for (let k = 0; k < 120; k++) {
      grid.advance(0.05, target.gpu, 0);
      await context.device.gpu.queue.onSubmittedWorkDone();
    }
    const { boat } = fleet[1];
    // The same bay worked out on the processor gave 0.61.
    expect(brightest(boat.x, boat.y - 0.7)).toBeGreaterThan(0.3);
    expect(brightest(-20, 15)).toBe(0);
    expect(grid.harbour!.reading.pulses).toBe(1);
  },
);

test('the hand steers the boat, and a pulse is counted', { timeout: 60_000 }, async () => {
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('radar-harbour'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const { grid: bay } = harbourScene('radar-harbour'),
    { origin, wave } = bayPlace(bay.frame, bay.grid),
    reading = () => [...controller.presentedScenes.peek().values()][0]?.submitted.harbour,
    [{ boat }] = fleet;
  await expect.poll(reading).toBeDefined();
  controller.holdBall(bay.id, [origin.x + (boat.x + 8) * wave, origin.y - boat.y * wave], true);
  controller.triggerGrid(bay.id, 'pulse');
  await expect.poll(() => reading()!.boat.x, { timeout: 20_000 }).toBeGreaterThan(boat.x + 1);
  await expect.poll(() => reading()!.pulses, { timeout: 20_000 }).toBe(1);
  expect(controller.error.value).toBe('');
});

// The sounds of the Blast wave scene in the running app: each charge is heard once, when its front reaches the house.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
const host = document.createElement('div');
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

test(
  'nothing goes off by itself; a charge is heard when its front reaches the house, and a click sets off another',
  {
    timeout: 60_000,
  },
  async () => {
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe('grid-gas-blast-wave'));
    const { controller } = mounted;
    await controller.ready;
    await applied(controller);
    const clock = () => controller.committed.value?.time ?? 0,
      sounds = () => controller.hearing?.sounds.length,
      click = () => {
        const [surface] = controller.presentedScenes.peek().keys();
        return controller.dropRipple(surface, [0.6, 0.5]);
      };
    await expect.poll(clock, { timeout: 10_000 }).toBeGreaterThan(1);
    expect(sounds()).toBe(0);
    // A click is a start too, and sets off only its own charge.
    expect(click()).toBe(true);
    await expect.poll(sounds).toBe(1);
    await expect.poll(clock, { timeout: 10_000 }).toBeGreaterThan(2);
    expect(sounds()).toBe(1);
    controller.handle({ kind: 'restart-time' });
    await expect.poll(sounds).toBe(0);
    host
      .querySelectorAll('button')
      .forEach((button) => button.textContent === 'Set it off' && button.click());
    let reached: readonly [after: number, by: number] | undefined;
    while (reached === undefined) {
      await new Promise(requestAnimationFrame);
      const push = [...controller.presentedScenes.peek().values()][0]?.submitted.push ?? [],
        k = push.findIndex((point) => point.push > 1.05);
      reached = k > 0 ? [push[k - 1].time, push[k].time] : undefined;
    }
    const [first, ...more] = controller.hearing!.sounds;
    expect(more).toHaveLength(0);
    // A busy GPU gives the gauge few readings.
    expect(first.at).toBeGreaterThan(reached[0] - 0.15);
    expect(first.at).toBeLessThan(reached[1] + 0.15);
    const before = controller.hearing!.now;
    expect(click()).toBe(true);
    await expect.poll(sounds).toBe(2);
    const [same, second] = controller.hearing!.sounds;
    expect(same).toBe(first);
    // From nearer by.
    expect(second.at - before).toBeGreaterThan(0.3);
    expect(second.at - before).toBeLessThan(first.at - 0.4);
  },
);

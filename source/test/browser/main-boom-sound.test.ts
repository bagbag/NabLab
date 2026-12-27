// The sounds of the Sonic boom scene in the running app: each bang on its chart is one of them, at the same moment.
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

test('each bang sounds once, when its shock passes the microphone', { timeout: 60_000 }, async () => {
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('grid-gas-sonic-boom'));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  let bangs: readonly number[] = [];
  while (bangs.length < 2) {
    await new Promise(requestAnimationFrame);
    const shown = [...controller.presentedScenes.peek().values()][0]?.submitted,
      { boom, hearing } = shown ?? {};
    if (boom?.bangs.length && hearing) {
      const started = hearing.now - boom.heard.at(-1)!.time;
      bangs = boom.bangs.map((time) => started + time);
    }
  }
  const sounds = controller.hearing!.sounds.map(({ at }) => at);
  expect(sounds).toHaveLength(2);
  bangs.forEach((time, k) => expect(Math.abs(sounds[k] - time)).toBeLessThan(0.15));
});

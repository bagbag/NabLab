import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

async function waitForAccepted(controller: MainController, predicate: () => boolean) {
  await expect.poll(() => predicate() && !controller.busy.value, { timeout: 20000 }).toBe(true);
}

test('Clear discards unread GPU recording samples and the new stream records from the unchanged scene time', async () => {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe(),
    output = recipe.workspace.modes.living.primary.output;
  recipe.workspace = {
    ...recipe.workspace,
    playback: { playing: false, speed: 1 },
    probes: { point: { output, position: [0.375, 0.625] }, line: null, recording: true },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await waitForAccepted(controller, () => controller.committed.value !== null);

  const geometry = controller.workspace.value.probes;
  controller.clearProbes();
  expect(controller.workspace.value.probes).toBe(geometry);
  expect(controller.pointHistory.value).toEqual([]);
  await waitForAccepted(controller, () => true);

  namedButton('Step').click();
  await waitForAccepted(controller, () => controller.committed.value?.generation.update === 1);
  controller.setProbes({ ...controller.workspace.value.probes, recording: false });
  await waitForAccepted(controller, () => !controller.acceptedView.workspace.probes.recording);
  await expect.poll(() => controller.pointHistory.value.length, { timeout: 20000 }).toBe(1);

  expect(controller.pointHistory.value).toMatchObject([{ generation: { update: 1 }, time: 1 / 60 }]);
});

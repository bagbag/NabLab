// The radar scenes in the running app, by what their screen shows: the stealth shape is far weaker before its nose than
// before an edge and its skin takes most of the rest, and the Van Atta row answers however it is turned.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldSceneId } from '../../model/field-scenes';
import { applied } from '../fixtures/frame-pump';

let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let host: HTMLElement;
afterEach(() => {
  mounted?.dispose();
  host.remove();
});

/** Opens a radar scene; then what the beam in a direction brings back from around `distance`, with a thing turned by degrees. */
async function open(id: FieldSceneId) {
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe(id));
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const grid = `${id}-grid`,
    heard = () => [...controller.presentedScenes.peek().values()][0]?.submitted.radar?.heard,
    set = (parameter: string, value: number) =>
      ({ kind: 'patch-grid-parameter', target: grid, parameter, value }) as const;
  await controller.edit([set('speed', 2)]);
  return async (thing: string, turn: number, aim: number, distance: number) => {
    await controller.edit([
      set('aim', aim),
      {
        kind: 'patch-spatial-transform',
        target: thing,
        patch: { frame: { rotation: (turn * Math.PI) / 180 } },
      },
    ]);
    const before = heard()?.pulse;
    controller.triggerGrid(grid, 'pulse');
    for (;;) {
      await new Promise(requestAnimationFrame);
      const now = heard();
      if (now?.done && now.pulse !== before) {
        const { levels, step } = now.trace;
        return Math.max(
          ...levels.subarray(Math.round((distance - 7) / step), Math.round((distance + 7) / step)),
        );
      }
    }
  };
}

test('slanted edges and a skin keep a body off the screen', { timeout: 60_000 }, async () => {
  const echo = await open('grid-radar-stealth'),
    nose = await echo('arrow', 0, 0, 38),
    edge = await echo('arrow', 63, 0, 38),
    coatedNose = await echo('coated', -33, -33, 34),
    coatedEdge = await echo('coated', 30, -33, 34);
  expect(edge - nose).toBeGreaterThan(20);
  expect(nose - coatedNose).toBeGreaterThan(10);
  expect(edge - coatedEdge).toBeGreaterThan(10);
});

test('a Van Atta row answers however it is turned, a plate does not', { timeout: 60_000 }, async () => {
  const echo = await open('grid-radar-answer'),
    straight = await echo('answer', 0, 0, 42);
  for (const turn of [-45, -20, 30, 45]) {
    expect(straight - (await echo('answer', turn, 0, 42))).toBeLessThan(6);
  }
  const facing = await echo('plate', -28, -28, 36);
  expect(facing - (await echo('plate', -53, -28, 36))).toBeGreaterThan(20);
});

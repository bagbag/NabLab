// The radar scenes in the running app, by what their screen shows: the stealth shape is far weaker before its nose than
// before an edge and its skin takes most of the rest, and the Van Atta row answers however it is turned.
import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import type { FieldSceneId } from '../../model/field-scenes';
import { antennaPitch, vanAtta } from '../../model/radar';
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

/**
 * How many decibels weaker a Van Atta row answers turned by `turn` than facing the radar, `far` waves away, reckoned
 * without a grid by adding up waves from lines. An antenna is a piece of a sheet that resists as much as the air, with
 * metal a quarter wave behind it: of a wave that comes or goes at an angle with cosine c it takes in or gives off
 * 2c / (1 + c - i c cot(c pi / 2)). Its pieces do not feel the wave at the same moment, so they partly cancel, once on
 * the way in and once on the way out. And turned, the row's ends stand less far out in the beam, which adds a little.
 */
function answerLoss(turn: number, far: number): number {
  const { antennas, pitch, before } = vanAtta,
    pieces = 20;
  const level = (angle: number) => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    /** What passes between the radar's row and an antenna, either way. */
    const between = Array.from({ length: antennas }, (_, n) => {
      let [re, im] = [0, 0];
      for (let piece = 0; piece < pieces; piece++) {
        const along = (n - antennas / 2 + (piece + 0.5) / pieces) * pitch;
        for (let e = 0; e < antennas; e++) {
          const x = (e - (antennas - 1) / 2) * antennaPitch - along * cos,
            y = far + along * sin,
            distance = Math.hypot(x, y),
            c = (y * cos + x * sin) / distance,
            back = c / Math.tan(2 * Math.PI * before * c),
            strength = (2 * c) / Math.hypot(1 + c, back) / Math.sqrt(distance),
            phase = 2 * Math.PI * distance + Math.atan2(back, 1 + c);
          re += strength * Math.cos(phase);
          im += strength * Math.sin(phase);
        }
      }
      return [re, im] as const;
    });
    let [re, im] = [0, 0];
    between.forEach(([a, b], n) => {
      const [c, d] = between[antennas - 1 - n];
      re += a * c - b * d;
      im += a * d + b * c;
    });
    return 10 * Math.log10(re * re + im * im);
  };
  return level(0) - level((turn * Math.PI) / 180);
}

test('a Van Atta row answers however it is turned, a plate does not', { timeout: 60_000 }, async () => {
  const echo = await open('grid-radar-answer'),
    straight = await echo('answer', 0, 0, 42),
    losses = [];
  for (const turn of [-45, -20, 20, 30, 45]) {
    losses.push([
      turn,
      straight - (await echo('answer', turn, 0, 42)),
      answerLoss(turn, 40 - vanAtta.before),
    ]);
  }
  // The reckoning is for one endless wave; the pulse has 5, and the bar behind the row ends somewhere.
  for (const [, loss, reckoned] of losses) {
    expect(Math.abs(loss - reckoned)).toBeLessThan(0.5);
  }
  const facing = await echo('plate', -28, -28, 36);
  expect(facing - (await echo('plate', -53, -28, 36))).toBeGreaterThan(20);
});

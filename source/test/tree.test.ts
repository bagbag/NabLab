import { expect, test } from 'vite-plus/test';

import {
  airDensity,
  createStorm,
  groundKinds,
  plantTree,
  plateTilt,
  stepTree,
  treeBuild,
  treeStep,
  windPush,
  type WindField,
} from '../model/tree';
import { treeSceneCatalogue, treeSceneParts } from '../model/tree-scene';

const { params: opens } = treeSceneParts('tree-storm').grid.grid,
  [wind, gusts] = treeSceneCatalogue[0].play.sliders;

/** Air that the tree does not slow, here for the chip's: the same at a height everywhere. */
function openAir(at: (y: number) => number): WindField {
  const across = 2,
    up = 20,
    cell = 2,
    speed = new Float32Array(2 * across * up);
  for (let j = 0; j < up; j++) {
    speed[4 * j] = speed[4 * j + 2] = at(cell * (j + 0.5));
  }
  return { left: 0, cell, across, up, speed };
}

/** What gives way in a storm with the scene's own controls, and after how many seconds. */
function storm(set: Readonly<Record<string, number>>, seconds: number) {
  const { ground, ...asked } = { ...opens, ...set };
  for (const [{ range }, value] of [
    [wind, asked.wind],
    [gusts, asked.gusts],
  ] as const) {
    expect(value).toBeGreaterThanOrEqual(range[0]);
    expect(value).toBeLessThanOrEqual(range[1]);
  }
  const tree = plantTree(groundKinds[ground]),
    blows = createStorm();
  while (tree.time < seconds) {
    blows.step(asked.wind / 3.6, asked.gusts / 100);
    // The crown holds the air up by some 5 % (test/browser/tree-grid.test.ts).
    stepTree(
      tree,
      openAir((y) => 0.95 * blows.at(y)),
    );
    if (Math.abs(plateTilt(tree)) > 8) {
      return 'roots';
    }
    const broke = tree.breaks.find(({ what }) => what === 'trunk' || what === 'branch');
    if (broke) {
      // Whether the trunk follows at once.
      for (let k = 0; k < 60; k++) {
        blows.step(asked.wind / 3.6, asked.gusts / 100);
        stepTree(
          tree,
          openAir((y) => 0.95 * blows.at(y)),
        );
      }
      return tree.breaks.some(({ what }) => what === 'trunk') ? 'trunk' : 'branch';
    }
  }
  return 'holds';
}

test('ground, wind and gusts decide what gives way', () => {
  expect(storm({}, 14)).toBe('roots');
  expect(storm({ wind: 40 }, 12)).toBe('holds');
  expect(storm({ ground: 1, wind: 75 }, 14)).toBe('holds');
  expect(storm({ ground: 1 }, 14)).toBe('branch');
  expect(storm({ ground: 1, wind: 105 }, 14)).toBe('trunk');
  // Soaked and shallow ground hold less than firm.
  expect(storm({ wind: 70 }, 12)).toBe('holds');
  expect(storm({ ground: 2, wind: 70 }, 14)).toBe('roots');
});

test('the tree sways as fast as trees of its size', () => {
  const tree = plantTree('firm'),
    top = tree.y.indexOf(Math.max(...tree.y.subarray(0, tree.wood))),
    rest = tree.x[top];
  // A push at the crown, then it swings free.
  for (let i = 1; i < tree.wood; i++) {
    tree.vx[i] = (0.3 * tree.y[i]) / treeBuild.high;
  }
  const passes: number[] = [];
  let before = tree.x[top] - rest;
  for (let k = 0; k < 12 / treeStep; k++) {
    stepTree(tree);
    const now = tree.x[top] - rest;
    if (before < 0 && now >= 0) {
      passes.push(tree.time);
    }
    before = now;
  }
  const rate = (passes.length - 1) / (passes.at(-1)! - passes[0]);
  // Trees of this size were measured at some 0.26 to 0.36 Hz; this one lies at the upper end.
  expect(rate).toBeGreaterThan(0.26);
  expect(rate).toBeLessThan(0.38);
  expect(tree.breaks).toHaveLength(0);
});

test('leaves fold away from a strong wind', () => {
  const drag = (speed: number) => {
    const tree = plantTree('deep'),
      field = openAir(() => speed);
    let push = 0;
    for (let k = 0; k < 600; k++) {
      stepTree(tree, field, true);
      push += k < 360 ? 0 : windPush.x / 240;
    }
    const { high, low, wide } = treeBuild;
    return push / (0.5 * airDensity * speed ** 2 * (Math.PI / 4) * wide * (high - low));
  };
  const strong = drag(20);
  expect(strong).toBeLessThan(0.9 * drag(8));
  // Vollsinger et al. (2005): 0.15 to 0.22 for broadleaved crowns at 20 m/s, over their area in still air.
  expect(strong).toBeGreaterThan(0.15);
  expect(strong).toBeLessThan(0.26);
});

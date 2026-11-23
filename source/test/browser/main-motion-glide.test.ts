import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultMotionSettings } from '../../field';
import { defaultSliceRate } from '../../model/field-document';
import type {
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  mounted = undefined;
  host?.remove();
  host = undefined;
});

/** The scene's aggregate holding `children` under `memberMotion`, playing at Speed 0.1. */
function recipe(memberMotion: FieldGroupDefinition['memberMotion'], children: ScalarFieldObject[]) {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: true, speed: 0.1 } };
  const aggregate = initial.workspace.experiments.scalarAggregate!;
  const retarget = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind !== 'group'
      ? node
      : node.id === aggregate
        ? ({
            ...node,
            frame: scalarObjectDefaults(node.id).frame,
            motion: { mode: 'still' },
            memberMotion,
            children,
          } as FieldGroupDefinition)
        : { ...node, children: node.children.map(retarget) };
  initial.document = { ...initial.document, root: retarget(initial.document.root) as FieldGroupDefinition };
  return initial;
}
const source = (id: string, x: number, overrides: Partial<ScalarFieldObject> = {}): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  frame: { x, y: 0.5, size: 0.1, rotation: 0 },
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.3 },
  ...overrides,
});

/** Committed (time, x) of `id` for 40 distinct frames once a few slices have passed. */
async function sample(initial: ReturnType<typeof recipe>, id: string) {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  const samples: { time: number; x: number }[] = [];
  const timer = setInterval(() => {
    const commit = controller.committed.value,
      x = commit?.poses[id]?.frame.x;
    if (
      commit &&
      x !== undefined &&
      commit.time >= 3 / defaultSliceRate &&
      samples.at(-1)?.time !== commit.time
    ) {
      samples.push({ time: commit.time, x });
    }
  }, 2);
  await expect.poll(() => samples.length, { timeout: 15000 }).toBeGreaterThanOrEqual(40);
  clearInterval(timer);
  expect(controller.error.value).toBe('');
  return samples;
}

// A slice is 1/240 s of scene time and a frame at Speed 0.1 is about 0.4 of one: unblended, a position would hold
// for two or three frames and then jump a whole slice.
test('at Speed 0.1 a drifting source glides: every committed frame moves it at the drift rate (fx-wfhdx)', async () => {
  const samples = await sample(
    recipe({ mode: 'drift' }, [source('drifter', 0.3, { initialVelocity: { x: 0.2, y: 0 } })]),
    'drifter',
  );
  const rates = samples.slice(1).map((next, i) => (next.x - samples[i].x) / (next.time - samples[i].time));
  expect(
    rates.every((rate) => rate > 0.15 && rate < 0.25),
    rates.map((rate) => rate.toFixed(3)).join(' '),
  ).toBe(true);
});

test('at Speed 0.1 falling wells glide: no committed frame holds still while time advances (fx-wfhdx)', async () => {
  const samples = await sample(
    recipe({ mode: 'gravity', settings: { ...defaultMotionSettings } }, [
      source('heavy', 0.3, {
        gain: 2,
        producer: { kind: 'influence', formula: 'well', code: '', softness: 0.3 },
      }),
      source('light', 0.7, { producer: { kind: 'influence', formula: 'well', code: '', softness: 0.3 } }),
    ]),
    'light',
  );
  const steps = samples.slice(1).map((next, i) => next.x - samples[i].x);
  expect(
    steps.every((step) => step < 0),
    steps.map((step) => step.toExponential(1)).join(' '),
  ).toBe(true);
});

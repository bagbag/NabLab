import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultMotionSettings, gravityConstant } from '../../field';
import { patchLook } from '../../looks';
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

function find(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return node.id === id
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, id)).find(Boolean)
      : undefined;
}
function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}
/** The drawn scalar at a world point, through the point probe. */
async function read(controller: MainController, position: readonly [number, number]) {
  controller.setProbes({ point: { view: 0, position: [...position] }, line: null, recording: false });
  controller.clearProbes();
  await expect.poll(() => controller.pointReading.value).toBeNull();
  await expect.poll(() => controller.canCaptureProbes).toBe(true);
  controller.captureProbes();
  await expect.poll(() => controller.pointReading.value).not.toBeNull();
  return controller.pointReading.value!.value!;
}
const motionNumber = (label: string) =>
  Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label.mc-number-label'))
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector('input');
const motionControl = (label: string) =>
  Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-motion label'))
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector('select');

/** Two resting mass wells as the scene's members, drifting until the Motion tab says otherwise. */
function twoWellRecipe(lightGain = 1, extra: Partial<FieldGroupDefinition> = {}, apart = 0.08) {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const aggregate = initial.workspace.experiments.scalarAggregate!;
  const well = (id: string, x: number, gain: number): ScalarFieldObject => ({
    ...scalarObjectDefaults(id),
    kind: 'field',
    name: id,
    frame: { x, y: 0.5, size: 0.1, rotation: 0 },
    gain,
    offset: 0,
    producer: { kind: 'influence', formula: 'well', code: '', softness: 0.3 },
  });
  const retarget = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind !== 'group'
      ? node
      : node.id === aggregate
        ? ({
            ...node,
            frame: scalarObjectDefaults(node.id).frame,
            motion: { mode: 'still' },
            children: [well('heavy', 0.5 - apart, 2), well('light', 0.5 + apart, lightGain)],
            ...extra,
          } as FieldGroupDefinition)
        : { ...node, children: node.children.map(retarget) };
  initial.document = { ...initial.document, root: retarget(initial.document.root) as FieldGroupDefinition };
  return { initial, aggregate };
}

test('Gravity with Merge from the Motion tab merges the wells in the running app, and Reset scene drops the merge', async () => {
  await page.viewport(1280, 900);
  const { initial, aggregate } = twoWellRecipe();
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  const members = () =>
    (find(controller.acceptedView.document.root, aggregate) as FieldGroupDefinition).memberMotion;
  const pose = (id: string) => controller.committed.value?.poses[id];

  Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Motion')!
    .click();
  await expect
    .poll(() => motionControl('Field member motion')?.getBoundingClientRect().width ?? 0)
    .toBeGreaterThan(0);
  await userEvent.selectOptions(motionControl('Field member motion')!, 'gravity');
  await expect.poll(() => members().mode).toBe('gravity');
  await expect.poll(() => motionControl('Collision')).toBeTruthy();
  expect(motionControl('Collision')!.value).toBe('off');
  await userEvent.selectOptions(motionControl('Collision')!, 'merge');
  await expect.poll(() => members().settings?.collision).toBe('merge');

  namedButton('Play').click();
  // The light well falls into the heavy one, which survives with the summed strength.
  await expect.poll(() => pose('light')?.removed, { timeout: 10000 }).toBe(true);
  expect(pose('heavy')?.removed).toBeFalsy();
  expect(pose('heavy')?.absorbedStrength).toBe(1);
  // Momentum was zero, so the survivor rests near the centre of mass.
  expect(pose('heavy')!.frame.x).toBeCloseTo((2 * 0.42 + 0.58) / 3, 2);
  expect(controller.error.value).toBe('');

  // Merges are running state: the document never saw one, so Undo has none to step through.
  const heavy = find(controller.acceptedView.document.root, 'heavy') as ScalarFieldObject;
  expect(heavy.gain).toBe(2);
  expect(find(controller.acceptedView.document.root, 'light')?.enabled).toBe(true);

  namedButton('Pause').click();
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  const merged = controller.committed.value!;
  // The drawn field is the survivor's well alone: the merged-away well drops out rather than drawing on, frozen.
  const at = [0.47, 0.35] as const,
    survivor = merged.poses.heavy.frame,
    alone = (-gravityConstant * 3) / Math.hypot(at[0] - survivor.x, at[1] - survivor.y);
  expect(await read(controller, at)).toBeCloseTo(alone, 4);
  // A zoom re-plans the paused scene onto the new range; the merged-away well stays out.
  controller.handle({ kind: 'zoom', value: 2 });
  await expect.poll(() => controller.presentedScene(0)?.submitted.camera.zoom).toBe(2);
  expect(await read(controller, at)).toBeCloseTo(alone, 4);
  namedButton('Reset scene').click();
  await expect.poll(() => controller.committed.value).not.toBe(merged);
  // This recipe came from the Droplets preset, so Reset scene loads Droplets afresh.
  await expect.poll(() => controller.committed.value?.poses.light).toBeUndefined();
  const poses = Object.values(controller.committed.value!.poses);
  expect(poses.some((item) => item.removed || item.absorbedStrength !== undefined)).toBe(false);
  expect(controller.error.value).toBe('');
});

const compileCalls = [
  'createShaderModule',
  'createRenderPipeline',
  'createComputePipeline',
  'createRenderPipelineAsync',
  'createComputePipelineAsync',
] as const;
/** Counts shader modules and pipelines created while `run` awaits, as emitter-session does for play. */
async function countCompiles(run: () => Promise<void>) {
  const proto = GPUDevice.prototype as unknown as Record<string, (...args: unknown[]) => unknown>,
    originals = compileCalls.map((name) => proto[name]),
    made: string[] = [];
  compileCalls.forEach((name, i) => {
    proto[name] = function (this: GPUDevice, ...args: unknown[]) {
      made.push(name);
      return originals[i].apply(this, args);
    };
  });
  try {
    await run();
  } finally {
    compileCalls.forEach((name, i) => (proto[name] = originals[i]));
  }
  return made;
}

test('a merge changes only parameter words: it creates no shader module or pipeline', async () => {
  await page.viewport(1280, 900);
  // Far apart, so the pair is still falling when counting starts and the merge happens inside the count.
  const { initial } = twoWellRecipe(
    1,
    { memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, collision: 'merge' } } },
    0.3,
  );
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  const pose = (id: string) => controller.committed.value?.poses[id];
  namedButton('Play').click();
  await expect.poll(() => controller.committed.value?.time ?? 0).toBeGreaterThan(0.1);
  expect(pose('light')?.removed).toBeFalsy();
  const made = await countCompiles(async () => {
    await expect.poll(() => pose('light')?.removed, { timeout: 10000 }).toBe(true);
    const after = controller.committed.value!.time;
    await expect.poll(() => controller.committed.value!.time).toBeGreaterThan(after + 0.3);
  });
  expect(made).toEqual([]);
  expect(controller.error.value).toBe('');
});

test('Coulomb shows its Strength, which edits the members and undoes like the other motion settings', async () => {
  await page.viewport(1280, 900);
  const { initial, aggregate } = twoWellRecipe();
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  const members = () =>
    (find(controller.acceptedView.document.root, aggregate) as FieldGroupDefinition).memberMotion;
  Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Motion')!
    .click();
  await expect
    .poll(() => motionControl('Field member motion')?.getBoundingClientRect().width ?? 0)
    .toBeGreaterThan(0);
  await userEvent.selectOptions(motionControl('Field member motion')!, 'gravity');
  await expect.poll(() => members().mode).toBe('gravity');
  // Gravity has no Strength of its own: the drawn well is its law (fx-pj263).
  expect(motionNumber('coulomb Strength')).toBeUndefined();
  await userEvent.selectOptions(motionControl('Field member motion')!, 'coulomb');
  await expect.poll(() => members().mode).toBe('coulomb');
  await expect.poll(() => motionNumber('coulomb Strength')).toBeTruthy();
  expect(members().settings?.coulombStrength).toBe(1);
  await userEvent.fill(motionNumber('coulomb Strength')!, '2');
  await expect.poll(() => members().settings?.coulombStrength).toBe(2);
  motionNumber('coulomb Strength')!.blur();
  controller.undo();
  await expect.poll(() => members().settings?.coulombStrength).toBe(1);
  expect(members().mode).toBe('coulomb');
  expect(controller.error.value).toBe('');
});

test('a merge to zero takes both wells away, so the Look tab counts no sources for ribbons to start from', async () => {
  await page.viewport(1280, 900);
  const { initial } = twoWellRecipe(-2, {
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, collision: 'merge' } },
  });
  const living = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: {
        ...living,
        views: living.views.map((view) => ({
          ...view,
          look: patchLook(view.look, { layers: { ribbons: { hidden: undefined, start: 'sources' } } }),
        })),
      },
    },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.available.value).toBe(true);
  const pose = (id: string) => controller.committed.value?.poses[id];
  const ribbonStart = () =>
    Array.from(host!.querySelectorAll<HTMLLabelElement>('label')).find((label) =>
      label.textContent?.startsWith('Ribbon start'),
    )?.textContent ?? '';
  Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'))
    .find((tab) => tab.textContent === 'Look')!
    .click();
  await expect.poll(ribbonStart).toContain('Ribbon start');
  expect(ribbonStart()).not.toContain('no sources');

  namedButton('Play').click();
  await expect.poll(() => pose('heavy')?.removed && pose('light')?.removed, { timeout: 10000 }).toBe(true);
  await expect.poll(ribbonStart).toContain('(no sources: random)');
  expect(controller.error.value).toBe('');
});

import { afterEach, beforeEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultMotionSettings } from '../../field';
import { layerOf, on, patchLook } from '../../looks';
import type {
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { subjectContourMode } from '../../model/field-workspace';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { applied } from '../fixtures/frame-pump';

// A live edit that needs new shaders keeps the old picture drawing and advancing until they are compiled.
// The shaders are salted so every compile is cold, as a first edit of a scene is.
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let draws: number[] = [];
let failCompute = false;
// Refuses the next render pipeline (a display) the same way.
let failRender = false;
const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;
const device = GPUDevice.prototype;
const createShaderModule = device.createShaderModule;
const createComputePipelineAsync = device.createComputePipelineAsync;
const createRenderPipelineAsync = device.createRenderPipelineAsync;
let compiled: number[] = [];
let computeCompiles = 0;
// When each compute pipeline build began: an edit's builds start together, not one after another.
let computeStarts: number[] = [];
let advanced: number[] = [];
// Source text of every shader module created: the part of a cached program that lives in the page.
let moduleChars: number[] = [];
// Delays compute pipelines while set, to hold a compile open as long as a test needs.
let holdCompute: Promise<void> | undefined;
const salt = 'gain * (raw.components.x + offset)';

beforeEach(() => {
  draws = [];
  compiled = [];
  computeCompiles = 0;
  computeStarts = [];
  advanced = [];
  moduleChars = [];
  holdCompute = undefined;
  failCompute = false;
  failRender = false;
  GPUCanvasContext.prototype.getCurrentTexture = function (this: GPUCanvasContext) {
    draws.push(performance.now());
    return getCurrentTexture.call(this);
  };
  device.createShaderModule = function (this: GPUDevice, descriptor: GPUShaderModuleDescriptor) {
    moduleChars.push(descriptor.code.length);
    const code = descriptor.code.includes(salt)
      ? descriptor.code.replace(
          salt,
          `(${salt}) * ${(1 + Math.ceil(Math.random() * 65536) / 1048576).toFixed(10)}`,
        )
      : // Any other module (a grid solver's) gets a unique comment, so it compiles cold as well.
        `${descriptor.code}\n// ${Math.random()}`;
    return createShaderModule.call(this, { ...descriptor, code });
  };
  device.createRenderPipelineAsync = function (this: GPUDevice, descriptor: GPURenderPipelineDescriptor) {
    if (failRender) {
      failRender = false;
      return Promise.reject(new Error('Injected render failure'));
    }
    const started = performance.now();
    return createRenderPipelineAsync.call(this, descriptor).then((pipeline) => {
      compiled.push(performance.now() - started);
      return pipeline;
    });
  };
  device.createComputePipelineAsync = function (this: GPUDevice, descriptor: GPUComputePipelineDescriptor) {
    computeCompiles++;
    computeStarts.push(performance.now());
    if (failCompute) {
      failCompute = false;
      return Promise.reject(new Error('Injected compile failure'));
    }
    return holdCompute
      ? holdCompute.then(() => createComputePipelineAsync.call(this, descriptor))
      : createComputePipelineAsync.call(this, descriptor);
  };
});
afterEach(() => {
  GPUCanvasContext.prototype.getCurrentTexture = getCurrentTexture;
  device.createShaderModule = createShaderModule;
  device.createComputePipelineAsync = createComputePipelineAsync;
  device.createRenderPipelineAsync = createRenderPipelineAsync;
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

const wells = ['s0', 's1', 's2'];
async function mount(group: Partial<FieldGroupDefinition> = {}) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: true, speed: 1 } };
  const aggregate = initial.workspace.experiments.scalarAggregate!;
  const well = (id: string, index: number): ScalarFieldObject => ({
    ...scalarObjectDefaults(id),
    kind: 'field',
    name: id,
    frame: { x: 0.3 + 0.2 * index, y: 0.5, size: 0.08, rotation: 0 },
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'well', code: '', softness: 0.3 },
  });
  const retarget = (node: FieldObjectDefinition): FieldObjectDefinition =>
    node.kind !== 'group'
      ? node
      : node.id === aggregate
        ? ({ ...node, children: wells.map(well), ...group } as FieldGroupDefinition)
        : { ...node, children: node.children.map(retarget) };
  initial.document = { ...initial.document, root: retarget(initial.document.root) as FieldGroupDefinition };
  return mountInitial(initial);
}
async function mountInitial(initial: ReturnType<typeof initialMainRecipe>) {
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  expect(controller.error.value).toBe('');
  // Counts the pump's advances, which a pump that waits for a compile does not make.
  const session = (controller as unknown as { session: { advance: (...args: unknown[]) => unknown } })
      .session,
    advance = session.advance.bind(session);
  session.advance = (...args) => {
    advanced.push(performance.now());
    return advance(...args);
  };
  return controller;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function find(node: FieldObjectDefinition, id: string): FieldObjectDefinition | undefined {
  return node.id === id
    ? node
    : node.kind === 'group'
      ? node.children.map((child) => find(child, id)).find(Boolean)
      : undefined;
}
const accepted = (controller: MainController, id: string) =>
  find(controller.acceptedView.document.root, id) as ScalarFieldObject | undefined;
/** The longest wait between two drawn frames from `since` on. */
function longestGap(since: number): number {
  const times = draws.filter((time) => time >= since);
  return Math.max(0, ...times.slice(1).map((time, index) => time - times[index]));
}
const firefox = navigator.userAgent.includes('Firefox');
/**
 * Firefox withholds the page's frame callback until the display pipeline is built (cause open: fx-htus0), so its
 * drawn gap is reported, not bounded. What any
 * browser must show is that the pump kept advancing while the edit was still compiling.
 */
function reportGap(what: string, measured: number | { gap: number; readyMs: number }) {
  const { gap, readyMs } = typeof measured === 'number' ? { gap: measured, readyMs: undefined } : measured;
  console.log(
    `LIVEEDIT ${firefox ? 'firefox' : 'chromium'} ${what} longest drawn gap ${gap.toFixed(0)} ms` +
      (readyMs === undefined ? '' : `, edit to ready ${readyMs.toFixed(0)} ms`),
  );
  if (!firefox) {
    expect(gap).toBeLessThan(50);
  }
}
/** Starts `edit` unawaited with the display running; reports the longest drawn gap and the advances made before it committed. */
async function gapAcross(edit: () => Promise<unknown>) {
  await sleep(200);
  expect(longestGap(performance.now() - 150)).toBeLessThan(50);
  const started = performance.now();
  await edit();
  const committed = performance.now();
  const advancesWhileCompiling = advanced.filter((time) => time >= started && time <= committed).length;
  await sleep(300);
  return {
    gap: longestGap(started - 30),
    draws: draws.filter((time) => time >= started).length,
    advancesWhileCompiling,
    readyMs: committed - started,
    started,
  };
}

test('disabling and adding a source never stalls the drawn frames, and each edit appears after its compile', async () => {
  const controller = await mount();
  const disabled = await gapAcross(() =>
    controller.edit([{ kind: 'set-enabled', targets: ['s0'], enabled: false }]),
  );
  expect(accepted(controller, 's0')!.enabled).toBe(false);
  expect(disabled.draws).toBeGreaterThan(5);
  expect(disabled.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('disable', disabled);
  const added = await gapAcross(() => controller.addSource('blob'));
  expect(controller.acceptedView.document.root.children.length).toBeGreaterThan(0);
  expect(added.draws).toBeGreaterThan(5);
  expect(added.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('add', added);
  expect(controller.error.value).toBe('');
});

test('a second edit during a compile lands after the first, and the picture only shows finished edits', async () => {
  const controller = await mount();
  await sleep(100);
  const first = controller.edit(
    [{ kind: 'set-enabled', targets: ['s0'], enabled: false }],
    false,
    undefined,
    undefined,
    'preserve',
  );
  await sleep(60);
  // The shaders are still compiling: the drawn scene is the old one.
  expect(accepted(controller, 's0')!.enabled).toBe(true);
  const second = controller.edit(
    [{ kind: 'set-enabled', targets: ['s1'], enabled: false }],
    false,
    undefined,
    undefined,
    'preserve',
  );
  await Promise.all([first, second]);
  await applied(controller);
  expect(accepted(controller, 's0')!.enabled).toBe(false);
  expect(accepted(controller, 's1')!.enabled).toBe(false);
  expect(accepted(controller, 's2')!.enabled).toBe(true);
  expect(controller.error.value).toBe('');
});

test('a compile failure rejects the edit, keeps the old scene and leaves the session working', async () => {
  const controller = await mount();
  await sleep(100);
  failCompute = true;
  await expect(controller.edit([{ kind: 'set-enabled', targets: ['s0'], enabled: false }])).rejects.toThrow(
    /Injected compile failure/,
  );
  expect(accepted(controller, 's0')!.enabled).toBe(true);
  expect(controller.error.value).toContain('Injected compile failure');
  expect(controller.available.value).toBe(true);
  await controller.edit([{ kind: 'set-enabled', targets: ['s0'], enabled: false }]);
  expect(accepted(controller, 's0')!.enabled).toBe(false);
});

test('a merge under Mean changes the program without stalling the drawn frames', async () => {
  const controller = await mount({
    // s0 and s1 fall together and merge; the Mean combine cannot hold a removed well as a zero operand.
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, collision: 'merge' } },
    aggregate: { kind: 'scalar', method: 'mean', units: 'dimensionless', gain: 1, offset: 0 },
  });
  const pose = (id: string) => controller.committed.value?.poses[id];
  computeCompiles = 0;
  const started = performance.now();
  await expect
    .poll(() => Object.values(controller.committed.value?.poses ?? {}).some((item) => item.removed), {
      timeout: 15000,
    })
    .toBe(true);
  await sleep(400);
  expect(pose('s0') ?? pose('s1')).toBeDefined();
  expect(computeCompiles).toBeGreaterThan(0);
  reportGap('merge under Mean', longestGap(started + 200));
  expect(controller.error.value).toBe('');
});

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

test('while a merge under Product compiles, the picture is the pre-merge field, not a collapsed one', async () => {
  const controller = await mount({
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, collision: 'merge' } },
    aggregate: { kind: 'scalar', method: 'product', units: 'dimensionless', gain: 1, offset: 0 },
  });
  const at = [0.5, 0.5] as const;
  const before = await read(controller, at);
  expect(Math.abs(before)).toBeGreaterThan(1e-3);
  let release!: () => void;
  holdCompute = new Promise<void>((resolve) => (release = resolve));
  try {
    await expect
      .poll(() => Object.values(controller.committed.value?.poses ?? {}).some((item) => item.removed), {
        timeout: 15000,
      })
      .toBe(true);
    await sleep(100);
    // The merge program cannot compile, so the field is still the one drawn before the merge: a zero operand would
    // make the product 0 here.
    expect(Math.abs(await read(controller, at))).toBeGreaterThan(1e-3);
  } finally {
    release();
  }
  await sleep(500);
  expect(controller.error.value).toBe('');
});

test('a merge program the driver refuses is reported once and does not retry every frame', async () => {
  const controller = await mount({
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, collision: 'merge' } },
    aggregate: { kind: 'scalar', method: 'mean', units: 'dimensionless', gain: 1, offset: 0 },
  });
  failCompute = true;
  await expect.poll(() => controller.error.value, { timeout: 15000 }).toContain('Injected compile failure');
  expect(controller.available.value).toBe(true);
  const compiles = computeCompiles;
  await sleep(500);
  expect(computeCompiles).toBe(compiles);
});

/**
 * How long after the first did the last compute build of an edit begin; all at once means a few ms. Firefox queues
 * the builds behind each other, so only Chromium is held to it.
 */
function startSpread(since: number) {
  const starts = computeStarts.filter((time) => time >= since);
  return starts.length ? Math.max(...starts) - Math.min(...starts) : 0;
}
/** Starts `start` with the display running; reports the longest drawn gap until `done` holds and the picture settles. */
async function gapUntil(start: () => void, done: () => boolean) {
  await sleep(200);
  expect(longestGap(performance.now() - 150)).toBeLessThan(50);
  const started = performance.now();
  start();
  await expect.poll(done, { timeout: 15000 }).toBe(true);
  const committed = performance.now();
  const advancesWhileCompiling = advanced.filter((time) => time >= started && time <= committed).length;
  await sleep(300);
  return { gap: longestGap(started - 30), advancesWhileCompiling, readyMs: committed - started };
}
const caught = (controller: MainController) => controller['historyRevision'].value;
const countNodes = (node: FieldObjectDefinition): number =>
  1 + (node.kind === 'group' ? node.children.reduce((sum, child) => sum + countNodes(child), 0) : 0);
const sourceCount = (controller: MainController) => countNodes(controller.acceptedView.document.root);

// Added sources hold still, so these tests exercise the compile path alone, not motion.
const still = { memberMotion: { mode: 'still' } } as const;

test('Undo after an add compiles nothing new, and a held Undo replays from the caches', async () => {
  const controller = await mount(still);
  await sleep(100);
  for (let i = 0; i < 3; i++) {
    await controller.addSource('blob');
  }
  const before = { compute: computeCompiles, render: compiled.length };
  const undone = await gapUntil(
    () => {
      controller.undo();
      controller.undo();
      controller.undo();
    },
    () => !controller.canUndo,
  );
  expect(computeCompiles).toBe(before.compute);
  expect(compiled.length).toBe(before.render);
  reportGap('undo three adds', undone);
  const redone = await gapUntil(
    () => {
      controller.redo();
      controller.redo();
      controller.redo();
    },
    () => !controller.canRedo,
  );
  expect(computeCompiles).toBe(before.compute);
  expect(compiled.length).toBe(before.render);
  reportGap('redo three adds', redone);
  expect(controller.error.value).toBe('');
  expect(caught(controller)).toBeGreaterThan(0);
});

test('a held Undo past the caches compiles the older programs ahead, one step at a time', async () => {
  const controller = await mount(still);
  await sleep(100);
  const steps = 18,
    cached = 15;
  for (let i = 0; i < steps; i++) {
    await controller.addSource('blob');
  }
  const added = sourceCount(controller);
  const text = moduleChars.reduce((sum, chars) => sum + chars, 0);
  console.log(
    `LIVEEDIT ${firefox ? 'firefox' : 'chromium'} shader text of ${steps + 1} programs: ${(text / 1024).toFixed(0)} KiB over ${moduleChars.length} modules`,
  );
  const compilesBefore = computeCompiles;
  const replayed = await gapUntil(
    () => {
      for (let i = 0; i < cached; i++) {
        controller.undo();
      }
    },
    () => sourceCount(controller) === added - cached,
  );
  // The newest programs replay from the caches without a compile.
  expect(computeCompiles).toBe(compilesBefore);
  reportGap(`undo ${cached} adds from the caches`, replayed);
  // The oldest were dropped: their steps compile before they show, and a refused compile keeps the picture.
  failCompute = true;
  const refusal = await gapUntil(
    () => controller.undo(),
    () => controller.error.value !== '',
  );
  expect(controller.error.value).toContain('Injected compile failure');
  expect(sourceCount(controller)).toBe(added - cached);
  reportGap('refused undo past the caches', refusal);
  // A rejected intent pauses playback; the steps still waiting then run under the playing scene.
  controller.handle({ kind: 'playing', value: true });
  await sleep(300);
  const rest = await gapUntil(
    () => {
      for (let i = cached; i < steps; i++) {
        controller.undo();
      }
    },
    () => sourceCount(controller) === added - steps,
  );
  expect(computeCompiles).toBeGreaterThan(compilesBefore);
  expect(rest.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('undo past the caches', rest);
}, 90000);

test('loading a scene keeps the old picture drawing until the new scene is compiled', async () => {
  const controller = await mount(still);
  await sleep(100);
  const before = controller.acceptedView.document;
  const loaded = await gapUntil(
    () => controller.handle({ kind: 'scene', id: 'charge-dance' }),
    () => controller.acceptedView.document !== before && !controller.replacementPending.value,
  );
  expect(loaded.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('scene load', loaded);
  expect(controller.error.value).toBe('');
});

test.each(['spin-curie', 'quantum-tunnel'])(
  'loading %s, which creates a grid, keeps the old picture drawing and the pump advancing until it commits',
  async (scene) => {
    const controller = await mount(still);
    await sleep(100);
    const before = controller.acceptedView.document;
    const loaded = await gapUntil(
      () => controller.handle({ kind: 'scene', id: scene }),
      () => controller.acceptedView.document !== before && !controller.replacementPending.value,
    );
    expect(loaded.advancesWhileCompiling).toBeGreaterThan(0);
    reportGap(`load ${scene}`, loaded);
    expect(controller.error.value).toBe('');
  },
);

test('a scene load that creates a grid starts the solver pipelines with the field, before it commits', async () => {
  const controller = await mount(still);
  await sleep(100);
  const before = controller.acceptedView.document,
    builds = computeCompiles;
  let release!: () => void;
  holdCompute = new Promise<void>((resolve) => (release = resolve));
  try {
    controller.handle({ kind: 'scene', id: 'spin-curie' });
    await sleep(400);
    // Held builds cannot finish, so every build started now began ahead of the commit: the field's and the solver's
    // step, poke, output, resample and init pipelines. Created at the commit, only the field's would exist.
    expect(computeCompiles - builds).toBeGreaterThan(3);
    expect(controller.acceptedView.document).toBe(before);
  } finally {
    release();
  }
  await expect.poll(() => controller.acceptedView.document !== before, { timeout: 15000 }).toBe(true);
  expect(controller.error.value).toBe('');
});

test('a Look that needs a new display pipeline compiles it while the old Look keeps drawing', async () => {
  const controller = await mount(still);
  await sleep(100);
  const renders = compiled.length;
  const changed = await gapUntil(
    () => controller.handle({ kind: 'art-contour-mode', views: [0], mode: 'marching-squares' }),
    () => subjectContourMode(controller.acceptedView.workspace.modes.living.views[0]) === 'marching-squares',
  );
  expect(compiled.length).toBeGreaterThan(renders);
  expect(changed.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('Marching squares', changed);
  expect(controller.error.value).toBe('');
});

test('ribbons switching on, then an add with ribbons drawing, never stall the drawn frames', async () => {
  const controller = await mount(still);
  await sleep(100);
  const workspace = controller.workspace.value,
    living = workspace.modes.living;
  const [first, ...rest] = living.views;
  const ribbons = await gapUntil(
    () =>
      controller.setWorkspace({
        ...workspace,
        modes: {
          ...workspace.modes,
          living: {
            ...living,
            views: [
              { ...first, look: patchLook(first.look, { layers: { ribbons: { hidden: undefined } } }) },
              ...rest,
            ],
          },
        },
      }),
    () => on(layerOf(controller.acceptedView.workspace.modes.living.views[0].look, 'ribbons')),
  );
  reportGap('ribbons on', ribbons);
  const added = await gapAcross(() => controller.addSource('blob'));
  reportGap('add with ribbons', added);
  expect(added.advancesWhileCompiling).toBeGreaterThan(0);
  expect(controller.error.value).toBe('');
});

test('disabling a source that a grid reads compiles the grid medium pass ahead', async () => {
  const controller = await mountInitial(initialMainRecipe('water-island', 17));
  await sleep(500);
  const disabled = await gapAcross(() =>
    controller.edit([{ kind: 'set-enabled', targets: ['island'], enabled: false }]),
  );
  expect(disabled.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('disable a grid-bound source', disabled);
  // The field and the grid's medium pass compile together, before the edit commits.
  expect(computeStarts.filter((time) => time >= disabled.started).length).toBeGreaterThan(1);
  console.log(`LIVEEDIT compute builds began within ${startSpread(disabled.started).toFixed(1)} ms`);
  if (!firefox) {
    expect(startSpread(disabled.started)).toBeLessThan(15);
  }
  expect(controller.error.value).toBe('');
});

test('the grid medium pass starts compiling with the field, before the edit commits', async () => {
  const controller = await mountInitial(initialMainRecipe('water-island', 17));
  await sleep(500);
  let release!: () => void;
  holdCompute = new Promise<void>((resolve) => (release = resolve));
  const started = performance.now();
  const edit = controller.edit([{ kind: 'set-enabled', targets: ['island'], enabled: false }]);
  await sleep(150);
  // Held builds have begun but not finished: a medium pass left to the commit would not have begun yet.
  const begun = computeStarts.filter((time) => time >= started).length;
  holdCompute = undefined;
  release();
  await edit;
  expect(begun).toBeGreaterThan(1);
});

test('a scene load the driver refuses keeps the old scene, and the next load works', async () => {
  const controller = await mount(still);
  await sleep(100);
  const before = controller.acceptedView.document;
  failCompute = true;
  controller.handle({ kind: 'scene', id: 'charge-dance' });
  await expect.poll(() => controller.error.value, { timeout: 15000 }).toContain('Injected compile failure');
  await sleep(200);
  expect(controller.acceptedView.document).toBe(before);
  expect(controller.replacementPending.value).toBe(false);
  expect(controller.available.value).toBe(true);
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'scene', id: 'charge-dance' });
  await expect.poll(() => controller.acceptedView.document !== before, { timeout: 15000 }).toBe(true);
});

test('a Look whose display the driver refuses keeps the old Look, and the next change works', async () => {
  const controller = await mount(still);
  await sleep(100);
  const marching = () =>
    subjectContourMode(controller.acceptedView.workspace.modes.living.views[0]) === 'marching-squares';
  failRender = true;
  controller.handle({ kind: 'art-contour-mode', views: [0], mode: 'marching-squares' });
  await expect.poll(() => controller.error.value, { timeout: 15000 }).toContain('Injected render failure');
  await sleep(200);
  expect(marching()).toBe(false);
  expect(subjectContourMode(controller.workspace.value.modes.living.views[0])).not.toBe('marching-squares');
  controller.handle({ kind: 'playing', value: true });
  controller.handle({ kind: 'art-contour-mode', views: [0], mode: 'marching-squares' });
  await expect.poll(marching, { timeout: 15000 }).toBe(true);
});

test('a recording point probe reads each new program without stalling the drawn frames', async () => {
  const controller = await mount(still);
  controller.setProbes({ point: { view: 0, position: [0.5, 0.5] }, line: null, recording: true });
  await sleep(500);
  const disabled = await gapAcross(() =>
    controller.edit([{ kind: 'set-enabled', targets: ['s0'], enabled: false }]),
  );
  expect(disabled.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('disable with a recording probe', disabled);
  // The field and the probe's read compile together, before the edit commits.
  expect(computeStarts.filter((time) => time >= disabled.started).length).toBeGreaterThan(1);
  console.log(`LIVEEDIT compute builds began within ${startSpread(disabled.started).toFixed(1)} ms`);
  if (!firefox) {
    expect(startSpread(disabled.started)).toBeLessThan(15);
  }
  expect(controller.error.value).toBe('');
});

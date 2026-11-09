import { afterEach, beforeEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { defaultMotionSettings } from '../../field';
import type {
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { applied } from '../fixtures/frame-pump';

// A live edit that needs new shaders keeps the old picture drawing and advancing until they are compiled.
// The shaders are salted so every compile is cold, as a first edit of a scene is.
let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let draws: number[] = [];
let failCompute = false;
const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture;
const device = GPUDevice.prototype;
const createShaderModule = device.createShaderModule;
const createComputePipelineAsync = device.createComputePipelineAsync;
const createRenderPipelineAsync = device.createRenderPipelineAsync;
let compiled: number[] = [];
let computeCompiles = 0;
let advanced: number[] = [];
// Delays compute pipelines while set, to hold a compile open as long as a test needs.
let holdCompute: Promise<void> | undefined;
const salt = 'gain * (raw.components.x + offset)';

beforeEach(() => {
  draws = [];
  compiled = [];
  computeCompiles = 0;
  advanced = [];
  holdCompute = undefined;
  failCompute = false;
  GPUCanvasContext.prototype.getCurrentTexture = function (this: GPUCanvasContext) {
    draws.push(performance.now());
    return getCurrentTexture.call(this);
  };
  device.createShaderModule = function (this: GPUDevice, descriptor: GPUShaderModuleDescriptor) {
    const code = descriptor.code.includes(salt)
      ? descriptor.code.replace(
          salt,
          `(${salt}) * ${(1 + Math.ceil(Math.random() * 65536) / 1048576).toFixed(10)}`,
        )
      : descriptor.code;
    return createShaderModule.call(this, { ...descriptor, code });
  };
  device.createRenderPipelineAsync = function (this: GPUDevice, descriptor: GPURenderPipelineDescriptor) {
    const started = performance.now();
    return createRenderPipelineAsync.call(this, descriptor).then((pipeline) => {
      compiled.push(performance.now() - started);
      return pipeline;
    });
  };
  device.createComputePipelineAsync = function (this: GPUDevice, descriptor: GPUComputePipelineDescriptor) {
    computeCompiles++;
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
function reportGap(what: string, gap: number) {
  console.log(`LIVEEDIT ${firefox ? 'firefox' : 'chromium'} ${what} longest drawn gap ${gap.toFixed(0)} ms`);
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
  reportGap('disable', disabled.gap);
  const added = await gapAcross(() => controller.addSource('blob'));
  expect(controller.acceptedView.document.root.children.length).toBeGreaterThan(0);
  expect(added.draws).toBeGreaterThan(5);
  expect(added.advancesWhileCompiling).toBeGreaterThan(0);
  reportGap('add', added.gap);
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

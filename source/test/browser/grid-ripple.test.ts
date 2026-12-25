import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { fieldRefKey } from '../../model/field-output';
import { encodeFieldRecipe } from '../../model/field-recipe';
import { withSelectedOutput } from '../../model/field-workspace';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../../model/view-transform';
import {
  fieldSessionOutputFor,
  type FieldSession,
  type FieldSessionOutput,
} from '../../runtime/field-session';
import { applied } from '../fixtures/frame-pump';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function labelSelect(name: string) {
  const label = Array.from(host!.querySelectorAll('label')).find((candidate) =>
    candidate.textContent?.startsWith(name),
  );
  const select = label?.querySelector('select');
  if (!select) {
    throw Error(`Missing select '${name}'`);
  }
  return select;
}

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

async function mount() {
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  await mounted.controller.ready;
  await applied(mounted.controller);
  return mounted.controller;
}

async function chooseScene(controller: MainController, id: string) {
  const picker = labelSelect('Scene');
  picker.value = id;
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });
  await applied(controller);
}

async function sample(controller: MainController, point: { x: number; y: number }, surface = 0) {
  const { session } = controller as unknown as { session: FieldSession };
  let basis:
    | Readonly<{
        commit: NonNullable<MainController['acceptedView']['commit']>;
        output: FieldSessionOutput;
        policyRevision: number;
      }>
    | undefined;
  await expect
    .poll(
      () => {
        const commit = controller.acceptedView.commit,
          subject = controller.acceptedView.workspace.viewState.views.find(
            (view) => view.id === surface,
          )!.subject,
          output = fieldSessionOutputFor(commit?.outputs, subject),
          controls = output && controller.getQuantityControls(surface, output.descriptor.ref);
        if (
          !commit ||
          !output ||
          !controls ||
          controls.identity.generation.session !== commit.generation.session ||
          controls.identity.generation.document !== commit.generation.document ||
          controls.identity.generation.update !== commit.generation.update ||
          controls.identity.latticeId !== output.descriptor.lattice.id ||
          fieldRefKey(controls.identity.output) !== fieldRefKey(output.descriptor.ref)
        ) {
          return undefined;
        }
        basis = { commit, output, policyRevision: controls.identity.policyRevision };
        return basis;
      },
      { timeout: 20_000 },
    )
    .toBeDefined();
  const { commit, output, policyRevision } = basis!,
    result = await session.observe(
      {
        view: surface,
        kind: 'samples',
        output: output.descriptor.ref,
        latticeId: output.descriptor.lattice.id,
        policyRevision,
        geometryRevision: 0,
        points: [[point.x, point.y]],
      },
      commit.generation.document,
    );
  if (result.kind !== 'samples') {
    throw Error('Missing native grid sample');
  }
  return { time: commit.time, value: result.samples[0].components[0] };
}

function pointerAt(
  controller: MainController,
  type: string,
  world: { x: number; y: number },
  pointerType = 'mouse',
  surface = 0,
) {
  const stage = host!.querySelector<HTMLElement>(`[data-view="${surface}"]`)!,
    presented = controller.presentedScene(surface)!,
    canvas = stage.querySelector<HTMLCanvasElement>('canvas')!,
    bounds = stage.getBoundingClientRect(),
    transform = createViewTransform(presented.workspace.camera, {
      cssWidth: bounds.width,
      cssHeight: bounds.height,
      width: canvas.width,
      height: canvas.height,
      insetRight: presented.view.raster.insetRight,
    }),
    css = viewWorldToCss(transform, world);
  stage.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 77,
      pointerType,
      isPrimary: true,
      button: 0,
      clientX: bounds.left + css.x,
      clientY: bounds.top + css.y,
    }),
  );
}

async function selectTouch(controller: MainController) {
  namedButton('Touch').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('touch');
  await applied(controller);
}

test('Wave ripples use the pane pointer and Enter, show while paused, and stay out of history and recipes', async () => {
  await page.viewport(1280, 900);
  const controller = await mount();
  await chooseScene(controller, 'wifi-router');
  const views = controller.acceptedView.workspace.viewState.views,
    waveView = views.find((view) => view.subject.object.endsWith('-grid'))!;
  expect(views).toHaveLength(2);
  controller.setWorkspace({
    ...controller.workspace.value,
    playback: { ...controller.workspace.value.playback, playing: false },
  });
  await applied(controller);
  expect(controller.workspace.value.tool).toBe('pan');

  const presented = controller.presentedScene(waveView.id)!,
    center = viewCssToWorld(presented.view, presented.view.center),
    recipe = encodeFieldRecipe(controller.document.value, controller.workspace.value),
    canUndo = controller.canUndo,
    historyLabel = controller.undoLabel;
  const mousePoint = { x: center.x + 0.035, y: center.y + 0.015 },
    beforeMouse = await sample(controller, mousePoint, waveView.id);
  pointerAt(controller, 'pointerdown', mousePoint, 'mouse', waveView.id);
  pointerAt(controller, 'pointerup', mousePoint, 'mouse', waveView.id);
  await applied(controller);
  expect((await sample(controller, mousePoint, waveView.id)).value).toBe(beforeMouse.value);

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
  await expect.poll(() => controller.workspace.value.tool).toBe('touch');
  await applied(controller);
  expect(controller.dropRipple(waveView.id, [2, 2])).toBe(false);
  pointerAt(controller, 'pointermove', mousePoint, 'mouse', waveView.id);
  const waveStage = host!.querySelector<HTMLElement>(`[data-view="${waveView.id}"]`)!;
  await expect.poll(() => waveStage.querySelector('.explorer-touch-ring')).not.toBeNull();
  controller.placement.value = 'emitter';
  await expect.poll(() => waveStage.querySelector('.explorer-touch-ring')).toBeNull();
  controller.placement.value = null;
  await expect.poll(() => waveStage.querySelector('.explorer-touch-ring')).toBeNull();

  pointerAt(controller, 'pointerdown', mousePoint, 'mouse', waveView.id);
  await applied(controller);
  const afterMouse = await sample(controller, mousePoint, waveView.id);
  expect(afterMouse.value).not.toBe(beforeMouse.value);
  expect(afterMouse.time).toBe(beforeMouse.time);
  expect(controller.canUndo).toBe(canUndo);
  expect(controller.undoLabel).toBe(historyLabel);
  expect(encodeFieldRecipe(controller.document.value, controller.workspace.value)).toBe(recipe);

  const exactView = views.find((view) => view.id !== waveView.id)!;
  expect(controller.rippleReason(waveView.id)).toBeNull();
  expect(controller.rippleReason(exactView.id)).toContain('directly shown');
  const beforeIneligiblePane = await sample(controller, center, waveView.id);
  pointerAt(controller, 'pointerdown', { x: center.x + 0.08, y: center.y }, 'mouse', exactView.id);
  await applied(controller);
  expect((await sample(controller, center, waveView.id)).value).toBe(beforeIneligiblePane.value);
  controller.selectViews([waveView.id]);
  await applied(controller);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
  await applied(controller);
  const grid = host!.querySelector<HTMLElement>('.explorer-view-grid')!,
    hiddenPane = host!.querySelector<HTMLElement>(`[data-view="${exactView.id}"]`)!.parentElement!;
  expect(grid.dataset.layout).toBe('single');
  expect(getComputedStyle(hiddenPane).visibility).toBe('hidden');
  expect(getComputedStyle(hiddenPane).pointerEvents).toBe('none');

  const stage = host!.querySelector<HTMLElement>(`[data-view="${waveView.id}"]`)!;
  expect(stage.tabIndex).toBe(0);
  const focusedPane = controller.presentedScene(waveView.id)!,
    enterCenter = viewCssToWorld(focusedPane.view, focusedPane.view.center),
    beforeEnter = await sample(controller, enterCenter, waveView.id);
  stage.focus();
  expect(document.activeElement).toBe(stage);
  stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await applied(controller);
  const afterEnter = await sample(controller, enterCenter, waveView.id);
  expect(afterEnter.value).not.toBe(beforeEnter.value);
  expect(afterEnter.time).toBe(beforeEnter.time);

  const touchPoint = { x: center.x - 0.03, y: center.y + 0.02 },
    beforeTouch = await sample(controller, touchPoint, waveView.id);
  pointerAt(controller, 'pointerdown', touchPoint, 'touch', waveView.id);
  await applied(controller);
  const afterTouch = await sample(controller, touchPoint, waveView.id);
  expect(afterTouch.value).not.toBe(beforeTouch.value);
  expect(afterTouch.time).toBe(beforeTouch.time);
  const beforeStep = afterTouch;
  namedButton('Step').click();
  await expect
    .poll(() => controller.committed.value?.time ?? beforeTouch.time)
    .toBeGreaterThan(beforeTouch.time);
  expect((await sample(controller, touchPoint, waveView.id)).value).not.toBe(beforeStep.value);
});

test('Touch stirs Oil and water locally while paused without editing the recipe', async () => {
  await page.viewport(1280, 900);
  const controller = await mount();
  await chooseScene(controller, 'grid-oil-and-water');
  controller.setWorkspace({
    ...controller.workspace.value,
    playback: { ...controller.workspace.value.playback, playing: false },
  });
  await applied(controller);
  await selectTouch(controller);
  // The scene's camera may still glide in; a saved recipe holds where it lands.
  const savedRecipe = () => {
    const { document, workspace } = controller.snapshotForRecipe();
    return encodeFieldRecipe(document, workspace);
  };
  const at = { x: 0.5, y: 0.5 },
    away = { x: 0.2, y: 0.5 },
    before = await sample(controller, at),
    unaffected = await sample(controller, away),
    recipe = savedRecipe(),
    undo = controller.undoLabel;
  pointerAt(controller, 'pointerdown', at);
  await applied(controller);
  const after = await sample(controller, at);
  expect(Math.abs(after.value - before.value)).toBeGreaterThan(0.001);
  expect(after.time).toBe(before.time);
  expect((await sample(controller, away)).value).toBe(unaffected.value);
  expect(savedRecipe()).toBe(recipe);
  expect(controller.undoLabel).toBe(undo);
});

test('Water supports its native Surface and a replacement drops a queued stale click', async () => {
  await page.viewport(1280, 900);
  const controller = await mount();
  await chooseScene(controller, 'water-island');
  controller.setWorkspace({
    ...controller.workspace.value,
    playback: { ...controller.workspace.value.playback, playing: false },
  });
  await applied(controller);
  await selectTouch(controller);
  const presented = controller.presentedScene(0)!,
    center = viewCssToWorld(presented.view, presented.view.center),
    before = await sample(controller, center);
  pointerAt(controller, 'pointerdown', { x: center.x, y: center.y });
  await applied(controller);
  const after = await sample(controller, center);
  expect(after.value).not.toBe(before.value);
  expect(after.time).toBe(before.time);

  const waterView = controller.acceptedView.workspace.viewState.views[0],
    depth = withSelectedOutput(controller.workspace.value, [waterView.id], {
      kind: 'scalar',
      object: waterView.subject.object,
      output: 'named',
      name: 'depth',
    });
  const depthRef = depth.viewState.views.find((view) => view.id === 0)!.subject;
  controller.setWorkspace(depth);
  await applied(controller);
  await expect
    .poll(() => {
      const view = controller.acceptedView.workspace.viewState.views.find((candidate) => candidate.id === 0);
      return view && fieldRefKey(view.subject);
    })
    .toBe(fieldRefKey(depthRef));
  await expect
    .poll(() => {
      const presented = controller.presentedScene(0),
        view = presented?.workspace.viewState.views.find((candidate) => candidate.id === 0);
      return view && fieldRefKey(view.subject);
    })
    .toBe(fieldRefKey(depthRef));
  const depthPresented = controller.presentedScene(0)!,
    depthCenter = viewCssToWorld(depthPresented.view, depthPresented.view.center),
    depthBefore = await sample(controller, depthCenter);
  pointerAt(controller, 'pointerdown', depthCenter);
  await applied(controller);
  expect((await sample(controller, depthCenter)).value).not.toBe(depthBefore.value);

  const oldNode = controller.acceptedView.workspace.viewState.views[0].subject.object;
  expect(controller.dropRipple(0, [center.x + 0.04, center.y])).toBe(true);
  const replacement = initialMainRecipe('water-island');
  controller.replace(replacement.document, {
    ...replacement.workspace,
    playback: { ...replacement.workspace.playback, playing: false },
  });
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await applied(controller);
  expect(controller.acceptedView.workspace.viewState.views[0].subject.object).toBe(oldNode);
  expect(controller.canUndo).toBe(false);
  const afterReplacement = await sample(controller, center);
  await applied(controller);
  expect((await sample(controller, center)).value).toBe(afterReplacement.value);
});

test('the rotating tank picker and Touch show a persistent eddy with measured velocity', async () => {
  await page.viewport(1280, 900);
  const controller = await mount();
  await chooseScene(controller, 'water-rotating-tank');
  if (controller.workspace.value.playback.playing) {
    namedButton('Pause').click();
    await applied(controller);
  }
  namedButton('Restart time').click();
  await applied(controller);
  const center = { x: 0.5, y: 0.5 };
  expect((await sample(controller, center)).value).toBeCloseTo(0, 6);
  await selectTouch(controller);
  pointerAt(controller, 'pointerdown', center);
  await applied(controller);
  expect((await sample(controller, center)).value).toBeGreaterThan(0.01);

  const now = () => controller.presentedScene(0)?.commit.time ?? 0;
  namedButton('Play').click();
  await expect.poll(now, { timeout: 8000 }).toBeGreaterThan(0.5);
  const start = { time: now(), wall: performance.now() };
  await expect.poll(now, { timeout: 15_000 }).toBeGreaterThan(3.8);
  const wall = (performance.now() - start.wall) / 1000;
  const rate = (now() - start.time) / wall;
  const fps = controller.fps.value;
  console.info(
    `Rotating tank at 1280×900: scene rate ${rate.toFixed(3)}×; cadence ${fps} fps; drawn frame CPU ${controller.drawMs.value} ms`,
  );
  namedButton('Pause').click();
  await applied(controller);
  expect(controller.error.value).toBe('');
  expect((await sample(controller, center)).value).toBeGreaterThan(0.004);

  const accepted = controller.acceptedView;
  const [surface, flow] = accepted.workspace.viewState.views;
  expect(flow.subject).toEqual({ object: surface.subject.object, output: 'velocity', meaning: 'velocity' });
  expect(flow.look.layers.some((layer) => layer.kind === 'ribbons' && layer.follow === 'even')).toBe(true);
  const { session } = controller as unknown as { session: FieldSession };
  const commit = accepted.commit!;
  const velocity = fieldSessionOutputFor(commit.outputs, flow.subject)!.descriptor;
  const result = await session.observe(
    {
      view: flow.id,
      kind: 'samples',
      output: velocity.ref,
      latticeId: velocity.lattice.id,
      policyRevision: 0,
      geometryRevision: 0,
      points: [
        [0.6, 0.5],
        [0.4, 0.5],
        [0.5, 0.6],
      ],
    },
    commit.generation.document,
  );
  if (result.kind !== 'samples') {
    throw Error('Missing native velocity samples');
  }
  expect(result.samples.every((sample) => sample.nativeValid)).toBe(true);
  const [east, west, north] = result.samples.map((sample) => sample.components);
  expect(east[1]).toBeLessThan(-0.005);
  expect(west[1]).toBeGreaterThan(0.005);
  expect(north[0]).toBeGreaterThan(0.005);

  const browser = navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium';
  await page.screenshot({ path: browserScreenshotPath(`rotating-tank-${browser}.png`) });
  namedButton('Restart time').click();
  await applied(controller);
  const reset = await sample(controller, center);
  expect(reset.time).toBe(0);
  expect(reset.value).toBeCloseTo(0, 6);
});

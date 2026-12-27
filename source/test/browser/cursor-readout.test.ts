import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import {
  activeViews,
  subjectPolicy,
  withSelectedOutput,
  withViewLookChanges,
} from '../../model/field-workspace';
import { viewCssToWorld } from '../../model/view-transform';
import { formatSampleValue } from '../../visuals';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
  vi.restoreAllMocks();
});

async function waitForAccepted(controller: MainController, predicate: () => boolean) {
  await expect.poll(() => predicate() && !controller.busy.value, { timeout: 20000 }).toBe(true);
}

test('the cursor chip shows the value there and its side of the threshold, and turning the readout off hides it', async () => {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe();
  recipe.workspace = { ...recipe.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await waitForAccepted(controller, () => controller.committed.value !== null);

  const stage = host.querySelector<HTMLElement>('.explorer-stage')!;
  const chip = () => host!.querySelector<HTMLElement>('.cursor-readout');
  const bounds = stage.getBoundingClientRect();
  const hover = (fx: number, fy: number) =>
    stage.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 71,
        clientX: bounds.left + bounds.width * fx,
        clientY: bounds.top + bounds.height * fy,
      }),
    );
  const policy = () => {
    return subjectPolicy(controller.displayWorkspace.viewState.views[0]);
  };

  expect(controller.workspace.value.tool).toBe('pan');
  hover(0.5, 0.5);
  await expect.poll(() => chip(), { timeout: 20000 }).not.toBeNull();
  const chipBox = chip()!.getBoundingClientRect();
  expect(chipBox.left - (bounds.left + bounds.width / 2)).toBeCloseTo(14, 0);
  expect(chipBox.top - (bounds.top + bounds.height / 2)).toBeCloseTo(14, 0);
  // Exact when paused: the chip carries what a GPU read at that point returns.
  const view = controller.presentedScene(0)!.view;
  const world = viewCssToWorld(view, { x: view.raster.cssWidth / 2, y: view.raster.cssHeight / 2 });
  const direct = await controller.readValueAt(0, [world.x, world.y]);
  expect(direct).not.toBeNull();
  expect(Number(chip()!.dataset.value)).toBeCloseTo(direct!, 5);
  expect(chip()!.dataset.side).toBe(direct! >= policy()!.threshold ? 'above' : 'below');
  expect(chip()!.textContent).toMatch(/above|below/);

  // Moving the cursor reads the new point.
  hover(0.2, 0.8);
  await expect
    .poll(() => controller.cursorValue.value?.position[0], { timeout: 20000 })
    .toBeCloseTo(
      viewCssToWorld(view, { x: view.raster.cssWidth * 0.2, y: view.raster.cssHeight * 0.8 }).x,
      6,
    );

  // Not under other tools, and nothing it does reaches the workspace.
  const before = JSON.stringify(controller.workspace.value.probes);
  controller.handle({ kind: 'tool', tool: 'edit' } as never);
  await expect.poll(() => chip()).toBeNull();
  controller.handle({ kind: 'tool', tool: 'inspect' } as never);
  hover(0.5, 0.5);
  await expect.poll(() => chip(), { timeout: 20000 }).not.toBeNull();
  expect(JSON.stringify(controller.workspace.value.probes)).toBe(before);

  controller.handle({ kind: 'look-settings', views: [0], changes: { frame: { readout: undefined } } });
  await expect.poll(() => chip()).toBeNull();
  controller.handle({ kind: 'look-settings', views: [0], changes: { frame: { readout: true } } });
  hover(0.55, 0.5);
  await expect.poll(() => chip(), { timeout: 20000 }).not.toBeNull();
  stage.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 71 }));
  await expect.poll(() => chip()).toBeNull();
});

test('the cursor chip decides its side against the swept level under Breathe', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  await waitForAccepted(controller, () => controller.committed.value !== null);
  const id = controller.displayWorkspace.viewState.views[0].id;
  controller.handle({ kind: 'scalar-policy', views: [id], changes: { breathe: { amount: 0.9, period: 2 } } });
  controller.handle({ kind: 'playing', value: true });
  const controls = () => controller.getDisplayControls(id);
  await expect
    .poll(() => Math.abs((controls()?.level ?? 0) - (controls()?.threshold ?? 0)) > 0.05)
    .toBe(true);
  controller.handle({ kind: 'playing', value: false });
  await waitForAccepted(controller, () => true);

  const stage = host.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerId: 72,
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2,
    }),
  );
  // The chip's side matches the captured level, which sits apart from the centre threshold.
  await expect
    .poll(
      () => {
        const chip = host!.querySelector<HTMLElement>('.cursor-readout');
        const captured = controls();
        return (
          !!chip &&
          !!captured &&
          Math.abs(captured.level - captured.threshold) > 0.05 &&
          chip.dataset.side === (Number(chip.dataset.value) >= captured.level ? 'above' : 'below') &&
          chip.textContent!.includes(
            ` ${formatSampleValue(captured.level, controller.outputUnits(captured.identity.output))}`,
          )
        );
      },
      { timeout: 20000 },
    )
    .toBe(true);
});

async function mountSignedAmplitude() {
  await page.viewport(1280, 900);
  const recipe = initialMainRecipe('orbital-superposition'),
    view = recipe.workspace.viewState.views[0]!,
    signedAmplitude: FieldRef = {
      object: view.subject.object,
      output: 'amplitude',
      derive: [{ op: 'signed-amplitude', referencePhase: 0 }],
    };
  // The pointer reads the flat slice.
  const { tilt: _, ...flat } = recipe.workspace.camera;
  recipe.workspace = withViewLookChanges(
    withSelectedOutput({ ...recipe.workspace, camera: flat }, [view.id], signedAmplitude),
    [view.id],
    { frame: { legend: true, readout: true } },
  );
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, recipe);
  const controller = mounted.controller;
  await controller.ready;
  await waitForAccepted(controller, () => controller.committed.value !== null);
  return { controller, signedAmplitude, stage: host.querySelector<HTMLElement>('.explorer-stage')! };
}
const hover = (stage: HTMLElement, pointerId: number) => {
  const bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerId,
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2,
    }),
  );
};
function withOutputNote(controller: MainController, ref: FieldRef, note: string, phaseless: boolean) {
  const commit = controller.committed.value!;
  controller.committed.value = {
    ...commit,
    outputs: commit.outputs.map((output) =>
      fieldRefKey(output.descriptor.ref) === fieldRefKey(ref)
        ? { ...output, note, ...(phaseless ? { phaseless: true as const } : { phaseless: undefined }) }
        : output,
    ),
  };
}

test('a phaseless signed-amplitude output stops the cursor read and hides stale values', async () => {
  const { controller, signedAmplitude, stage } = await mountSignedAmplitude(),
    watch = vi.spyOn(controller, 'watchCursor'),
    stop = vi.spyOn(controller, 'stopWatchingCursor');
  withOutputNote(controller, signedAmplitude, 'No steady emitter to lock onto.', true);
  const readingRef = activeViews(controller.workspace.value)[0]!.subject;
  controller.cursorValue.value = {
    view: 0,
    position: [0.5, 0.5],
    value: 0.75,
    values: new Map([[fieldRefKey(readingRef), 0.75]]),
  };
  hover(stage, 73);
  await expect.poll(() => host!.querySelector('.cursor-readout')).toBeNull();
  expect(stop).toHaveBeenCalledWith(0);
  expect(watch.mock.calls.every(([target]) => target === null)).toBe(true);
});

test('an informational fast-wave note does not disable a valid phase cursor read', async () => {
  const { controller, signedAmplitude, stage } = await mountSignedAmplitude(),
    watch = vi.spyOn(controller, 'watchCursor');
  withOutputNote(controller, signedAmplitude, 'An emitter is temporarily faster than the waves.', false);
  hover(stage, 74);
  await expect.poll(() => host!.querySelector('.cursor-readout'), { timeout: 20000 }).not.toBeNull();
  expect(watch.mock.calls.some(([target]) => target !== null)).toBe(true);
  expect(host!.querySelector('.mc-color-scale')).not.toBeNull();
  controller.handle({ kind: 'tool', tool: 'inspect' });
  controller.setProbes({
    point: { view: 0, position: [0.5, 0.5] },
    line: null,
    recording: false,
  });
  await expect.poll(() => host!.querySelector('.field-probe-panel')).not.toBeNull();
  expect(host!.querySelector('#field-probe-point-reading')?.textContent).not.toContain('No steady emitter');
  expect(host!.querySelector<HTMLInputElement>('#field-probe-record')?.disabled).toBe(false);
});

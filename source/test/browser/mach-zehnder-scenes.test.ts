import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { colorScaleOf, layerOf, resolve } from '../../looks';
import { validateFieldDocument, type FieldDocument } from '../../model/field-document';
import {
  machZehnderPhaseSwitch,
  machZehnderPhaseSwitchIds,
  machZehnderPhaseSwitchSceneId,
  machZehnderPoint,
} from '../../model/mach-zehnder-phase-switch';
import { clearEdges, viewWorldToCss, type ViewTransform } from '../../model/view-transform';
import { FieldSession } from '../../runtime/field-session';
import { openPanel, pickTool } from '../fixtures/explorer-shell';
import { applied } from '../fixtures/frame-pump';
import {
  id,
  phasePlateId,
  period,
  capturePeriods,
  type Point,
  gridOf,
  opticalPoint,
  incidentDirection,
  nativePorts,
  powers,
} from '../fixtures/mach-zehnder-ports';
import { browserScreenshotPath } from './browser-artifact-path';

function phasePlate(document: FieldDocument) {
  const plate = validateFieldDocument(document).get(phasePlateId);
  if (plate?.kind !== 'field' || plate.producer.kind !== 'shape') {
    throw Error('Expected the authored movable phase box');
  }
  return plate;
}

function dragPlate(host: HTMLElement, controller: MainController, to: Point) {
  const stage = host.querySelector<HTMLElement>('[aria-label^="Field canvas"]');
  const view = controller.presentedScene(0)?.view;
  if (!stage || !view) {
    throw Error('Expected the mounted interferometer pane');
  }
  const moved = phasePlate(controller.acceptedView.document);
  const from = viewWorldToCss(view, moved.frame);
  const target = viewWorldToCss(view, { x: to[0], y: to[1] });
  const bounds = stage.getBoundingClientRect();
  const point = (kind: string, css: { x: number; y: number }) =>
    stage.dispatchEvent(
      new PointerEvent(kind, {
        bubbles: true,
        pointerId: 67,
        button: 0,
        clientX: bounds.left + css.x,
        clientY: bounds.top + css.y,
      }),
    );
  point('pointerdown', from);
  point('pointermove', target);
  point('pointerup', target);
}

test(
  'the desktop Mach–Zehnder plate can be dragged live from right-bright to upper-bright',
  { timeout: 120_000 },
  async () => {
    await page.viewport(1440, 900);
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const mounted = mountMainExplorer(host, initialMainRecipe());
    const { controller } = mounted;
    try {
      await controller.ready;
      await expect.poll(() => controller.available.value).toBe(true);
      await page.getByRole('button', { name: 'All scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser' });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Mach–Zehnder');
      const card = () => host.querySelector<HTMLButtonElement>(`[data-scene-card="${id}"]`);
      await expect.poll(() => card() !== null).toBe(true);
      await page.elementLocator(card()!).click();
      const launchWall = performance.now();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect.poll(() => controller.acceptedView.workspace.viewState.provenance).toMatchObject({ id });

      const acceptedTime = () => controller.acceptedView.commit?.time ?? 0;
      await expect
        .poll(acceptedTime, { interval: 70, timeout: 40_000 })
        .toBeGreaterThanOrEqual(capturePeriods[0] * period);
      const { session } = controller as unknown as { session: FieldSession };
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
      const mountedView = controller.presentedScene(0)?.view;
      if (!stage || !mountedView) {
        throw Error('Expected the presented interferometer');
      }
      const source = controller.acceptedView.document;
      const grid = gridOf(source);
      const shown = controller.acceptedView.workspace.viewState.views[0];
      expect(shown.subject).toEqual({ object: grid.id, output: 'amplitude' });
      expect(layerOf(shown.look, 'field')?.quantity).toEqual({ from: 'subject-object', output: 'value' });
      expect(colorScaleOf(shown.look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
      });
      expect(source.callouts?.map(({ text }) => text)).toEqual(['Glass plate', 'Right exit', 'Upper exit']);
      expect(mountedView.camera).toEqual({ ...machZehnderPoint(8.5, 11.5), zoom: 0.3 });
      const clear = clearEdges(mountedView.raster);
      for (const position of [
        [15.5, 16],
        [12.5, 18],
        [8.5, 4],
      ] as const) {
        const [x, y] = opticalPoint(position[0], position[1]);
        const css = viewWorldToCss(mountedView, { x, y });
        expect(css.x).toBeGreaterThan(clear.left);
        expect(css.x).toBeLessThan(clear.right);
        expect(css.y).toBeGreaterThan(clear.top);
        expect(css.y).toBeLessThan(clear.bottom);
      }

      const arrivedWall = performance.now();
      const parkedReading = await nativePorts(session, controller.acceptedView.commit!, grid);
      const slope = incidentDirection(parkedReading.right);
      const turn = (Math.sign(slope) * Math.PI) / 2;
      expect(Math.abs(Math.abs(slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
      const before = powers(parkedReading, turn);
      expect(before.rightShare).toBeGreaterThan(0.7);
      await page.screenshot({ element: stage, path: browserScreenshotPath('mach-zehnder-parked.png') });

      pickTool('e');
      openPanel('Objects');
      await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
      await expect.poll(() => host.querySelector('[data-handle-grip="move"]') !== null).toBe(true);
      expect(controller.acceptedView.workspace.selection).toEqual([phasePlateId]);
      const inserted = opticalPoint(8.5, 8);
      const startedDrag = performance.now();
      let mostRecent = acceptedTime();
      let wentBackward = false;
      const stopWatching = controller.committed.subscribe((commit) => {
        if (commit) {
          wentBackward ||= commit.time < mostRecent - 1e-8;
          mostRecent = commit.time;
        }
      });
      try {
        dragPlate(host, controller, inserted);
        await expect
          .poll(() => phasePlate(controller.acceptedView.document).frame.y)
          .toBeCloseTo(inserted[1], 2);
        await applied(controller);
        const acceptedDragWall = performance.now();
        const acceptedDragTime = acceptedTime();
        expect(acceptedDragTime).toBeGreaterThanOrEqual(parkedReading.time);
        expect(phasePlate(controller.acceptedView.document).frame.x).toBeCloseTo(inserted[0], 2);
        expect(controller.acceptedView.workspace.playback.playing).toBe(true);
        const responses = [];
        for (const delay of [6.4, 8]) {
          await expect
            .poll(acceptedTime, { interval: 70, timeout: 35_000 })
            .toBeGreaterThanOrEqual(acceptedDragTime + delay);
          const result = await nativePorts(session, controller.acceptedView.commit!, grid);
          responses.push({
            requestedDelay: delay,
            stamp: result.time,
            sceneDelay: result.time - acceptedDragTime,
            elapsedWallMs: performance.now() - acceptedDragWall,
            power: powers(result, turn),
            raw: result,
          });
        }
        console.log(
          'MACH_ZEHNDER_LIVE',
          JSON.stringify({
            startupWallMs: arrivedWall - launchWall,
            dragCommitWallMs: acceptedDragWall - startedDrag,
            acceptedDragTime,
            wentBackward,
            parked: { time: parkedReading.time, power: before, raw: parkedReading },
            responses,
          }),
        );
        expect(wentBackward).toBe(false);
        expect(controller.acceptedView.workspace.playback.playing).toBe(true);
        expect(responses.at(-1)?.power.upperShare).toBeGreaterThan(0.7);
        expect(controller.error.value).toBe('');
        await page.screenshot({ element: stage, path: browserScreenshotPath('mach-zehnder-inserted.png') });
      } finally {
        stopWatching();
      }
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
);

async function readExitImage(stage: HTMLElement, view: ViewTransform, path: string) {
  const screenshot = await page.screenshot({
    element: stage,
    path: browserScreenshotPath(path),
    base64: true,
  });
  const image = new Image();
  image.src = `data:image/png;base64,${screenshot.base64}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  const { cssWidth, cssHeight } = view.raster;
  const clear = clearEdges(view.raster);
  const css = (x: number, y: number) => {
    const [wx, wy] = opticalPoint(x, y);
    return viewWorldToCss(view, { x: wx, y: wy });
  };
  const sample = (x0: number, x1: number, y0: number, y1: number) => {
    const topLeft = css(x0, y1);
    const bottomRight = css(x1, y0);
    expect(topLeft.x).toBeGreaterThan(0);
    expect(topLeft.y).toBeGreaterThan(0);
    expect(bottomRight.x).toBeLessThan(clear.right);
    expect(bottomRight.y).toBeLessThan(cssHeight);
    const left = Math.ceil((topLeft.x * image.width) / cssWidth);
    const top = Math.ceil((topLeft.y * image.height) / cssHeight);
    const width = Math.floor((bottomRight.x * image.width) / cssWidth) - left;
    const height = Math.floor((bottomRight.y * image.height) / cssHeight) - top;
    expect(width).toBeGreaterThanOrEqual(12);
    expect(height).toBeGreaterThanOrEqual(12);
    const { data } = context.getImageData(left, top, width, height);
    let luma = 0;
    for (let i = 0; i < data.length; i += 4) {
      luma += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return { meanLuma: luma / (width * height), points: { left, top, width, height } };
  };
  // One whole wavelength of either beam, mirrored at the splitter and clear of the label boxes.
  return {
    right: sample(14, 15, 14.1, 15.3),
    upper: sample(10.6, 11.8, 17.5, 18.5),
  };
}

test(
  'the desktop phase-switch Mach–Zehnder routes both coherent states and undoes one click',
  { timeout: 120_000 },
  async () => {
    await page.viewport(1440, 900);
    const host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    const starting = initialMainRecipe();
    starting.document = {
      ...starting.document,
      root: { ...starting.document.root, id: machZehnderPhaseSwitchIds.grid },
    };
    const mounted = mountMainExplorer(host, starting);
    const { controller } = mounted;
    try {
      await controller.ready;
      await expect.poll(() => controller.available.value).toBe(true);
      await page.getByRole('button', { name: 'All scenes', exact: true }).click();
      const browser = page.getByRole('dialog', { name: 'Scene browser' });
      await browser.getByRole('searchbox', { name: 'Search scenes' }).fill('Mach–Zehnder');
      const card = () =>
        host.querySelector<HTMLButtonElement>(`[data-scene-card="${machZehnderPhaseSwitchSceneId}"]`);
      await expect.poll(() => card() !== null).toBe(true);
      await page.elementLocator(card()!).click();
      await browser.getByRole('button', { name: 'Open', exact: true }).click();
      await expect
        .poll(() => controller.acceptedView.workspace.viewState.provenance)
        .toMatchObject({
          id: machZehnderPhaseSwitchSceneId,
        });
      openPanel('Physics');
      const overview = page.getByRole('region', { name: 'Scene overview', exact: true });
      await expect
        .element(overview.getByText('Flip the lower beam and the light changes exits.'))
        .toBeVisible();
      const switchPhase = page.getByRole('button', { name: 'Flip the lower beam' });
      await expect.element(switchPhase).toHaveAttribute('aria-pressed', 'false');
      // The scene fills the window and cannot move aside: the open drawer would cover the right exit.
      await page.getByRole('button', { name: 'Hide panel', exact: true }).click();
      await expect.poll(() => controller.presentedScene(0)?.view.raster.cover?.right ?? 0).toBeLessThan(200);
      const { session } = controller as unknown as { session: FieldSession };
      const stage = host.querySelector<HTMLElement>('.explorer-stage[data-view="0"]');
      if (!stage) {
        throw Error('Expected the mounted stage');
      }
      const time = () => controller.acceptedView.commit?.time ?? 0;
      await expect
        .poll(time, { interval: 70, timeout: 35_000 })
        .toBeGreaterThanOrEqual(capturePeriods[1] * period);
      const view = controller.presentedScene(0)?.view;
      if (!view) {
        throw Error('Expected the accepted phase switch view');
      }
      expect(view.raster).toMatchObject({ cssWidth: 1440, cssHeight: 900 });
      expect(view.camera).toEqual({ ...machZehnderPoint(8.5, 11.5), zoom: 0.3 });
      const { look, subject } = controller.acceptedView.workspace.viewState.views[0];
      expect(subject.object).not.toBe(machZehnderPhaseSwitchIds.grid);
      expect(resolve(subject, layerOf(look, 'field')?.quantity)?.ref).toEqual({
        object: subject.object,
        output: 'value',
      });
      expect(colorScaleOf(look)).toMatchObject({
        palette: 'magma',
        colorRange: 'fixed',
      });
      expect(controller.canUndo).toBe(false);
      const opening = controller.acceptedView.document;
      const grid = gridOf(opening);
      const before = await nativePorts(session, controller.acceptedView.commit!, grid);
      const slope = incidentDirection(before.upper);
      const turn = (Math.sign(slope) * Math.PI) / 2;
      const beforePower = powers(before, turn);
      const beforeImage = await readExitImage(stage, view, 'mzi-phase-zero.png');

      let clock = time();
      let wentBackward = false;
      const stopWatching = controller.committed.subscribe((commit) => {
        if (commit) {
          wentBackward ||= commit.time < clock - 1e-8;
          clock = commit.time;
        }
      });
      try {
        await switchPhase.click();
        await expect.element(switchPhase).toHaveAttribute('aria-pressed', 'true');
        const switchedAt = time();
        const edited = controller.acceptedView.document;
        expect(machZehnderPhaseSwitch(edited)?.opposed).toBe(true);
        expect(phasePlate(edited)).toEqual(phasePlate(opening));
        expect(controller.canUndo).toBe(true);
        // The source version cross-fades, then the changed wave travels through the same optical arms.
        await expect.poll(time, { interval: 70, timeout: 40_000 }).toBeGreaterThanOrEqual(switchedAt + 11);
        const after = await nativePorts(session, controller.acceptedView.commit!, grid);
        const afterPower = powers(after, turn);
        expect(controller.presentedScene(0)?.view).toEqual(view);
        const afterImage = await readExitImage(stage, view, 'mzi-phase-pi.png');
        console.log(
          'MACH_ZEHNDER_PHASE_SWITCH_MOUNTED',
          JSON.stringify({
            slope,
            switchedAt,
            beforeTime: before.time,
            afterTime: after.time,
            beforePower,
            afterPower,
            beforeImage,
            afterImage,
          }),
        );

        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect.element(switchPhase).toHaveAttribute('aria-pressed', 'false');
        expect(controller.acceptedView.document).toEqual(opening);
        expect(controller.canUndo).toBe(false);
        expect(controller.canRedo).toBe(true);
        expect(wentBackward).toBe(false);
        expect(controller.acceptedView.workspace.playback.playing).toBe(true);
        expect(controller.acceptedView.workspace.viewState.views[0].look).toEqual(look);
        expect(controller.error.value).toBe('');

        expect(Math.abs(Math.abs(slope) - Math.PI / 2)).toBeLessThan(Math.PI / 4);
        expect(beforePower.upperShare).toBeGreaterThanOrEqual(0.9);
        expect(afterPower.rightShare).toBeGreaterThanOrEqual(0.9);
        expect(
          Math.min(beforePower.total, afterPower.total) / Math.max(beforePower.total, afterPower.total),
        ).toBeGreaterThanOrEqual(0.8);
        expect(beforeImage.upper.meanLuma).toBeGreaterThanOrEqual(16);
        expect(afterImage.right.meanLuma).toBeGreaterThanOrEqual(16);
        // The picture shows the height of the wave, so a tenth of the power still leaves a third of the height.
        expect(beforeImage.upper.meanLuma - beforeImage.right.meanLuma).toBeGreaterThanOrEqual(8);
        expect(afterImage.right.meanLuma - afterImage.upper.meanLuma).toBeGreaterThanOrEqual(8);
        await controller.edit([
          { kind: 'set-enabled', targets: [machZehnderPhaseSwitchIds.south], enabled: false },
        ]);
        await expect.element(switchPhase).not.toBeInTheDocument();
      } finally {
        stopWatching();
      }
    } finally {
      mounted.dispose();
      host.remove();
    }
  },
);

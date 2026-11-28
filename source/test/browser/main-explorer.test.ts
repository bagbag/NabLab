import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe, type MainController } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { planOrbitPaths } from '../../app/orbit-path-plan';
import { planSourceMarkers } from '../../app/source-marker-plan';
import { sourceFormulas } from '../../field';
import { layerOf, type Look } from '../../looks';
import type { FieldDocument, FieldObjectDefinition } from '../../model/field-document';
import type { ScalarFieldObject } from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import { decodeFieldRecipe, encodeFieldRecipe } from '../../model/field-recipe';
import {
  activeView,
  activeViews,
  drawnScalarReadings,
  lineProbeQuantity,
  policyOf,
  subjectPolicy,
  viewThresholdQuantity,
} from '../../model/field-workspace';
import { gridSolverRows } from '../../model/grid-field';
import { kindOf } from '../../model/quantity';
import { createFieldRecipeLink } from '../../model/recipe-link';
import { createViewTransform, viewWorldToCss } from '../../model/view-transform';
import { commitNumber } from '../fixtures/commit-number';
import { applied } from '../fixtures/frame-pump';
import { showPicker } from '../fixtures/show-picker';
import { viewRaster } from '../fixtures/view-raster';
import { browserScreenshotPath } from './browser-artifact-path';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;
let restoreHref: string | undefined;
let restoreClipboard: PropertyDescriptor | undefined;
afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
  if (restoreHref !== undefined) {
    window.history.replaceState(null, '', restoreHref);
    restoreHref = undefined;
  }
  if (restoreClipboard) {
    Object.defineProperty(navigator, 'clipboard', restoreClipboard);
    restoreClipboard = undefined;
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
});

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === name);
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}
function labelInput(name: string) {
  const label = Array.from(host!.querySelectorAll('label')).find((label) =>
    label.textContent?.startsWith(name),
  );
  const input = label?.querySelector('input');
  if (!input) {
    throw Error(`Missing input '${name}'`);
  }
  return input;
}
function labelSelect(name: string) {
  const label = Array.from(host!.querySelectorAll('label')).find((label) =>
    label.textContent?.startsWith(name),
  );
  const select = label?.querySelector('select');
  if (!select) {
    throw Error(`Missing select '${name}'`);
  }
  return select;
}
const show = () => showPicker(host!);
/** Turns a Look layer row on (as a user would) so its controls render. */
async function turnRowOn(row: string) {
  const box = () =>
    Array.from(host!.querySelectorAll(`[aria-label="${row} layer"] label`))
      .find((label) => label.textContent?.trim() === row)!
      .querySelector('input')!;
  if (!box().checked) {
    box().click();
    await expect.poll(() => box().checked).toBe(true);
  }
}
/** Open recipe resolves the controller snapshot before it calls `replace`; resolves once that call has queued. */
function openRecipeAndAwaitReplace(controller: ReturnType<typeof mountMainExplorer>['controller']) {
  const replace = controller.replace.bind(controller);
  const queued = new Promise<void>((resolve) => {
    controller.replace = (...args) => {
      controller.replace = replace;
      replace(...args);
      resolve();
    };
  });
  namedButton('Open recipe').click();
  return queued;
}

function nodes(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(nodes) : [])];
}
function remapIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') {
    return (ids.get(value) ?? value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapIds(item, ids)) as T;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remapIds(item, ids)])) as T;
  }
  return value;
}

async function withFailureContext(label: string, context: () => unknown, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    throw new Error(`${label}: ${JSON.stringify(context())}`, { cause: error });
  }
}

function firstViewPolicy(controller: ReturnType<typeof mountMainExplorer>['controller']) {
  const workspace = controller.workspace.value,
    policy = subjectPolicy(workspace.modes[workspace.experiments.active].views[0]);
  if (!policy) {
    throw Error('The first view must be scalar');
  }
  return policy;
}

function runtimeSnapshot(controller: ReturnType<typeof mountMainExplorer>['controller']) {
  const accepted = controller.acceptedView;
  return {
    desired: {
      active: controller.workspace.value.experiments.active,
      provenance: controller.workspace.value.modes.living.provenance,
      painted: controller.workspace.value.experiments.painted,
      living: controller.workspace.value.experiments.living,
    },
    accepted: {
      active: accepted.workspace.experiments.active,
      provenance: accepted.workspace.modes.living.provenance,
      painted: accepted.workspace.experiments.painted,
      living: accepted.workspace.experiments.living,
      rootChildren: accepted.document.root.children.map(({ id }) => id),
      generation: accepted.commit?.generation,
    },
    pending: controller.replacementPending.value,
    busy: controller.busy.value,
    probes: controller.workspace.value.probes,
    raster: viewRaster(controller),
    valueLabelCount: controller.valueLabels.value.get(0)?.length ?? 0,
    status: controller.status.value,
    error: controller.error.value,
  };
}

test('main TSX controls and canvas use the real mixed session for Step, live edits, zoom and inspection', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  expect(namedButton('Undo').disabled).toBe(true);
  expect(namedButton('Redo').disabled).toBe(true);
  expect(host.querySelector('[role="tabpanel"] [aria-label="Recipe actions"]')).not.toBeNull();
  expect(host.querySelector('[role="tabpanel"] [aria-label="Open recipe"]')).not.toBeNull();
  expect(host.querySelector('.mc-strip [aria-label="Edit history"]')).not.toBeNull();
  await expect.poll(() => host!.querySelector<HTMLCanvasElement>('canvas')?.width).toBeGreaterThan(320);
  await expect
    .poll(() => host!.querySelector<HTMLCanvasElement>('canvas[aria-hidden="true"]')?.width)
    .toBeGreaterThan(0);
  expect(controller.error.value).toBe('');
  const canvas = host.querySelector('canvas')!;

  namedButton('Step').click();
  await expect.poll(() => controller.committed.value?.time).toBe(1 / 60);
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  const paintedBranchId = controller.workspace.value.experiments.painted;
  const paintedName = nodes(controller.document.value.root).find((node) => node.id === paintedBranchId)!.name;
  const livingSourceNames = () =>
    Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]'))
      .map((row) => row.getAttribute('aria-label'))
      .filter((name): name is string => !!name);
  const outputNames = () => show().options.map((option) => option.textContent?.trim() ?? '');
  expect(livingSourceNames()).not.toContain(paintedName);
  expect(outputNames().some((name) => name.startsWith(paintedName))).toBe(false);
  const leaf = nodes(controller.document.value.root).find(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  )!;
  const sourceLabel = Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
    (row) => row.getAttribute('aria-label') === leaf.name,
  );
  if (!sourceLabel) {
    throw Error('Missing scalar source selector');
  }
  sourceLabel.click();
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id]);
  await expect.poll(() => host!.querySelector<HTMLInputElement>('#explorer-strength')).not.toBeNull();
  commitNumber(host.querySelector<HTMLInputElement>('#explorer-strength')!, '.73');
  await expect
    .poll(() => {
      const node = nodes(controller.document.value.root).find((node) => node.id === leaf.id)!;
      return node.kind === 'field' ? node.gain : null;
    })
    .toBeCloseTo(0.73, 12);
  await applied(controller);

  const sourceName = labelInput('Name');
  sourceName.value = 'Renamed living source';
  sourceName.dispatchEvent(new Event('input', { bubbles: true }));
  sourceName.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await expect
    .poll(() => nodes(controller.document.value.root).find((node) => node.id === leaf.id)?.name)
    .toBe('Renamed living source');

  const setObjectsMode = (mode: 'off' | 'markers') => {
    const control = labelSelect('Objects');
    control.value = mode;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  };
  setObjectsMode('markers');
  await expect
    .poll(() => controller.workspace.value.modes.living.views[0].look.frame?.objects !== undefined)
    .toBe(true);
  await expect
    .poll(() => host!.querySelectorAll('.explorer-stage canvas[aria-hidden="true"]').length)
    .toBe(2);
  const markerCanvas = Array.from(
    host.querySelectorAll<HTMLCanvasElement>('.explorer-stage canvas[aria-hidden="true"]'),
  ).find((candidate) => candidate !== host!.querySelector('canvas[aria-hidden="true"]'))!;
  const markerBounds = markerCanvas.getBoundingClientRect();
  const markerStageBounds = host.querySelector('.explorer-stage')!.getBoundingClientRect();
  expect(markerBounds.left).toBeCloseTo(markerStageBounds.left, 2);
  expect(markerBounds.top).toBeCloseTo(markerStageBounds.top, 2);
  expect(markerBounds.width).toBeCloseTo(markerStageBounds.width, 2);
  expect(markerBounds.height).toBeCloseTo(markerStageBounds.height, 2);

  // A press that travels under the drag threshold is a click; `travel` past it drags what the press selected.
  const pressMarker = async (id: string, modifier?: 'shift' | 'ctrl' | 'meta', travel = 2) => {
    const accepted = controller.acceptedView;
    const currentRaster = viewRaster(controller);
    const transform = createViewTransform(accepted.workspace.camera, {
      ...currentRaster,
    });
    const positions = planSourceMarkers(
      accepted.document,
      {
        poses: accepted.commit!.poses,
        update: accepted.commit!.generation.update,
        time: accepted.commit!.time,
      },
      accepted.workspace.experiments.living,
      accepted.workspace.selection,
      transform,
    );
    const point = positions.find((candidate) => candidate.id === id)!;
    host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 77,
        button: 0,
        clientX: markerStageBounds.left + point.x,
        clientY: markerStageBounds.top + point.y,
        shiftKey: modifier === 'shift',
        ctrlKey: modifier === 'ctrl',
        metaKey: modifier === 'meta',
      }),
    );
    host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 77,
        clientX: markerStageBounds.left + point.x + travel,
        clientY: markerStageBounds.top + point.y + travel,
      }),
    );
    host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 77,
        clientX: markerStageBounds.left + point.x + travel,
        clientY: markerStageBounds.top + point.y + travel,
      }),
    );
    await applied(controller);
  };
  const selectMarker = (id: string, modifier?: 'shift' | 'ctrl' | 'meta') => pressMarker(id, modifier);
  const unselectedMarker = planSourceMarkers(
    controller.acceptedView.document,
    {
      poses: controller.acceptedView.commit!.poses,
      update: controller.acceptedView.commit!.generation.update,
      time: controller.acceptedView.commit!.time,
    },
    controller.acceptedView.workspace.experiments.living,
    controller.acceptedView.workspace.selection,
    createViewTransform(controller.acceptedView.workspace.camera, {
      ...viewRaster(controller),
    }),
  ).find((marker) => marker.id !== leaf.id)!;
  const posesBeforeMarkerClicks = JSON.stringify(controller.acceptedView.commit!.poses);
  await selectMarker(unselectedMarker.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([unselectedMarker.id]);
  await selectMarker(leaf.id, 'shift');
  await expect.poll(() => controller.workspace.value.selection).toEqual([unselectedMarker.id, leaf.id]);
  await selectMarker(unselectedMarker.id, 'ctrl');
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id]);
  await selectMarker(unselectedMarker.id, 'meta');
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id, unselectedMarker.id]);
  // The leaf is covered, so a click climbs to the scene's scalar aggregate group (a group under Living, as ruled).
  const aggregateId = controller.workspace.value.experiments.scalarAggregate!;
  await selectMarker(leaf.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([aggregateId]);
  expect(JSON.stringify(controller.acceptedView.commit!.poses)).toBe(posesBeforeMarkerClicks);

  // Past the outermost group under Living, the click loops back to the piece.
  await selectMarker(leaf.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id]);

  // Press and drag on an unselected (uncovered) marker selects it and moves it in one gesture.
  const documentBeforeDrag = JSON.stringify(controller.document.value);
  await pressMarker(unselectedMarker.id, undefined, 40);
  await expect.poll(() => controller.workspace.value.selection).toEqual([unselectedMarker.id]);
  await expect.poll(() => JSON.stringify(controller.document.value)).not.toBe(documentBeforeDrag);
  await selectMarker(leaf.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id]);

  // A click on a moving body selects it and leaves it moving.
  const poseOf = (id: string) => JSON.stringify(controller.acceptedView.commit!.poses[id]);
  namedButton('Play').click();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(true);
  const wanderer = unselectedMarker.id;
  let lastPose = poseOf(wanderer);
  await expect.poll(() => poseOf(wanderer)).not.toBe(lastPose);
  await selectMarker(wanderer);
  await expect.poll(() => controller.workspace.value.selection).toEqual([wanderer]);
  lastPose = poseOf(wanderer);
  await expect.poll(() => poseOf(wanderer)).not.toBe(lastPose);
  namedButton('Pause').click();
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
  await selectMarker(leaf.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id]);

  setObjectsMode('off');
  await expect
    .poll(() => controller.workspace.value.modes.living.views[0].look.frame?.objects !== undefined)
    .toBe(false);
  // Edit keeps faint handles for the grabbable objects even when Frame Objects is Off.
  await expect
    .poll(() => host!.querySelectorAll('.explorer-stage canvas[aria-hidden="true"]').length)
    .toBe(2);
  namedButton('Pan').click();
  await expect
    .poll(() => host!.querySelectorAll('.explorer-stage canvas[aria-hidden="true"]').length)
    .toBe(1);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  // The leaf is still selected and a click on it would climb, so pick another piece first.
  await selectMarker(wanderer);
  await selectMarker(leaf.id);
  await expect.poll(() => controller.workspace.value.selection).toEqual([leaf.id]);
  await expect
    .poll(() =>
      Array.from(host!.querySelectorAll('label')).some((l) => l.textContent?.startsWith('Shape function')),
    )
    .toBe(true);

  const shapeLabel = Array.from(host.querySelectorAll('label')).find((label) =>
    label.textContent?.startsWith('Shape function'),
  );
  const shape = shapeLabel?.querySelector('select');
  if (!shape) {
    throw Error('Missing scalar shape selector');
  }
  shape.value = 'custom';
  shape.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  await expect
    .poll(() => {
      const node = nodes(controller.document.value.root).find((node) => node.id === leaf.id);
      return node?.kind === 'field' && node.producer.kind === 'influence' ? node.producer.formula : null;
    })
    .toBe('custom');
  const customCode = '(x, y, t, softness) => 0.25 + 0.1 * Math.sin(x + t)';
  const codeEditor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]');
  expect(codeEditor).not.toBeNull();
  expect(codeEditor!.value).toBe(
    leaf.kind === 'field' && leaf.producer.kind === 'influence' ? leaf.producer.code : '',
  );
  codeEditor!.value = customCode;
  codeEditor!.dispatchEvent(new Event('input', { bubbles: true }));
  await expect
    .poll(() => {
      const node = nodes(controller.document.value.root).find((node) => node.id === leaf.id);
      return node?.kind === 'field' && node.producer.kind === 'influence' ? node.producer.code : null;
    })
    .toBe(customCode);
  await expect.poll(() => controller.activatedCustomCode.value.get(leaf.id)).toBe(customCode);
  await applied(controller);

  const invalidCode = '(x, y, t, softness) => {';
  codeEditor!.value = invalidCode;
  codeEditor!.dispatchEvent(new Event('input', { bubbles: true }));
  await expect.poll(() => controller.error.value).not.toBe('');
  await applied(controller);
  const acceptedAfterError = nodes(controller.document.value.root).find((node) => node.id === leaf.id)!;
  expect(
    acceptedAfterError.kind === 'field' && acceptedAfterError.producer.kind === 'influence'
      ? acceptedAfterError.producer.code
      : null,
  ).toBe(customCode);
  expect(codeEditor!.value).toBe(invalidCode);

  const recoveredCode = '(x, y, t, softness) => 0.4';
  codeEditor!.value = recoveredCode;
  codeEditor!.dispatchEvent(new Event('input', { bubbles: true }));
  await expect
    .poll(() => {
      const node = nodes(controller.document.value.root).find((node) => node.id === leaf.id);
      return node?.kind === 'field' && node.producer.kind === 'influence' ? node.producer.code : null;
    })
    .toBe(recoveredCode);
  await expect.poll(() => controller.activatedCustomCode.value.get(leaf.id)).toBe(recoveredCode);
  await applied(controller);
  expect(controller.error.value).toBe('');

  commitNumber(labelInput('Zoom'), '200');
  await expect.poll(() => controller.workspace.value.camera.zoom).toBe(2);
  await applied(controller);
  expect(host.querySelector('canvas')).toBe(canvas);
  namedButton('Inspect').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  await applied(controller);
  const diagramToggle = labelInput('Cell diagram');
  if (!diagramToggle.checked) {
    diagramToggle.click();
  }
  await expect.poll(() => controller.workspace.value.diagram).toBe(true);
  const diagram = host.querySelector<HTMLElement>('.cell-diagram')!;
  const diagramSvg = diagram.querySelector<SVGSVGElement>('svg')!;
  expect(diagramSvg.getAttribute('aria-label')).toBe('No cell selected');
  const emptyDiagramBounds = diagramSvg.getBoundingClientRect();
  const stage = host.querySelector<HTMLElement>('.explorer-stage')!,
    bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 1,
      clientX: bounds.left + bounds.width * 0.5,
      clientY: bounds.top + bounds.height * 0.5,
    }),
  );
  await expect.poll(() => controller.cell.value?.observation.available).toBe(true);
  const cellText = host.querySelector('[aria-label="Cell inspector"]')?.textContent ?? '';
  expect(cellText).toContain('case');
  expect(cellText).toContain(`threshold ${controller.cell.value!.threshold.toFixed(2)}`);
  await expect.poll(() => diagramSvg.getAttribute('aria-label')).toContain('Cell (');
  const selectedDiagramBounds = diagramSvg.getBoundingClientRect();
  expect(selectedDiagramBounds.width).toBe(emptyDiagramBounds.width);
  expect(selectedDiagramBounds.height).toBe(emptyDiagramBounds.height);
  expect(controller.error.value).toBe('');

  const field = labelSelect('Field');
  field.value = 'painted';
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => controller.workspace.value.experiments.active).toBe('painted');
  await applied(controller);
  expect(livingSourceNames()).not.toContain(leaf.name);
  expect(outputNames().some((name) => name.startsWith(leaf.name))).toBe(false);
  expect(Array.from(labelSelect('Starting pattern').options).map((option) => option.textContent)).toEqual([
    'Islands',
    'Saddle',
    'Gradient',
    'Empty',
  ]);
  // Sample values render under the Analysis row, which a user turns on first.
  await turnRowOn('Analysis');
  const sampleValues = labelInput('Sample values');
  if (!sampleValues.checked) {
    sampleValues.click();
  }
  await expect.poll(() => controller.valueLabels.value.get(0)?.length ?? 0).toBeGreaterThan(0);
  const overlayCanvas = host.querySelector<HTMLCanvasElement>('.explorer-stage canvas[aria-hidden="true"]')!;
  const fieldCanvas = host.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')!;
  const overlayBounds = overlayCanvas.getBoundingClientRect();
  const fieldBounds = fieldCanvas.getBoundingClientRect();
  expect(overlayBounds.left).toBeCloseTo(fieldBounds.left, 2);
  expect(overlayBounds.top).toBeCloseTo(fieldBounds.top, 2);
  expect(overlayBounds.width).toBeCloseTo(fieldBounds.width, 2);
  expect(overlayBounds.height).toBeCloseTo(fieldBounds.height, 2);
  const raster = viewRaster(controller);
  expect(overlayCanvas.width).toBe(Math.round(raster.cssWidth * raster.dpr));
  expect(overlayCanvas.height).toBe(Math.round(raster.cssHeight * raster.dpr));
  sampleValues.click();
  await expect.poll(() => controller.valueLabels.value.get(0) ?? []).toEqual([]);
  expect(host.querySelector('.explorer-stage canvas[aria-hidden="true"]')).toBe(overlayCanvas);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  commitNumber(labelInput('Brush value'), '0.25');
  await expect.poll(() => controller.workspace.value.modes.painted.brushValue).toBe(0.25);

  const paintedId = controller.workspace.value.experiments.painted;
  const paintedNode = () =>
    nodes(controller.acceptedView.document.root).find((node) => node.id === paintedId)!;
  const paintedValues = () => {
    const node = paintedNode();
    if (node.kind !== 'field' || node.producer.kind !== 'painted') {
      throw Error('Painted experiment is missing its sample grid');
    }
    return node.producer.values;
  };
  const initialValues = [...paintedValues()];
  expect(initialValues).toEqual([1, 0, 0, 1]);
  const paintStage = host.querySelector<HTMLElement>('.explorer-stage')!;
  const paintBounds = paintStage.getBoundingClientRect();
  // The floating drawer's inset shifts the scene, so the transform needs the live raster's insets.
  const transform = createViewTransform(controller.workspace.value.camera, {
    ...viewRaster(controller),
    cssWidth: paintBounds.width,
    cssHeight: paintBounds.height,
  });
  const pointerAt = (x: number, y: number) => {
    const css = viewWorldToCss(transform, { x, y });
    return { clientX: paintBounds.left + css.x, clientY: paintBounds.top + css.y };
  };
  const paintCalls: { method: string; point?: { x: number; y: number }; accepted?: boolean }[] = [];
  const beginPaint = controller.beginPaint.bind(controller);
  const movePaint = controller.movePaint.bind(controller);
  const endPaint = controller.endPaint.bind(controller);
  controller.beginPaint = (point) => {
    paintCalls.push({ method: 'begin', point });
    const accepted = beginPaint(point);
    paintCalls[paintCalls.length - 1]!.accepted = accepted;
    return accepted;
  };
  controller.movePaint = (point) => {
    paintCalls.push({ method: 'move', point });
    movePaint(point);
  };
  controller.endPaint = (point) => {
    paintCalls.push({ method: 'end', point });
    return endPaint(point);
  };
  const start = pointerAt(0.3, 0.3);
  paintStage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 21,
      button: 0,
      clientX: start.clientX,
      clientY: start.clientY,
    }),
  );
  expect(controller.painting.value).toBe(true);
  const finish = pointerAt(0.7, 0.7);
  paintStage.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerId: 21,
      button: 0,
      clientX: finish.clientX,
      clientY: finish.clientY,
    }),
  );
  await withFailureContext(
    'paint did not update both gesture endpoints before pointerup',
    () => ({
      calls: paintCalls,
      values: paintedValues(),
      painting: controller.painting.value,
      ...runtimeSnapshot(controller),
    }),
    async () => {
      await expect
        .poll(() => {
          return paintedValues();
        })
        .toEqual([0.25, 0, 0, 0.25]);
    },
  );
  expect(controller.painting.value).toBe(true);

  paintStage.dispatchEvent(
    new PointerEvent('pointerup', {
      bubbles: true,
      pointerId: 21,
      button: 0,
      clientX: finish.clientX,
      clientY: finish.clientY,
    }),
  );
  await expect.poll(() => controller.painting.value).toBe(false);
  expect(controller.canUndo).toBe(true);
  expect(namedButton('Undo').disabled).toBe(false);
  namedButton('Undo').click();
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual(initialValues);
  await expect.poll(() => controller.canRedo).toBe(true);
  namedButton('Redo').click();
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual([0.25, 0, 0, 0.25]);
  await expect.poll(() => controller.canUndo).toBe(true);

  commitNumber(labelInput('Brush value'), '0.75');
  await expect.poll(() => controller.workspace.value.modes.painted.brushValue).toBe(0.75);
  const cancelStart = pointerAt(0.3, 0.3);
  paintStage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 22,
      button: 0,
      clientX: cancelStart.clientX,
      clientY: cancelStart.clientY,
    }),
  );
  paintStage.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerId: 22,
      button: 0,
      clientX: finish.clientX,
      clientY: finish.clientY,
    }),
  );
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual([0.75, 0, 0, 0.75]);
  paintStage.dispatchEvent(
    new PointerEvent('pointercancel', {
      bubbles: true,
      pointerId: 22,
      clientX: finish.clientX,
      clientY: finish.clientY,
    }),
  );
  await expect.poll(() => controller.painting.value).toBe(false);
  expect(controller.canUndo).toBe(true);

  paintStage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 23,
      button: 0,
      clientX: finish.clientX,
      clientY: finish.clientY,
    }),
  );
  paintStage.dispatchEvent(
    new PointerEvent('pointercancel', {
      bubbles: true,
      pointerId: 23,
      clientX: finish.clientX,
      clientY: finish.clientY,
    }),
  );
  await expect.poll(() => controller.painting.value).toBe(false);
  namedButton('Undo').click();
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual([0.25, 0, 0, 0.25]);
  namedButton('Undo').click();
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual(initialValues);
  await expect.poll(() => controller.canUndo).toBe(false);
  namedButton('Redo').click();
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual([0.25, 0, 0, 0.25]);
  namedButton('Redo').click();
  await expect
    .poll(() => {
      return paintedValues();
    })
    .toEqual([0.75, 0, 0, 0.75]);
  await expect.poll(() => controller.canUndo).toBe(true);
  expect(controller.error.value).toBe('');
  await page.viewport(1280, Math.ceil(host.getBoundingClientRect().height));
  await page.screenshot({
    path: browserScreenshotPath('main-connected-desktop.png'),
  });
  await page.viewport(390, 844);
  await expect.poll(() => host!.getBoundingClientRect().width).toBeLessThan(500);
  await page.viewport(390, Math.ceil(host.getBoundingClientRect().height));
  await page.screenshot({
    path: browserScreenshotPath('main-connected-narrow.png'),
  });
}, 30_000);

test('Fit current range waits for a replacement and then uses a fresh running-app observation', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('X-ray').click();
  const fit = () => namedButton('Fit current range');
  await expect.poll(() => fit().disabled).toBe(false);
  const oldObservation = controller.getDisplayControls(0)!;
  const resumeFrame = controller.frame.bind(controller);
  controller.frame = async () => {};
  controller.replace(controller.document.value, controller.workspace.value, false);
  await expect.poll(() => controller.replacementPending.value).toBe(true);
  await expect.poll(() => fit().disabled).toBe(true);
  expect(host.textContent).toContain('Waiting for the scene replacement to finish.');

  controller.frame = resumeFrame;
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  await expect.poll(() => controller.fitCurrentRangeUnavailable([0])).toBeNull();
  const observation = controller.getDisplayControls(0)!;
  expect(observation.identity.generation.document).toBeGreaterThan(
    oldObservation.identity.generation.document,
  );
  const { min, max } = observation.statistics;
  if (min === undefined || max === undefined) {
    throw Error('Expected current numeric field observations');
  }
  fit().click();
  await expect.poll(() => firstViewPolicy(controller).rangeMode).toBe('manual');
  const padding = max > min ? (max - min) * 0.1 : Math.abs(min) * 0.1 || 1;
  expect(firstViewPolicy(controller).bounds.min).toBeCloseTo(min - padding, 5);
  expect(firstViewPolicy(controller).bounds.max).toBeCloseTo(max + padding, 5);
});

test('the real default mount stages a shared custom recipe without activating it; explicit fixtures ignore the URL', async () => {
  await page.viewport(1280, 900);
  restoreHref = window.location.href;
  const initial = initialMainRecipe();
  const recipeDocument = structuredClone(initial.document);
  const target = nodes(recipeDocument.root).find(
    (node) => node.kind === 'field' && node.producer.kind === 'influence',
  );
  if (target?.kind !== 'field' || target.producer.kind !== 'influence') {
    throw Error('Missing scalar influence fixture');
  }
  const withCustom = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.id === target.id) {
      if (node.kind !== 'field' || node.producer.kind !== 'influence') {
        throw Error('Fixture target is not a scalar influence');
      }
      return {
        ...node,
        producer: { ...node.producer, formula: 'custom', code: '(x, y, t, softness) => 7' },
      };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(withCustom) } : node;
  };
  const importedDocument = {
    ...recipeDocument,
    root: { ...recipeDocument.root, children: recipeDocument.root.children.map(withCustom) },
  };
  const link = createFieldRecipeLink(window.location.href, importedDocument, initial.workspace);
  window.history.replaceState(null, '', link);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host);
  await mounted.controller.ready;
  await expect.poll(() => host!.textContent).toContain('Shared link ready to open');
  expect(host.querySelector('[aria-label="Imported custom code review"]')?.textContent).toContain(
    '(x, y, t, softness) => 7',
  );
  expect(namedButton('Run it and open').disabled).toBe(true);
  expect(mounted.controller.document.value.root.name).toBe(initial.document.root.name);
  const writeText = vi.fn(async (_text: string) => {});
  restoreClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await expect.poll(() => namedButton('Copy link').disabled).toBe(false);
  namedButton('Copy link').click();
  await expect.poll(() => writeText).toHaveBeenCalledTimes(1);
  expect(window.location.href).toBe(link);

  const navigatedDocument = {
    ...initial.document,
    root: { ...initial.document.root, name: 'Later shared recipe' },
  };
  const laterLink = createFieldRecipeLink(window.location.href, navigatedDocument, initial.workspace);
  window.location.hash = new URL(laterLink).hash;
  await expect.poll(() => host!.querySelector('[aria-label="Imported custom code review"]')).toBeNull();
  await expect.poll(() => namedButton('Open recipe').disabled).toBe(false);
  namedButton('Open recipe').click();
  await expect.poll(() => mounted!.controller.acceptedView.document.root.name).toBe('Later shared recipe');

  mounted.dispose();
  mounted = undefined;
  host.replaceChildren();
  mounted = mountMainExplorer(host, initialMainRecipe());
  await mounted.controller.ready;
  expect(host.querySelector('.recipe-open-review')).toBeNull();
});

test('custom editor target identity distinguishes colon-containing target lists and cancels stale debounce', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  const candidates = nodes(initial.document.root).filter(
    (node): node is ScalarFieldObject => node.kind === 'field' && node.producer.kind === 'influence',
  );
  expect(candidates.length).toBeGreaterThanOrEqual(2);
  if (candidates.length < 4) {
    const extra = { ...candidates[0], id: 'identity-extra', name: 'Identity extra' };
    const append = (node: FieldObjectDefinition): FieldObjectDefinition =>
      node.kind !== 'group'
        ? node
        : node.id === initial.workspace.experiments.living
          ? { ...node, children: [...node.children, extra] }
          : { ...node, children: node.children.map(append) };
    initial.document = {
      ...initial.document,
      root: append(initial.document.root) as typeof initial.document.root,
    };
    candidates.push(extra);
  }
  expect(candidates.length).toBeGreaterThanOrEqual(4);
  const idMap = new Map([
    [candidates[0].id, 'atom:source'],
    [candidates[1].id, 'tail'],
    [candidates[2].id, 'atom'],
    [candidates[3].id, 'source:tail'],
  ]);
  const targetIds = [...idMap.values()];
  const starterCode = sourceFormulas.find(({ id }) => id === 'blob')!.expression;
  const remapped = remapIds(initial.document, idMap) as FieldDocument;
  const customize = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind === 'group') {
      return { ...node, children: node.children.map(customize) };
    }
    if (targetIds.includes(node.id) && node.kind === 'field' && node.producer.kind === 'influence') {
      return { ...node, producer: { ...node.producer, formula: 'blob', code: starterCode } };
    }
    return node;
  };
  initial.document = { ...remapped, root: customize(remapped.root) as typeof remapped.root };
  initial.workspace = remapIds(initial.workspace, idMap);
  initial.workspace = { ...initial.workspace, selection: targetIds.slice(0, 2) };

  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  const shape = labelSelect('Shape function');
  shape.value = 'custom';
  shape.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).not.toBeNull();
  await expect
    .poll(() =>
      targetIds.slice(0, 2).every((id) => controller.activatedCustomCode.value.get(id) === starterCode),
    )
    .toBe(true);
  await applied(controller);

  controller.setWorkspace({ ...controller.workspace.value, selection: targetIds.slice(2) });
  await expect.poll(() => controller.workspace.value.selection).toEqual(targetIds.slice(2));
  await applied(controller);
  const secondShape = labelSelect('Shape function');
  secondShape.value = 'custom';
  secondShape.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  await expect
    .poll(() =>
      targetIds.slice(2).every((id) => controller.activatedCustomCode.value.get(id) === starterCode),
    )
    .toBe(true);

  controller.setWorkspace({ ...controller.workspace.value, selection: targetIds.slice(0, 2) });
  await expect.poll(() => controller.workspace.value.selection).toEqual(targetIds.slice(0, 2));
  await applied(controller);
  await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).not.toBeNull();

  const editedCode = '(x, y, t, softness) => 0.7 + x * 0';
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
  editor.value = editedCode;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  controller.setWorkspace({ ...controller.workspace.value, selection: targetIds.slice(2) });
  await expect.poll(() => controller.workspace.value.selection).toEqual(targetIds.slice(2));
  await new Promise((resolve) => setTimeout(resolve, 450));
  await applied(controller);

  const currentEditor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
  expect(currentEditor.value).toBe(starterCode);
  for (const id of targetIds) {
    const target = nodes(controller.acceptedView.document.root).find((node) => node.id === id);
    expect(
      target?.kind === 'field' && target.producer.kind === 'influence' ? target.producer.code : null,
    ).toBe(starterCode);
  }
});

test('custom editor remains available for its compatible source in a mixed-family selection', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  const influence = nodes(initial.document.root).find(
    (node): node is ScalarFieldObject => node.kind === 'field' && node.producer.kind === 'influence',
  )!;
  const otherInfluence = nodes(initial.document.root).find(
    (node): node is ScalarFieldObject =>
      node.kind === 'field' && node.producer.kind === 'influence' && node.id !== influence.id,
  )!;
  const complex = nodes(initialMainRecipe('orbital-superposition').document.root).find(
    (node) => node.kind === 'complex-field',
  );
  if (!complex) {
    throw Error('Orbital scene did not provide a complex source fixture');
  }
  const incompatible: FieldObjectDefinition = {
    ...complex,
    id: 'mixed-family-complex',
    name: 'Incompatible complex',
  };
  const addIncompatible = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind !== 'group') {
      return node;
    }
    const children = node.children.map(addIncompatible);
    return node.id === initial.workspace.experiments.living
      ? { ...node, children: [...children, incompatible] }
      : { ...node, children };
  };
  initial.document = {
    ...initial.document,
    root: addIncompatible(initial.document.root) as typeof initial.document.root,
  };

  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  const row = (name: string) =>
    Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
      (item) => item.getAttribute('aria-label') === name,
    );
  row(influence.name)?.click();
  await expect.poll(() => controller.workspace.value.selection).toEqual([influence.id]);
  const shape = labelSelect('Shape function');
  shape.value = 'custom';
  shape.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).not.toBeNull();

  row(incompatible.name)?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
  await expect.poll(() => controller.workspace.value.selection).toEqual([influence.id, incompatible.id]);
  await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).not.toBeNull();

  const nextCode = '(x, y, t, softness) => 0.42 + x * 0';
  const editor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
  editor.value = nextCode;
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await expect
    .poll(() => {
      const node = nodes(controller.acceptedView.document.root).find(
        (candidate) => candidate.id === influence.id,
      );
      return node?.kind === 'field' && node.producer.kind === 'influence' ? node.producer.code : null;
    })
    .toBe(nextCode);
  await applied(controller);
  const accepted = nodes(controller.acceptedView.document.root);
  const changed = accepted.find((node) => node.id === influence.id);
  const untouched = accepted.find((node) => node.id === incompatible.id);
  expect(
    changed?.kind === 'field' && changed.producer.kind === 'influence' ? changed.producer.code : null,
  ).toBe(nextCode);
  expect(untouched?.kind).toBe('complex-field');

  controller.setWorkspace({ ...controller.workspace.value, selection: [otherInfluence.id] });
  await expect.poll(() => controller.workspace.value.selection).toEqual([otherInfluence.id]);
  await applied(controller);
  const otherShape = labelSelect('Shape function');
  otherShape.value = 'custom';
  otherShape.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  const differentCode = '(x, y, t, softness) => -0.25 + y * 0';
  const otherEditor = host.querySelector<HTMLTextAreaElement>('[aria-label="JavaScript source"]')!;
  otherEditor.value = differentCode;
  otherEditor.dispatchEvent(new Event('input', { bubbles: true }));
  await expect
    .poll(() => {
      const node = nodes(controller.acceptedView.document.root).find(
        (candidate) => candidate.id === otherInfluence.id,
      );
      return node?.kind === 'field' && node.producer.kind === 'influence' ? node.producer.code : null;
    })
    .toBe(differentCode);
  controller.setWorkspace({ ...controller.workspace.value, selection: [influence.id, otherInfluence.id] });
  await expect.poll(() => controller.workspace.value.selection).toEqual([influence.id, otherInfluence.id]);
  await expect.poll(() => host!.querySelector('[aria-label="JavaScript source"]')).toBeNull();
});

test('selected scalar sources show mixed values and apply compatible shape, strength and offset edits', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const candidates = nodes(initial.document.root).filter(
    (node): node is ScalarFieldObject => node.kind === 'field' && node.producer.kind === 'influence',
  );
  const targets = candidates.slice(0, 2);
  expect(targets).toHaveLength(2);
  const initialValues = new Map(
    targets.map((node, index) => [node.id, { gain: 0.75 + index * 0.5, offset: -0.2 + index * 0.4 }]),
  );
  const ringExpression = sourceFormulas.find(({ id }) => id === 'ring')!.expression;
  const replaceSources = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind === 'group') {
      return { ...node, children: node.children.map(replaceSources) };
    }
    const index = targets.findIndex(({ id }) => id === node.id);
    if (index < 0 || node.kind !== 'field' || node.producer.kind !== 'influence') {
      return node;
    }
    const formula = index === 0 ? 'blob' : 'ring';
    return {
      ...node,
      ...initialValues.get(node.id),
      producer: {
        ...node.producer,
        formula,
        code:
          formula === 'ring'
            ? ringExpression
            : sourceFormulas.find((candidate) => candidate.id === formula)!.expression,
      },
    };
  };
  initial.document = {
    ...initial.document,
    root: replaceSources(initial.document.root) as typeof initial.document.root,
  };
  expect(ringExpression).toBeTruthy();
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');

  for (const target of targets) {
    const row = Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
      (candidate) => candidate.getAttribute('aria-label') === target.name,
    );
    row?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await expect.poll(() => controller.workspace.value.selection).toContain(target.id);
  }
  await applied(controller);
  const shape = labelSelect('Shape function');
  expect(shape.value).toBe('');
  expect(shape.selectedOptions[0].textContent).toContain('Multiple values');
  expect(shape.querySelector<HTMLOptionElement>('option[value="custom"]')?.disabled).toBe(true);
  expect(host.querySelector('#explorer-strength-value')?.textContent).toBe('Mixed values');
  expect(host.querySelector('#explorer-offset-value')?.textContent).toBe('Mixed values');

  shape.value = 'ring';
  shape.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  for (const target of targets) {
    const node = nodes(controller.acceptedView.document.root).find((candidate) => candidate.id === target.id);
    expect(node?.kind === 'field' && node.producer.kind === 'influence' ? node.producer.formula : null).toBe(
      'ring',
    );
  }

  const strength = host.querySelector<HTMLInputElement>('#explorer-strength')!;
  commitNumber(strength, '1.6');
  await applied(controller);
  for (const target of targets) {
    const node = nodes(controller.acceptedView.document.root).find((candidate) => candidate.id === target.id);
    expect(node?.kind === 'field' ? node.gain : null).toBe(1.6);
  }

  const offset = host.querySelector<HTMLInputElement>('#explorer-offset')!;
  commitNumber(offset, '0.45');
  await applied(controller);
  for (const target of targets) {
    const node = nodes(controller.acceptedView.document.root).find((candidate) => candidate.id === target.id);
    expect(node?.kind === 'field' ? node.offset : null).toBe(0.45);
  }
  expect(controller.error.value).toBe('');
});

test('source strength slider groups focused edits and closes history on blur or selection change', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');

  const livingBranch = controller.acceptedView.document.root.children.find(
    (node) => node.id === controller.acceptedView.workspace.experiments.living,
  )!;
  const fields = nodes(livingBranch).filter((node): node is ScalarFieldObject => node.kind === 'field');
  expect(fields.length).toBeGreaterThan(1);
  const selectSource = (name: string) => {
    const row = Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
      (candidate) => candidate.getAttribute('aria-label') === name,
    );
    row?.click();
  };
  selectSource(fields[0].name);
  await expect.poll(() => controller.workspace.value.selection).toEqual([fields[0].id]);
  await applied(controller);
  const originalGain = fields[0].gain;
  const strength = host.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  const changeStrength = async (value: number) => {
    const control = host!.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
    control.value = String(value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    await expect
      .poll(() => {
        const current = nodes(controller.acceptedView.document.root).find((node) => node.id === fields[0].id);
        return current?.kind === 'field' ? current.gain : null;
      })
      .toBe(value);
  };

  expect(controller.canUndo).toBe(false);
  strength.focus();
  expect(controller.canUndo).toBe(false);
  strength.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 91, button: 0 }));
  await changeStrength(originalGain + 0.2);
  expect(controller.canUndo).toBe(false);
  await changeStrength(originalGain + 0.4);
  strength.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91, button: 0 }));
  await applied(controller);
  expect(controller.canUndo).toBe(true);
  namedButton('Undo').click();
  await expect
    .poll(() => {
      const current = nodes(controller.acceptedView.document.root).find((node) => node.id === fields[0].id);
      return current?.kind === 'field' ? current.gain : null;
    })
    .toBe(originalGain);
  expect(controller.canUndo).toBe(false);

  const second = fields[1];
  const secondGain = nodes(controller.acceptedView.document.root).find((node) => node.id === second.id);
  const secondOriginalGain = secondGain?.kind === 'field' ? secondGain.gain : 0;
  const currentStrength = host.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  currentStrength.focus();
  await changeStrength(originalGain + 0.6);
  expect(document.activeElement).toBe(currentStrength);
  controller.selectObject(second.id, { extend: true, selected: true });
  await expect.poll(() => controller.workspace.value.selection).toEqual([fields[0].id, second.id]);
  await applied(controller);
  expect(controller.canUndo).toBe(true);
  namedButton('Undo').click();
  await expect
    .poll(() => {
      const current = nodes(controller.acceptedView.document.root).find((node) => node.id === fields[0].id);
      return current?.kind === 'field' ? current.gain : null;
    })
    .toBe(originalGain);
  expect(nodes(controller.acceptedView.document.root).find((node) => node.id === second.id)).toMatchObject({
    gain: secondOriginalGain,
  });
  expect(controller.canUndo).toBe(false);
});

test('arrow keys on a focused source Strength slider are one Undo step until blur (fx-6si1y)', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  const livingBranch = controller.acceptedView.document.root.children.find(
    (node) => node.id === controller.acceptedView.workspace.experiments.living,
  )!;
  const field = nodes(livingBranch).find((node): node is ScalarFieldObject => node.kind === 'field')!;
  const row = Array.from(host.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
    (candidate) => candidate.getAttribute('aria-label') === field.name,
  );
  row?.click();
  await expect.poll(() => controller.workspace.value.selection).toEqual([field.id]);
  await applied(controller);
  const gain = () => {
    const node = nodes(controller.acceptedView.document.root).find((candidate) => candidate.id === field.id);
    return node?.kind === 'field' ? node.gain : null;
  };
  const slider = host.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  slider.focus();
  for (let i = 0; i < 3; i++) {
    await userEvent.keyboard('{ArrowRight}');
  }
  await expect.poll(gain).toBeGreaterThan(field.gain + 0.1);
  slider.blur();
  await applied(controller);
  namedButton('Undo').click();
  await expect.poll(gain).toBe(field.gain);
  expect(controller.canUndo).toBe(false);
});

test('a flow field Strength slider drag is one Undo step', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('field-vortex');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  const flow = nodes(controller.acceptedView.document.root).find((node) => node.kind === 'vector-field')!;
  controller.selectObject(flow.id);
  await expect.poll(() => host!.querySelector('input[aria-label="Strength slider"]')).not.toBeNull();
  const strength = () => {
    const node = nodes(controller.acceptedView.document.root).find((candidate) => candidate.id === flow.id);
    return node?.kind === 'vector-field' ? node.producer.strength : null;
  };
  const original = strength()!;
  const slider = host.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 92, button: 0 }));
  for (const value of [original + 0.2, original + 0.4, original + 0.6]) {
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(() => strength()).toBeCloseTo(value, 5);
  }
  slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 92, button: 0 }));
  await applied(controller);
  namedButton('Undo').click();
  await expect.poll(() => strength()).toBe(original);
  expect(controller.canUndo).toBe(false);
});

async function mountSelected(scene: string, kind: FieldObjectDefinition['kind']) {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe(scene);
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  const id = nodes(controller.acceptedView.document.root).find((node) => node.kind === kind)!.id;
  controller.selectObject(id);
  const current = () => nodes(controller.acceptedView.document.root).find((node) => node.id === id)!;
  const box = (prefix: string) =>
    Array.from(host!.querySelectorAll<HTMLLabelElement>('.mc-number-label'))
      .find((label) => label.textContent?.startsWith(prefix))
      ?.querySelector('input');
  return { controller, current, box };
}

test('a queued inspector Setup refuses an object disabled by an earlier edit', async () => {
  const { controller } = await mountSelected('droplets', 'field');
  const id = controller.acceptedView.workspace.experiments.scalarAggregate!;
  const current = () => nodes(controller.acceptedView.document.root).find((node) => node.id === id)!;
  expect(current().setupPresetId).toBe('scalar/calm');
  expect(controller.selectObject(id)).toBe(true);
  const disable = controller.edit([{ kind: 'set-enabled', targets: [id], enabled: false }]);
  controller.handle({
    kind: 'setup-preset',
    id: 'lively',
    object: id,
    inspected: { selected: id },
  });
  await disable;
  await expect.poll(() => controller.error.value).toBe('The inspected Setup target changed or is disabled.');
  expect(current().enabled).toBe(false);
  expect(current().setupPresetId).toBe('scalar/calm');
});

test('recovering an unavailable Field reading keeps its compatible shading', async () => {
  const { controller } = await mountSelected('droplets', 'field');
  const workspace = () => controller.workspace.value;
  const view = () => activeViews(workspace())[0];
  const field = () => layerOf(view().look, 'field');
  controller.handle({
    kind: 'look-settings',
    views: [view().id],
    changes: {
      layers: {
        field: {
          draw: 'threshold-fill',
          quantity: { from: 'subject-object', kind: 'scalar', output: 'named', name: 'pressure' },
        },
      },
    },
  });
  expect(field()?.draw).toBe('threshold-fill');
  expect(field()?.quantity).toMatchObject({ from: 'subject-object', name: 'pressure' });
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await page.getByText(/^Not for this simulation/).click();
  await page.getByRole('button', { name: 'Use the view’s reading for Field' }).click();
  expect(field()?.draw).toBe('threshold-fill');
  expect(field()?.quantity).toBeUndefined();
});

async function probeAtThroughUI(controller: MainController, x: number, y: number) {
  namedButton('Point probe').click();
  const stage = host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
  await expect.poll(() => controller.workspace.value.probes.point).not.toBeNull();
  const raster = viewRaster(controller),
    transform = createViewTransform(controller.acceptedView.workspace.camera, raster),
    css = viewWorldToCss(transform, { x, y }),
    bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 101,
      button: 0,
      clientX: bounds.left + css.x,
      clientY: bounds.top + css.y,
    }),
  );
  await expect.poll(() => controller.workspace.value.probes.point?.position[0]).toBeCloseTo(x, 12);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(y, 12);
  await applied(controller);
  namedButton('Inspect').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  const capture = host!.querySelector<HTMLButtonElement>('#field-probe-capture')!;
  expect(capture.disabled).toBe(false);
  capture.click();
  await expect
    .poll(() => controller.pointReading.value?.generation, { timeout: 15000 })
    .toEqual(controller.committed.value!.generation);
  const observation = controller.pointReading.value!;
  expect(observation.value).not.toBeNull();
  expect(observation.time).toBe(controller.committed.value!.time);
  return observation;
}

async function advanceSimulationTicks(controller: MainController, ticks: number) {
  const before = controller.committed.value!.time;
  for (let tick = 0; tick < ticks; tick++) {
    namedButton('Step').click();
  }
  await expect
    .poll(() => controller.committed.value?.time, { timeout: 20000 })
    .toBeCloseTo(before + ticks / 60, 8);
  await applied(controller);
}

test('a value typed into a complex field number box is one Undo step', async () => {
  const { controller, current, box } = await mountSelected('orbital-superposition', 'complex-field');
  const real = () => {
    const node = current();
    return node.kind === 'complex-field' && node.producer.kind === 'orbital'
      ? node.producer.terms[0].coefficient[0]
      : null;
  };
  await expect.poll(() => box('Term 1 coefficient real')).toBeTruthy();
  const original = real()!;
  await userEvent.click(box('Term 1 coefficient real')!);
  box('Term 1 coefficient real')!.select();
  await userEvent.keyboard('0.375{Enter}');
  await expect.poll(real).toBe(0.375);
  box('Term 1 coefficient real')!.blur();
  await applied(controller);
  namedButton('Undo').click();
  await expect.poll(real).toBe(original);
  expect(controller.canUndo).toBe(false);
});

test('Add source adds a 2p orbital beside the first, Tilt changes the picture, and Undo restores each step', async () => {
  const { controller, box } = await mountSelected('orbital-superposition', 'complex-field');
  const orbitals = () =>
    nodes(controller.acceptedView.document.root).filter(
      (node) => node.kind === 'complex-field' && node.producer.kind === 'orbital',
    );
  const picture = async () => {
    const image = new Image();
    image.src = `data:image/png;base64,${await page.screenshot({ element: host!.querySelector('canvas')!, base64: true, save: false })}`;
    await image.decode();
    const scratch = document.createElement('canvas');
    scratch.width = image.width;
    scratch.height = image.height;
    const context = scratch.getContext('2d')!;
    context.drawImage(image, 0, 0);
    let hash = 2166136261;
    for (const byte of context.getImageData(340, 200, 520, 480).data) {
      hash = Math.imul(hash ^ byte, 16777619);
    }
    return hash;
  };
  const first = await picture();
  await userEvent.click(host!.querySelector<HTMLElement>('.explorer-object-add')!);
  const pick = namedButton('2p orbital');
  expect(pick.disabled).toBe(false);
  await userEvent.click(pick);
  await userEvent.click(host!.querySelector<HTMLElement>('.explorer-object-add')!);
  await userEvent.click(namedButton('Add source at centre'));
  await expect.poll(() => orbitals().length).toBe(2);
  await applied(controller);
  const added = orbitals()[1];
  expect(await picture()).not.toBe(first);
  controller.selectObject(added.id);
  await expect.poll(() => box('Tilt')).toBeTruthy();
  await applied(controller);
  const beforeTilt = await picture();
  // The atom axis's z component in the screen chart: cos(tilt).
  const tilt = () => {
    const node = orbitals().find(({ id }) => id === added.id);
    return node?.kind === 'complex-field' && node.producer.kind === 'orbital'
      ? node.producer.orientation[2][2]
      : null;
  };
  expect(tilt()).toBeCloseTo(0, 12);
  await userEvent.click(box('Tilt')!);
  box('Tilt')!.select();
  await userEvent.keyboard('45{Enter}');
  await expect.poll(tilt).toBeCloseTo(Math.SQRT1_2, 9);
  box('Tilt')!.blur();
  await applied(controller);
  expect(await picture()).not.toBe(beforeTilt);
  namedButton('Undo').click();
  await expect.poll(tilt).toBeCloseTo(0, 12);
  await applied(controller);
  // No picture compare after Undo: Chromium differs by a few colour steps for about a second after any Undo (a size
  // edit's too), which is not the Auto scale.
  namedButton('Undo').click();
  await expect.poll(() => orbitals().length).toBe(1);
  await applied(controller);
});

test('a placed Emitter changes the WaveGrid observation, and Undo restores it at the same simulation time', async () => {
  const unmount = () => {
    mounted?.dispose();
    host?.remove();
    mounted = undefined;
    host = undefined;
  };
  const { controller: baselineController } = await mountSelected('grid-glass-lens', 'grid');
  await advanceSimulationTicks(baselineController, 120);
  baselineController.restartGrid('grid-glass-lens-grid');
  await applied(baselineController);
  await advanceSimulationTicks(baselineController, 60);
  const baseline = await probeAtThroughUI(baselineController, 0.54, 0.5);
  baselineController.restartGrid('grid-glass-lens-grid');
  await applied(baselineController);
  await advanceSimulationTicks(baselineController, 60);
  const baselineAfterUndoTime = await probeAtThroughUI(baselineController, 0.54, 0.5);
  unmount();

  const { controller } = await mountSelected('grid-glass-lens', 'grid');
  const typePick = Array.from(host!.querySelectorAll('button')).find(
    (button) => button.textContent === 'Emitter',
  )!;
  expect(typePick.disabled).toBe(false);
  const idealWavePick = Array.from(host!.querySelectorAll('button')).find(
    (button) => button.textContent === 'Ideal wave',
  )!;
  expect(idealWavePick.disabled).toBe(true);
  expect(idealWavePick.title).toContain('exact Living view');
  await userEvent.click(typePick);
  expect(controller.placement.value).toBe('emitter');
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  await userEvent.click(stage, { position: { x: bounds.width / 2, y: bounds.height / 2 } });
  const emitters = () =>
    nodes(controller.acceptedView.document.root).filter(
      (node) => node.kind === 'complex-field' && node.producer.kind === 'emitter',
    );
  await expect.poll(() => emitters().length).toBe(26);
  await applied(controller);
  expect(emitters().at(-1)).toMatchObject({
    name: 'Emitter',
    producer: { kind: 'emitter', waveform: { kind: 'steady' }, frequency: 2.5, amplitude: [0.25, 0] },
  });
  await advanceSimulationTicks(controller, 120);
  controller.restartGrid('grid-glass-lens-grid');
  await applied(controller);
  await advanceSimulationTicks(controller, 60);
  const withEmitter = await probeAtThroughUI(controller, 0.54, 0.5);
  expect(withEmitter.time).toBe(baseline.time);
  expect(Math.abs(withEmitter.value! - baseline.value!)).toBeGreaterThan(1e-4);

  namedButton('Undo').click();
  await expect.poll(() => emitters().length).toBe(25);
  await applied(controller);
  controller.restartGrid('grid-glass-lens-grid');
  await applied(controller);
  await advanceSimulationTicks(controller, 60);
  const undone = await probeAtThroughUI(controller, 0.54, 0.5);
  expect(undone.time).toBe(baselineAfterUndoTime.time);
  expect(undone.value).toBeCloseTo(baselineAfterUndoTime.value!, 6);
});

test('Ideal wave can be armed in an exact wave scene, placed, and undone once', async () => {
  const { controller } = await mountSelected('optical-vortices', 'complex-field');
  const waves = () =>
    nodes(controller.acceptedView.document.root).filter(
      (node) => node.kind === 'complex-field' && node.producer.kind === 'complex-wave',
    );
  const before = waves().length;
  const intensity = show().options.find((option) => option.textContent?.trim() === 'Intensity');
  expect(intensity).toBeDefined();
  show().choose(intensity!.value);
  await applied(controller);
  await expect
    .poll(() => {
      const subject = controller.acceptedView.workspace.modes.living.views[0]!.subject;
      return (
        subject.object === 'optical-vortices-density' &&
        kindOf(subject) === 'scalar' &&
        controller.committed.value?.outputs.some(
          ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(subject),
        )
      );
    })
    .toBe(true);
  const fieldCanvas = host!.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
  await expect
    .poll(() => {
      const raster = viewRaster(controller),
        bounds = fieldCanvas.getBoundingClientRect();
      return raster.cssWidth === bounds.width && raster.cssHeight === bounds.height;
    })
    .toBe(true);
  const beforeEffect = await probeAtThroughUI(controller, 0.6, 0.5);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  const pick = Array.from(host!.querySelectorAll('button')).find(
    (button) => button.textContent === 'Ideal wave',
  )!;
  expect(pick.disabled).toBe(false);
  await userEvent.click(pick);
  expect(controller.placement.value).toBe('idealWave');
  const stage = host!.querySelector<HTMLElement>('.explorer-stage')!;
  const bounds = stage.getBoundingClientRect();
  await userEvent.click(stage, { position: { x: bounds.width * 0.4, y: bounds.height * 0.4 } });
  await expect.poll(() => waves().length).toBe(before + 1);
  await applied(controller);
  const addedEffect = await probeAtThroughUI(controller, 0.6, 0.5);
  expect(addedEffect.time).toBe(beforeEffect.time);
  expect(addedEffect.generation).not.toEqual(beforeEffect.generation);
  expect(Math.abs(addedEffect.value! - beforeEffect.value!)).toBeGreaterThan(1e-4);
  expect(waves().at(-1)).toMatchObject({
    name: 'Ideal wave',
    producer: {
      kind: 'complex-wave',
      geometry: 'plane',
      coefficient: [0.25, 0],
      wavenumber: (2 * Math.PI) / 0.1,
      angularFrequency: 2 * Math.PI * 2.5,
    },
  });
  namedButton('Undo').click();
  await expect.poll(() => waves().length).toBe(before);
  await applied(controller);
  const undoneEffect = await probeAtThroughUI(controller, 0.6, 0.5);
  expect(undoneEffect.time).toBe(beforeEffect.time);
  expect(undoneEffect.value).toBeCloseTo(beforeEffect.value!, 7);
});

test('Add source disables an orbital in a charge scene with the reason, and a charge in an orbital scene', async () => {
  const type = (label: string) =>
    Array.from(host!.querySelectorAll('button')).find((button) => button.textContent === label)!;
  await mountSelected('droplets', 'field');
  expect(type('Charge').disabled).toBe(false);
  expect(type('2p orbital').disabled).toBe(true);
  expect(type('2p orbital').title).toContain('open an orbital scene');
  mounted?.dispose();
  host?.remove();
  await mountSelected('orbital-superposition', 'complex-field');
  expect(type('2p orbital').disabled).toBe(false);
  expect(type('Charge').disabled).toBe(true);
  expect(type('Charge').title).toContain('Not here');
});

test('two Add term presses are two Undo steps', async () => {
  const { controller, current } = await mountSelected('orbital-superposition', 'complex-field');
  const terms = () => {
    const node = current();
    return node.kind === 'complex-field' && node.producer.kind === 'orbital'
      ? node.producer.terms.length
      : null;
  };
  await expect.poll(() => namedButton('Add term')).toBeTruthy();
  const before = terms()!;
  await userEvent.click(namedButton('Add term'));
  await expect.poll(terms).toBe(before + 1);
  await userEvent.click(namedButton('Add term'));
  await expect.poll(terms).toBe(before + 2);
  (document.activeElement as HTMLElement | null)?.blur();
  await applied(controller);
  namedButton('Undo').click();
  await expect.poll(terms).toBe(before + 1);
});

test('a typed flow value then a slider click are two Undo steps', async () => {
  const { controller, current, box } = await mountSelected('field-vortex', 'vector-field');
  const strength = () => {
    const node = current();
    return node.kind === 'vector-field' ? node.producer.strength : null;
  };
  await expect.poll(() => box('Strength')).toBeTruthy();
  await userEvent.click(box('Strength')!);
  box('Strength')!.select();
  await userEvent.keyboard('1.25{Enter}');
  await expect.poll(strength).toBe(1.25);
  const slider = host!.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  await userEvent.click(slider);
  await expect.poll(strength).not.toBe(1.25);
  const clicked = strength();
  slider.blur();
  await applied(controller);
  namedButton('Undo').click();
  await expect.poll(strength).not.toBe(clicked);
  expect(strength()).toBe(1.25);
});

test('a typed flow value then a slider drag that takes no focus are two Undo steps', async () => {
  const { controller, current, box } = await mountSelected('field-vortex', 'vector-field');
  const strength = () => {
    const node = current();
    return node.kind === 'vector-field' ? node.producer.strength : null;
  };
  await expect.poll(() => box('Strength')).toBeTruthy();
  const original = strength()!;
  await userEvent.click(box('Strength')!);
  box('Strength')!.select();
  await userEvent.keyboard('1.25{Enter}');
  await expect.poll(strength).toBe(1.25);
  const slider = host!.querySelector<HTMLInputElement>('input[aria-label="Strength slider"]')!;
  // A browser whose sliders take no focus: the press blurs the box and focus never reaches the slider.
  slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 93, button: 0 }));
  box('Strength')!.blur();
  for (const value of [0.2, 0.4, 0.6]) {
    slider.value = String(value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await expect.poll(strength).toBeCloseTo(value, 5);
  }
  slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 93, button: 0 }));
  await applied(controller);
  namedButton('Undo').click();
  await expect.poll(strength).toBe(1.25);
  namedButton('Undo').click();
  await expect.poll(strength).toBe(original);
  expect(controller.canUndo).toBe(false);
});

test('a gain of 2e6 renders without blank patches or a message, Auto adapts, and Undo restores the picture', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const livingBranch = controller.acceptedView.document.root.children.find(
    (node) => node.id === controller.acceptedView.workspace.experiments.living,
  )!;
  const fields = nodes(livingBranch).filter((node): node is ScalarFieldObject => node.kind === 'field');
  const gainOf = () => {
    const current = nodes(controller.acceptedView.document.root).find((node) => node.id === fields[0].id);
    return current?.kind === 'field' ? current.gain : null;
  };
  // The canvas is offscreen, so hash the screenshot pixels between the toolbar, dock and drawer.
  const picture = async () => {
    const image = new Image();
    image.src = `data:image/png;base64,${await page.screenshot({ element: host!.querySelector('canvas')!, base64: true, save: false })}`;
    await image.decode();
    const scratch = document.createElement('canvas');
    scratch.width = image.width;
    scratch.height = image.height;
    const context = scratch.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(340, 200, 520, 480).data;
    let hash = 2166136261,
      blank = 0;
    for (const byte of pixels) {
      hash = Math.imul(hash ^ byte, 16777619);
    }
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 16 && pixels[i + 1] === 23 && pixels[i + 2] === 37) {
        blank++;
      }
    }
    return { hash, blank };
  };
  const before = await picture();
  const levelOf = () => controller.getDisplayControls(0)?.threshold;
  await expect.poll(levelOf).toBeDefined();
  const level = levelOf();

  await controller.edit([{ kind: 'patch-scalar-values', targets: [fields[0].id], patch: { gain: 2e6 } }]);
  expect(gainOf()).toBe(2e6);
  expect(controller.error.value).toBe('');
  await expect.poll(levelOf).not.toBe(level);
  const during = await picture();
  expect(during.hash).not.toBe(before.hash);
  expect(during.blank).toBeLessThanOrEqual(before.blank);
  expect(controller.status.value).toBe('Ready');

  namedButton('Undo').click();
  await expect.poll(() => gainOf()).toBe(fields[0].gain);
  // The auto level snaps back with the field instead of staying smoothed toward the huge values.
  await expect.poll(levelOf).toBe(level);
  expect(await picture()).toEqual(before);
});

test('an edit refused for out-of-range bounds never reaches the picture', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const picture = async () => {
    const image = new Image();
    image.src = `data:image/png;base64,${await page.screenshot({ element: host!.querySelector('canvas')!, base64: true, save: false })}`;
    await image.decode();
    const scratch = document.createElement('canvas');
    scratch.width = image.width;
    scratch.height = image.height;
    const context = scratch.getContext('2d')!;
    context.drawImage(image, 0, 0);
    let hash = 2166136261;
    for (const byte of context.getImageData(340, 200, 520, 480).data) {
      hash = Math.imul(hash ^ byte, 16777619);
    }
    return hash;
  };
  const policy = () => firstViewPolicy(controller);
  const bounds = policy().bounds;
  const before = await picture();
  const nodeCount = nodes(controller.document.value.root).length;

  // 1e39 is a finite number the Bounds field accepts, but it has no 32-bit value on the GPU.
  controller.setScalarBounds([0], { min: bounds.min, max: 1e39 });
  await expect(controller.addSource()).rejects.toThrow('Invalid scalar frame policy controls');
  await applied(controller);
  expect(nodes(controller.document.value.root)).toHaveLength(nodeCount);

  // Any redraw of the kept scene shows the kept field, not the refused one.
  controller.setScalarBounds([0], bounds);
  await applied(controller);
  expect(await picture()).toBe(before);
});

test('a refused edit rings the control that enqueued it', async () => {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const accepted = controller.document.value;
  const trigger = document.createElement('button');
  trigger.textContent = 'Submit invalid edit';
  trigger.addEventListener('click', () => {
    void controller.edit([{ kind: 'remove-object', target: 'missing' }]).catch(() => undefined);
  });
  host.prepend(trigger);
  await page.getByRole('button', { name: 'Submit invalid edit', exact: true }).click();
  await expect.poll(() => trigger.classList.contains('edit-refused')).toBe(true);
  expect(controller.document.value).toBe(accepted);
  expect(namedButton('Undo').disabled).toBe(true);
});

test('a refused grid size keeps the old grid and reports the refusal where it is visible', async () => {
  const initial = initialMainRecipe('grid-double-slit');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const grid = nodes(initial.document.root).find((node) => node.kind === 'grid');
  if (!grid) {
    throw Error('Missing Wave grid fixture');
  }
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('treeitem', { name: grid.name, exact: true }).click();
  const disclosure = () =>
    [...host!.querySelectorAll<HTMLDetailsElement>('.grid-panel details')].find((details) =>
      details.querySelector('summary')?.textContent?.includes('Size and edges'),
    );
  await expect.poll(disclosure).toBeDefined();
  if (!disclosure()!.open) {
    disclosure()!.querySelector('summary')!.click();
  }
  const label = /^Size \(nodes per/;
  const input = page.getByRole('spinbutton', { name: label });
  const requestedSize = grid.grid.size + 16;
  const popErrorScope = GPUDevice.prototype.popErrorScope;
  GPUDevice.prototype.popErrorScope = async function () {
    GPUDevice.prototype.popErrorScope = popErrorScope;
    await popErrorScope.call(this);
    return new GPUOutOfMemoryError('injected');
  };
  try {
    await input.fill(String(requestedSize));
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => controller.gridSizeRefusal.value)
      .toMatchObject({
        gridId: grid.id,
        requestedSize,
        keptSize: grid.grid.size,
        reason: 'memory',
      });
  } finally {
    GPUDevice.prototype.popErrorScope = popErrorScope;
  }
  const inline = () => host!.querySelector<HTMLElement>('.grid-size-refusal')!;
  const fallback = () => host!.querySelector<HTMLElement>('[data-grid-size-refusal]')!;
  await expect.poll(() => inline()?.getClientRects().length).toBeGreaterThan(0);
  expect(inline().textContent).toContain(`Kept ${grid.grid.size}`);
  expect(fallback().getClientRects()).toHaveLength(0);
  disclosure()!.querySelector('summary')!.click();
  await expect.poll(() => fallback()?.getClientRects().length).toBeGreaterThan(0);
  expect(fallback().textContent).toContain(`Kept size ${grid.grid.size}.`);
  await page.getByRole('tab', { name: 'Look', exact: true }).click();
  await expect.poll(() => fallback()?.getClientRects().length).toBeGreaterThan(0);
  expect(fallback().textContent).toContain(`Kept size ${grid.grid.size}.`);
  expect(namedButton('Undo').disabled).toBe(true);
});

test('dragging Threshold past the bounds keeps the picture live, editable and undoable', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const policy = () => firstViewPolicy(controller);
  expect(policy().rangeMode).toBe('auto');
  const nodeCount = nodes(controller.document.value.root).length;

  controller.setScalarThreshold([0], policy().bounds.max + 5);
  await applied(controller);
  expect(controller.error.value).toBe('');

  await controller.addSource();
  expect(nodes(controller.document.value.root)).toHaveLength(nodeCount + 1);
  await expect.poll(() => namedButton('Undo').disabled).toBe(false);
  namedButton('Undo').click();
  await expect.poll(() => nodes(controller.document.value.root).length).toBe(nodeCount);
  expect(controller.error.value).toBe('');
});

test('main Open recipe stages a real file before replacing the accepted document', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const sourceDocument = structuredClone(controller.document.value);
  const imported: FieldDocument = {
    ...sourceDocument,
    root: {
      ...sourceDocument.root,
      children: sourceDocument.root.children.map((node, index) =>
        index === 1 ? { ...node, name: 'Imported living field' } : node,
      ),
    },
  };
  const input = host.querySelector<HTMLInputElement>('[aria-label="Recipe JSON file"]')!;
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [
      new File([encodeFieldRecipe(imported, controller.workspace.value)], 'field.json', {
        type: 'application/json',
      }),
    ],
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => host!.textContent).toContain('field.json ready to open');
  expect(controller.document.value.root.children[1].name).not.toBe('Imported living field');
  namedButton('Open recipe').click();
  await expect.poll(() => controller.document.value.root.children[1].name).toBe('Imported living field');
  await applied(controller);
});

test('import replacement keeps accepted source bindings valid when a scene is selected immediately', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  const imported = initialMainRecipe('charge-dance');
  const importedPainted = 'imported-painted-wrapper';
  const importedLiving = 'imported-living-wrapper';
  const importedWrapperIds = new Map([
    [imported.workspace.experiments.painted, importedPainted],
    [imported.workspace.experiments.living, importedLiving],
  ]);
  imported.document = {
    ...imported.document,
    root: {
      ...imported.document.root,
      children: imported.document.root.children.map((node) => {
        const id = importedWrapperIds.get(node.id);
        return id ? { ...node, id } : node;
      }),
    },
  };
  imported.workspace = {
    ...remapIds(imported.workspace, importedWrapperIds),
    tool: 'edit',
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);

  const originalWrappers = new Set([
    controller.acceptedView.workspace.experiments.painted,
    controller.acceptedView.workspace.experiments.living,
  ]);
  expect(originalWrappers).not.toContain(importedPainted);
  expect(originalWrappers).not.toContain(importedLiving);

  const fileInput = host.querySelector<HTMLInputElement>('[aria-label="Recipe JSON file"]')!;
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [
      new File([encodeFieldRecipe(imported.document, imported.workspace)], 'different-wrappers.json', {
        type: 'application/json',
      }),
    ],
  });
  fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => host!.textContent).toContain('different-wrappers.json ready to open');

  const scene = labelSelect('Scene');
  await openRecipeAndAwaitReplace(controller);
  expect(controller.replacementPending.value).toBe(true);
  expect(controller.acceptedView.document.root.children.map((node) => node.id)).toEqual(
    initial.document.root.children.map((node) => node.id),
  );
  scene.value = 'orbital-superposition';
  const handledIntents: Parameters<typeof controller.handle>[0][] = [];
  const handle = controller.handle.bind(controller);
  controller.handle = (intent) => {
    handledIntents.push(intent);
    handle(intent);
  };
  scene.dispatchEvent(new Event('change', { bubbles: true }));
  await withFailureContext(
    'import replacement followed by immediate Scene did not settle to accepted orbital scene',
    () => ({ intents: handledIntents, ...runtimeSnapshot(controller) }),
    async () => {
      await expect
        .poll(() => host!.querySelector<HTMLFieldSetElement>('.explorer-source-controls')?.disabled)
        .toBe(true);

      await expect.poll(() => controller.replacementPending.value).toBe(false);
      await expect
        .poll(() => {
          const accepted = controller.acceptedView;
          return (
            !controller.replacementPending.value &&
            accepted.workspace.modes.living.provenance.kind === 'preset' &&
            accepted.workspace.modes.living.provenance.id === 'orbital-superposition' &&
            accepted.document.root.children.some((node) => node.id === importedPainted) &&
            accepted.document.root.children.some((node) => node.id === importedLiving) &&
            accepted.commit !== null
          );
        })
        .toBe(true);
      expect(controller.error.value).toBe('');
      expect(controller.acceptedView.workspace.modes.living.provenance).toMatchObject({
        kind: 'preset',
        id: 'orbital-superposition',
      });
      expect(controller.acceptedView.document.root.children.map((node) => node.id)).toContain(
        importedPainted,
      );
      expect(controller.acceptedView.document.root.children.map((node) => node.id)).toContain(importedLiving);
      expect(host!.querySelector('[aria-label="Sources"]')).not.toBeNull();
      expect(host!.querySelector<HTMLFieldSetElement>('[aria-label="Sources"] fieldset')?.disabled).toBe(
        false,
      );
    },
  );
});

test('scene picker opens Earthquake with its wide camera, views and recording probe', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  const camera = { x: 0.4, y: 0.3, zoom: 1.2 };
  initial.workspace = { ...initial.workspace, camera, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);

  const scene = labelSelect('Scene');
  const load = async (id: string) => {
    scene.value = id;
    scene.dispatchEvent(new Event('change', { bubbles: true }));
    await expect.poll(() => controller.acceptedView.workspace.modes.living.provenance).toMatchObject({ id });
    await applied(controller);
  };

  // Keep current look leaves the old views installed, so the quake's probe must not be attached to them.
  controller.handle({ kind: 'keep-look', value: true });
  await load('grid-elastic-earthquake');
  expect(controller.workspace.value.modes.living.views.map(({ id }) => id)).toEqual(
    initial.workspace.modes.living.views.map(({ id }) => id),
  );
  expect(controller.workspace.value.camera).toEqual(camera);
  expect(controller.workspace.value.probes).toEqual({ point: null, line: null, recording: false });

  controller.handle({ kind: 'keep-look', value: false });
  await load('grid-elastic-earthquake');
  const quake = initialMainRecipe('grid-elastic-earthquake');
  await expect.poll(() => controller.workspace.value.camera).toEqual(quake.workspace.camera);
  expect(controller.workspace.value.probes).toEqual(quake.workspace.probes);
  expect(controller.workspace.value.probes.point?.view).toBe(0);
  expect(controller.workspace.value.modes.living.views.map(({ subject }) => subject)).toEqual(
    quake.workspace.modes.living.views.map(({ subject }) => subject),
  );

  // A scene without authored probes clears the outgoing quake probe.
  await load('grid-elastic-earth');
  expect(controller.workspace.value.probes).toEqual({ point: null, line: null, recording: false });
});

test('recipe actions stay available during a busy playback pump', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('charge-dance');
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  expect(controller.workspace.value.playback.playing).toBe(true);
  // Main-thread ticks settle in microtasks, so hold the pump open to observe the busy state.
  const session = (controller as unknown as { session: { advance(ticks: number): Promise<unknown> } })
      .session,
    advance = session.advance.bind(session);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  session.advance = async (ticks) => (await gate, advance(ticks));
  try {
    await expect.poll(() => controller.busy.value, { interval: 5, timeout: 5000 }).toBe(true);
    namedButton('Edit').click();
    await expect.poll(() => controller.workspace.value.tool).toBe('edit');
    await expect.poll(() => controller.busy.value).toBe(true);
    expect(host.querySelector<HTMLFieldSetElement>('.explorer-source-controls')?.disabled).toBe(false);
    expect(namedButton('Choose recipe').disabled).toBe(false);
    expect(namedButton('Save JSON').disabled).toBe(false);
  } finally {
    release();
  }
});

test('typed orbital scene loads through the GUI, advances amplitude and density, and retains its selected editor', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);

  const scene = labelSelect('Scene');
  scene.value = 'orbital-superposition';
  const handledIntents: Parameters<typeof controller.handle>[0][] = [];
  const handle = controller.handle.bind(controller);
  controller.handle = (intent) => {
    handledIntents.push(intent);
    handle(intent);
  };
  scene.dispatchEvent(new Event('change', { bubbles: true }));
  await withFailureContext(
    'orbital scene did not reach an accepted committed state',
    () => ({ intents: handledIntents, ...runtimeSnapshot(controller) }),
    async () =>
      await expect
        .poll(() => {
          const accepted = controller.acceptedView;
          return (
            !controller.replacementPending.value &&
            accepted.workspace.modes.living.provenance.kind === 'preset' &&
            accepted.workspace.modes.living.provenance.id === 'orbital-superposition' &&
            accepted.commit !== null &&
            controller.error.value === ''
          );
        })
        .toBe(true),
  );
  expect(controller.error.value).toBe('');

  if (controller.workspace.value.playback.playing) {
    namedButton('Pause').click();
  }
  await expect.poll(() => controller.workspace.value.playback.playing).toBe(false);
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);

  const selection = controller.workspace.value.selection;
  expect(selection).toHaveLength(1);
  const selected = nodes(controller.document.value.root).find((node) => node.id === selection[0]);
  expect(selected?.kind).toBe('complex-field');
  if (selected?.kind !== 'complex-field') {
    throw Error('Orbital scene did not retain a selected complex field');
  }
  expect(selected.producer.kind).toBe('orbital');
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  await expect
    .poll(() =>
      host!.querySelector('.field-family-editors [aria-label="Computed orbital normalization status"]'),
    )
    .not.toBeNull();

  const outputs = () => controller.committed.value!.outputs;
  const amplitudeView = controller.workspace.value.modes.living.views[0];
  const amplitudeRef = amplitudeView.subject;
  expect(kindOf(amplitudeRef)).toBe('complex');
  expect(drawnScalarReadings(amplitudeView)[0]).toMatchObject({ derive: [{ op: 'density' }] });
  expect(namedButton('Point probe').disabled).toBe(false);
  const amplitudeOutput = () =>
    outputs().find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(amplitudeRef));
  await expect.poll(() => amplitudeOutput()).toBeDefined();
  await page.screenshot({
    path: browserScreenshotPath('main-orbital-paused-start.png'),
    fullPage: false,
  });

  const densityChoice = show().options.find((option) =>
    option.textContent?.includes('Orbital probability density'),
  );
  expect(densityChoice).toBeDefined();
  show().choose(densityChoice!.value);
  await applied(controller);
  const densityRef = controller.workspace.value.modes.living.views[0].subject;
  const densityOutput = () =>
    outputs().find(({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(densityRef));
  if (kindOf(densityRef) !== 'scalar') {
    throw Error('Orbital density output must remain a scalar projection');
  }
  const densityControlsAtCurrentFrame = () => {
    const publication = controller.committed.value;
    const controls = controller.getDisplayControls(0);
    return publication &&
      controls &&
      controls.identity.generation.session === publication.generation.session &&
      controls.identity.generation.document === publication.generation.document &&
      controls.identity.generation.update === publication.generation.update
      ? controls
      : undefined;
  };
  expect(namedButton('Point probe').disabled).toBe(false);
  await expect.poll(() => densityOutput()).toBeDefined();
  await expect
    .poll(() => {
      const presented = controller.presentedScene(0)?.submitted.output;
      return presented && fieldRefKey(presented);
    })
    .toBe(fieldRefKey(densityRef));
  await expect.poll(() => densityControlsAtCurrentFrame()?.statistics.available).toBe(true);
  const t0 = controller.committed.value!.time;
  const densityStatisticsAtT0 = densityControlsAtCurrentFrame()!.statistics;
  expect(densityStatisticsAtT0.validCount).toBeGreaterThan(0);

  let steppedTicks = 0;
  const targetTicks = Math.round((2 - t0) * 60);
  while (steppedTicks < targetTicks) {
    const batch = Math.min(6, targetTicks - steppedTicks);
    for (let step = 0; step < batch; step++) {
      namedButton('Step').click();
    }
    steppedTicks += batch;
    await expect.poll(() => controller.committed.value?.time).toBeCloseTo(t0 + steppedTicks / 60, 7);
    await applied(controller);
  }
  expect(controller.committed.value?.time).toBeCloseTo(t0 + targetTicks / 60, 7);
  expect(controller.error.value).toBe('');
  await expect.poll(() => densityControlsAtCurrentFrame()?.statistics.available).toBe(true);
  const densityStatisticsAtT2 = densityControlsAtCurrentFrame()!.statistics;
  expect(densityStatisticsAtT2.validCount).toBeGreaterThan(0);
  expect([densityStatisticsAtT2.min, densityStatisticsAtT2.max]).not.toEqual([
    densityStatisticsAtT0.min,
    densityStatisticsAtT0.max,
  ]);
  expect(
    host.querySelector('.field-family-editors [aria-label="Computed orbital normalization status"]'),
  ).not.toBeNull();
  await page.screenshot({
    path: browserScreenshotPath('main-orbital-t2.png'),
    fullPage: false,
  });
}, 60_000);

test('a second view attaches lazily once, shares the scene clock and inspects its own output', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);

  const primaryCanvas = host.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')!;
  const secondViews = (workspace: typeof controller.workspace.value) => workspace.modes.living.views.slice(1);
  namedButton('Add view').click();
  await expect.poll(() => secondViews(controller.workspace.value)).toHaveLength(1);
  await expect.poll(() => secondViews(controller.acceptedView.workspace)).toHaveLength(1);
  const secondId = controller.workspace.value.modes.living.views[1].id;
  const secondStage = host.querySelector<HTMLElement>('[aria-label="Field canvas B"]')!;
  await expect.poll(() => secondStage.dataset.surfaceReady).toBe('true');
  await expect.poll(() => secondStage.getBoundingClientRect().width).toBeGreaterThan(0);
  const secondCanvas = secondStage.querySelector<HTMLCanvasElement>('canvas[aria-label="Rendered field"]')!;
  const primaryStage = host.querySelector<HTMLElement>('[aria-label="Field canvas A"]')!;
  expect(primaryStage.querySelector('canvas')).toBe(primaryCanvas);
  await withFailureContext(
    'second view attachment was acknowledged before visible layout',
    () => ({
      desiredViews: controller.workspace.value.modes.living.views.length,
      acceptedViews: controller.acceptedView.workspace.modes.living.views.length,
      secondReady: secondStage.dataset.surfaceReady,
      parentBounds: secondStage.parentElement?.getBoundingClientRect().toJSON(),
      secondBounds: secondStage.getBoundingClientRect().toJSON(),
      primaryBounds: primaryStage.getBoundingClientRect().toJSON(),
      canvasBounds: secondCanvas.getBoundingClientRect().toJSON(),
      gridClass: secondStage.parentElement?.parentElement?.className,
      ...runtimeSnapshot(controller),
    }),
    async () => {
      const primaryBounds = primaryStage.getBoundingClientRect();
      const secondBounds = secondStage.getBoundingClientRect();
      expect(primaryBounds.width).toBeGreaterThan(0);
      expect(secondBounds.width).toBeGreaterThan(0);
      expect(primaryBounds.right).toBeLessThanOrEqual(secondBounds.left + 1);
    },
  );

  // The new view is selected, so Show edits B and A keeps the output B was copied from.
  expect(controller.viewSelection).toEqual([secondId]);
  const firstRef = controller.workspace.value.modes.living.views[0].subject;
  const preview = show();
  const alternativeOutput = preview.options.find(
    (option) => option.value !== preview.value && !option.disabled,
  );
  expect(alternativeOutput).toBeDefined();
  preview.choose(alternativeOutput!.value);
  await expect
    .poll(() => fieldRefKey(controller.workspace.value.modes.living.views[1].subject))
    .not.toBe(fieldRefKey(firstRef));
  const secondRef = controller.workspace.value.modes.living.views[1].subject;
  expect(fieldRefKey(controller.workspace.value.modes.living.views[0].subject)).toBe(fieldRefKey(firstRef));
  await expect
    .poll(
      () =>
        fieldRefKey(controller.acceptedView.workspace.modes.living.views[1].subject) ===
          fieldRefKey(secondRef) &&
        [firstRef, secondRef].every((ref) =>
          controller.acceptedView.commit?.outputs.some(
            ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(ref),
          ),
        ),
    )
    .toBe(true);
  expect(controller.error.value).toBe('');

  namedButton('Inspect').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  const inspectCalls: { cell: readonly [number, number]; view: number }[] = [];
  const inspectCell = controller.inspectCell.bind(controller);
  controller.inspectCell = (cell, view) => {
    inspectCalls.push({ cell, view });
    inspectCell(cell, view);
  };
  const bounds = secondStage.getBoundingClientRect();
  secondStage.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      pointerId: 81,
      clientX: bounds.left + bounds.width * 0.5,
      clientY: bounds.top + bounds.height * 0.5,
    }),
  );
  await withFailureContext(
    'second view inspection did not become accepted for the inspected view',
    () => ({
      inspectCalls,
      desiredInspection: controller.workspace.value.modes.living.inspectedCell,
      acceptedInspection: controller.acceptedView.workspace.modes.living.inspectedCell,
      cell: controller.cell.value,
      ...runtimeSnapshot(controller),
    }),
    async () => {
      await expect.poll(() => inspectCalls.length).toBe(1);
      expect(inspectCalls[0].view).toBe(secondId);
      await expect
        .poll(() => controller.acceptedView.workspace.modes.living.inspectedCell?.view)
        .toBe(secondId);
      await applied(controller);
    },
  );
  expect(controller.error.value).toBe('');
  await expect
    .poll(() => (controller.cell.value ? fieldRefKey(controller.cell.value.output) : null))
    .toBe(fieldRefKey(secondRef));
  expect(host.querySelector('[aria-label="Cell inspector"]')?.textContent).toContain('View B');

  await page.screenshot({
    path: browserScreenshotPath('main-comparison-desktop.png'),
    fullPage: false,
  });
  const t0 = controller.committed.value!.time;
  namedButton('Step').click();
  await expect.poll(() => controller.committed.value?.time).toBeCloseTo(t0 + 1 / 60, 8);
  await applied(controller);
  expect(primaryStage.querySelector('canvas')).toBe(primaryCanvas);
  expect(secondStage.querySelector('canvas')).toBe(secondCanvas);

  namedButton('Remove view').click();
  await expect.poll(() => secondViews(controller.workspace.value)).toHaveLength(0);
  await expect.poll(() => secondViews(controller.acceptedView.workspace)).toHaveLength(0);
  await expect.poll(() => host!.querySelector('[aria-label="Field canvas B"]')).toBeNull();
  expect(host.querySelector('[aria-label="Field canvas"]')).toBe(primaryStage);
  namedButton('Add view').click();
  await expect.poll(() => secondViews(controller.workspace.value)).toHaveLength(1);
  await expect.poll(() => secondViews(controller.acceptedView.workspace)).toHaveLength(1);
  const restoredStage = host.querySelector<HTMLElement>('[aria-label="Field canvas B"]')!;
  await expect.poll(() => restoredStage.dataset.surfaceReady).toBe('true');
  await expect.poll(() => restoredStage.getBoundingClientRect().width).toBeGreaterThan(0);
  // A removed view's canvas goes with it: the view added in its place draws on a fresh one.
  expect(restoredStage.querySelector('canvas')).not.toBe(secondCanvas);

  await page.viewport(390, 844);
  await expect.poll(() => host!.getBoundingClientRect().width).toBeLessThan(500);
  const narrowPrimary = primaryStage.getBoundingClientRect();
  const narrowSecond = restoredStage.getBoundingClientRect();
  expect(narrowSecond.top).toBeGreaterThanOrEqual(narrowPrimary.bottom);
  await page.screenshot({
    path: browserScreenshotPath('main-comparison-narrow.png'),
    fullPage: false,
  });
});

test('Living orbit paths follow the Look toggle and accepted committed poses', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('charge-dance');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  expect(controller.workspace.value.tool).toBe('pan');
  expect(host.querySelectorAll('svg [data-orbit-id]')).toHaveLength(0);

  labelInput('Orbit paths').click();
  await expect
    .poll(() => controller.acceptedView.workspace.modes.living.views[0].look.frame?.orbitPaths === true)
    .toBe(true);
  await applied(controller);
  const accepted = controller.acceptedView;
  const expected = planOrbitPaths({
    document: accepted.document,
    spatial: {
      poses: accepted.commit!.poses,
      update: accepted.commit!.generation.update,
      time: accepted.commit!.time,
    },
    experiments: {
      active: accepted.workspace.experiments.active,
      living: accepted.workspace.experiments.living,
    },
  });
  expect(expected.length).toBeGreaterThan(0);
  await expect
    .poll(() =>
      Array.from(host!.querySelectorAll<SVGElement>('svg [data-orbit-id]')).map(
        (path) => path.dataset.orbitId,
      ),
    )
    .toEqual(expected.map(({ id }) => id));

  labelInput('Orbit paths').click();
  await expect
    .poll(() => controller.acceptedView.workspace.modes.living.views[0].look.frame?.orbitPaths === true)
    .toBe(false);
  await expect.poll(() => host!.querySelectorAll('svg [data-orbit-id]')).toHaveLength(0);
});

test('Wind Tunnel X-ray and Alt-click use Speed while keeping the Pressure contour policy', async () => {
  await page.viewport(1440, 900);
  const initial = initialMainRecipe('grid-lbm-wind-tunnel');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);
  const view = () => activeView(controller.workspace.value, 0)!;
  const speed = viewThresholdQuantity(view())!;
  const pressure = layerOf(view().look, 'contours')?.quantity as FieldRef;
  expect(speed.derive).toEqual([{ op: 'magnitude' }]);
  expect(pressure).toMatchObject({ name: 'pressure' });
  const before = policyOf(view(), pressure);
  const other = () => activeView(controller.workspace.value, 1)!;
  const otherPolicies = other().policies;
  controller.handle({ kind: 'xray', views: [0], value: true });
  expect(controller.workspace.value.tool).toBe('pan');
  await applied(controller);
  expect(view().xray).toBe(true);
  expect(layerOf(view().look, 'analysis')?.hidden).not.toBe(true);

  const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas A"]')!;
  expect(stage).not.toBeNull();
  await expect
    .poll(() => Math.abs(viewRaster(controller).cssWidth - stage.getBoundingClientRect().width))
    .toBeLessThan(1);
  const world = { x: 0.2, y: 0.55 };
  const value = await controller.readValueAt(0, [world.x, world.y], 'threshold');
  expect(value).not.toBeNull();
  const altGesture = (dx = 0) => {
    const css = viewWorldToCss(
      createViewTransform(controller.acceptedView.workspace.camera, viewRaster(controller)),
      world,
    );
    const bounds = stage.getBoundingClientRect();
    for (const type of dx ? ['pointerdown', 'pointermove', 'pointerup'] : ['pointerdown', 'pointerup']) {
      stage.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 92,
          button: 0,
          altKey: true,
          clientX: bounds.left + css.x + (type === 'pointerdown' ? 0 : dx),
          clientY: bounds.top + css.y,
        }),
      );
    }
  };
  const camera = controller.workspace.value.camera;
  altGesture(20);
  expect(controller.workspace.value.camera.x).not.toBe(camera.x);
  expect(policyOf(view(), speed).autoThreshold).toBe(true);
  controller.setWorkspace({ ...controller.workspace.value, camera });
  await applied(controller);
  altGesture();
  await expect.poll(() => policyOf(view(), speed).threshold).toBeCloseTo(value!, 5);
  expect(policyOf(view(), speed).autoThreshold).toBe(false);
  expect(policyOf(view(), pressure)).toEqual(before);
  expect(other().policies).toBe(otherPolicies);

  let finish!: (value: number) => void;
  const pending = new Promise<number>((resolve) => (finish = resolve));
  const read = vi.spyOn(controller, 'readValueAt').mockReturnValueOnce(pending);
  try {
    altGesture();
    expect(read).toHaveBeenCalled();
    controller.handle({ kind: 'threshold-quantity', views: [0], quantity: pressure });
    finish(0.91);
    await pending;
    await applied(controller);
    expect(policyOf(view(), speed).threshold).toBeCloseTo(value!, 5);
    expect(policyOf(view(), pressure)).toEqual(before);
    expect(other().policies).toBe(otherPolicies);
  } finally {
    read.mockRestore();
  }

  const analysis = layerOf(view().look, 'analysis');
  controller.handle({ kind: 'xray', views: [0], value: false });
  await applied(controller);
  expect(view().xray).toBeUndefined();
  expect(layerOf(view().look, 'analysis')).toEqual(analysis);
});

test('Wind Tunnel point, cursor and line probe follow the drawn scalar quantities', async () => {
  await page.viewport(1440, 900);
  const initial = initialMainRecipe('grid-lbm-wind-tunnel');
  const first = initial.workspace.modes.living.views[0]!;
  const [speed, pressure] = drawnScalarReadings(first);
  const position = [0.2, 0.55] as const;
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
    probes: {
      point: { view: first.id, position },
      line: { view: first.id, start: [0.1, 0.55], end: [0.5, 0.55] },
      recording: false,
    },
  };
  expect(speed?.derive).toEqual([{ op: 'magnitude' }]);
  expect(pressure).toMatchObject({ name: 'pressure' });
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const { controller } = mounted;
  await controller.ready;
  await applied(controller);

  const expected = new Map<string, number>();
  for (const quantity of [speed!, pressure!]) {
    controller.handle({ kind: 'threshold-quantity', views: [first.id], quantity });
    await applied(controller);
    const value = await controller.readValueAt(first.id, position, 'threshold');
    expect(value).not.toBeNull();
    expected.set(fieldRefKey(quantity), value!);
  }
  await expect.poll(() => controller.pointReadings.value.size).toBe(2);
  for (const [key, value] of expected) {
    expect(controller.pointReadings.value.get(key)?.value).toBeCloseTo(value, 5);
  }
  await expect.poll(() => controller.lineReading.value?.values.length).toBeGreaterThan(0);

  namedButton('Hide panel').click();
  const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas A"]')!;
  const point = stage.querySelector('[aria-label="Point probe readout"]')!;
  const line = stage.querySelector('[aria-label="Line probe readout"]')!;
  expect(point.textContent).toMatch(/speed.*pressure/i);
  const profile = line.querySelector('svg[role="img"]')!;
  expect(profile.getAttribute('aria-label')).toMatch(/speed/i);
  const picker = line.querySelector('select')!;
  picker.value = fieldRefKey(pressure!);
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  await applied(controller);
  expect(lineProbeQuantity(controller.workspace.value)).toEqual(pressure);
  await expect
    .poll(() => line.querySelector('svg[role="img"]')?.getAttribute('aria-label'))
    .toMatch(/pressure/i);
  expect(controller.pointReadings.value.size).toBe(2);

  const css = viewWorldToCss(
    createViewTransform(controller.acceptedView.workspace.camera, viewRaster(controller)),
    {
      x: position[0],
      y: position[1],
    },
  );
  const bounds = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new PointerEvent('pointermove', {
      bubbles: true,
      pointerId: 71,
      clientX: bounds.left + css.x,
      clientY: bounds.top + css.y,
    }),
  );
  await expect.poll(() => controller.cursorValue.value?.values.size).toBe(2);
  const cursor = stage.querySelector('.cursor-readout')!;
  expect(cursor.textContent).toMatch(/speed.*pressure/i);
  for (const [key, value] of expected) {
    expect(controller.cursorValue.value?.values.get(key)).toBeCloseTo(value, 5);
  }

  controller.handle({ kind: 'threshold-quantity', views: [first.id], quantity: speed! });
  controller.setProbes({ ...controller.workspace.value.probes, recording: true });
  await applied(controller);
  namedButton('Step').click();
  await applied(controller);
  await expect.poll(() => controller.pointHistory.value.length).toBeGreaterThan(0);
  const recordedSpeed = await controller.readValueAt(first.id, position, 'threshold');
  expect(recordedSpeed).not.toBeNull();
  expect(controller.pointHistory.value.at(-1)?.value).toBeCloseTo(recordedSpeed!, 5);
  const oldPressure = controller.pointReadings.value.get(fieldRefKey(pressure!))!.generation.update;
  controller.handle({ kind: 'playing', value: true });
  await expect
    .poll(() => controller.pointReadings.value.get(fieldRefKey(pressure!))?.generation.update ?? 0, {
      timeout: 10_000,
    })
    .toBeGreaterThan(oldPressure);
  controller.handle({ kind: 'playing', value: false });
  await applied(controller);

  await page.screenshot({ path: browserScreenshotPath('wind-tunnel-probes-1440.png') });
  await page.viewport(1180, 900);
  await expect
    .poll(() => Math.abs(viewRaster(controller).cssWidth - stage.getBoundingClientRect().width))
    .toBeLessThan(1);
  await page.screenshot({ path: browserScreenshotPath('wind-tunnel-probes-1180.png') });

  const handle = stage.querySelector<HTMLButtonElement>('[aria-label="Move point probe"]')!;
  const read = vi.spyOn(controller, 'readValueAt');
  const at = handle.getBoundingClientRect();
  for (const type of ['pointerdown', 'pointerup']) {
    handle.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 93,
        button: 0,
        altKey: true,
        clientX: at.left + 8,
        clientY: at.top + 8,
      }),
    );
  }
  await expect.poll(() => read.mock.calls.length).toBe(1);
  read.mockRestore();

  const pane = stage.getBoundingClientRect();
  const rendered = viewRaster(controller);
  const expectedEdge = viewWorldToCss(
    createViewTransform(controller.acceptedView.workspace.camera, rendered),
    { x: position[0], y: position[1] },
  );
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
    handle.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 94,
        button: 0,
        clientX: type === 'pointerdown' ? at.left + 8 : pane.left - 40,
        clientY: pane.top + (expectedEdge.y * pane.height) / rendered.cssHeight,
      }),
    );
  }
  const moved = controller.workspace.value.probes.point!.position;
  const screenPoint = viewWorldToCss(
    createViewTransform(controller.acceptedView.workspace.camera, rendered),
    { x: moved[0], y: moved[1] },
  );
  expect(screenPoint.x).toBeCloseTo(0, 5);

  controller.handle({
    kind: 'look-settings',
    views: [first.id],
    changes: { layers: { contours: { hidden: true } } },
  });
  await applied(controller);
  expect(controller.workspace.value.probes.line?.quantity).toBeUndefined();
  expect(lineProbeQuantity(controller.workspace.value)).toEqual(speed);
  await expect.poll(() => controller.pointReadings.value.has(fieldRefKey(pressure!))).toBe(false);
  const removePoint = point.querySelector('button')!;
  removePoint.click();
  await expect.poll(() => controller.workspace.value.probes.point).toBeNull();
  expect(controller.workspace.value.probes.line).not.toBeNull();
});

test('point and line tools create workspace probes through view coordinates and reset line placement', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  const output =
    controller.acceptedView.workspace.modes[controller.acceptedView.workspace.experiments.active].views[0]
      .subject;
  expect(kindOf(output)).toBe('scalar');
  expect(namedButton('Point probe').disabled).toBe(false);

  namedButton('Point probe').click();
  await expect.poll(() => controller.workspace.value.probes.point).not.toBeNull();
  expect(controller.workspace.value.probes.point).toEqual({ view: 0, position: [0.5, 0.5] });
  const stage = host.querySelector<HTMLElement>('[aria-label="Field canvas"]')!;
  // The resize redraw is idle work, outside busy: wait for the presented raster to match the stage.
  await expect
    .poll(() => Math.abs(viewRaster(controller).cssWidth - stage.getBoundingClientRect().width))
    .toBeLessThan(1);
  const cssAt = (x: number, y: number) => {
    const accepted = controller.acceptedView;
    const raster = viewRaster(controller);
    const transform = createViewTransform(accepted.workspace.camera, {
      ...raster,
    });
    return viewWorldToCss(transform, { x, y });
  };
  const clickWorld = (x: number, y: number) => {
    const css = cssAt(x, y);
    const bounds = stage.getBoundingClientRect();
    stage.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 91,
        button: 0,
        clientX: bounds.left + css.x,
        clientY: bounds.top + css.y,
      }),
    );
  };
  clickWorld(0.23, 0.71);
  await expect.poll(() => controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.23, 12);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(0.71, 12);
  const pointMarker = () => host!.querySelector<SVGCircleElement>('.explorer-probe-point');
  await expect.poll(() => pointMarker()).not.toBeNull();
  expect(Number(pointMarker()!.getAttribute('cx'))).toBeCloseTo(cssAt(0.23, 0.71).x, 3);
  expect(Number(pointMarker()!.getAttribute('cy'))).toBeCloseTo(cssAt(0.23, 0.71).y, 3);
  await applied(controller);
  // A probe is no longer confined to the unit square.
  clickWorld(1.1, 0.4);
  await expect.poll(() => controller.workspace.value.probes.point?.position[0]).toBeCloseTo(1.1, 12);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(0.4, 12);
  clickWorld(0.23, 0.71);
  await expect.poll(() => controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.23, 12);
  await applied(controller);

  // Alt-click sets the threshold to the field's value at the click, unticks Auto level and moves no probe.
  const shownPolicy = () => {
    const workspace = controller.workspace.value,
      view = workspace.modes[workspace.experiments.active].views[0];
    return subjectPolicy(view);
  };
  const altClickWorld = (x: number, y: number) => {
    const css = cssAt(x, y),
      bounds = stage.getBoundingClientRect();
    for (const type of ['pointerdown', 'pointerup']) {
      stage.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 92,
          button: 0,
          altKey: true,
          clientX: bounds.left + css.x,
          clientY: bounds.top + css.y,
        }),
      );
    }
  };
  if (controller.workspace.value.playback.playing) {
    namedButton('Pause').click();
  }
  await expect.poll(() => controller.acceptedView.workspace.playback.playing).toBe(false);
  await applied(controller);
  await expect.poll(() => controller.pointReading.value).not.toBeNull();
  const probeReadingAt = async (x: number, y: number) => {
    clickWorld(x, y);
    await expect.poll(() => controller.workspace.value.probes.point?.position[0]).toBeCloseTo(x, 12);
    await applied(controller);
    await expect
      .poll(() => controller.pointReading.value?.generation)
      .toEqual(controller.committed.value!.generation);
    return controller.pointReading.value!.value!;
  };
  // Read the values first with the probe, then Alt-click away from where the probe ends up.
  const valueAtElsewhere = await probeReadingAt(0.6, 0.3);
  const valueAtInspect = await probeReadingAt(0.35, 0.55);
  clickWorld(0.23, 0.71);
  await expect.poll(() => controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.23, 12);
  await applied(controller);
  altClickWorld(0.6, 0.3);
  await expect.poll(() => shownPolicy()?.autoThreshold).toBe(false);
  expect(shownPolicy()?.rangeMode).toBe('manual');
  expect(shownPolicy()?.threshold).toBeCloseTo(valueAtElsewhere, 5);
  expect(controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.23, 12);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(0.71, 12);
  // Inspect takes the same Alt-click.
  namedButton('Inspect').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  altClickWorld(0.35, 0.55);
  await expect.poll(() => shownPolicy()?.threshold).toBeCloseTo(valueAtInspect, 5);
  expect(shownPolicy()?.autoThreshold).toBe(false);

  // Outside a typed range, Alt-click widens the range just enough to hold the value (fx-m11pm).
  const typed = { min: valueAtInspect + 0.001, max: valueAtInspect + 0.002 };
  controller.setScalarBounds([0], typed);
  await expect.poll(() => shownPolicy()?.bounds).toEqual(typed);
  altClickWorld(0.6, 0.3);
  await expect.poll(() => shownPolicy()?.threshold).toBeCloseTo(valueAtElsewhere, 5);
  expect(shownPolicy()?.bounds.min).toBeCloseTo(Math.min(typed.min, valueAtElsewhere), 5);
  expect(shownPolicy()?.bounds.max).toBeCloseTo(Math.max(typed.max, valueAtElsewhere), 5);
  expect(shownPolicy()?.rangeMode).toBe('manual');

  namedButton('Line probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('line');
  expect(controller.workspace.value.probes.line).toEqual({ view: 0, start: [0, 0.5], end: [1, 0.5] });
  expect(controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.23, 12);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(0.71, 12);
  expect(controller.workspace.value.probes.recording).toBe(false);

  clickWorld(0.2, 0.3);
  await expect
    .poll(() => host!.querySelector('.explorer-probe-overlay')?.getAttribute('data-line-start'))
    .toBe('true');
  namedButton('Pan').click();
  await expect
    .poll(() => host!.querySelector('.explorer-probe-overlay')?.getAttribute('data-line-start'))
    .toBe('false');
  namedButton('Line probe').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('line');
  clickWorld(0.2, 0.3);
  await expect
    .poll(() => host!.querySelector('.explorer-probe-overlay')?.getAttribute('data-line-start'))
    .toBe('true');
  clickWorld(0.8, 0.7);
  await expect.poll(() => controller.workspace.value.probes.line).toMatchObject({ view: 0 });
  expect(controller.workspace.value.probes.line?.start[0]).toBeCloseTo(0.2, 12);
  expect(controller.workspace.value.probes.line?.start[1]).toBeCloseTo(0.3, 12);
  expect(controller.workspace.value.probes.line?.end[0]).toBeCloseTo(0.8, 12);
  expect(controller.workspace.value.probes.line?.end[1]).toBeCloseTo(0.7, 12);
  expect(controller.workspace.value.probes.point?.position[0]).toBeCloseTo(0.23, 12);
  expect(controller.workspace.value.probes.point?.position[1]).toBeCloseTo(0.71, 12);
  expect(controller.workspace.value.probes.recording).toBe(false);
  const lineGeometry = () => host!.querySelector<SVGLineElement>('.explorer-probe-line');
  await expect.poll(() => lineGeometry()).not.toBeNull();
  expect(Number(lineGeometry()!.getAttribute('x1'))).toBeCloseTo(cssAt(0.2, 0.3).x, 3);
  expect(Number(lineGeometry()!.getAttribute('y1'))).toBeCloseTo(cssAt(0.2, 0.3).y, 3);
  expect(Number(lineGeometry()!.getAttribute('x2'))).toBeCloseTo(cssAt(0.8, 0.7).x, 3);
  expect(Number(lineGeometry()!.getAttribute('y2'))).toBeCloseTo(cssAt(0.8, 0.7).y, 3);
  await expect
    .poll(() => host!.querySelector('.explorer-probe-overlay')?.getAttribute('data-line-start'))
    .toBe('false');

  namedButton('Inspect').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  const capture = host.querySelector<HTMLButtonElement>('#field-probe-capture')!;
  expect(capture.disabled).toBe(false);
  namedButton('Clear measurements').click();
  await expect.poll(() => controller.pointReading.value).toBeNull();
  await expect.poll(() => controller.lineReading.value).toBeNull();
  expect(controller.workspace.value.probes.point).not.toBeNull();
  expect(controller.workspace.value.probes.line).not.toBeNull();
  expect(pointMarker()).not.toBeNull();
  expect(lineGeometry()).not.toBeNull();
  capture.click();
  await expect.poll(() => controller.pointReading.value).not.toBeNull();
  await expect.poll(() => controller.lineReading.value).not.toBeNull();
  expect(Number.isFinite(controller.pointReading.value!.value)).toBe(true);
  expect(controller.pointReading.value!.generation).toEqual(controller.committed.value!.generation);
  expect(controller.lineReading.value!.values.length).toBeGreaterThan(1);
  expect(controller.lineReading.value!.generation).toEqual(controller.committed.value!.generation);
  const displayedPointValue = host.querySelector('#field-probe-point-reading')?.getAttribute('data-value');
  expect(Number.isFinite(Number(displayedPointValue))).toBe(true);
  const lineProfile = host.querySelector<SVGSVGElement>('#field-probe-line-profile');
  expect(Number(lineProfile?.dataset.count)).toBeGreaterThan(0);

  const recording = host.querySelector<HTMLInputElement>('#field-probe-record')!;
  recording.click();
  await expect.poll(() => controller.acceptedView.workspace.probes.recording).toBe(true);
  const tickBeforeRecording = controller.committed.value!.generation.update;
  namedButton('Step').click();
  await expect.poll(() => controller.committed.value?.generation.update).toBeGreaterThan(tickBeforeRecording);
  // Samples stay in the GPU ring until it fills or the stream closes, so stopping the recording publishes them.
  recording.click();
  await expect.poll(() => controller.acceptedView.workspace.probes.recording).toBe(false);
  await expect.poll(() => controller.pointHistory.value.length).toBeGreaterThan(0);
  const historyPlot = host.querySelector<SVGSVGElement>('#field-probe-point-history');
  expect(Number(historyPlot?.dataset.count)).toBe(controller.pointHistory.value.length);

  namedButton('Clear measurements').click();
  await expect.poll(() => controller.pointReading.value).toBeNull();
  await expect.poll(() => controller.lineReading.value).toBeNull();
  await expect.poll(() => controller.pointHistory.value).toEqual([]);
  expect(controller.workspace.value.probes.point).not.toBeNull();
  expect(controller.workspace.value.probes.line).not.toBeNull();
  expect(controller.workspace.value.probes.recording).toBe(false);
  expect(pointMarker()).not.toBeNull();
  expect(lineGeometry()).not.toBeNull();

  const stageBounds = stage.getBoundingClientRect();
  expect(stageBounds.width).toBeCloseTo(window.innerWidth, 0);
  expect(stageBounds.height).toBeCloseTo(window.innerHeight, 0);
});

test('Cell inspector hosts scalar probes and clears measurements without dropping probe intent', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);

  namedButton('Point probe').click();
  await expect.poll(() => controller.workspace.value.probes.point).not.toBeNull();
  await applied(controller);
  namedButton('Inspect').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('inspect');
  const inspector = host.querySelector('[aria-label="Cell inspector"]');
  expect(inspector?.querySelector('[aria-label="Scalar probes"]')).not.toBeNull();
  const capture = host.querySelector<HTMLButtonElement>('#field-probe-capture')!;
  expect(capture.disabled).toBe(false);
  capture.click();
  await expect.poll(() => controller.pointReading.value).not.toBeNull();
  await applied(controller);

  const recording = host.querySelector<HTMLInputElement>('#field-probe-record')!;
  recording.click();
  await expect.poll(() => controller.workspace.value.probes.recording).toBe(true);
  namedButton('Clear measurements').click();
  expect(controller.pointReading.value).toBeNull();
  expect(controller.lineReading.value).toBeNull();
  expect(controller.pointHistory.value).toEqual([]);
  expect(controller.workspace.value.probes.point).not.toBeNull();
  expect(controller.workspace.value.probes.recording).toBe(true);
});

test('Remix applies one accepted scalar edit and Undo restores its source values', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.canMutate).toBe(true);

  const sourceId = nodes(controller.acceptedView.document.root).find(
    (node): node is ScalarFieldObject =>
      node.kind === 'field' &&
      node.enabled &&
      node.producer.kind === 'influence' &&
      node.producer.formula !== 'custom' &&
      node.gain !== 0,
  )?.id;
  expect(sourceId).toBeDefined();
  const source = () => nodes(controller.acceptedView.document.root).find((node) => node.id === sourceId);
  const sourceGain = () => {
    const node = source();
    return node?.kind === 'field' ? node.gain : null;
  };
  const sourceOffset = () => {
    const node = source();
    return node?.kind === 'field' ? node.offset : null;
  };
  const before = source();
  expect(before?.kind).toBe('field');
  if (before?.kind !== 'field' || before.producer.kind !== 'influence') {
    throw Error('Expected an eligible scalar influence source');
  }
  const beforeGain = before.gain;
  const beforeOffset = before.offset;
  const beforeTime = controller.acceptedView.commit?.time;
  const paintedId = controller.acceptedView.workspace.experiments.painted;
  const paintedBefore = JSON.stringify(
    nodes(controller.acceptedView.document.root).find((node) => node.id === paintedId),
  );

  const mutateButton = namedButton('Mutate');
  expect(mutateButton.disabled).toBe(false);
  const random = vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((array) => {
    if (array instanceof Uint32Array) {
      array[0] = 42;
    }
    return array;
  });
  try {
    mutateButton.click();
  } finally {
    random.mockRestore();
  }

  await expect.poll(() => controller.mutateStatus.value).toBe('Applied Mutate 30% · Seed 42');
  expect(host.textContent).toContain('Applied Mutate 30% · Seed 42');
  await expect.poll(() => sourceGain()).not.toBe(beforeGain);
  expect(sourceOffset()).toBe(beforeOffset);
  expect(controller.acceptedView.commit?.time).toBe(beforeTime);
  expect(
    JSON.stringify(nodes(controller.acceptedView.document.root).find((node) => node.id === paintedId)),
  ).toBe(paintedBefore);

  expect(controller.canUndo).toBe(true);
  namedButton('Undo').click();
  await expect.poll(() => sourceGain()).toBe(beforeGain);
  expect(sourceOffset()).toBe(beforeOffset);
  expect(controller.error.value).toBe('');

  const fileInput = host.querySelector<HTMLInputElement>('[aria-label="Recipe JSON file"]')!;
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [new File([encodeFieldRecipe(initial.document, initial.workspace)], 'remix-reset.json')],
  });
  fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => host!.textContent).toContain('remix-reset.json ready to open');
  await openRecipeAndAwaitReplace(controller);
  expect(controller.mutateStatus.value).toBe('');
  await expect.poll(() => controller.replacementPending.value).toBe(false);
  expect(controller.acceptedView.workspace.modes.living.provenance).toEqual(
    initial.workspace.modes.living.provenance,
  );
  expect(controller.error.value).toBe('');
});

test('M mutates the selected source only, and one Undo restores it', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  const fields = () =>
    nodes(controller.acceptedView.document.root).filter(
      (node): node is ScalarFieldObject =>
        node.kind === 'field' &&
        node.enabled &&
        node.producer.kind === 'influence' &&
        node.producer.formula !== 'custom' &&
        node.gain !== 0,
    );
  const [target, other] = fields();
  expect(other).toBeDefined();
  const gains = () => new Map(fields().map((node) => [node.id, node.gain]));
  const before = gains();
  controller.selectObject(target.id);
  await expect.poll(() => controller.canMutate).toBe(true);
  await userEvent.keyboard('m');
  await expect.poll(() => controller.mutateStatus.value).toMatch(/^Applied Mutate 30% · Seed \d+$/);
  expect(gains().get(target.id)).not.toBe(before.get(target.id));
  expect(gains().get(other.id)).toBe(before.get(other.id));
  expect(controller.error.value).toBe('');
  await userEvent.keyboard('{Control>}z{/Control}');
  await expect.poll(() => gains().get(target.id)).toBe(before.get(target.id));
});

test('Sources Size edits a leaf, group, and mixed selection through spatial transforms', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  const livingId = initial.workspace.experiments.living;
  const living = nodes(initial.document.root).find((node) => node.id === livingId);
  expect(living?.kind).toBe('group');
  if (living?.kind !== 'group') {
    throw Error('Expected a retained Living group');
  }
  const livingNodes = nodes(living);
  const leaves = livingNodes.filter((node) => node.kind !== 'group');
  const sizeTargets = leaves.filter((node) => node.kind === 'field').slice(0, 2);
  const group = livingNodes.find((node) => node.kind === 'group' && node.id !== livingId);
  expect(sizeTargets).toHaveLength(2);
  expect(group).toBeDefined();
  const sizes = new Map([
    [sizeTargets[0].id, 0.2],
    [sizeTargets[1].id, 0.35],
  ]);
  const applyInitialSizes = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.kind === 'group') {
      return { ...node, children: node.children.map(applyInitialSizes) };
    }
    const size = sizes.get(node.id);
    return size === undefined ? node : { ...node, frame: { ...node.frame, size } };
  };
  initial.document = {
    ...initial.document,
    root: applyInitialSizes(initial.document.root) as typeof initial.document.root,
  };
  initial.workspace = {
    ...initial.workspace,
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');

  const selectedIds = () => controller.workspace.value.selection;
  const all = () => host!.querySelector<HTMLButtonElement>('.explorer-object-tree-footer button')!;
  if (all().textContent === 'Select all sources') {
    all().click();
    await expect.poll(() => selectedIds()).toHaveLength(leaves.length);
  }
  all().click();
  await expect.poll(() => selectedIds()).toEqual([]);

  const selectNode = async (node: FieldObjectDefinition, extend = false) => {
    const row = Array.from(host!.querySelectorAll<HTMLElement>('[role="treeitem"]')).find(
      (candidate) => candidate.getAttribute('aria-label') === node.name,
    );
    if (!row) {
      throw Error(`Missing source row '${node.name}'`);
    }
    row.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: extend }));
    await expect.poll(() => selectedIds()).toContain(node.id);
  };
  const sizeOf = (id: string) =>
    nodes(controller.acceptedView.document.root).find((node) => node.id === id)?.frame.size;
  const editSize = async (value: number) => {
    const input = host!.querySelector<HTMLInputElement>('#explorer-size');
    expect(input).toBeDefined();
    if (!input) {
      throw Error('Missing selected Source Size control');
    }
    input.focus();
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
  };

  const leaf = sizeTargets[0];
  await selectNode(leaf);
  const leafNext = 0.31;
  const singleSizeInput = host.querySelector<HTMLInputElement>('#explorer-size')!;
  expect(singleSizeInput.type).toBe('number');
  expect(host.querySelector('input[aria-label="Size slider"]')).not.toBeNull();
  await editSize(leafNext);
  await expect.poll(() => sizeOf(leaf.id)).toBe(leafNext);

  await selectNode(group!);
  const groupNext = 0.73;
  expect(host.querySelector<HTMLInputElement>('#explorer-size')?.type).toBe('number');
  await editSize(groupNext);
  await expect.poll(() => sizeOf(group!.id)).toBe(groupNext);

  await selectNode(sizeTargets[0]);
  await selectNode(sizeTargets[1], true);
  expect(host.querySelector('#explorer-size-value')?.textContent).toBe('Mixed values');
  const mixedBefore = sizeTargets.map(({ id }) => sizeOf(id));
  const commonSize = 0.42;
  await editSize(commonSize);
  await expect.poll(() => sizeOf(sizeTargets[0].id)).toBe(commonSize);
  await expect.poll(() => sizeOf(sizeTargets[1].id)).toBe(commonSize);
  expect(controller.canUndo).toBe(true);
  namedButton('Undo').click();
  await expect.poll(() => sizeTargets.map(({ id }) => sizeOf(id))).toEqual(mixedBefore);
  expect(controller.canRedo).toBe(true);
  namedButton('Redo').click();
  await expect.poll(() => sizeTargets.map(({ id }) => sizeOf(id))).toEqual([commonSize, commonSize]);
  expect(controller.error.value).toBe('');
});

// Firefox's GPU process crashed (fx-8w45) after explorers were unmounted while their canvas was still configured.
test('dispose unconfigures the WebGPU canvas while it is still in the document', async () => {
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host);
  await mounted.controller.ready;
  const connected: boolean[] = [];
  const unconfigure = GPUCanvasContext.prototype.unconfigure;
  vi.spyOn(GPUCanvasContext.prototype, 'unconfigure').mockImplementation(function (this: GPUCanvasContext) {
    connected.push((this.canvas as HTMLCanvasElement).isConnected);
    unconfigure.call(this);
  });
  mounted.dispose();
  mounted = undefined;
  vi.restoreAllMocks();
  expect(connected).toEqual([true]);
});

test('the B key shows its boost on the Speed control, a tap leaves a burst, and blur ends only a held press', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('charge-dance'));
  const controller = mounted.controller;
  await controller.ready;
  const speed = () => Number(labelInput('Speed').value);
  const key = (type: 'keydown' | 'keyup') =>
    window.dispatchEvent(new KeyboardEvent(type, { key: 'b', bubbles: true }));
  const before = speed();
  key('keydown');
  await expect.poll(speed).toBe(100);
  expect(controller.workspace.value.playback.speed).not.toBe(100);
  expect(controller.snapshotForRecipe().workspace.playback.speed).toBe(
    controller.workspace.value.playback.speed,
  );
  window.dispatchEvent(new Event('blur'));
  await expect.poll(speed).toBe(before);
  key('keyup');
  key('keydown');
  key('keyup');
  await expect.poll(speed).toBe(100);
  window.dispatchEvent(new Event('blur'));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(speed()).toBe(100);
});

test('picking Asymptotic decider in the Field panel sets the view policy and survives a recipe round trip', async () => {
  await page.viewport(1280, 900);
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe());
  const controller = mounted.controller;
  await controller.ready;
  const policy = () => {
    return subjectPolicy(controller.workspace.value.modes.living.views[0]);
  };
  const select = labelSelect('Ambiguous cells');
  expect(Array.from(select.options, (option) => option.textContent)).toContain('Asymptotic decider');
  select.value = 'decider';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await expect.poll(() => policy()?.ambiguity).toBe('decider');
  const snapshot = controller.snapshotForRecipe();
  const decoded = decodeFieldRecipe(encodeFieldRecipe(snapshot.document, snapshot.workspace));
  expect(subjectPolicy(decoded.workspace.modes.living.views[0])?.ambiguity).toBe('decider');
});

test("the Show picker lists a grid object's own solver outputs, so the fluid cylinder shows its Dye", async () => {
  await page.viewport(1280, 900);
  let controller!: ReturnType<typeof mountMainExplorer>['controller'];
  const previewLabels = () => show().options.map((option) => option.textContent?.trim() ?? '');
  const openGrid = async (id: string) => {
    mounted?.dispose();
    host?.remove();
    host = document.createElement('div');
    host.style.width = '100%';
    document.body.append(host);
    mounted = mountMainExplorer(host, initialMainRecipe(id));
    controller = mounted.controller;
    await controller.ready;
    const find = () => nodes(controller.acceptedView.document.root).find((node) => node.kind === 'grid');
    await expect.poll(find).toBeDefined();
    const grid = find()!;
    expect(controller.selectObject(grid.id)).toBe(true);
    return grid;
  };

  const wave = await openGrid('grid-double-slit');
  await expect
    .poll(() => previewLabels().filter((name) => name.startsWith(wave.name)))
    .toEqual(gridSolverRows.wave.outputs.map(({ label }) => `${wave.name} · ${label}`));

  const fluid = await openGrid('grid-fluid-cylinder');
  await expect
    .poll(() => previewLabels().filter((name) => name.startsWith(fluid.name)))
    .toEqual(
      // The Velocity flow also offers its speed, divergence and curl readings.
      ['Velocity', 'Velocity · speed', 'Velocity · divergence', 'Velocity · curl', 'Dye'].map(
        (label) => `${fluid.name} · ${label}`,
      ),
    );
  const preview = show();
  const dye = preview.options.find((option) => option.textContent?.trim() === `${fluid.name} · Dye`);
  expect(dye).toBeDefined();
  preview.choose(dye!.value);
  await expect
    .poll(() => controller.workspace.value.modes.living.views[0].subject)
    .toMatchObject({ object: fluid.id, output: 'value' });
  await expect
    .poll(() => controller.getDisplayControls(0)?.statistics.max ?? 0, { timeout: 15000 })
    .toBeGreaterThan(0);
  expect(controller.error.value).toBe('');
});

test('the second legend palette opens its own folded Contours controls', async () => {
  await page.viewport(1440, 900);
  const initial = initialMainRecipe('grid-lbm-wind-tunnel');
  const living = initial.workspace.modes.living;
  const first = living.views[0]!;
  const speed = { from: 'view', derive: [{ op: 'magnitude' }] } as const;
  const pressure: FieldRef = {
    object: first.subject.object,
    kind: 'scalar',
    output: 'named',
    name: 'pressure',
  };
  const look: Look = {
    layers: [
      { kind: 'field', quantity: speed, draw: 'palette' },
      { kind: 'contours', quantity: pressure, levels: {} },
    ],
    scales: [
      { quantity: speed, palette: 'magma' },
      { quantity: pressure, palette: 'berlin' },
    ],
    frame: { legend: true },
  };
  initial.workspace = {
    ...initial.workspace,
    playback: { ...initial.workspace.playback, playing: false },
    modes: {
      ...initial.workspace.modes,
      living: { ...living, views: [{ ...first, look, lookId: 'custom' }] },
    },
  };
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  await mounted.controller.ready;
  await applied(mounted.controller);
  const contours = host.querySelector<HTMLElement>('[aria-label="Contours layer"]')!;
  contours.querySelector('summary')!.click();
  await expect.poll(() => contours.querySelector('details')!.open).toBe(false);
  await page.getByRole('button', { name: /^Palette for .*pressure/i }).click();
  await page.getByRole('button', { name: 'Open in Look', exact: true }).click();
  await expect.poll(() => contours.querySelector('details')!.open).toBe(true);
  await expect
    .poll(() => {
      const focused = document.activeElement;
      return focused?.matches('button[role="combobox"][aria-label="Scalar palette"]') &&
        contours.contains(focused)
        ? focused.textContent
        : null;
    })
    .toBe('Berlin');
});

test('the scene browser stages a real pasted recipe before opening it', async () => {
  await page.viewport(1440, 900);
  host = document.createElement('div');
  document.body.append(host);
  mounted = mountMainExplorer(host, initialMainRecipe('droplets', 17));
  await mounted.controller.ready;
  await applied(mounted.controller);
  const recipe = initialMainRecipe('kaleido-droplets', 17);
  const link = createFieldRecipeLink(window.location.href, recipe.document, recipe.workspace);
  await page.getByRole('button', { name: 'Browse scenes', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Scene browser', exact: true });
  await browser.getByRole('button', { name: 'Your setups', exact: true }).click();
  const paste = browser.getByRole('textbox', { name: 'Paste recipe link' });
  await userEvent.click(paste);
  await paste.fill(link);
  await userEvent.keyboard('{Enter}');
  await expect.element(browser.getByText('Shared link ready to open')).toBeVisible();
  expect(mounted.controller.acceptedView.document.symmetry).toBeUndefined();
  await browser
    .getByRole('group', { name: 'Open recipe', exact: true })
    .getByRole('button', { name: 'Open recipe', exact: true })
    .click();
  await expect.poll(() => mounted!.controller.acceptedView.document.symmetry?.mirrors).toBe(6);
  await expect.element(browser).not.toBeInTheDocument();
});

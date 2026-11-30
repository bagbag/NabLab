import { afterEach, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { numberStep } from '../../app/number-step';
import { materializeSpatialDrag } from '../../app/spatial-drag-plan';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { fieldRefKey } from '../../model/field-output';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../../model/view-transform';
import { applied } from '../fixtures/frame-pump';
import { viewRaster } from '../fixtures/view-raster';

let host: HTMLDivElement | undefined;
let mounted: ReturnType<typeof mountMainExplorer> | undefined;

afterEach(() => {
  mounted?.dispose();
  host?.remove();
  mounted = undefined;
  host = undefined;
});

function namedButton(name: string) {
  const button = Array.from(host!.querySelectorAll('button')).find(
    (candidate) => candidate.textContent === name,
  );
  if (!button) {
    throw Error(`Missing button '${name}'`);
  }
  return button;
}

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

function nodes(node: FieldObjectDefinition): FieldObjectDefinition[] {
  return [node, ...(node.kind === 'group' ? node.children.flatMap(nodes) : [])];
}

function currentPlan(ids: readonly string[]) {
  const controller = mounted!.controller,
    accepted = controller.acceptedView,
    canvas = host!.querySelector<HTMLCanvasElement>('[aria-label="Rendered field"]')!;
  const view = createViewTransform(accepted.workspace.camera, {
    ...viewRaster(controller),
    width: canvas.width,
    height: canvas.height,
  });
  return {
    view,
    plan: planSpatialEdit({
      document: accepted.document,
      spatial: {
        poses: accepted.commit!.poses,
        update: accepted.commit!.generation.update,
        time: accepted.commit!.time,
      },
      selection: ids,
      view,
    })!,
  };
}

/** The stage of view `surface` (0 is A), labelled `Field canvas A`… once there are several views. */
function viewStage(surface: number) {
  return host!.querySelectorAll<HTMLElement>('[aria-label^="Field canvas"]')[surface]!;
}
function surfacePlan(ids: readonly string[], surface: number) {
  const controller = mounted!.controller,
    stage = viewStage(surface),
    canvas = stage.querySelector<HTMLCanvasElement>('canvas')!,
    bounds = stage.getBoundingClientRect(),
    view = createViewTransform(controller.acceptedView.workspace.camera, {
      cssWidth: bounds.width,
      cssHeight: bounds.height,
      width: canvas.width,
      height: canvas.height,
      // The open panel shifts the framing; the plan must use the view the app presents.
      insetRight: controller.presentedScene(surface)?.view.raster.insetRight,
    });
  return {
    stage,
    view,
    plan: planSpatialEdit({
      document: controller.acceptedView.document,
      spatial: {
        poses: controller.acceptedView.commit!.poses,
        update: controller.acceptedView.commit!.generation.update,
        time: controller.acceptedView.commit!.time,
      },
      selection: ids,
      view,
    })!,
  };
}

function authoredFrame(id: string) {
  const find = (node: FieldObjectDefinition): FieldObjectDefinition | undefined => {
    if (node.id === id) {
      return node;
    }
    return node.kind === 'group' ? node.children.map(find).find(Boolean) : undefined;
  };
  const target = find(mounted!.controller.acceptedView.document.root);
  if (!target) {
    throw Error(`Missing field object '${id}'`);
  }
  return target.frame;
}

function pointer(
  stage: HTMLElement,
  type: string,
  pointerId: number,
  x: number,
  y: number,
  modifiers: PointerEventInit = {},
) {
  stage.dispatchEvent(
    new PointerEvent(type, { bubbles: true, pointerId, button: 0, clientX: x, clientY: y, ...modifiers }),
  );
}

test('canvas spatial handles edit and replay accepted multi-root, leaf, and nested-group endpoints', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
  const accepted = controller.acceptedView,
    primaryOutput = accepted.workspace.viewState.views[0].subject,
    acceptedOutput = accepted.commit!.outputs.find(
      ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(primaryOutput),
    );
  expect(acceptedOutput?.appearanceAvailability).toBeDefined();
  expect(acceptedOutput!.appearanceAvailability!.sourceColors).toBeNull();
  const shading = labelSelect('Shading');
  for (const [value, appearance] of [
    ['source-colors', 'sourceColors'],
    ['wave-phase', 'wavePhase'],
  ] as const) {
    const option = shading.querySelector<HTMLOptionElement>(`option[value="${value}"]`),
      reason = acceptedOutput!.appearanceAvailability![appearance];
    expect(option).not.toBeNull();
    expect(option!.disabled).toBe(reason !== null);
    expect(option!.title).toBe(reason ?? '');
  }

  const living = controller.acceptedView.document.root;
  expect(living?.kind).toBe('group');
  if (living?.kind !== 'group') {
    throw Error('Expected the scene root group');
  }
  const leaves = nodes(living).filter(
      (node): node is Extract<FieldObjectDefinition, { kind: 'field' }> => node.kind === 'field',
    ),
    nested = nodes(living).find(
      (node): node is FieldGroupDefinition => node.kind === 'group' && node.id !== living.id,
    );
  expect(leaves.length).toBeGreaterThanOrEqual(2);
  expect(nested).toBeDefined();
  if (!nested) {
    throw Error('Expected a nested scene group');
  }

  controller.selectObject(leaves[0].id);
  controller.selectObject(leaves[1].id, { extend: true, selected: true });
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([leaves[0].id, leaves[1].id]);
  await applied(controller);
  expect(host.querySelector('.spatial-edit-overlay [data-handle-grip="move"]')).not.toBeNull();
  const beforeMove = currentPlan([leaves[0].id, leaves[1].id]),
    move = beforeMove.plan.handles.find((handle) => handle.kind === 'move')!;
  const beforeMoveFrames = new Map(beforeMove.plan.targets.map(({ id, worldFrame }) => [id, worldFrame]));
  const timeBefore = controller.acceptedView.commit!.time,
    stage = host.querySelector<HTMLElement>('[aria-label="Field canvas"]')!,
    stageBounds = stage.getBoundingClientRect(),
    moveStart = { x: stageBounds.left + move.css.x, y: stageBounds.top + move.css.y },
    moveEnd = { x: moveStart.x + 8, y: moveStart.y + 4 };
  pointer(stage, 'pointerdown', 40, moveStart.x, moveStart.y);
  pointer(stage, 'pointermove', 40, moveEnd.x, moveEnd.y);
  pointer(stage, 'pointerup', 40, moveEnd.x, moveEnd.y);
  await applied(controller);
  if (!controller.canUndo) {
    throw Error(
      `Move did not enter history: ${JSON.stringify({
        error: controller.error.value,
        selection: controller.acceptedView.workspace.selection,
        desiredSelection: controller.workspace.value.selection,
        acceptedTool: controller.acceptedView.workspace.tool,
        desiredTool: controller.workspace.value.tool,
        moveStart,
        moveEnd,
      })}`,
    );
  }
  const afterMove = currentPlan([leaves[0].id, leaves[1].id]);
  const moved = afterMove.plan.targets.map(({ id, worldFrame }) => ({
    x: worldFrame.x - beforeMoveFrames.get(id)!.x,
    y: worldFrame.y - beforeMoveFrames.get(id)!.y,
  }));
  expect(moved[0].x).toBeCloseTo(moved[1].x, 10);
  expect(moved[0].y).toBeCloseTo(moved[1].y, 10);
  expect(controller.acceptedView.commit!.time).toBe(timeBefore);
  const movedEndpoints = afterMove.plan.targets.map(({ id, authoredFrame }) => [
    id,
    authoredFrame.x,
    authoredFrame.y,
  ]);
  namedButton('Undo').click();
  await expect.poll(() => host!.querySelector('.explorer-toast')?.textContent).toBe('Undo: Move');
  await expect.poll(() => controller.canUndo).toBe(false);
  await applied(controller);
  const undoneMove = currentPlan([leaves[0].id, leaves[1].id]);
  expect(
    undoneMove.plan.targets.map(({ id, authoredFrame }) => [id, authoredFrame.x, authoredFrame.y]),
  ).toEqual(beforeMove.plan.targets.map(({ id, authoredFrame }) => [id, authoredFrame.x, authoredFrame.y]));
  expect(controller.acceptedView.commit!.time).toBe(timeBefore);
  namedButton('Redo').click();
  await expect.poll(() => controller.canRedo).toBe(false);
  await applied(controller);
  expect(
    currentPlan([leaves[0].id, leaves[1].id]).plan.targets.map(({ id, authoredFrame }) => [
      id,
      authoredFrame.x,
      authoredFrame.y,
    ]),
  ).toEqual(movedEndpoints);

  const beforeCancel = controller.acceptedView,
    cancelPlan = currentPlan([leaves[0].id, leaves[1].id]),
    cancelHandle = cancelPlan.plan.handles.find((handle) => handle.kind === 'move')!,
    cancelStart = {
      x: stageBounds.left + cancelHandle.css.x,
      y: stageBounds.top + cancelHandle.css.y,
    },
    acceptedSample = { x: cancelStart.x + 5, y: cancelStart.y + 2 },
    droppedSample = { x: cancelStart.x + 15, y: cancelStart.y + 4 },
    eventLogicalPoint = (client: { x: number; y: number }) => {
      const scaleX = cancelPlan.view.raster.cssWidth / stageBounds.width,
        scaleY = cancelPlan.view.raster.cssHeight / stageBounds.height;
      return {
        x: (client.x - stageBounds.left) * scaleX,
        y: (client.y - stageBounds.top) * scaleY,
      };
    },
    acceptedWorldStart = viewCssToWorld(cancelPlan.view, eventLogicalPoint(cancelStart)),
    acceptedWorldEnd = viewCssToWorld(cancelPlan.view, eventLogicalPoint(acceptedSample)),
    expectedPrefix = applyFieldEdits(
      beforeCancel.document,
      materializeSpatialDrag(
        {
          document: beforeCancel.document,
          spatial: {
            poses: beforeCancel.commit!.poses,
            update: beforeCancel.commit!.generation.update,
            time: beforeCancel.commit!.time,
          },
          selection: [leaves[0].id, leaves[1].id],
          view: cancelPlan.view,
        },
        {
          kind: 'move',
          worldDelta: {
            x: acceptedWorldEnd.x - acceptedWorldStart.x,
            y: acceptedWorldEnd.y - acceptedWorldStart.y,
          },
        },
      ).operations,
    ).document;
  pointer(stage, 'pointerdown', 43, cancelStart.x, cancelStart.y);
  pointer(stage, 'pointermove', 43, acceptedSample.x, acceptedSample.y);
  pointer(stage, 'pointermove', 43, droppedSample.x, droppedSample.y);
  pointer(stage, 'pointercancel', 43, droppedSample.x, droppedSample.y);
  await applied(controller);
  await expect.poll(() => controller.canUndo).toBe(true);
  for (const id of [leaves[0].id, leaves[1].id]) {
    const expected = nodes(expectedPrefix.root).find((node) => node.id === id)!,
      acceptedNode = nodes(controller.acceptedView.document.root).find((node) => node.id === id)!;
    expect(acceptedNode.frame).toEqual(expected.frame);
  }
  expect(controller.acceptedView.commit!.time).toBe(timeBefore);
  namedButton('Undo').click();
  await applied(controller);
  expect(
    currentPlan([leaves[0].id, leaves[1].id]).plan.targets.map(({ id, authoredFrame }) => [
      id,
      authoredFrame.x,
      authoredFrame.y,
    ]),
  ).toEqual(movedEndpoints);

  controller.selectObject(leaves[0].id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([leaves[0].id]);
  await applied(controller);
  const beforeSize = currentPlan([leaves[0].id]),
    sizeHandle = beforeSize.plan.handles.find((handle) => handle.kind === 'size')!,
    center = beforeSize.plan.centerCss!,
    sizeVector = { x: sizeHandle.css.x - center.x, y: sizeHandle.css.y - center.y },
    sizeStart = { x: stageBounds.left + sizeHandle.css.x, y: stageBounds.top + sizeHandle.css.y },
    sizeEnd = {
      x: stageBounds.left + center.x + sizeVector.x * 1.2,
      y: stageBounds.top + center.y + sizeVector.y * 1.2,
    },
    oldSize = beforeSize.plan.targets[0].authoredFrame.size;
  pointer(stage, 'pointerdown', 41, sizeStart.x, sizeStart.y);
  pointer(stage, 'pointermove', 41, sizeEnd.x, sizeEnd.y);
  pointer(stage, 'pointerup', 41, sizeEnd.x, sizeEnd.y);
  await expect.poll(() => controller.acceptedView.document.root).not.toEqual(initial.document.root);
  await applied(controller);
  const sized = nodes(controller.acceptedView.document.root).find((node) => node.id === leaves[0].id)!;
  expect(sized.frame.size).toBeGreaterThan(oldSize);
  const sizedValue = sized.frame.size,
    sizeTime = controller.acceptedView.commit!.time;
  namedButton('Undo').click();
  await expect
    .poll(
      () => nodes(controller.acceptedView.document.root).find((node) => node.id === leaves[0].id)?.frame.size,
    )
    .toBe(oldSize);
  await applied(controller);
  expect(controller.acceptedView.commit!.time).toBe(sizeTime);
  namedButton('Redo').click();
  await expect
    .poll(
      () => nodes(controller.acceptedView.document.root).find((node) => node.id === leaves[0].id)?.frame.size,
    )
    .toBe(sizedValue);
  await applied(controller);

  controller.selectObject(nested.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([nested.id]);
  await applied(controller);
  const nestedBeforeRotate = nodes(controller.acceptedView.document.root).find(
    (node) => node.id === nested.id,
  );
  expect(nestedBeforeRotate?.kind).toBe('group');
  if (nestedBeforeRotate?.kind !== 'group') {
    throw Error('Expected current nested group');
  }
  const beforeRotate = currentPlan([nested.id]),
    rotateHandle = beforeRotate.plan.handles.find((handle) => handle.kind === 'rotate')!,
    centerWorld = beforeRotate.plan.centerWorld!,
    handleWorld = viewCssToWorld(beforeRotate.view, rotateHandle.css),
    initialVector = { x: handleWorld.x - centerWorld.x, y: handleWorld.y - centerWorld.y },
    angle = Math.atan2(initialVector.y, initialVector.x) + 0.16,
    endWorld = {
      x: centerWorld.x + Math.hypot(initialVector.x, initialVector.y) * Math.cos(angle),
      y: centerWorld.y + Math.hypot(initialVector.x, initialVector.y) * Math.sin(angle),
    },
    endCss = viewWorldToCss(beforeRotate.view, endWorld),
    rotateStart = {
      x: stageBounds.left + rotateHandle.css.x,
      y: stageBounds.top + rotateHandle.css.y,
    },
    rotateEnd = { x: stageBounds.left + endCss.x, y: stageBounds.top + endCss.y },
    childFrames = nodes(nestedBeforeRotate)
      .filter((node) => node.id !== nestedBeforeRotate.id)
      .map(({ id, frame }) => [id, frame]);
  pointer(stage, 'pointerdown', 42, rotateStart.x, rotateStart.y);
  pointer(stage, 'pointermove', 42, rotateEnd.x, rotateEnd.y);
  pointer(stage, 'pointerup', 42, rotateEnd.x, rotateEnd.y);
  await expect
    .poll(
      () =>
        nodes(controller.acceptedView.document.root).find((node) => node.id === nested.id)?.frame.rotation,
    )
    .not.toBe(beforeRotate.plan.targets[0].authoredFrame.rotation);
  await applied(controller);
  expect(
    nodes(controller.acceptedView.document.root)
      .filter((node) => childFrames.some(([id]) => id === node.id))
      .map(({ id, frame }) => [id, frame]),
  ).toEqual(childFrames);
  const rotatedValue = nodes(controller.acceptedView.document.root).find((node) => node.id === nested.id)!
      .frame.rotation,
    rotateTime = controller.acceptedView.commit!.time;
  namedButton('Undo').click();
  await expect
    .poll(
      () =>
        nodes(controller.acceptedView.document.root).find((node) => node.id === nested.id)?.frame.rotation,
    )
    .toBe(beforeRotate.plan.targets[0].authoredFrame.rotation);
  await applied(controller);
  expect(controller.acceptedView.commit!.time).toBe(rotateTime);
  namedButton('Redo').click();
  await expect
    .poll(
      () =>
        nodes(controller.acceptedView.document.root).find((node) => node.id === nested.id)?.frame.rotation,
    )
    .toBe(rotatedValue);
  await applied(controller);
  expect(controller.error.value).toBe('');
});

test('comparison canvas edits shared spatial history through its own raster plan', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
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
  namedButton('Add view').click();
  await expect.poll(() => controller.acceptedView.workspace.viewState.views.length).toBe(2);
  const comparisonStage = viewStage(1);
  await expect.poll(() => comparisonStage.dataset.surfaceReady).toBe('true');

  const living = controller.acceptedView.document.root;
  expect(living?.kind).toBe('group');
  if (living?.kind !== 'group') {
    throw Error('Expected the scene root group');
  }
  const source = nodes(living).find(
    (node): node is Extract<FieldObjectDefinition, { kind: 'field' }> => node.kind === 'field',
  );
  expect(source).toBeDefined();
  if (!source) {
    throw Error('Expected a scene source');
  }
  controller.selectObject(source.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toContain(source.id);
  await expect.poll(() => comparisonStage.querySelector('.spatial-edit-overlay')).not.toBeNull();

  const before = authoredFrame(source.id),
    beforePrimary = surfacePlan([source.id], 0),
    beforeComparison = surfacePlan([source.id], 1),
    grip = beforeComparison.plan.handles.find((handle) => handle.kind === 'move')!;
  expect(beforeComparison.plan.handles.map((handle) => handle.kind)).toEqual(
    expect.arrayContaining(['move', 'size', 'rotate']),
  );
  expect(viewStage(0).querySelector('.spatial-edit-overlay')).not.toBeNull();
  expect(comparisonStage.querySelector('.spatial-edit-overlay')).not.toBeNull();
  const start = {
    x: beforeComparison.stage.getBoundingClientRect().left + grip.css.x,
    y: beforeComparison.stage.getBoundingClientRect().top + grip.css.y,
  };
  pointer(comparisonStage, 'pointerdown', 92, start.x, start.y);
  pointer(comparisonStage, 'pointermove', 92, start.x + 18, start.y + 6);
  pointer(comparisonStage, 'pointerup', 92, start.x + 18, start.y + 6);
  await expect.poll(() => controller.canUndo).toBe(true);
  await expect.poll(() => authoredFrame(source.id).x).not.toBe(before.x);

  const afterPrimary = surfacePlan([source.id], 0),
    afterComparison = surfacePlan([source.id], 1);
  expect(afterPrimary.plan.targets[0].authoredFrame.x).toBeCloseTo(
    afterComparison.plan.targets[0].authoredFrame.x,
    12,
  );
  expect(afterPrimary.plan.targets[0].worldFrame.x).not.toBe(beforePrimary.plan.targets[0].worldFrame.x);
  expect(afterComparison.plan.targets[0].worldFrame.x).not.toBe(
    beforeComparison.plan.targets[0].worldFrame.x,
  );

  namedButton('Undo').click();
  await expect.poll(() => authoredFrame(source.id).x).toBe(before.x);
  await expect.poll(() => controller.canUndo).toBe(false);
  namedButton('Redo').click();
  await expect.poll(() => authoredFrame(source.id).x).toBe(afterPrimary.plan.targets[0].authoredFrame.x);
  expect(controller.error.value).toBe('');
});

test('two surfaces share one active spatial pointer and one history gesture', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
  namedButton('Add view').click();
  await expect.poll(() => controller.acceptedView.workspace.viewState.views.length).toBe(2);
  const comparisonStage = viewStage(1);
  await expect.poll(() => comparisonStage.dataset.surfaceReady).toBe('true');
  const living = controller.acceptedView.document.root;
  if (living?.kind !== 'group') {
    throw Error('Expected the scene root group');
  }
  const source = nodes(living).find(
    (node): node is Extract<FieldObjectDefinition, { kind: 'field' }> => node.kind === 'field',
  );
  if (!source) {
    throw Error('Expected a scene source');
  }
  controller.selectObject(source.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toContain(source.id);

  const initialFrame = authoredFrame(source.id),
    firstPrimary = surfacePlan([source.id], 0),
    primaryGrip = firstPrimary.plan.handles.find((handle) => handle.kind === 'move')!,
    primaryBounds = firstPrimary.stage.getBoundingClientRect(),
    primaryStart = {
      x: primaryBounds.left + primaryGrip.css.x,
      y: primaryBounds.top + primaryGrip.css.y,
    };
  pointer(firstPrimary.stage, 'pointerdown', 101, primaryStart.x, primaryStart.y);
  pointer(firstPrimary.stage, 'pointermove', 101, primaryStart.x + 12, primaryStart.y);
  await expect.poll(() => authoredFrame(source.id).x).not.toBe(initialFrame.x);
  const firstAcceptedX = authoredFrame(source.id).x,
    secondComparison = surfacePlan([source.id], 1),
    comparisonGrip = secondComparison.plan.handles.find((handle) => handle.kind === 'move')!,
    comparisonBounds = secondComparison.stage.getBoundingClientRect(),
    comparisonStart = {
      x: comparisonBounds.left + comparisonGrip.css.x,
      y: comparisonBounds.top + comparisonGrip.css.y,
    };

  pointer(secondComparison.stage, 'pointerdown', 202, comparisonStart.x, comparisonStart.y);
  pointer(secondComparison.stage, 'pointermove', 202, comparisonStart.x + 16, comparisonStart.y);
  pointer(firstPrimary.stage, 'pointermove', 101, primaryStart.x + 24, primaryStart.y);
  await expect.poll(() => authoredFrame(source.id).x).not.toBe(firstAcceptedX);
  pointer(firstPrimary.stage, 'pointerup', 101, primaryStart.x + 24, primaryStart.y);
  pointer(secondComparison.stage, 'pointermove', 202, comparisonStart.x + 32, comparisonStart.y);
  await applied(controller);
  const finalX = authoredFrame(source.id).x;
  pointer(secondComparison.stage, 'pointerup', 202, comparisonStart.x + 32, comparisonStart.y);
  expect(controller.canUndo).toBe(true);

  namedButton('Undo').click();
  await expect.poll(() => authoredFrame(source.id).x).toBe(initialFrame.x);
  await expect.poll(() => controller.canUndo).toBe(false);
  expect(finalX).not.toBe(initialFrame.x);

  const nudgeFrom = surfacePlan([source.id], 0),
    wheelOn = surfacePlan([source.id], 1);
  const nudge = (repeat: boolean) =>
    nudgeFrom.stage.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', repeat, bubbles: true, cancelable: true }),
    );
  const immediatelyUndo = () =>
    nudgeFrom.stage.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
    );
  const movedX = initialFrame.x + 8 / nudgeFrom.view.pixelsPerWorld;
  nudgeFrom.stage.focus();
  expect(nudge(false)).toBe(false);
  // Give the first edit a turn to queue, then send a repeat before acceptance.
  await Promise.resolve();
  expect(nudge(true)).toBe(false);
  const wheelBounds = wheelOn.stage.getBoundingClientRect();
  wheelOn.stage.dispatchEvent(
    new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: wheelBounds.left + wheelOn.plan.centerCss!.x,
      clientY: wheelBounds.top + wheelOn.plan.centerCss!.y,
      deltaY: -60,
    }),
  );
  await expect.poll(() => authoredFrame(source.id).x).toBeCloseTo(movedX, 6);
  await expect.poll(() => authoredFrame(source.id).size).toBeCloseTo(initialFrame.size * Math.exp(0.09));
  immediatelyUndo();
  await expect.poll(() => authoredFrame(source.id).size).toBe(initialFrame.size);
  expect(authoredFrame(source.id).x).toBeCloseTo(movedX, 6);
  immediatelyUndo();
  await expect.poll(() => authoredFrame(source.id).x).toBe(initialFrame.x);

  // A spatial drag captures the pointer immediately and applies after the prior nudge burst.
  nudgeFrom.stage.focus();
  expect(nudge(false)).toBe(false);
  await Promise.resolve();
  expect(nudge(true)).toBe(false);
  const target = surfacePlan([source.id], 1),
    targetBounds = target.stage.getBoundingClientRect(),
    handle = target.plan.handles.find(({ kind }) => kind === 'move')!,
    x = targetBounds.left + handle.css.x,
    y = targetBounds.top + handle.css.y;
  pointer(target.stage, 'pointerdown', 303, x, y);
  pointer(target.stage, 'pointermove', 303, x + 12, y);
  pointer(target.stage, 'pointerup', 303, x + 12, y);
  await expect
    .poll(() => authoredFrame(source.id).x)
    .toBeCloseTo(movedX + 12 / target.view.pixelsPerWorld, 6);
  await expect.poll(() => controller.canUndo).toBe(true);
  immediatelyUndo();
  await expect.poll(() => authoredFrame(source.id).x).toBeCloseTo(movedX, 6);
  immediatelyUndo();
  await expect.poll(() => authoredFrame(source.id).x).toBe(initialFrame.x);
  const altDrag = surfacePlan([source.id], 1);
  const altBounds = altDrag.stage.getBoundingClientRect();
  const altX = altBounds.left + altDrag.plan.centerCss!.x;
  const altY = altBounds.top + altDrag.plan.centerCss!.y;
  const acceptedGain = () => {
    const target = nodes(controller.acceptedView.document.root).find(({ id }) => id === source.id);
    return target?.kind === 'field' ? target.gain : undefined;
  };
  nudgeFrom.stage.focus();
  expect(nudge(false)).toBe(false);
  await Promise.resolve();
  expect(nudge(true)).toBe(false);
  pointer(altDrag.stage, 'pointerdown', 404, altX, altY, { altKey: true });
  pointer(altDrag.stage, 'pointermove', 404, altX + 6, altY, { altKey: true });
  pointer(altDrag.stage, 'pointermove', 404, altX + 12, altY, { altKey: true });
  pointer(altDrag.stage, 'pointerup', 404, altX + 12, altY, { altKey: true });
  await expect.poll(acceptedGain).toBeCloseTo(source.gain + 2 * numberStep({}, source.gain).step);
  expect(authoredFrame(source.id).x).toBeCloseTo(movedX, 6);
  immediatelyUndo();
  await expect.poll(acceptedGain).toBe(source.gain);
  expect(authoredFrame(source.id).x).toBeCloseTo(movedX, 6);
  immediatelyUndo();
  await expect.poll(() => authoredFrame(source.id).x).toBe(initialFrame.x);
  expect(controller.error.value).toBe('');
});

test('Edit wheel and focused canvas keys adjust the selection with one Undo per burst', async () => {
  await page.viewport(1280, 900);
  const initial = initialMainRecipe('moving-dipole');
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await applied(controller);
  namedButton('Edit').click();
  const [source, otherSource] = nodes(initial.document.root).filter(({ kind }) => kind === 'field');
  controller.selectObject(source.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([source.id]);
  await applied(controller);

  const { stage, view, plan } = surfacePlan([source.id], 0);
  const baseline = authoredFrame(source.id);
  const beforeCamera = controller.workspace.value.camera;
  const gain = () => {
    const node = nodes(controller.acceptedView.document.root).find(({ id }) => id === source.id);
    if (node?.kind !== 'field') {
      throw Error('Missing selected source');
    }
    return node.gain;
  };
  const baselineGain = gain();
  const bounds = stage.getBoundingClientRect();
  const wheel = (at: { x: number; y: number }, modifiers: WheelEventInit = {}) =>
    stage.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: bounds.left + at.x,
        clientY: bounds.top + at.y,
        deltaY: -60,
        ...modifiers,
      }),
    );
  const undo = async (label: string, restored: () => void) => {
    await expect.poll(() => controller.undoLabel).toBe(label);
    namedButton('Undo').click();
    await expect.poll(() => controller.canUndo).toBe(false);
    restored();
  };
  const key = (key: string, repeat = false) =>
    stage.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
  const release = (key: string) => stage.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));

  wheel(plan.centerCss!);
  wheel(plan.centerCss!);
  await expect.poll(() => authoredFrame(source.id).size).toBeCloseTo(baseline.size * Math.exp(0.18));
  await undo('Size', () => expect(authoredFrame(source.id)).toEqual(baseline));
  namedButton('Redo').click();
  await expect.poll(() => authoredFrame(source.id).size).toBeCloseTo(baseline.size * Math.exp(0.18));
  await undo('Size', () => expect(authoredFrame(source.id)).toEqual(baseline));

  wheel(plan.centerCss!, { shiftKey: true });
  wheel(plan.centerCss!, { shiftKey: true });
  await expect.poll(gain).toBeGreaterThan(baselineGain);
  await undo('Strength', () => expect(gain()).toBe(baselineGain));
  expect(controller.workspace.value.camera).toEqual(beforeCamera);

  expect(plan.targets[0].motion.mode).toBe('orbit');
  const orbit = () => controller.acceptedView.commit!.poses[source.id].orbit!;
  const initialOrbit = orbit();
  const moveDistance = 12 / view.pixelsPerWorld;
  stage.focus();
  expect(document.activeElement).toBe(stage);
  expect(key('ArrowRight')).toBe(false);
  expect(key('ArrowRight', true)).toBe(false);
  await expect.poll(() => authoredFrame(source.id).x).toBeCloseTo(baseline.x + 8 / view.pixelsPerWorld, 6);
  expect(key('ArrowRight', true)).toBe(false);
  await expect.poll(() => authoredFrame(source.id).x).toBeCloseTo(baseline.x + moveDistance, 6);
  expect(orbit().cx).toBeCloseTo(initialOrbit.cx + moveDistance, 6);
  const beforeStep = controller.acceptedView.commit!.time;
  stage.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true }));
  await expect.poll(() => controller.acceptedView.commit!.time).toBeGreaterThan(beforeStep);
  const steppedOrbit = orbit();
  expect(steppedOrbit.phase).not.toBe(initialOrbit.phase);
  const steppedTime = controller.acceptedView.commit!.time;
  const otherPhase = controller.acceptedView.commit!.poses[otherSource.id].orbit!.phase;
  // The desktop can lose focus before keyup. That must still finish the held-key history entry.
  window.dispatchEvent(new Event('blur'));
  await undo('Move', () => {
    expect(authoredFrame(source.id)).toEqual(baseline);
    expect(orbit().cx).toBeCloseTo(initialOrbit.cx, 6);
    // Pose Undo restarts the edited object's motion from its restored authored setup.
    expect(orbit().phase).toBe(initialOrbit.phase);
    expect(controller.acceptedView.commit!.time).toBe(steppedTime);
    expect(controller.acceptedView.commit!.poses[otherSource.id].orbit!.phase).toBe(otherPhase);
  });

  stage.focus();
  expect(key('[')).toBe(false);
  expect(key('[', true)).toBe(false);
  release('[');
  stage.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
  );
  await expect.poll(() => controller.redoLabel).toBe('Rotate');
  expect(authoredFrame(source.id)).toEqual(baseline);
  namedButton('Redo').click();
  await expect.poll(() => authoredFrame(source.id).rotation).toBeCloseTo(baseline.rotation - Math.PI / 18);
  await undo('Rotate', () => expect(authoredFrame(source.id)).toEqual(baseline));
  expect(namedButton('Hide panel')).toBeTruthy();

  namedButton('Objects').click();
  const name = host.querySelector<HTMLInputElement>(
    '[aria-label="Object inspector"] input[aria-label="Source name"]',
  )!;
  name.focus();
  name.setSelectionRange(name.value.length, name.value.length);
  await userEvent.keyboard('{ArrowLeft}');
  expect(name.selectionStart).toBe(name.value.length - 1);
  expect(authoredFrame(source.id)).toEqual(baseline);

  namedButton('Pan').click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('pan');
  await applied(controller);
  const panPlan = surfacePlan([source.id], 0).plan;
  const panCamera = controller.workspace.value.camera;
  wheel(panPlan.centerCss!);
  await expect.poll(gain).toBeGreaterThan(baselineGain);
  await undo('Strength', () => expect(gain()).toBe(baselineGain));
  expect(controller.workspace.value.camera).toEqual(panCamera);

  const edit = namedButton('Edit');
  edit.focus();
  edit.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }));
  await expect.poll(() => namedButton('Show panel')).toBeTruthy();
  wheel({ x: 15, y: 15 });
  expect(controller.workspace.value.camera.zoom).toBeGreaterThan(beforeCamera.zoom);
  expect(authoredFrame(source.id)).toEqual(baseline);
  expect(controller.error.value).toBe('');
});

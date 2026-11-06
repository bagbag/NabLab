import { afterEach, expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { initialMainRecipe } from '../../app/main-controller';
import { mountMainExplorer } from '../../app/main-explorer';
import { materializeSpatialDrag } from '../../app/spatial-drag-plan';
import { planSpatialEdit } from '../../app/spatial-edit-plan';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { applyFieldEdits } from '../../model/field-edits';
import { fieldRefKey } from '../../model/field-output';
import { createViewTransform, viewCssToWorld, viewWorldToCss } from '../../model/view-transform';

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

function labelInput(name: string) {
  const label = Array.from(host!.querySelectorAll('label')).find((candidate) =>
    candidate.textContent?.startsWith(name),
  );
  const input = label?.querySelector('input');
  if (!input) {
    throw Error(`Missing input '${name}'`);
  }
  return input;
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
    ...controller.raster.value,
    width: canvas.width,
    height: canvas.height,
  });
  return {
    view,
    plan: planSpatialEdit({
      document: accepted.document,
      spatial: {
        poses: accepted.commit!.poses,
        tick: accepted.commit!.generation.tick,
        time: accepted.commit!.time,
      },
      livingRootId: accepted.workspace.experiments.living,
      active: 'living',
      selection: ids,
      view,
    })!,
  };
}

function surfacePlan(ids: readonly string[], surface: 'primary' | 'comparison') {
  const controller = mounted!.controller,
    stage = host!.querySelector<HTMLElement>(
      `[aria-label="${surface === 'primary' ? 'Field' : 'Comparison field'} canvas"]`,
    )!,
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
        tick: controller.acceptedView.commit!.generation.tick,
        time: controller.acceptedView.commit!.time,
      },
      livingRootId: controller.acceptedView.workspace.experiments.living,
      active: 'living',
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

function pointer(stage: HTMLElement, type: string, pointerId: number, x: number, y: number) {
  stage.dispatchEvent(
    new PointerEvent(type, { bubbles: true, pointerId, button: 0, clientX: x, clientY: y }),
  );
}

test('canvas spatial handles edit and replay accepted multi-root, leaf, and nested-group endpoints', async () => {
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
  await expect.poll(() => controller.busy.value).toBe(false);
  namedButton('Edit').click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
  const accepted = controller.acceptedView,
    primaryOutput = accepted.workspace.modes.living.primary.output,
    acceptedOutput = accepted.commit!.outputs.find(
      ({ descriptor }) => fieldRefKey(descriptor.ref) === fieldRefKey(primaryOutput),
    );
  expect(acceptedOutput?.appearanceAvailability).toBeDefined();
  expect(acceptedOutput!.appearanceAvailability!.sourceColors).toBeNull();
  const shading = labelSelect('Shading');
  for (const [value, appearance] of [
    ['mix', 'sourceColors'],
    ['phase', 'wavePhase'],
  ] as const) {
    const option = shading.querySelector<HTMLOptionElement>(`option[value="${value}"]`),
      reason = acceptedOutput!.appearanceAvailability![appearance];
    expect(option).not.toBeNull();
    expect(option!.disabled).toBe(reason !== null);
    expect(option!.title).toBe(reason ?? '');
  }

  const living = nodes(controller.acceptedView.document.root).find(
    (node) => node.id === controller.acceptedView.workspace.experiments.living,
  );
  expect(living?.kind).toBe('group');
  if (living?.kind !== 'group') {
    throw Error('Expected Living group');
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
    throw Error('Expected nested Living group');
  }

  controller.selectObject(leaves[0].id);
  controller.selectObject(leaves[1].id, { extend: true, selected: true });
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([leaves[0].id, leaves[1].id]);
  await expect.poll(() => controller.busy.value).toBe(false);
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
  await expect.poll(() => controller.busy.value).toBe(false);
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
  await expect.poll(() => controller.busy.value).toBe(false);
  const undoneMove = currentPlan([leaves[0].id, leaves[1].id]);
  expect(
    undoneMove.plan.targets.map(({ id, authoredFrame }) => [id, authoredFrame.x, authoredFrame.y]),
  ).toEqual(beforeMove.plan.targets.map(({ id, authoredFrame }) => [id, authoredFrame.x, authoredFrame.y]));
  expect(controller.acceptedView.commit!.time).toBe(timeBefore);
  namedButton('Redo').click();
  await expect.poll(() => controller.canRedo).toBe(false);
  await expect.poll(() => controller.busy.value).toBe(false);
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
            tick: beforeCancel.commit!.generation.tick,
            time: beforeCancel.commit!.time,
          },
          livingRootId: beforeCancel.workspace.experiments.living,
          active: 'living',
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
  await expect.poll(() => controller.busy.value).toBe(false);
  await expect.poll(() => controller.canUndo).toBe(true);
  for (const id of [leaves[0].id, leaves[1].id]) {
    const expected = nodes(expectedPrefix.root).find((node) => node.id === id)!,
      acceptedNode = nodes(controller.acceptedView.document.root).find((node) => node.id === id)!;
    expect(acceptedNode.frame).toEqual(expected.frame);
  }
  expect(controller.acceptedView.commit!.time).toBe(timeBefore);
  namedButton('Undo').click();
  await expect.poll(() => controller.busy.value).toBe(false);
  expect(
    currentPlan([leaves[0].id, leaves[1].id]).plan.targets.map(({ id, authoredFrame }) => [
      id,
      authoredFrame.x,
      authoredFrame.y,
    ]),
  ).toEqual(movedEndpoints);

  controller.selectObject(leaves[0].id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([leaves[0].id]);
  await expect.poll(() => controller.busy.value).toBe(false);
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
  await expect.poll(() => controller.busy.value).toBe(false);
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
  await expect.poll(() => controller.busy.value).toBe(false);
  expect(controller.acceptedView.commit!.time).toBe(sizeTime);
  namedButton('Redo').click();
  await expect
    .poll(
      () => nodes(controller.acceptedView.document.root).find((node) => node.id === leaves[0].id)?.frame.size,
    )
    .toBe(sizedValue);
  await expect.poll(() => controller.busy.value).toBe(false);

  controller.selectObject(nested.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toEqual([nested.id]);
  await expect.poll(() => controller.busy.value).toBe(false);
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
  await expect.poll(() => controller.busy.value).toBe(false);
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
  await expect.poll(() => controller.busy.value).toBe(false);
  expect(controller.acceptedView.commit!.time).toBe(rotateTime);
  namedButton('Redo').click();
  await expect
    .poll(
      () =>
        nodes(controller.acceptedView.document.root).find((node) => node.id === nested.id)?.frame.rotation,
    )
    .toBe(rotatedValue);
  await expect.poll(() => controller.busy.value).toBe(false);
  expect(controller.error.value).toBe('');
});

test('comparison canvas edits shared spatial history through its own raster plan', async () => {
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
  await expect.poll(() => controller.busy.value).toBe(false);
  namedButton('Edit').click();
  await expect.poll(() => controller.workspace.value.tool).toBe('edit');
  labelInput('Compare').click();
  await expect.poll(() => controller.acceptedView.workspace.modes.living.comparison).not.toBeNull();
  const comparisonStage = host.querySelector<HTMLElement>('[aria-label="Comparison field canvas"]')!;
  await expect.poll(() => comparisonStage.dataset.surfaceReady).toBe('true');

  const living = nodes(controller.acceptedView.document.root).find(
    (node) => node.id === controller.acceptedView.workspace.experiments.living,
  );
  expect(living?.kind).toBe('group');
  if (living?.kind !== 'group') {
    throw Error('Expected Living group');
  }
  const source = nodes(living).find(
    (node): node is Extract<FieldObjectDefinition, { kind: 'field' }> => node.kind === 'field',
  );
  expect(source).toBeDefined();
  if (!source) {
    throw Error('Expected a Living source');
  }
  controller.selectObject(source.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toContain(source.id);
  await expect.poll(() => comparisonStage.querySelector('.spatial-edit-overlay')).not.toBeNull();

  const before = authoredFrame(source.id),
    beforePrimary = surfacePlan([source.id], 'primary'),
    beforeComparison = surfacePlan([source.id], 'comparison'),
    grip = beforeComparison.plan.handles.find((handle) => handle.kind === 'move')!;
  expect(beforeComparison.plan.handles.map((handle) => handle.kind)).toEqual(
    expect.arrayContaining(['move', 'size', 'rotate']),
  );
  expect(host.querySelector('[aria-label="Field canvas"] .spatial-edit-overlay')).not.toBeNull();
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

  const afterPrimary = surfacePlan([source.id], 'primary'),
    afterComparison = surfacePlan([source.id], 'comparison');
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
    experiments: { ...initial.workspace.experiments, active: 'living' },
    playback: { playing: false, speed: 1 },
  };
  host = document.createElement('div');
  host.style.width = '100%';
  document.body.append(host);
  mounted = mountMainExplorer(host, initial);
  const controller = mounted.controller;
  await controller.ready;
  await expect.poll(() => controller.busy.value).toBe(false);
  namedButton('Edit').click();
  await expect.poll(() => controller.acceptedView.workspace.tool).toBe('edit');
  labelInput('Compare').click();
  await expect.poll(() => controller.acceptedView.workspace.modes.living.comparison).not.toBeNull();
  const comparisonStage = host.querySelector<HTMLElement>('[aria-label="Comparison field canvas"]')!;
  await expect.poll(() => comparisonStage.dataset.surfaceReady).toBe('true');
  const living = nodes(controller.acceptedView.document.root).find(
    (node) => node.id === controller.acceptedView.workspace.experiments.living,
  );
  if (living?.kind !== 'group') {
    throw Error('Expected Living group');
  }
  const source = nodes(living).find(
    (node): node is Extract<FieldObjectDefinition, { kind: 'field' }> => node.kind === 'field',
  );
  if (!source) {
    throw Error('Expected a Living source');
  }
  controller.selectObject(source.id);
  await expect.poll(() => controller.acceptedView.workspace.selection).toContain(source.id);

  const initialFrame = authoredFrame(source.id),
    firstPrimary = surfacePlan([source.id], 'primary'),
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
    secondComparison = surfacePlan([source.id], 'comparison'),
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
  await expect.poll(() => controller.busy.value).toBe(false);
  const finalX = authoredFrame(source.id).x;
  pointer(secondComparison.stage, 'pointerup', 202, comparisonStart.x + 32, comparisonStart.y);
  expect(controller.canUndo).toBe(true);

  namedButton('Undo').click();
  await expect.poll(() => authoredFrame(source.id).x).toBe(initialFrame.x);
  await expect.poll(() => controller.canUndo).toBe(false);
  expect(finalX).not.toBe(initialFrame.x);
  expect(controller.error.value).toBe('');
});

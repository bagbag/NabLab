import { expect, test } from 'vite-plus/test';

import { materializeSpatialDrag } from '../app/spatial-drag-plan';
import { planSpatialEdit } from '../app/spatial-edit-plan';
import {
  compositionTransformPoint,
  compositionTransformVector,
  inverseCompositionFrame,
  transformCompositionOrbit,
  transformCompositionWander,
  type CompositionFrame,
} from '../composition';
import { orbitalPosition, validateWanderRegion, type OrbitPath, type WanderRegion } from '../field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { createFieldScene } from '../model/field-scenes';
import { quakeEarth, townSurface } from '../model/quake-ground';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createViewTransform, type ViewTransform } from '../model/view-transform';
import { reconcileSpatialEdits, createSpatialState, spatialWorldFrames } from '../runtime/spatial-state';

const view = createViewTransform(
  { x: 0.5, y: 0.5, zoom: 1 },
  { cssWidth: 360, cssHeight: 240, width: 720, height: 480 },
);
function scalar(id: string, patch: Partial<ScalarFieldObject> = {}): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', softness: 0.2 },
    gain: 1,
    offset: 0,
    ...patch,
  };
}
function group(
  id: string,
  children: readonly FieldObjectDefinition[],
  patch: Partial<FieldGroupDefinition> = {},
): FieldGroupDefinition {
  return {
    ...scalarObjectDefaults(id),
    kind: 'group',
    aggregate: null,
    memberMotion: { mode: 'inherit' },
    children,
    ...patch,
  };
}
function documentWithLiving(children: readonly FieldObjectDefinition[]): FieldDocument {
  return {
    format: 'nablab',
    version: 3,
    root: group('root', [
      scalar('painted', {
        producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
        motion: { mode: 'still' },
      }),
      group('living', children, { motion: { mode: 'still' } }),
    ]),
  };
}
function request(
  document: FieldDocument,
  spatial: ReturnType<typeof createSpatialState>,
  selection: string[],
  currentView: ViewTransform = view,
) {
  return {
    document,
    spatial,
    livingRootId: 'living',
    active: 'living' as const,
    selection,
    view: currentView,
  };
}
function leaf(document: FieldDocument, id: string): ScalarFieldObject {
  const visit = (node: FieldObjectDefinition): ScalarFieldObject | undefined => {
    if (node.id === id && node.kind === 'field') {
      return node;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const result = visit(child);
        if (result) {
          return result;
        }
      }
    }
    return undefined;
  };
  const result = visit(document.root);
  if (!result) {
    throw Error(`Missing test leaf '${id}'`);
  }
  return result;
}
function groupById(document: FieldDocument, id: string): FieldGroupDefinition {
  const visit = (node: FieldObjectDefinition): FieldGroupDefinition | undefined => {
    if (node.id === id && node.kind === 'group') {
      return node;
    }
    if (node.kind === 'group') {
      for (const child of node.children) {
        const result = visit(child);
        if (result) {
          return result;
        }
      }
    }
    return undefined;
  };
  const result = visit(document.root);
  if (!result) {
    throw Error(`Missing test group '${id}'`);
  }
  return result;
}

test('Move materializes parent-local endpoints and translates only authored/runtime centers', () => {
  const orbit: OrbitPath = { cx: 0.35, cy: 0.55, rx: 0.06, ry: 0.03, angle: 0.4, phase: 0.2, speed: 0.8 },
    wander: WanderRegion = { cx: 0.4, cy: 0.58, inner: 0.02, outer: 0.08, rate: 0.7 },
    document = documentWithLiving([
      group(
        'parent',
        [
          scalar('leaf', {
            frame: { x: 0.35, y: 0.55, size: 0.08, rotation: 0.2 },
            initialVelocity: { x: 0.03, y: -0.02 },
            orbit,
            wander,
          }),
        ],
        { frame: { x: 0.5, y: 0.5, size: 0.7, rotation: Math.PI / 2 } },
      ),
    ]),
    initial = createSpatialState(document.root),
    spatial = {
      ...initial,
      poses: {
        ...initial.poses,
        parent: { ...initial.poses.parent, frame: { x: 0.53, y: 0.48, size: 0.8, rotation: 0.9 } },
        leaf: {
          ...initial.poses.leaf,
          frame: { x: 0.55, y: 0.4, size: 0.11, rotation: 0.3 },
          orbit: { ...orbit, cx: 0.55, cy: 0.4, phase: 1.1 },
          wander: { ...wander, cx: 0.6, cy: 0.4 },
        },
      },
    },
    input = request(document, spatial, ['leaf']),
    delta = { x: 0.03, y: -0.025 },
    target = planSpatialEdit(input)!.targets[0],
    localDelta = compositionTransformVector(target.inverseParentWorldFrame, delta.x, delta.y),
    result = materializeSpatialDrag(input, { kind: 'move', worldDelta: delta });
  const dprView = createViewTransform(
    { x: 0.5, y: 0.5, zoom: 1 },
    { cssWidth: 360, cssHeight: 240, width: 1080, height: 720 },
  );
  expect(
    materializeSpatialDrag(request(document, spatial, ['leaf'], dprView), {
      kind: 'move',
      worldDelta: delta,
    }).operations,
  ).toEqual(result.operations);
  expect(result.operations).toHaveLength(1);
  expect(result.operations[0]).toMatchObject({
    kind: 'patch-spatial-transform',
    target: 'leaf',
    patch: {
      frame: { x: 0.35 + localDelta.x, y: 0.55 + localDelta.y },
      orbitCenter: { cx: orbit.cx + localDelta.x, cy: orbit.cy + localDelta.y },
      wanderCenter: { cx: wander.cx + localDelta.x, cy: wander.cy + localDelta.y },
    },
  });
  expect(result.acceptedPointerProgress).toEqual({ kind: 'move', worldDelta: delta });
  expect(result.appliedWorldDelta).toEqual(delta);
  expect(result.limited).toBe(false);

  const accepted = applyFieldEdits(document, result.operations),
    edited = leaf(accepted.document, 'leaf');
  expect(edited.initialVelocity).toEqual(leaf(document, 'leaf').initialVelocity);
  expect(edited.domain).toEqual(leaf(document, 'leaf').domain);
  expect(edited.orbit).toMatchObject({ rx: orbit.rx, ry: orbit.ry, angle: orbit.angle, phase: orbit.phase });
  expect(edited.wander).toMatchObject({ inner: wander.inner, outer: wander.outer, rate: wander.rate });
  const reconciled = reconcileSpatialEdits(accepted.document.root, spatial, [
      { before: leaf(document, 'leaf'), after: edited },
    ]),
    beforeFrames = spatialWorldFrames(document.root, spatial),
    afterFrames = spatialWorldFrames(accepted.document.root, reconciled);
  expect(afterFrames.get('leaf')!.x - beforeFrames.get('leaf')!.x).toBeCloseTo(delta.x, 12);
  expect(afterFrames.get('leaf')!.y - beforeFrames.get('leaf')!.y).toBeCloseTo(delta.y, 12);
});

test('group Size and Rotate keep the current visible member center and translate only group paths', () => {
  const orbit: OrbitPath = { cx: 0.52, cy: 0.48, rx: 0.05, ry: 0.03, angle: 0.2, phase: 0.7, speed: 1 },
    wander: WanderRegion = { cx: 0.51, cy: 0.49, inner: 0.02, outer: 0.09, rate: 0.8 },
    document = documentWithLiving([
      group(
        'selected',
        [
          scalar('a', {
            frame: { x: 0.4, y: 0.45, size: 0.03, rotation: 0.1 },
            domain: { x: 0.3, y: 0.4, size: 0.2, rotation: 0.3 },
          }),
          scalar('b', { frame: { x: 0.68, y: 0.58, size: 0.05, rotation: -0.1 } }),
        ],
        {
          frame: { x: 0.79, y: 0.73, size: 0.9, rotation: 0.65 },
          motion: { mode: 'still' },
          orbit,
          wander,
          domain: { x: 0.5, y: 0.5, size: 0.8, rotation: 0.2 },
        },
      ),
    ]),
    initial = createSpatialState(document.root),
    input = request(document, initial, ['selected']),
    pivot = planSpatialEdit(input)!.centerWorld!;
  const size = materializeSpatialDrag(input, { kind: 'size', ratio: 1.2 });
  expect(size.operations[0]).toMatchObject({
    kind: 'patch-spatial-transform',
    target: 'selected',
    patch: { frame: { size: 1.08 }, orbitCenter: {}, wanderCenter: {} },
  });
  expect(size.centerShiftWorld!.x).toBeCloseTo(0, 12);
  expect(size.centerShiftWorld!.y).toBeCloseTo(0, 12);
  const sizedDocument = applyFieldEdits(document, size.operations).document,
    oldGroup = groupById(document, 'selected'),
    sizedGroup = groupById(sizedDocument, 'selected'),
    sizedState = reconcileSpatialEdits(sizedDocument.root, initial, [
      { before: oldGroup, after: sizedGroup },
    ]),
    sizedInput = request(sizedDocument, sizedState, ['selected']),
    sizePivotAfter = planSpatialEdit(sizedInput)!.centerWorld!;
  expect(sizedGroup.orbit!.cx - oldGroup.orbit!.cx).toBeCloseTo(sizedGroup.frame.x - oldGroup.frame.x, 12);
  expect(sizedGroup.orbit!.cy - oldGroup.orbit!.cy).toBeCloseTo(sizedGroup.frame.y - oldGroup.frame.y, 12);
  expect(sizedGroup.wander!.cx - oldGroup.wander!.cx).toBeCloseTo(sizedGroup.frame.x - oldGroup.frame.x, 12);
  expect(sizedGroup.wander!.cy - oldGroup.wander!.cy).toBeCloseTo(sizedGroup.frame.y - oldGroup.frame.y, 12);
  expect(sizedGroup.children).toBe(oldGroup.children);
  expect(sizedGroup.domain).toEqual(oldGroup.domain);
  expect(sizePivotAfter.x).toBeCloseTo(pivot.x, 12);
  expect(sizePivotAfter.y).toBeCloseTo(pivot.y, 12);

  const rotate = materializeSpatialDrag(sizedInput, { kind: 'rotate', angleDelta: 0.22 });
  expect(rotate.operations[0].kind).toBe('patch-spatial-transform');
  if (rotate.operations[0].kind !== 'patch-spatial-transform') {
    throw Error('Expected a group spatial patch');
  }
  expect(rotate.operations[0].patch.frame!.rotation).toBeCloseTo(0.87, 12);
  expect(rotate.centerShiftWorld!.x).toBeCloseTo(0, 12);
  expect(rotate.centerShiftWorld!.y).toBeCloseTo(0, 12);
  const rotatedDocument = applyFieldEdits(sizedDocument, rotate.operations).document,
    rotatedGroup = groupById(rotatedDocument, 'selected'),
    rotatedState = reconcileSpatialEdits(rotatedDocument.root, sizedState, [
      { before: sizedGroup, after: rotatedGroup },
    ]),
    rotatePivotAfter = planSpatialEdit(request(rotatedDocument, rotatedState, ['selected']))!.centerWorld!;
  expect(rotatedGroup.orbit!.cx - sizedGroup.orbit!.cx).toBeCloseTo(
    rotatedGroup.frame.x - sizedGroup.frame.x,
    12,
  );
  expect(rotatedGroup.orbit!.cy - sizedGroup.orbit!.cy).toBeCloseTo(
    rotatedGroup.frame.y - sizedGroup.frame.y,
    12,
  );
  expect(rotatedGroup.wander!.cx - sizedGroup.wander!.cx).toBeCloseTo(
    rotatedGroup.frame.x - sizedGroup.frame.x,
    12,
  );
  expect(rotatedGroup.wander!.cy - sizedGroup.wander!.cy).toBeCloseTo(
    rotatedGroup.frame.y - sizedGroup.frame.y,
    12,
  );
  expect(rotatedGroup.children).toBe(sizedGroup.children);
  expect(rotatePivotAfter.x).toBeCloseTo(pivot.x, 12);
  expect(rotatePivotAfter.y).toBeCloseTo(pivot.y, 12);
});

test('leaf Size and Rotate leave its own paths, domain, and velocity untouched', () => {
  const orbit: OrbitPath = { cx: 0.52, cy: 0.48, rx: 0.05, ry: 0.03, angle: 0.4, phase: 0.7, speed: 1 },
    wander: WanderRegion = { cx: 0.51, cy: 0.49, inner: 0.02, outer: 0.09, rate: 0.8 },
    domain: CompositionFrame = { x: 0.5, y: 0.5, size: 0.8, rotation: 0.2 },
    document = documentWithLiving([
      scalar('leaf', {
        frame: { x: 0.5, y: 0.5, size: 0.15, rotation: 0.2 },
        initialVelocity: { x: 0.03, y: -0.02 },
        orbit,
        wander,
        domain,
      }),
    ]),
    initial = createSpatialState(document.root),
    original = leaf(document, 'leaf'),
    noRotation = materializeSpatialDrag(request(document, initial, ['leaf']), {
      kind: 'rotate',
      angleDelta: 0,
    }),
    size = materializeSpatialDrag(request(document, initial, ['leaf']), { kind: 'size', ratio: 1.1 });
  expect(noRotation.operations).toEqual([]);
  expect(noRotation.acceptedPointerProgress).toEqual({ kind: 'rotate', angleDelta: 0 });
  expect(size.operations[0]).toMatchObject({ patch: { frame: { size: 0.165 } } });
  const sizedDocument = applyFieldEdits(document, size.operations).document,
    sizedLeaf = leaf(sizedDocument, 'leaf'),
    sizedState = reconcileSpatialEdits(sizedDocument.root, initial, [{ before: original, after: sizedLeaf }]),
    rotate = materializeSpatialDrag(request(sizedDocument, sizedState, ['leaf']), {
      kind: 'rotate',
      angleDelta: 0.3,
    });
  expect(rotate.operations[0]).toMatchObject({ patch: { frame: { rotation: 0.5 } } });
  const rotatedLeaf = leaf(applyFieldEdits(sizedDocument, rotate.operations).document, 'leaf');
  expect(rotatedLeaf.orbit).toEqual(orbit);
  expect(rotatedLeaf.wander).toEqual(wander);
  expect(rotatedLeaf.domain).toEqual(domain);
  expect(rotatedLeaf.initialVelocity).toEqual(original.initialVelocity);
});

test('a motion-limited group Size keeps the requested size and reports its shifted visible center', () => {
  const document = documentWithLiving([
      group(
        'selected',
        [
          scalar('a', { frame: { x: 0.2, y: 0.5, size: 0.02, rotation: 0 } }),
          scalar('b', { frame: { x: 0.28, y: 0.5, size: 0.02, rotation: 0 } }),
        ],
        {
          frame: { x: 0.68, y: 0.5, size: 1, rotation: 0 },
          domain: { x: 0.5, y: 0.5, size: 0.4, rotation: 0 },
          motion: { mode: 'drift' },
        },
      ),
    ]),
    initial = createSpatialState(document.root),
    input = request(document, initial, ['selected']),
    result = materializeSpatialDrag(input, { kind: 'size', ratio: 1.2 });
  expect(result.limited).toBe(true);
  expect(result.acceptedPointerProgress).toEqual({ kind: 'size', ratio: 1.2 });
  expect(result.operations[0]).toMatchObject({ patch: { frame: { size: 1.2 } } });
  expect(result.appliedWorldDelta.x).toBeGreaterThan(0);
  expect(result.centerShiftWorld!.x).toBeLessThan(0);
  expect(result.centerShiftWorld!.x).not.toBeCloseTo(0, 6);
  const edited = applyFieldEdits(document, result.operations).document,
    editedGroup = groupById(edited, 'selected');
  const normalized = compositionTransformPoint(
    inverseCompositionFrame(editedGroup.domain!),
    editedGroup.frame.x,
    editedGroup.frame.y,
  );
  expect(normalized.x).toBeLessThanOrEqual(1);
  expect(normalized.x).toBeGreaterThan(0.99);
});

test('multiroot Move uses one accepted fraction intersecting runtime and authored motion domains', () => {
  const domain: CompositionFrame = { x: 0.5, y: 0.5, size: 0.4, rotation: 0 },
    orbit: OrbitPath = { cx: 0.66, cy: 0.5, rx: 0.02, ry: 0.015, angle: 0, phase: 0.4, speed: 1 },
    wander: WanderRegion = { cx: 0.6, cy: 0.5, inner: 0.01, outer: 0.04, rate: 0.8 },
    document = documentWithLiving([
      scalar('orbiting', {
        frame: { x: 0.66, y: 0.5, size: 0.04, rotation: 0 },
        domain,
        motion: { mode: 'orbit' },
        orbit,
      }),
      scalar('wandering', {
        frame: { x: 0.6, y: 0.5, size: 0.04, rotation: 0 },
        domain,
        motion: { mode: 'wander' },
        wander,
      }),
    ]),
    initial = createSpatialState(document.root),
    spatial = {
      ...initial,
      poses: {
        ...initial.poses,
        orbiting: {
          ...initial.poses.orbiting,
          frame: { ...initial.poses.orbiting.frame, x: 0.67 },
          orbit: { ...orbit, cx: 0.67 },
        },
        wandering: {
          ...initial.poses.wandering,
          frame: { ...initial.poses.wandering.frame, x: 0.62 },
          wander: { ...wander, cx: 0.62 },
        },
      },
    },
    input = request(document, spatial, ['orbiting', 'wandering']),
    requested = { x: 0.1, y: 0 },
    result = materializeSpatialDrag(input, { kind: 'move', worldDelta: requested });
  expect(result.limited).toBe(true);
  expect(result.acceptedPointerProgress).toEqual({ kind: 'move', worldDelta: result.appliedWorldDelta });
  expect(result.appliedWorldDelta.x).toBeGreaterThan(0.005);
  expect(result.appliedWorldDelta.x).toBeLessThan(0.011);
  expect(result.appliedWorldDelta.y).toBe(0);
  expect(result.operations).toHaveLength(2);

  const edited = applyFieldEdits(document, result.operations).document,
    editedOrbit = leaf(edited, 'orbiting'),
    editedWander = leaf(edited, 'wandering');
  const inverseDomain = inverseCompositionFrame(domain);
  expect(() => orbitalPosition(transformCompositionOrbit(editedOrbit.orbit!, inverseDomain))).not.toThrow();
  expect(() =>
    validateWanderRegion(transformCompositionWander(editedWander.wander!, inverseDomain)),
  ).not.toThrow();
  expect(editedOrbit.frame.x).toBeCloseTo(0.66 + result.appliedWorldDelta.x, 12);
  expect(editedWander.frame.x).toBeCloseTo(0.6 + result.appliedWorldDelta.x, 12);
  const reconciled = reconcileSpatialEdits(edited.root, spatial, [
    { before: leaf(document, 'orbiting'), after: editedOrbit },
    { before: leaf(document, 'wandering'), after: editedWander },
  ]);
  expect(() =>
    orbitalPosition(transformCompositionOrbit(reconciled.poses.orbiting.orbit!, inverseDomain)),
  ).not.toThrow();
  expect(() =>
    validateWanderRegion(transformCompositionWander(reconciled.poses.wandering.wander!, inverseDomain)),
  ).not.toThrow();
});

test('Move retains the classic canvas edge inset for current centers and explicit paths', () => {
  const orbit: OrbitPath = { cx: 0.9, cy: 0.5, rx: 0.06, ry: 0.04, angle: 0, phase: 0, speed: 1 },
    document = documentWithLiving([
      scalar('edge', {
        frame: { x: 0.9, y: 0.5, size: 0.08, rotation: 0 },
        motion: { mode: 'still' },
        orbit,
      }),
    ]),
    result = materializeSpatialDrag(request(document, createSpatialState(document.root), ['edge']), {
      kind: 'move',
      worldDelta: { x: 0.1, y: 0 },
    });
  expect(result.limited).toBe(true);
  expect(result.appliedWorldDelta.x).toBeCloseTo(0.02, 10);
  expect(result.acceptedPointerProgress).toEqual({
    kind: 'move',
    worldDelta: result.appliedWorldDelta,
  });
  const edited = applyFieldEdits(document, result.operations).document,
    path = leaf(edited, 'edge').orbit!;
  expect(path.cx + path.rx).toBeLessThanOrEqual(0.98);
});

test('Move consumes only accepted progress at a clamp before reversing', () => {
  const orbit: OrbitPath = { cx: 0.9, cy: 0.5, rx: 0.06, ry: 0.04, angle: 0, phase: 0, speed: 1 },
    document = documentWithLiving([
      scalar('edge', {
        frame: { x: 0.9, y: 0.5, size: 0.08, rotation: 0 },
        motion: { mode: 'still' },
        orbit,
      }),
    ]),
    initialState = createSpatialState(document.root),
    input = request(document, initialState, ['edge']),
    outward = materializeSpatialDrag(input, { kind: 'move', worldDelta: { x: 0.1, y: 0 } });

  expect(outward.appliedWorldDelta.x).toBeCloseTo(0.02, 10);
  expect(outward.acceptedPointerProgress).toEqual({
    kind: 'move',
    worldDelta: outward.appliedWorldDelta,
  });

  const atEdge = applyFieldEdits(document, outward.operations).document,
    stillBeyond = materializeSpatialDrag(request(atEdge, createSpatialState(atEdge.root), ['edge']), {
      kind: 'move',
      worldDelta: { x: 0.04, y: 0 },
    });
  expect(stillBeyond.appliedWorldDelta.x).toBe(0);
  expect(stillBeyond.operations).toHaveLength(0);

  const reverseBeforeCrossing = materializeSpatialDrag(
    request(atEdge, createSpatialState(atEdge.root), ['edge']),
    { kind: 'move', worldDelta: { x: -0.01, y: 0 } },
  );
  expect(reverseBeforeCrossing.appliedWorldDelta.x).toBeLessThan(0);
});

test('things of a quake scene settle on the ground, and the Earth keeps its quake in the outer shell', () => {
  const moved = (
    scene: 'grid-elastic-earthquake' | 'grid-elastic-earth',
    id: string,
    x: number,
    y: number,
  ) => {
    const { document } = createFieldScene(scene);
    const { frame } = leaf(document, id);
    const input = request(document, createSpatialState(document.root), [id]);
    return leaf(
      applyFieldEdits(
        document,
        materializeSpatialDrag(input, { kind: 'move', worldDelta: { x: x - frame.x, y: y - frame.y } })
          .operations,
      ).document,
      id,
    ).frame;
  };
  const town = createFieldScene('grid-elastic-earthquake').document;
  const house = moved('grid-elastic-earthquake', 'house', 0.8, 0.9);
  expect(house.x).toBeCloseTo(0.8);
  expect(house.y - leaf(town, 'house').frame.y).toBeCloseTo(townSurface(0.8) - townSurface(0.235));
  expect(moved('grid-elastic-earthquake', 'quake', 0.3, 0.1).y).toBeGreaterThan(0.21875 + townSurface(0.3));
  const quake = moved('grid-elastic-earth', 'quake', 0.5, 0.45);
  expect(Math.hypot(quake.x - 0.5, quake.y - 0.5)).toBeCloseTo(0.89 * quakeEarth.radius);
});

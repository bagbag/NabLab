import { expect, test } from 'vite-plus/test';

import { hitSpatialEditHandle, planSpatialEdit, spatialHandleAtCssLength } from '../app/spatial-edit-plan';
import { composeCompositionFrames, inverseCompositionFrame, type CompositionFrame } from '../composition';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createViewTransform } from '../model/view-transform';
import { createSpatialState, type SpatialRuntimeState } from '../runtime/spatial-state';

function scalar(id: string, patch: Partial<ScalarFieldObject> = {}): ScalarFieldObject {
  return {
    ...scalarObjectDefaults(id),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
    gain: 1,
    offset: 0,
    ...patch,
  };
}
function groupDefinition(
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
    format: 'field-explorer',
    version: 2,
    root: groupDefinition('root', [
      scalar('painted', {
        producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
        motion: { mode: 'still' },
      }),
      groupDefinition('living', children, { motion: { mode: 'still' } }),
    ]),
  };
}
function view(cssWidth = 320, cssHeight = 180, width = cssWidth * 2, height = cssHeight * 2) {
  return createViewTransform({ x: 0.5, y: 0.5, zoom: 2 }, { cssWidth, cssHeight, width, height });
}
function position(frame: CompositionFrame) {
  return { x: frame.x, y: frame.y };
}

test('single leaf handles use accepted nested poses and fixed CSS lengths across backing DPR', () => {
  const document = documentWithLiving([
    groupDefinition('parent', [scalar('leaf')], {
      frame: { x: 0.6, y: 0.4, size: 0.8, rotation: 0.7 },
    }),
  ]);
  const initial = createSpatialState(document.root),
    spatial: SpatialRuntimeState = {
      ...initial,
      tick: 90,
      time: 1.5,
      poses: {
        ...initial.poses,
        parent: {
          ...initial.poses.parent,
          frame: { x: 0.62, y: 0.42, size: 0.75, rotation: 0.9 },
        },
        leaf: {
          ...initial.poses.leaf,
          frame: { x: 0.4, y: 0.55, size: 0.12, rotation: -0.2 },
        },
      },
    },
    request = {
      document,
      spatial,
      livingRootId: 'living',
      active: 'living' as const,
      selection: ['leaf'],
    },
    plan = planSpatialEdit({ ...request, view: view() })!,
    dprPlan = planSpatialEdit({ ...request, view: view(320, 180, 960, 540) })!;
  const [move, size, rotate] = plan.handles;
  expect(plan.targets).toHaveLength(1);
  expect(plan.targets[0]).toMatchObject({ id: 'leaf', runtimeFrame: spatial.poses.leaf.frame });
  const parentWorldFrame = composeCompositionFrames(spatial.poses.living.frame, spatial.poses.parent.frame);
  expect(plan.targets[0].parentWorldFrame).toEqual(parentWorldFrame);
  expect(plan.targets[0].inverseParentWorldFrame).toEqual(inverseCompositionFrame(parentWorldFrame));
  expect(plan.targets[0].worldFrame).toEqual(
    composeCompositionFrames(parentWorldFrame, spatial.poses.leaf.frame),
  );
  expect(move.kind).toBe('move');
  expect(move.world).toEqual(position(plan.targets[0].worldFrame));
  expect(size.line!.lengthCss).toBeGreaterThanOrEqual(36);
  expect(size.line!.lengthCss).toBeLessThanOrEqual(64);
  expect(rotate.line!.lengthCss).toBe(size.line!.lengthCss + 20);
  expect(plan.handles.map(({ css }) => css)).toEqual(dprPlan.handles.map(({ css }) => css));
  expect(plan.members[0].radiusCss.x).toBeCloseTo(dprPlan.members[0].radiusCss.x, 12);
  expect(plan.highlightedIds).toEqual(['leaf']);
  const strength = spatialHandleAtCssLength(
    view(),
    plan.centerWorld!,
    plan.centerCss!,
    plan.targets[0].worldFrame.rotation + Math.PI / 2,
    54,
  );
  expect(Math.hypot(strength.css.x - plan.centerCss!.x, strength.css.y - plan.centerCss!.y)).toBeCloseTo(
    54,
    12,
  );
});

test('a rotated group grip follows visible member bounds and highlights enabled descendants', () => {
  const document = documentWithLiving([
    groupDefinition(
      'group',
      [
        scalar('a', { frame: { x: 0.45, y: 0.45, size: 0.02, rotation: 0 } }),
        scalar('b', { frame: { x: 0.65, y: 0.45, size: 0.02, rotation: 0 } }),
        scalar('hidden', {
          enabled: false,
          frame: { x: 0.9, y: 0.9, size: 0.3, rotation: 0 },
        }),
      ],
      { frame: { x: 0.9, y: 0.9, size: 1, rotation: Math.PI / 2 } },
    ),
  ]);
  const initial = createSpatialState(document.root),
    spatial = {
      ...initial,
      poses: {
        ...initial.poses,
        group: {
          ...initial.poses.group,
          frame: { x: 0.8, y: 0.8, size: 1, rotation: Math.PI / 2 },
        },
      },
    },
    plan = planSpatialEdit({
      document,
      spatial,
      livingRootId: 'living',
      active: 'living',
      selection: ['a', 'group'],
      view: view(240, 240, 480, 480),
    })!;
  expect(plan.targets.map(({ id }) => id)).toEqual(['group']);
  expect(plan.highlightedIds).toEqual(['a', 'b']);
  expect(plan.centerWorld!.x).not.toBeCloseTo(plan.targets[0].worldFrame.x, 8);
  expect(plan.centerWorld!.y).not.toBeCloseTo(plan.targets[0].worldFrame.y, 8);
  expect(plan.handles.map(({ kind }) => kind)).toEqual(['move', 'size', 'rotate']);
  expect(plan.handles[1].line!.lengthCss).toBe(64);
  expect(plan.handles[2].line!.lengthCss).toBe(84);
  expect(plan.boundsCss).toHaveLength(4);
  expect(plan.members.find(({ id }) => id === 'hidden')).toBeUndefined();
});

test('a multiselection normalizes to an antichain and exposes only one common Move handle', () => {
  const document = documentWithLiving([
    groupDefinition('group', [scalar('child')]),
    scalar('other', { frame: { x: 0.8, y: 0.7, size: 0.03, rotation: 0 } }),
  ]);
  const plan = planSpatialEdit({
    document,
    spatial: createSpatialState(document.root),
    livingRootId: 'living',
    active: 'living',
    selection: ['child', 'other', 'group'],
    view: view(),
  })!;
  expect(plan.targets.map(({ id }) => id)).toEqual(['other', 'group']);
  expect(plan.highlightedIds).toEqual(['other', 'child']);
  expect(plan.handles.map(({ kind }) => kind)).toEqual(['move']);
  expect(plan.boundsCss).toHaveLength(4);
  expect(hitSpatialEditHandle(plan, plan.handles[0].css)).toMatchObject({
    kind: 'move',
    targets: ['other', 'group'],
  });
  expect(
    hitSpatialEditHandle(plan, { x: plan.handles[0].css.x + 14.1, y: plan.handles[0].css.y }),
  ).toBeUndefined();
});

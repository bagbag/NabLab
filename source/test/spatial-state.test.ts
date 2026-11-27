import { expect, test } from 'vite-plus/test';

import {
  advanceComposition,
  composeCompositionFrames,
  compositionWorldEntries,
  groupNode,
  reparentCompositionNode,
  sourceNode,
  type CompositionFrame,
  type GroupNode,
} from '../composition';
import {
  createSources,
  defaultMotionSettings,
  orbitalPosition,
  type MotionMode,
  type MotionSettings,
} from '../field';
import { identityOrbitalOrientation, defaultOrbitalSlice } from '../model/complex-field';
import {
  defaultSliceRate,
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
} from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import {
  advanceSpatialState,
  createSpatialState,
  drawnSpatialState,
  enabledSourcePositions,
  enabledSourceStates,
  reconcileSpatialEdits,
  reconcileSpatialTopology,
  spatialWorldFrames,
  type MotionGroup,
  type MotionNode,
  type ObjectPose,
  type SpatialDefinitionChange,
  type SpatialRuntimeState,
  type WorldCursor,
} from '../runtime/spatial-state';
import { createScene, scenePresets } from '../scenes';
import { framePaces } from './fixtures/frame-paces';
import { createGaussianDocument } from './fixtures/scalar-recipe';

/** Euler substeps differ by pace, so poses agree to about a thousandth of the view, not to rounding. */
const TOLERANCE = 2e-3;

test('Drift activity paces displacement and reported world velocity without losing the carried movement', () => {
  const { root } = convertSceneDefinition(createScene('droplets'));
  const source = root.children[0];
  const run = (activity: number, launch?: { x: number; y: number }) => {
    const group = {
      ...root,
      memberMotion: { mode: 'drift', settings: { ...defaultMotionSettings, activity } } as const,
    };
    const initial = createSpatialState(group);
    const moved = advanceSpatialState(group, initial, 0.1, defaultSliceRate, undefined, group.id, {
      ...(launch && { launch: { [source.id]: launch } }),
    });
    return {
      dx: moved.poses[source.id].frame.x - initial.poses[source.id].frame.x,
      carried: moved.poses[source.id].velocity.x,
      observed: enabledSourceStates(group, moved, root.id)[0][2],
    };
  };
  const defaultPace = run(0.4);
  expect(defaultPace.dx).toBeCloseTo(source.initialVelocity.x * 0.1, 10);
  const calm = run(0.15);
  const lively = run(0.8);
  expect(calm.dx).toBeLessThan(defaultPace.dx);
  expect(lively.dx).toBeGreaterThan(defaultPace.dx);
  expect(lively.observed).toBeCloseTo(lively.dx / 0.1, 10);
  expect(run(0).dx).toBeCloseTo(defaultPace.dx / 4, 10);
  expect(calm.carried).toBe(defaultPace.carried);
  for (const activity of [0, 0.15, 0.8]) {
    const thrown = run(activity, { x: 0.25, y: 0 });
    expect(thrown.dx).toBeCloseTo(0.025, 10);
    expect(thrown.observed).toBeCloseTo(0.25, 10);
  }
});

test('retains the exact pre-extraction Gaussian and keyed-Wander numeric fixtures', () => {
  const document = createGaussianDocument();
  let state = createSpatialState(document.root);
  state = advanceSpatialState(document.root, state, 1 / 60, defaultSliceRate);
  expect(state.poses.moving).toMatchInlineSnapshot(`
    {
      "frame": {
        "rotation": 0,
        "size": 1,
        "x": 0.5010833333333333,
        "y": 0.4994166666666666,
      },
      "velocity": {
        "x": 0.065,
        "y": -0.035,
      },
    }
  `);
  for (let tick = 1; tick < 60; tick++) {
    state = advanceSpatialState(document.root, state, 1 / 60, defaultSliceRate);
  }
  expect(state.update).toBe(60);
  expect(state.poses.moving).toMatchInlineSnapshot(`
    {
      "frame": {
        "rotation": 0,
        "size": 1,
        "x": 0.5649999999999995,
        "y": 0.4649999999999972,
      },
      "velocity": {
        "x": 0.065,
        "y": -0.035,
      },
    }
  `);
  const group = document.root.children[0];
  if (group.kind !== 'group') {
    throw Error('Fixture changed');
  }
  const leaf = {
    ...group.children[0],
    motionKey: 'old-wander-key',
    motion: { mode: 'wander' as const },
    wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.24, rate: 0.8 },
  };
  const wander = { ...document, root: { ...document.root, children: [{ ...group, children: [leaf] }] } };
  let wanderState = createSpatialState(wander.root);
  for (let tick = 0; tick < 120; tick++) {
    wanderState = advanceSpatialState(wander.root, wanderState, 1 / 60, defaultSliceRate);
  }
  expect(wanderState.update).toBe(120);
  expect(wanderState.poses.blob).toMatchInlineSnapshot(`
    {
      "frame": {
        "rotation": 0,
        "size": 0.18,
        "x": 0.4118891558114296,
        "y": 0.4561745193134752,
      },
      "velocity": {
        "x": -0.010545271373770173,
        "y": -0.016358387525283017,
      },
      "wander": {
        "cx": 0.5,
        "cy": 0.5,
        "inner": 0.04,
        "outer": 0.24,
        "rate": 0.8,
      },
    }
  `);
});

test('fixed ticks advance runtime poses without changing authored definitions or double-moving a child', () => {
  const document = createGaussianDocument(),
    initial = createSpatialState(document.root),
    original = JSON.stringify(document);
  let state = initial;
  for (let tick = 0; tick < 60; tick++) {
    state = advanceSpatialState(document.root, state, 1 / 60, defaultSliceRate);
  }
  expect(state.update).toBe(60);
  expect(state.time).toBeCloseTo(1, 9);
  expect(JSON.stringify(document)).toBe(original);
  expect(initial.poses.moving.frame.x).toBe(0.5);
  expect(state.poses.blob.frame.x).toBe(0.5);
  expect(state.poses.moving.frame.x).toBeGreaterThan(0.5);
  expect(spatialWorldFrames(document.root, state).get('blob')!.x).toBe(state.poses.moving.frame.x);
});

test('disabled subtrees freeze runtime while the shared analytic clock continues', () => {
  const source = createGaussianDocument(),
    document = {
      ...source,
      root: { ...source.root, children: [{ ...source.root.children[0]!, enabled: false }] },
    };
  const before = createSpatialState(document.root),
    after = advanceSpatialState(document.root, before, 1 / 60, defaultSliceRate);
  expect(after.poses.moving).toBe(before.poses.moving);
  expect(after.poses.blob).toBe(before.poses.blob);
  expect(after.time).toBe(1 / 60);
});

test('data-only runtime preserves tangent orbit domains after scaled and rotated reparenting', () => {
  const orbit = { cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, angle: 0.2, phase: 0.3, speed: 0.7 };
  const leaf = sourceNode(
    { ...createSources()[0]!, id: 'a', ...orbitalPosition(orbit), orbit },
    { motion: { mode: 'orbit' } },
  );
  const definition = (node: any): any => {
    const base = {
      id: node.id,
      name: node.name,
      enabled: node.enabled !== false,
      frame: {
        x: node.x,
        y: node.y,
        size: node.kind === 'group' ? node.size : node.radius,
        rotation: node.rotation ?? 0,
      },
      initialVelocity: { x: node.vx, y: node.vy },
      motion: node.motion ?? { mode: 'inherit' },
      ...(node.domain ? { domain: { ...node.domain } } : {}),
      ...(node.orbit ? { orbit: { ...node.orbit } } : {}),
    };
    return node.kind === 'group'
      ? {
          ...base,
          kind: 'group',
          memberMotion: node.memberMotion,
          aggregate: { kind: 'scalar', method: node.method, gain: node.strength, offset: node.offset },
          children: node.children.map(definition),
        }
      : {
          ...base,
          kind: 'field',
          gain: node.strength,
          offset: node.offset ?? 0,
          producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
        };
  };
  for (let i = 0; i < 40; i++) {
    const before = groupNode('root', [
      leaf,
      groupNode('tiny', [], { x: 0.7, y: 0.6, size: 0.1 + i * 0.013, rotation: i * 0.123 }),
    ]);
    const root = reparentCompositionNode(before, 'a', 'tiny');
    const motionRoot: MotionGroup = definition(root);
    const state = advanceSpatialState(motionRoot, createSpatialState(motionRoot), 1 / 60, defaultSliceRate);
    const expected = compositionWorldEntries(advanceComposition(root, 1 / 60)).find(
      (entry) => entry.node.id === 'a',
    )!.frame;
    const actual = spatialWorldFrames(motionRoot, state).get('a')!;
    expect(Math.abs(actual.x - expected.x)).toBeLessThan(1e-12);
    expect(Math.abs(actual.y - expected.y)).toBeLessThan(1e-12);
  }
});

function runtimeLeaf(id: string, overrides: Partial<MotionNode> = {}): MotionNode {
  return { ...scalarObjectDefaults(id), ...overrides };
}

function runtimeGroup(
  id: string,
  children: readonly MotionNode[],
  overrides: Partial<MotionNode> = {},
): MotionGroup {
  return {
    ...scalarObjectDefaults(id),
    children,
    memberMotion: { mode: 'inherit' },
    ...overrides,
  } as MotionGroup;
}

test('a forward spatial edit applies authored deltas to the evolved pose and keeps motion running', () => {
  const leaf = runtimeLeaf('leaf', {
      frame: { x: 0.43, y: 0.58, size: 0.2, rotation: 0.1 },
      motion: { mode: 'orbit' },
      orbit: { cx: 0.5, cy: 0.5, rx: 0.12, ry: 0.08, angle: 0.2, phase: 0.4, speed: 1.1 },
      wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.2, rate: 0.7 },
    }),
    sibling = runtimeLeaf('sibling', { motion: { mode: 'drift' }, initialVelocity: { x: 0.01, y: -0.02 } }),
    root = runtimeGroup('root', [leaf, sibling], { memberMotion: { mode: 'still' } });
  let state = createSpatialState(root);
  for (let tick = 0; tick < 90; tick++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  const pose = state.poses.leaf,
    siblingPose = state.poses.sibling;
  const after: MotionNode = {
    ...leaf,
    frame: {
      ...leaf.frame,
      x: leaf.frame.x + 0.08,
      y: leaf.frame.y - 0.03,
      size: leaf.frame.size * 1.25,
      rotation: leaf.frame.rotation + 0.2,
    },
    orbit: { ...leaf.orbit!, cx: leaf.orbit!.cx + 0.08, cy: leaf.orbit!.cy - 0.03 },
    wander: { ...leaf.wander!, cx: leaf.wander!.cx + 0.08, cy: leaf.wander!.cy - 0.03 },
  };
  const result = reconcileSpatialEdits(root, state, [{ before: leaf, after }]);
  expect(result.update).toBe(state.update);
  expect(result.time).toBe(state.time);
  expect(result.poses.leaf.frame).toEqual({
    x: pose.frame.x + (after.frame.x - leaf.frame.x),
    y: pose.frame.y + (after.frame.y - leaf.frame.y),
    size: pose.frame.size * (after.frame.size / leaf.frame.size),
    rotation: pose.frame.rotation + (after.frame.rotation - leaf.frame.rotation),
  });
  expect(result.poses.leaf.velocity).toBe(pose.velocity);
  expect(result.poses.leaf.orbit).toEqual({
    ...pose.orbit!,
    cx: pose.orbit!.cx + (after.orbit!.cx - leaf.orbit!.cx),
    cy: pose.orbit!.cy + (after.orbit!.cy - leaf.orbit!.cy),
  });
  expect(result.poses.leaf.orbit?.phase).toBe(pose.orbit?.phase);
  expect(result.poses.leaf.wander).toEqual({
    ...pose.wander!,
    cx: pose.wander!.cx + (after.wander!.cx - leaf.wander!.cx),
    cy: pose.wander!.cy + (after.wander!.cy - leaf.wander!.cy),
  });
  expect(result.poses.sibling).toBe(siblingPose);
  const continued = advanceSpatialState(root, result, 1 / 60, defaultSliceRate);
  expect(continued.poses.leaf.orbit?.phase).not.toBe(result.poses.leaf.orbit?.phase);
  expect(continued.poses.leaf.motionEpochTime).toBeUndefined();
});

test('group restart initializes only that group while retaining descendants and siblings at the current clock', () => {
  const child = runtimeLeaf('child', { frame: { x: 0.6, y: 0.4, size: 0.2, rotation: 0.1 } }),
    mover = runtimeGroup('mover', [child], {
      frame: { x: 0.4, y: 0.6, size: 0.7, rotation: 0.2 },
      initialVelocity: { x: 0.02, y: -0.01 },
      motion: { mode: 'drift' },
    }),
    sibling = runtimeLeaf('sibling', { motion: { mode: 'drift' }, initialVelocity: { x: -0.01, y: 0.015 } }),
    root = runtimeGroup('root', [mover, sibling], { memberMotion: { mode: 'still' } });
  let state = createSpatialState(root);
  for (let tick = 0; tick < 90; tick++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  const childPose = state.poses.child,
    siblingPose = state.poses.sibling,
    worldBefore = spatialWorldFrames(root, state).get('child')!;
  const after: MotionGroup = {
    ...mover,
    frame: { ...mover.frame, x: 0.48, size: 0.84, rotation: 0.5 },
  };
  const change: SpatialDefinitionChange = { before: mover, after };
  const restarted = reconcileSpatialEdits(root, state, [change], 'restart-affected');
  expect(restarted.update).toBe(90);
  expect(restarted.time).toBeCloseTo(1.5, 9);
  expect(restarted.poses.mover.frame).toEqual(after.frame);
  expect(restarted.poses.mover.velocity).toEqual(after.initialVelocity);
  expect(restarted.poses.mover.motionEpochTime).toBe(restarted.time);
  expect(restarted.poses.child).toBe(childPose);
  expect(restarted.poses.sibling).toBe(siblingPose);
  const worldAfter = spatialWorldFrames(root, restarted).get('child')!;
  expect(worldAfter.x).not.toBe(worldBefore.x);
  expect(worldAfter.size).not.toBe(worldBefore.size);
  const advanced = advanceSpatialState(root, restarted, 1 / 60, defaultSliceRate);
  expect(advanced.poses.mover.motionEpochTime).toBe(restarted.time);
  expect(advanced.poses.mover.frame.x).toBeCloseTo(after.frame.x + after.initialVelocity.x / 60, 12);
});

test('history restart restores authored forcing at a late scene time and leaves other poses intact', () => {
  const target = runtimeLeaf('wanderer', {
      frame: { x: 0.48, y: 0.52, size: 0.15, rotation: 0 },
      initialVelocity: { x: 0.01, y: -0.02 },
      motion: { mode: 'wander' },
      wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.22, rate: 0.8 },
    }),
    sibling = runtimeLeaf('still-sibling'),
    root = runtimeGroup('root', [target, sibling], { memberMotion: { mode: 'still' } });
  let late = createSpatialState(root);
  expect(late.poses.wanderer.motionEpochTime).toBeUndefined();
  for (let tick = 0; tick < 120; tick++) {
    late = advanceSpatialState(root, late, 1 / 60, defaultSliceRate);
  }
  const siblingPose = late.poses['still-sibling'];
  const restoredTarget: MotionNode = {
    ...target,
    frame: { ...target.frame, x: 0.53 },
    initialVelocity: { x: -0.015, y: 0.012 },
    wander: { ...target.wander!, cx: 0.55, cy: 0.47 },
  };
  const restarted = reconcileSpatialEdits(
    root,
    late,
    [{ before: target, after: restoredTarget }],
    'restart-affected',
  );
  expect(restarted.update).toBe(120);
  expect(restarted.time).toBeCloseTo(2, 9);
  expect(restarted.poses.wanderer).toMatchObject({
    frame: restoredTarget.frame,
    velocity: restoredTarget.initialVelocity,
    wander: restoredTarget.wander,
    motionEpochTime: restarted.time,
  });
  expect(restarted.poses['still-sibling']).toBe(siblingPose);

  const freshRoot = runtimeGroup('root', [restoredTarget, sibling], { memberMotion: { mode: 'still' } });
  const freshOne = advanceSpatialState(freshRoot, createSpatialState(freshRoot), 1 / 60, defaultSliceRate);
  const lateOne = advanceSpatialState(root, restarted, 1 / 60, defaultSliceRate);
  expect(lateOne.poses.wanderer.frame).toEqual(freshOne.poses.wanderer.frame);
  expect(lateOne.poses.wanderer.velocity.x).toBeCloseTo(freshOne.poses.wanderer.velocity.x, 12);
  expect(lateOne.poses.wanderer.velocity.y).toBeCloseTo(freshOne.poses.wanderer.velocity.y, 12);
  expect(lateOne.poses.wanderer.wander).toEqual(freshOne.poses.wanderer.wander);
  expect(lateOne.time).toBeCloseTo(121 / 60, 9);
  expect(lateOne.poses.wanderer.motionEpochTime).toBe(restarted.time);
});

test('continuing exact no-ops preserve state and pose identities; replay can restart an explicit no-op target', () => {
  const leaf = runtimeLeaf('leaf'),
    root = runtimeGroup('root', [leaf]),
    initial = createSpatialState(root);
  const unchanged = reconcileSpatialEdits(root, initial, [{ before: leaf, after: leaf }]);
  expect(unchanged).toBe(initial);
  expect(unchanged.poses.leaf).toBe(initial.poses.leaf);

  const late: SpatialRuntimeState = {
    ...initial,
    update: 120,
    time: 2,
  };
  const restarted = reconcileSpatialEdits(root, late, [{ before: leaf, after: leaf }], 'restart-affected');
  expect(restarted).not.toBe(late);
  expect(restarted.update).toBe(120);
  expect(restarted.time).toBeCloseTo(2, 9);
  expect(restarted.poses.leaf).not.toBe(late.poses.leaf);
  expect(restarted.poses.leaf.motionEpochTime).toBe(2);
});

/** Two members run 5 s under `before`, then a motion edit gives them `after`, as patch-motion reports it: same
 * spatial definition, changed resolved motion. */
function motionEdit(
  before: MotionNode['motion'],
  after: MotionNode['motion'],
  extra: Partial<MotionNode> = {},
) {
  const members = [
    runtimeLeaf('a', {
      frame: { x: 0.4, y: 0.6, size: 0.1, rotation: 0 },
      initialVelocity: { x: 0.05, y: 0.03 },
      motion: before,
      ...extra,
    }),
    runtimeLeaf('b', { frame: { x: 0.62, y: 0.42, size: 0.1, rotation: 0 }, motion: before, ...extra }),
  ];
  const root = runtimeGroup('root', members, { memberMotion: { mode: 'still' } });
  let state = createSpatialState(root);
  for (let tick = 0; tick < 300; tick++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  const edited = members.map((node) => ({ ...node, motion: after })),
    editedRoot = runtimeGroup('root', edited, { memberMotion: { mode: 'still' } });
  const changes = members.map((node, index) => ({ before: node, after: edited[index] }));
  return { root, state, editedRoot, edited: reconcileSpatialEdits(editedRoot, state, changes) };
}

const withSettings = (mode: MotionMode, changes: Partial<MotionSettings>) => ({
  mode,
  settings: { ...defaultMotionSettings, ...changes },
});

test.each([
  ['drift to vortex', { mode: 'drift' }, { mode: 'vortex' }],
  ['vortex swirl', { mode: 'vortex' }, withSettings('vortex', { swirl: 3 })],
  ['cluster cohesion', { mode: 'attract' }, withSettings('attract', { cohesion: 2.5 })],
  ['drift to repel', { mode: 'drift' }, { mode: 'repel' }],
  ['flow strength', { mode: 'flow' }, withSettings('flow', { flowStrength: 2 })],
  ['flow to turbulent', { mode: 'flow' }, { mode: 'turbulent' }],
  ['drift to cursor', { mode: 'drift' }, { mode: 'cursor' }],
  ['wander speed', { mode: 'wander' }, withSettings('wander', { wanderSpeed: 2 })],
  ['drift to pathless orbit', { mode: 'drift' }, { mode: 'orbit' }],
  ['gravity damping', { mode: 'gravity' }, withSettings('gravity', { damping: 2 })],
  ['gravity to Coulomb', { mode: 'gravity' }, { mode: 'coulomb' }],
] as const)(
  'a motion edit (%s) continues from the current pose under the new settings',
  (_, before, after) => {
    const { root, state, editedRoot, edited } = motionEdit(before, after, {
      // A mass or charge for Gravity and Coulomb.
      gain: 1,
      wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.3, rate: 0.7 },
    });
    // Same clock, same poses, same motion epoch: nothing jumps back to the authored setup.
    expect(edited).toBe(state);
    const next = advanceSpatialState(editedRoot, edited, 1 / 60, defaultSliceRate),
      unedited = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
    for (const id of ['a', 'b']) {
      const to = next.poses[id].frame,
        old = unedited.poses[id].frame;
      // One step under the new settings lands beside where the old ones would: the path bends, it does not jump.
      expect(Math.hypot(to.x - old.x, to.y - old.y)).toBeLessThan(0.3 / 60);
    }
    // The new setting is in force from the first step.
    expect(['a', 'b'].some((id) => !Object.is(next.poses[id].frame.x, unedited.poses[id].frame.x))).toBe(
      true,
    );

    // Undo is the reverse motion edit and continues too.
    const undone = reconcileSpatialEdits(
      root,
      next,
      root.children.map((node, index) => ({ before: editedRoot.children[index], after: node })),
    );
    expect(undone).toBe(next);
  },
);

test('entering Orbit takes the path over through the current position about its centre', () => {
  const path = { cx: 0.5, cy: 0.5, rx: 0.12, ry: 0.08, angle: 0.2, phase: 0.4, speed: 1.1 };
  const { state, editedRoot, edited } = motionEdit({ mode: 'drift' }, { mode: 'orbit' }, { orbit: path });
  for (const id of ['a', 'b']) {
    const pose = edited.poses[id];
    expect(pose.frame).toBe(state.poses[id].frame);
    expect(pose.velocity).toBe(state.poses[id].velocity);
    expect(pose.orbit).toMatchObject({ cx: path.cx, cy: path.cy, angle: path.angle, speed: path.speed });
    expect(pose.orbit!.rx / pose.orbit!.ry).toBeCloseTo(path.rx / path.ry, 12);
    const on = orbitalPosition(pose.orbit!);
    expect(on.x).toBeCloseTo(pose.frame.x, 12);
    expect(on.y).toBeCloseTo(pose.frame.y, 12);
  }
  const next = advanceSpatialState(editedRoot, edited, 1 / 60, defaultSliceRate);
  for (const id of ['a', 'b']) {
    const from = edited.poses[id],
      to = next.poses[id];
    expect(to.orbit!.phase - from.orbit!.phase).toBeCloseTo(path.speed / 60, 12);
    expect(Math.hypot(to.frame.x - from.frame.x, to.frame.y - from.frame.y)).toBeLessThan(
      (path.speed * Math.max(from.orbit!.rx, from.orbit!.ry)) / 60 + 1e-12,
    );
  }

  // Still orbiting, a later motion edit keeps the path exactly.
  const again = reconcileSpatialEdits(
    editedRoot,
    next,
    editedRoot.children.map((node) => ({ before: node, after: node })),
  );
  expect(again).toBe(next);
});

test('entering Orbit beyond the largest fitting path moves the centre so the path runs through the object', () => {
  const path = { cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.1, angle: 0, phase: 0, speed: 1 },
    leaf = runtimeLeaf('corner', { frame: { x: 0.95, y: 0.95, size: 0.05, rotation: 0 }, orbit: path }),
    root = runtimeGroup('root', [leaf], { memberMotion: { mode: 'still' } }),
    orbiting = { ...leaf, motion: { mode: 'orbit' } as const },
    editedRoot = runtimeGroup('root', [orbiting], { memberMotion: { mode: 'still' } });
  const edited = reconcileSpatialEdits(editedRoot, createSpatialState(root), [
    { before: leaf, after: orbiting },
  ]);
  const orbit = edited.poses.corner.orbit!;
  expect(orbit.phase).toBeCloseTo(Math.PI / 4, 12);
  expect(orbit.cx).not.toBeCloseTo(0.5, 2);
  const on = orbitalPosition(orbit);
  expect(on.x).toBeCloseTo(0.95, 9);
  expect(on.y).toBeCloseTo(0.95, 9);
  const next = advanceSpatialState(editedRoot, edited, 1 / 60, defaultSliceRate).poses.corner;
  expect(Math.hypot(next.frame.x - 0.95, next.frame.y - 0.95)).toBeLessThan(orbit.speed * orbit.rx * 0.02);
});

test('a rotated path shrunk to fit stays inside the box the orbit check enforces without rounding slack', () => {
  // Without the hair under the bound, rounding puts this ellipse a ulp outside and orbitalPosition throws.
  const path = {
      cx: 0.4741945111761917,
      cy: 0.5466426369038712,
      rx: 0.1808390390826389,
      ry: 0.19147718700114638,
      angle: 2.8457829755265265,
      phase: 2.1640494377352297,
    },
    leaf = runtimeLeaf('tilted', {
      frame: { x: 0.12255512760020792, y: 0.18401726777665317, size: 0.05, rotation: 0 },
      orbit: { ...path, speed: 1 },
    }),
    root = runtimeGroup('root', [leaf], { memberMotion: { mode: 'still' } }),
    orbiting = { ...leaf, motion: { mode: 'orbit' } as const },
    editedRoot = runtimeGroup('root', [orbiting], { memberMotion: { mode: 'still' } });
  const edited = reconcileSpatialEdits(editedRoot, createSpatialState(root), [
    { before: leaf, after: orbiting },
  ]);
  expect(() => orbitalPosition(edited.poses.tilted.orbit!)).not.toThrow();
  expect(() => advanceSpatialState(editedRoot, edited, 1 / 60, defaultSliceRate)).not.toThrow();
});

test('an authored path of zero radius takes over through the object', () => {
  const path = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0, angle: 0, phase: 0.3, speed: 1 },
    leaf = runtimeLeaf('flat', { frame: { x: 0.3, y: 0.7, size: 0.05, rotation: 0 }, orbit: path }),
    root = runtimeGroup('root', [leaf], { memberMotion: { mode: 'still' } }),
    orbiting = { ...leaf, motion: { mode: 'orbit' } as const },
    editedRoot = runtimeGroup('root', [orbiting], { memberMotion: { mode: 'still' } });
  const edited = reconcileSpatialEdits(editedRoot, createSpatialState(root), [
    { before: leaf, after: orbiting },
  ]);
  const on = orbitalPosition(edited.poses.flat.orbit!);
  expect(on.x).toBeCloseTo(0.3, 9);
  expect(on.y).toBeCloseTo(0.7, 9);
  expect(() => advanceSpatialState(editedRoot, edited, 1 / 60, defaultSliceRate)).not.toThrow();
});

function wanderFrom(frame: { x: number; y: number }, edit: (node: MotionNode) => MotionNode) {
  const region = { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.2, rate: 0.8 },
    leaf = runtimeLeaf('w', {
      frame: { ...frame, size: 0.05, rotation: 0 },
      motion: { mode: 'drift' },
      wander: region,
    }),
    root = runtimeGroup('root', [leaf], { memberMotion: { mode: 'still' } }),
    after = edit(leaf),
    editedRoot = runtimeGroup('root', [after], { memberMotion: { mode: 'still' } });
  let state = reconcileSpatialEdits(editedRoot, createSpatialState(root), [{ before: leaf, after }]);
  const track = [state.poses.w.frame];
  for (let tick = 0; tick < 600; tick++) {
    state = advanceSpatialState(editedRoot, state, 1 / 60, defaultSliceRate);
    track.push(state.poses.w.frame);
  }
  return { track, region };
}

test('Wander from outside its region returns over several steps, never in one jump', () => {
  // 0.19 outside the outer edge, as when switching to Wander from a drift.
  const { track, region } = wanderFrom({ x: 0.89, y: 0.5 }, (node) => ({
    ...node,
    motion: { mode: 'wander' },
  }));
  const steps = track.slice(1).map((frame, i) => Math.hypot(frame.x - track[i].x, frame.y - track[i].y));
  expect(Math.max(...steps)).toBeLessThan(0.02);
  const radii = track.map((frame) => Math.hypot(frame.x - region.cx, frame.y - region.cy));
  expect(radii[0]).toBeCloseTo(0.39, 9);
  expect(radii[5]).toBeGreaterThan(region.outer);
  expect(radii[radii.findIndex((radius) => radius <= region.outer)]).toBeLessThanOrEqual(region.outer);
  expect(radii.slice(-60).every((radius) => radius <= region.outer + 1e-9 && radius >= region.inner)).toBe(
    true,
  );
});

test('lowering the Wander radius brings an object outside the smaller region in smoothly', () => {
  const { track } = wanderFrom({ x: 0.68, y: 0.5 }, (node) => ({
    ...node,
    motion: { mode: 'wander', settings: { ...defaultMotionSettings, wanderRadius: 0.5 } },
  }));
  const steps = track.slice(1).map((frame, i) => Math.hypot(frame.x - track[i].x, frame.y - track[i].y));
  // The region shrinks to outer 0.1; the object sits 0.08 outside it.
  expect(Math.hypot(track[0].x - 0.5, track[0].y - 0.5)).toBeCloseTo(0.18, 9);
  expect(Math.max(...steps)).toBeLessThan(0.02);
  const last = track[track.length - 1];
  expect(Math.hypot(last.x - 0.5, last.y - 0.5)).toBeLessThanOrEqual(0.1 + 1e-9);
});

test('a merged-away object stays gone across a motion edit and its Undo, and the survivor keeps its strength', () => {
  const members = [
    runtimeLeaf('a', {
      gain: 2,
      frame: { x: 0.45, y: 0.5, size: 0.2, rotation: 0 },
      initialVelocity: { x: 0.2, y: 0 },
    }),
    runtimeLeaf('b', { gain: -0.5, frame: { x: 0.55, y: 0.5, size: 0.2, rotation: 0 } }),
  ];
  const merging = (damping: number) =>
    runtimeGroup('root', members, {
      memberMotion: withSettings('gravity', { collision: 'merge', damping }),
    });
  const before = merging(0),
    after = merging(1);
  let state = createSpatialState(before);
  for (let tick = 0; tick < 30 && !state.poses.b.removed; tick++) {
    state = advanceSpatialState(before, state, 1 / 60, defaultSliceRate);
  }
  expect(state.poses.b.removed).toBe(true);
  expect(state.poses.a.absorbedStrength).toBe(-0.5);
  const changes = members.map((node) => ({ before: node, after: node }));
  const edited = reconcileSpatialEdits(after, state, changes);
  expect(edited.poses.b.removed).toBe(true);
  expect(edited.poses.a.absorbedStrength).toBe(-0.5);
  const undone = reconcileSpatialEdits(
    before,
    advanceSpatialState(after, edited, 1 / 60, defaultSliceRate),
    changes,
  );
  expect(undone.poses.b.removed).toBe(true);
  expect(undone.poses.a.absorbedStrength).toBe(-0.5);
});

test('a Coulomb merge retains its added mass and signed charge across later slices', () => {
  const root = runtimeGroup(
    'root',
    [
      runtimeLeaf('a', {
        gain: 0.2,
        frame: { x: 0.45, y: 0.5, size: 0.2, rotation: 0 },
        initialVelocity: { x: 0.2, y: 0 },
      }),
      runtimeLeaf('b', { gain: -0.1, frame: { x: 0.55, y: 0.5, size: 0.2, rotation: 0 } }),
    ],
    {
      memberMotion: {
        mode: 'coulomb',
        settings: { ...defaultMotionSettings, forceStrength: 0.5, collision: 'merge' },
      },
    },
  );
  let state = createSpatialState(root);
  for (let frame = 0; frame < 30 && !state.poses.b.removed; frame++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  }
  expect(state.poses.b.removed).toBe(true);
  expect(state.poses.a.absorbedMass).toBeCloseTo(0.1, 12);
  expect(state.poses.a.absorbedCharge).toBeCloseTo(-0.05, 12);
  const next = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
  expect(next.poses.a.absorbedMass).toBeCloseTo(0.1, 12);
  expect(next.poses.a.absorbedCharge).toBeCloseTo(-0.05, 12);
});

/** The legacy one-object path stepped in the scene clock's slices, as `advanceSpatialState` takes a frame. */
function advanceSlices(
  root: GroupNode,
  seconds: number,
  cursor: WorldCursor | undefined,
  time: number,
): GroupNode {
  const first = Math.floor(time * defaultSliceRate + 1e-6),
    last = Math.floor((time + seconds) * defaultSliceRate + 1e-6);
  for (let slice = first; slice < last; slice++) {
    root = advanceComposition(root, 1 / defaultSliceRate, cursor, slice / defaultSliceRate);
  }
  return root;
}

function checkComposition(state: SpatialRuntimeState, root: MotionGroup, expected: GroupNode): void {
  const frames = spatialWorldFrames(root, state);
  for (const entry of compositionWorldEntries(expected)) {
    const frame = frames.get(entry.node.id)!;
    for (const key of ['x', 'y', 'size', 'rotation'] as const) {
      expect(frame[key], `${entry.node.id}.${key}`).toBeCloseTo(entry.frame[key], 12);
    }
    expect(state.poses[entry.node.id].velocity.x).toBeCloseTo(entry.node.vx, 12);
    expect(state.poses[entry.node.id].velocity.y).toBeCloseTo(entry.node.vy, 12);
  }
}

test('all existing scenes agree with the actual composition motion path', () => {
  // The legacy path moves one object at a time; Gravity and Coulomb step their masses together (pair-law tests).
  const pairLaw = (node: {
    motion?: { mode: string };
    memberMotion?: { mode: string };
    children?: unknown[];
  }): boolean =>
    ['gravity', 'coulomb'].includes(node.motion?.mode ?? '') ||
    ['gravity', 'coulomb'].includes(node.memberMotion?.mode ?? '') ||
    (node.children ?? []).some((child) => pairLaw(child as Parameters<typeof pairLaw>[0]));
  for (const preset of scenePresets) {
    const scene = createScene(preset.id, 123);
    if (pairLaw(scene.root)) {
      continue;
    }
    const converted = convertSceneDefinition(scene);
    let spatial = createSpatialState(converted.root),
      legacy = scene.root;
    for (let tick = 0; tick < 4; tick++) {
      legacy = advanceSlices(legacy, 1 / 60, undefined, spatial.time);
      spatial = advanceSpatialState(converted.root, spatial, 1 / 60, defaultSliceRate);
      checkComposition(spatial, converted.root, legacy);
    }
  }
});

const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'inherit' },
  children,
  aggregate: null,
});
function mixedDocument(): FieldDocument {
  const scalar: FieldObjectDefinition = {
    ...scalarObjectDefaults('scalar'),
    kind: 'field',
    frame: { x: 0.3, y: 0.4, size: 0.1, rotation: 0 },
    initialVelocity: { x: 0.02, y: -0.01 },
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  };
  const scalarRoot: FieldGroupDefinition = {
    ...group('scalar-root', [scalar]),
    aggregate: { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 },
  };
  const flow: FieldObjectDefinition = {
    ...scalarObjectDefaults('flow'),
    kind: 'vector-field',
    initialVelocity: { x: -0.03, y: 0.01 },
    frame: { x: 0.6, y: 0.5, size: 0.15, rotation: 0.2 },
    producer: { kind: 'velocity', kernel: 'vortex', strength: 0.8, scale: 1, seed: 2187 },
  };
  const complex: FieldObjectDefinition = {
    ...scalarObjectDefaults('complex'),
    kind: 'complex-field',
    initialVelocity: { x: 0.01, y: 0.03 },
    frame: { x: 0.7, y: 0.6, size: 0.12, rotation: -0.2 },
    producer: {
      kind: 'orbital',
      terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
      slice: defaultOrbitalSlice,
      orientation: identityOrbitalOrientation,
      modelTimeRate: 1,
    },
  };
  const painted: FieldObjectDefinition = {
    ...scalarObjectDefaults('painted'),
    kind: 'field',
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
  };
  const document: FieldDocument = {
    format: 'nablab',
    version: 2,
    root: {
      ...group('document', [painted, group('living', [scalarRoot, flow, complex])]),
      memberMotion: { mode: 'drift' },
    },
  };
  validateFieldDocument(document, { painted: 'painted', living: 'living', scalarAggregate: 'scalar-root' });
  return document;
}

test('mixed-family payloads/kind/evaluators cannot participate in structural pose creation or advancement', () => {
  const document = mixedDocument(),
    root = document.root,
    initial = createSpatialState(root);
  const expected = advanceSpatialState(root, initial, 1 / 60, defaultSliceRate);
  const living = root.children[1] as FieldGroupDefinition,
    scalarRoot = living.children[0] as FieldGroupDefinition;
  for (const leaf of [scalarRoot.children[0], ...living.children.slice(1)]) {
    for (const key of ['producer', 'kind', 'evaluate']) {
      Object.defineProperty(leaf, key, {
        get: () => {
          throw Error(`Motion read ${key}`);
        },
      });
    }
  }
  expect(createSpatialState(root)).toEqual(initial);
  expect(advanceSpatialState(root, initial, 1 / 60, defaultSliceRate)).toEqual(expected);
  expect(expected.poses.scalar.frame.x).not.toBe(initial.poses.scalar.frame.x);
  expect(expected.poses.flow.frame.x).not.toBe(initial.poses.flow.frame.x);
  expect(expected.poses.complex.frame.x).not.toBe(initial.poses.complex.frame.x);
});

test('Living-only advancement retains Painted/outside poses and ancestor inheritance without resetting state or double-ticking', () => {
  const document = mixedDocument(),
    initial = createSpatialState(document.root);
  const cachedPaint: ObjectPose = {
    frame: { ...initial.poses.painted.frame, x: 0.37 },
    velocity: { x: 0.2, y: -0.1 },
    wander: { cx: 0.5, cy: 0.5, inner: 0.02, outer: 0.2, rate: 0.5 },
  };
  const before: SpatialRuntimeState = {
    ...initial,
    update: 17,
    time: 17 / 60,
    poses: { ...initial.poses, painted: cachedPaint },
  };
  const saved = structuredClone(before),
    after = advanceSpatialState(document.root, before, 1 / 60, defaultSliceRate, undefined, 'living');
  expect(after.update).toBe(18);
  expect(after.time).toBe(18 / 60);
  expect(after.poses.painted).toBe(cachedPaint);
  expect(after.poses.document).toBe(before.poses.document);
  expect(after.poses.living).toBe(before.poses.living);
  expect(after.poses.flow.frame.x).toBeCloseTo(0.6 - 0.03 / 60, 15);
  expect(before).toEqual(saved);
  expect(() =>
    advanceSpatialState(document.root, before, 1 / 60, defaultSliceRate, undefined, 'missing'),
  ).toThrow(/Unknown active motion group/);
  expect(() =>
    advanceSpatialState(document.root, before, 1 / 60, defaultSliceRate, undefined, 'flow'),
  ).toThrow(/Unknown active motion group/);
});

test('disabled ancestors/subtrees freeze all member poses even under branch selection while clock advances once', () => {
  const document = mixedDocument(),
    living = document.root.children[1] as FieldGroupDefinition;
  for (const root of [
    { ...document.root, enabled: false },
    { ...document.root, children: [document.root.children[0], { ...living, enabled: false }] },
  ]) {
    const before = createSpatialState(root),
      after = advanceSpatialState(root, before, 1 / 60, defaultSliceRate, undefined, 'living');
    expect(after.update).toBe(1);
    expect(after.time).toBe(1 / 60);
    for (const id of Object.keys(before.poses)) {
      expect(after.poses[id]).toBe(before.poses[id]);
    }
  }
});

function cursorComposition(): GroupNode {
  const leaf = sourceNode(
    { ...createSources()[0], id: 'cursor-leaf', x: 0.51, y: 0.49, vx: 0.03, vy: -0.01, radius: 0.04 },
    { motion: { mode: 'inherit' }, domain: { x: 0.44, y: 0.56, size: 0.8, rotation: -0.4 } },
  );
  const inner = groupNode('inner', [leaf], {
    x: 0.54,
    y: 0.47,
    size: 0.7,
    rotation: 0.3,
    vx: 0.05,
    vy: -0.02,
    motion: { mode: 'drift' },
    memberMotion: { mode: 'inherit' },
  });
  const outer = groupNode('outer', [inner], {
    x: 0.4,
    y: 0.6,
    size: 0.65,
    rotation: 0.7,
    vx: 0.04,
    vy: 0.01,
    motion: { mode: 'drift' },
    memberMotion: { mode: 'cursor', settings: { ...defaultMotionSettings, activity: 0.7 } },
  });
  return groupNode('root', [outer]);
}

test('world cursor matches actual advanceComposition through pre-tick moving rotated groups and controller domains', () => {
  for (const cursor of [{ x: 0.65, y: 0.35 }, { x: 0, y: 1 }, { x: 1, y: 0 }, undefined]) {
    const scene = createScene('droplets', 1);
    scene.root = cursorComposition();
    const root = convertSceneDefinition(scene).root;
    let state = createSpatialState(root),
      oracle = scene.root;
    const initial = structuredClone(state);
    for (let tick = 0; tick < 20; tick++) {
      oracle = advanceSlices(oracle, 1 / 60, cursor, state.time);
      state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, cursor);
      checkComposition(state, root, oracle);
    }
    expect(initial.poses.outer.frame.x).toBe(0.4);
    expect(state.poses.outer.frame.x).not.toBe(initial.poses.outer.frame.x);
    expect(root.children[0].frame.x).toBe(0.4);
  }
});

test('every controller sees unadvanced peers and nested group bounds, independent of sibling order', () => {
  const source = createSources()[0];
  const leaves = [
    sourceNode({ ...source, id: 'a', x: 0.3, y: 0.4, radius: 0.08 }),
    sourceNode({ ...source, id: 'b', x: 0.7, y: 0.6, radius: 0.1 }),
  ];
  const moving = groupNode('moving', leaves, {
    vx: 0.04,
    vy: -0.01,
    motion: { mode: 'drift' },
    memberMotion: { mode: 'attract' },
  });
  const scene = createScene('droplets', 1);
  scene.root = groupNode('root', [moving]);
  const root = convertSceneDefinition(scene).root;
  const child = root.children[0] as FieldGroupDefinition;
  const reversed = { ...root, children: [{ ...child, children: [...child.children].toReversed() }] };
  let a = createSpatialState(root),
    b = createSpatialState(reversed),
    oracle = scene.root;
  for (let tick = 0; tick < 30; tick++) {
    oracle = advanceSlices(oracle, 1 / 60, undefined, a.time);
    a = advanceSpatialState(root, a, 1 / 60, defaultSliceRate);
    b = advanceSpatialState(reversed, b, 1 / 60, defaultSliceRate);
    expect(a).toEqual(b);
    checkComposition(a, root, oracle);
  }
});

test('pose initialization copies orbit/wander/frame/velocity and frame lookup uses runtime poses, including disabled nodes', () => {
  const leaf: MotionNode = {
    ...scalarObjectDefaults('leaf'),
    enabled: false,
    orbit: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.2, phase: 0.3, speed: 0.7 },
    wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.2, rate: 0.8 },
  };
  const root: MotionGroup = {
    ...scalarObjectDefaults('root'),
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    children: [leaf],
  };
  const state = createSpatialState(root);
  expect(Object.getPrototypeOf(state.poses)).toBeNull();
  for (const key of ['frame', 'orbit', 'wander'] as const) {
    expect(state.poses.leaf[key]).not.toBe(leaf[key]);
  }
  expect(state.poses.leaf.velocity).not.toBe(leaf.initialVelocity);
  const changed: SpatialRuntimeState = {
    ...state,
    poses: {
      ...state.poses,
      root: { ...state.poses.root, frame: { x: 0.4, y: 0.6, size: 2, rotation: Math.PI / 2 } },
    },
  };
  expect(spatialWorldFrames(root, changed).get('leaf')).toEqual({
    x: 0.4,
    y: 0.6,
    size: 2,
    rotation: Math.PI / 2,
  });
  expect(() => spatialWorldFrames(root, { ...state, poses: { root: state.poses.root } })).toThrow(
    "Missing runtime pose 'leaf'",
  );
});

test('invalid cursor rejects atomically before any pose/time publication', () => {
  const root = mixedDocument().root,
    before = createSpatialState(root),
    saved = structuredClone(before);
  for (const cursor of [
    null,
    { x: NaN, y: 0.5 },
    { x: Infinity, y: 0.5 },
    { x: -0.1, y: 0.5 },
    { x: 0.5, y: 1.1 },
  ]) {
    expect(() => advanceSpatialState(root, before, 1 / 60, defaultSliceRate, cursor as WorldCursor)).toThrow(
      /Motion target/,
    );
    expect(before).toEqual(saved);
  }
});

test('a controller failure after an earlier proposal leaves the committed pose snapshot and clock untouched', () => {
  const a: MotionNode = {
    ...scalarObjectDefaults('a'),
    frame: { x: 0.3, y: 0.4, size: 0.05, rotation: 0 },
    initialVelocity: { x: 0.1, y: 0 },
    motion: { mode: 'drift' },
  };
  const b: MotionNode = {
    ...scalarObjectDefaults('b'),
    frame: { x: 0.8, y: 0.6, size: 0.05, rotation: 0 },
    motion: { mode: 'drift' },
    domain: { x: 0.1, y: 0.1, size: 0.1, rotation: 0 },
  };
  const root: MotionGroup = {
    ...scalarObjectDefaults('root'),
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    children: [a, b],
  };
  const before = createSpatialState(root),
    saved = structuredClone(before);
  // Both controllers are structurally admitted; b's runtime point is outside its own domain.
  expect(() => advanceSpatialState(root, before, 1 / 60, defaultSliceRate)).toThrow(
    /requires finite motion state and coordinates/,
  );
  expect(before).toEqual(saved);
  expect(before.update).toBe(0);
  expect(before.poses.a.frame.x).toBe(0.3);
});

test('motionKey preserves actual Wander under topology rename while pose keys remain object ids', () => {
  const leaf = (id: string, motionKey?: string): MotionNode => ({
    ...scalarObjectDefaults(id),
    motionKey,
    frame: { x: 0.5, y: 0.5, size: 0.08, rotation: 0 },
    motion: { mode: 'wander' },
    wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.24, rate: 0.8 },
  });
  const root = (child: MotionNode): MotionGroup => ({
    ...scalarObjectDefaults('root'),
    motion: { mode: 'still' },
    children: [child],
    memberMotion: { mode: 'still' },
  });
  const original = root(leaf('painted')),
    renamed = root(leaf('painted-1', 'painted')),
    different = root(leaf('painted-1'));
  let a = createSpatialState(original),
    b = createSpatialState(renamed),
    c = createSpatialState(different);
  for (let tick = 0; tick < 120; tick++) {
    a = advanceSpatialState(original, a, 1 / 60, defaultSliceRate);
    b = advanceSpatialState(renamed, b, 1 / 60, defaultSliceRate);
    c = advanceSpatialState(different, c, 1 / 60, defaultSliceRate);
    expect(a.poses.painted).toEqual(b.poses['painted-1']);
    expect(b.poses).not.toHaveProperty('painted');
    expect(b.update).toBe(a.update);
    expect(b.time).toBe(a.time);
  }
  expect(c.poses['painted-1']).not.toEqual(a.poses.painted);
});

test('ribbon sources are the enabled leaves under the living root, at their current poses', () => {
  const leaf = (id: string, x: number, enabled = true): MotionNode => ({
    ...scalarObjectDefaults(id),
    enabled,
    frame: { x, y: 0.5, size: 0.1, rotation: 0 },
    motion: { mode: 'still' },
  });
  const group = (id: string, children: readonly MotionNode[], enabled = true): MotionGroup => ({
    ...scalarObjectDefaults(id),
    enabled,
    frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    motion: { mode: 'still' },
    children,
    memberMotion: { mode: 'still' },
  });
  const living = group('living', [
      leaf('a', 0.2),
      leaf('off', 0.4, false),
      group('off-group', [leaf('c', 0.6)], false),
    ]),
    root = group('root', [living, group('painted', [leaf('p', 0.9)])]);
  const state = createSpatialState(root);
  // The painted branch and everything disabled, or under a disabled group, leave out.
  expect(enabledSourcePositions(root, state, 'living')).toEqual([[0.2, 0.5]]);
  expect(enabledSourcePositions(root, state, 'nothing')).toEqual([]);
});

test('ribbon source states include running velocity transformed through moving parent frames', () => {
  const leaf = (id: string, velocity: readonly [number, number], mode: MotionMode = 'drift'): MotionNode => ({
      ...scalarObjectDefaults(id),
      frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 },
      initialVelocity: { x: velocity[0], y: velocity[1] },
      motion: { mode },
    }),
    group = (
      id: string,
      frame: CompositionFrame,
      velocity: readonly [number, number],
      children: readonly MotionNode[],
      mode: MotionMode = 'drift',
    ): MotionGroup => ({
      ...scalarObjectDefaults(id),
      frame,
      initialVelocity: { x: velocity[0], y: velocity[1] },
      motion: { mode },
      children,
      memberMotion: { mode: 'still' },
    });
  const source = leaf('star', [0.02, 0.01]),
    moving = group('moving', { x: 0.5, y: 0.5, size: 0.5, rotation: Math.PI / 2 }, [0.1, 0], [source]),
    living = group('living', { x: 0.5, y: 0.5, size: 1, rotation: 0 }, [0, 0], [moving], 'still'),
    root = group('root', { x: 0.5, y: 0.5, size: 1, rotation: 0 }, [0, 0], [living], 'still');
  let state = createSpatialState(root);
  expect(enabledSourceStates(root, state, 'living')).toEqual([[0.5, 0.5, 0.095, 0.01]]);
  state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, undefined, 'living');
  const [x, y, vx, vy] = enabledSourceStates(root, state, 'living')[0];
  const world = spatialWorldFrames(root, drawnSpatialState(state)).get('star')!;
  expect([x, y]).toEqual([world.x, world.y]);
  expect(vx).toBeCloseTo(0.095, 12);
  expect(vy).toBeCloseTo(0.01, 12);

  const heldLeaf = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, undefined, 'living', {
      held: ['star'],
    }),
    heldParent = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, undefined, 'living', {
      held: ['moving'],
    });
  expect(heldLeaf.poses.star.velocity).toEqual({ x: 0.02, y: 0.01 });
  expect(enabledSourceStates(root, heldLeaf, 'living')[0].slice(2)).toEqual([0.1, 0]);
  // Holding the parent removes its translation, while the unheld child still moves in the parent's frame.
  const [, , heldParentVx, heldParentVy] = enabledSourceStates(root, heldParent, 'living')[0];
  expect(heldParentVx).toBeCloseTo(-0.005, 12);
  expect(heldParentVy).toBeCloseTo(0.01, 12);

  const released = advanceSpatialState(root, heldLeaf, 1 / 60, defaultSliceRate, undefined, 'living');
  expect(released.poses.star.velocity).toEqual({ x: 0.02, y: 0.01 });
  expect(enabledSourceStates(root, released, 'living')[0].slice(2)).toEqual([0.095, 0.01]);
});

test('ribbon source velocity follows hold and release before the next motion slice', () => {
  const source: MotionNode = {
    ...scalarObjectDefaults('star'),
    initialVelocity: { x: 0.14, y: 0 },
    motion: { mode: 'drift' },
  };
  const living: MotionGroup = {
    ...scalarObjectDefaults('living'),
    motion: { mode: 'still' },
    children: [source],
    memberMotion: { mode: 'still' },
  };
  const initial = createSpatialState(living),
    held = advanceSpatialState(living, initial, 1 / 60, 1, undefined, living.id, { held: ['star'] }),
    heldThroughSlice = advanceSpatialState(living, held, 1, 1, undefined, living.id, { held: ['star'] });

  expect(enabledSourceStates(living, held, living.id)).toEqual([[0.5, 0.5, 0, 0]]);
  expect(held.poses.star.velocity).toEqual({ x: 0.14, y: 0 });
  for (const state of [held, heldThroughSlice]) {
    const released = advanceSpatialState(living, state, 1 / 60, 1),
      launched = advanceSpatialState(living, state, 1 / 60, 1, undefined, living.id, {
        launch: { star: { x: 0.31, y: 0.08 } },
      });
    expect(enabledSourceStates(living, released, living.id)).toEqual([[0.5, 0.5, 0.14, 0]]);
    expect(enabledSourceStates(living, launched, living.id)).toEqual([[0.5, 0.5, 0.31, 0.08]]);
  }
});

test('still ribbon source poses do not expose unused authored setup velocity', () => {
  const source: MotionNode = {
    ...scalarObjectDefaults('still'),
    initialVelocity: { x: 0.4, y: -0.2 },
    motion: { mode: 'still' },
  };
  const living: MotionGroup = {
    ...scalarObjectDefaults('living'),
    motion: { mode: 'still' },
    children: [source],
    memberMotion: { mode: 'still' },
  };
  expect(enabledSourceStates(living, createSpatialState(living), 'living')[0].slice(2)).toEqual([0, 0]);
});

test('structural topology reconciliation prunes removed poses and restarts restored descendants at the live tick', () => {
  const node = (
    id: string,
    frame: CompositionFrame,
    children?: readonly MotionNode[],
    enabled = true,
  ): MotionNode => ({
    ...scalarObjectDefaults(id),
    enabled,
    frame,
    initialVelocity: { x: 0.01, y: -0.005 },
    motion: { mode: 'drift' },
    ...(children === undefined ? {} : { children, memberMotion: { mode: 'inherit' } }),
  });
  const group = (id: string, frame: CompositionFrame, children: readonly MotionNode[]): MotionGroup => ({
    ...node(id, frame, children),
    children,
    memberMotion: { mode: 'inherit' },
  });
  const survivor = node('survivor', { x: 0.25, y: 0.35, size: 0.1, rotation: 0 }),
    removedLeaf = node('removed-leaf', { x: 0.7, y: 0.6, size: 0.08, rotation: 0.2 }, undefined, false),
    removedGroup = group('removed-group', { x: 0.2, y: 0.3, size: 0.5, rotation: 0.1 }, [removedLeaf]),
    living = group('living', { x: 0.5, y: 0.5, size: 1, rotation: 0 }, [survivor, removedGroup]),
    root = group('root', { x: 0.5, y: 0.5, size: 1, rotation: 0 }, [living]);
  let state = createSpatialState(root);
  for (let tick = 0; tick < 8; tick++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, undefined, living.id);
  }
  const residentSurvivor = state.poses.survivor,
    movedLivingPose: ObjectPose = {
      ...state.poses.living,
      frame: { ...state.poses.living.frame, x: 0.72, y: 0.42, rotation: 0.3 },
    };
  state = { ...state, poses: { ...state.poses, living: movedLivingPose } };
  const addedLeaf = node('added-disabled', { x: 0.8, y: 0.65, size: 0.12, rotation: -0.1 }, undefined, false),
    addedGroup = group('added-group', { x: 0.3, y: 0.25, size: 0.6, rotation: 0.2 }, [addedLeaf]),
    candidateLiving = group(living.id, living.frame, [survivor, addedGroup]),
    candidateRoot = group(root.id, root.frame, [candidateLiving]);
  const edited = reconcileSpatialTopology(candidateRoot, state, {
    addedIds: ['added-group', 'added-disabled'],
    removedIds: ['removed-group', 'removed-leaf'],
  });
  expect(edited.update).toBe(state.update);
  expect(edited.time).toBe(state.time);
  expect(edited.poses.survivor).toBe(residentSurvivor);
  expect(edited.poses.living).toBe(movedLivingPose);
  expect(edited.poses).not.toHaveProperty('removed-group');
  expect(edited.poses).not.toHaveProperty('removed-leaf');
  expect(edited.poses['added-group'].motionEpochTime).toBe(state.time);
  expect(edited.poses['added-disabled'].motionEpochTime).toBe(state.time);
  expect(edited.poses['added-disabled'].frame).toEqual(addedLeaf.frame);
  expect(spatialWorldFrames(candidateRoot, edited).get('added-disabled')).toEqual(
    composeCompositionFrames(
      composeCompositionFrames(movedLivingPose.frame, addedGroup.frame),
      addedLeaf.frame,
    ),
  );

  const restoredLiving = group(living.id, living.frame, [survivor, removedGroup]),
    restoredRoot = group(root.id, root.frame, [restoredLiving]),
    undone = reconcileSpatialTopology(restoredRoot, edited, {
      addedIds: ['removed-group', 'removed-leaf'],
      removedIds: ['added-group', 'added-disabled'],
    });
  expect(undone.update).toBe(state.update);
  expect(undone.time).toBe(state.time);
  expect(undone.poses.survivor).toBe(residentSurvivor);
  expect(undone.poses.living).toBe(movedLivingPose);
  expect(undone.poses['removed-group'].frame).toEqual(removedGroup.frame);
  expect(undone.poses['removed-leaf'].frame).toEqual(removedLeaf.frame);
  expect(undone.poses['removed-group'].motionEpochTime).toBe(state.time);
  expect(undone.poses['removed-leaf'].motionEpochTime).toBe(state.time);
  expect(undone.poses).not.toHaveProperty('added-group');
  expect(undone.poses).not.toHaveProperty('added-disabled');
  expect(spatialWorldFrames(restoredRoot, undone).get('removed-leaf')).toEqual(
    composeCompositionFrames(
      composeCompositionFrames(movedLivingPose.frame, removedGroup.frame),
      removedLeaf.frame,
    ),
  );
});

const pacedModes = [
  'drift',
  'attract',
  'repel',
  'orbit',
  'gravity',
  'coulomb',
  'vortex',
  'flow',
  'wander',
  'turbulent',
] as const;

/** One simulated second at a pace, stopping on the frame that reaches it. */
function playOneSecond(root: MotionGroup, paces: readonly number[]) {
  let state = createSpatialState(root),
    elapsed = 0;
  for (const seconds of paces) {
    if (elapsed >= 1 - 1e-9) {
      break;
    }
    state = advanceSpatialState(root, state, seconds, defaultSliceRate);
    elapsed += seconds;
  }
  return state;
}

test.each(pacedModes)('%s motion lands in the same place at any frame pace', (mode) => {
  const leaf = runtimeLeaf('leaf', {
      frame: { x: 0.43, y: 0.58, size: 0.2, rotation: 0 },
      motion: { mode },
      initialVelocity: { x: 0.03, y: -0.02 },
      orbit: { cx: 0.5, cy: 0.5, rx: 0.12, ry: 0.08, angle: 0.2, phase: 0.4, speed: 1.1 },
      wander: { cx: 0.5, cy: 0.5, inner: 0.04, outer: 0.2, rate: 0.7 },
    }),
    sibling = runtimeLeaf('sibling', { motion: { mode: 'drift' }, initialVelocity: { x: 0.01, y: -0.02 } }),
    root = runtimeGroup('root', [leaf, sibling], { memberMotion: { mode: 'still' } });
  const reference = playOneSecond(root, framePaces['60 Hz']);
  for (const [name, paces] of Object.entries(framePaces)) {
    const state = playOneSecond(root, paces);
    expect(state.time, name).toBeCloseTo(1, 6);
    for (const id of ['leaf', 'sibling']) {
      const error = Math.hypot(
        state.poses[id].frame.x - reference.poses[id].frame.x,
        state.poses[id].frame.y - reference.poses[id].frame.y,
      );
      expect(error, `${name} ${id}`).toBeLessThan(TOLERANCE);
    }
  }
});

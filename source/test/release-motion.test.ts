import { expect, test } from 'vite-plus/test';

import { heldTargets, planAimPaths, slingshotVelocity, throwVelocity } from '../app/release-plan';
import { defaultMotionSettings } from '../field';
import {
  defaultSliceRate,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../model/field-document';
import { applyFieldEdits } from '../model/field-edits';
import { scalarObjectDefaults } from '../model/scalar-document';
import {
  advanceSpatialState,
  createSpatialState,
  reconcileSpatialEdits,
  spatialWorldFrames,
  type MotionGroup,
} from '../runtime/spatial-state';

const leaf = (id: string, overrides: Partial<ScalarFieldObject> = {}): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'well', softness: 0.12 },
  ...overrides,
});
const group = (id: string, children: readonly FieldObjectDefinition[], overrides: object = {}) =>
  ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'gravity', settings: defaultMotionSettings },
    aggregate: null,
    children,
    ...overrides,
  }) as FieldGroupDefinition;
const run = (root: MotionGroup, seconds: number, state = createSpatialState(root)) => {
  while (state.time < seconds - 1e-9) {
    state = advanceSpatialState(root, state, Math.min(1 / 60, seconds - state.time), defaultSliceRate);
  }
  return state;
};

test('a throw keeps its on-screen speed at every Speed: wall-time pointer speed divided by Speed', () => {
  // 0.1 world in the last 100 ms, after a pause the window leaves out.
  const samples = [
    { time: 0, world: { x: 0.2, y: 0.5 } },
    { time: 400, world: { x: 0.2, y: 0.5 } },
    { time: 450, world: { x: 0.25, y: 0.48 } },
    { time: 500, world: { x: 0.3, y: 0.46 } },
  ];
  const atOne = throwVelocity(samples, 1),
    atQuarter = throwVelocity(samples, 0.25);
  expect(atOne.x).toBeCloseTo(1, 12);
  expect(atOne.y).toBeCloseTo(-0.4, 12);
  // Four times the scene velocity at a quarter Speed: the same 1 world per wall second on screen.
  expect(atQuarter.x * 0.25).toBeCloseTo(atOne.x, 12);
  expect(atQuarter.y * 0.25).toBeCloseTo(atOne.y, 12);
  // A pointer that rested through the window before letting go throws nothing.
  expect(throwVelocity([...samples, { time: 700, world: { x: 0.3, y: 0.46 } }], 1)).toEqual({ x: 0, y: 0 });
  expect(throwVelocity([{ time: 5, world: { x: 0.3, y: 0.46 } }], 1)).toEqual({ x: 0, y: 0 });
});

test('a drag holds still objects too, which a grid may move, and lets orbits run on', () => {
  const targets = ['still', 'gravity', 'orbit'].map((mode) => ({ id: mode, motion: { mode } }));
  expect(heldTargets(targets as unknown as Parameters<typeof heldTargets>[0])).toEqual(['still', 'gravity']);
});

test('the starting velocity feeds the integrator, and the arrow edit sets it on the running pose too', () => {
  // Alone, a Gravity mass coasts in a straight line at its starting velocity.
  const source = leaf('a', {
      frame: { x: 0.3, y: 0.5, size: 0.1, rotation: 0 },
      initialVelocity: { x: 0.1, y: -0.05 },
    }),
    root = group('root', [group('living', [source])], { memberMotion: { mode: 'still' } }) as MotionGroup;
  const coasted = run(root, 2).poses.a.frame;
  expect(coasted.x).toBeCloseTo(0.5, 9);
  expect(coasted.y).toBeCloseTo(0.4, 9);

  // The arrow is a spatial transform edit: the document keeps it, and the running pose takes it now.
  const document = { format: 'nablab', version: 3, root } as unknown as FieldDocument,
    edited = applyFieldEdits(document, [
      { kind: 'patch-spatial-transform', target: 'a', patch: { initialVelocity: { x: 0, y: 0.2 } } },
    ]);
  const after = ((edited.document.root as FieldGroupDefinition).children[0] as FieldGroupDefinition)
    .children[0];
  expect(after.initialVelocity).toEqual({ x: 0, y: 0.2 });
  expect(edited.inverse).toEqual([
    { kind: 'patch-spatial-transform', target: 'a', patch: { initialVelocity: { x: 0.1, y: -0.05 } } },
  ]);
  const midway = run(root, 1),
    reconciled = reconcileSpatialEdits(edited.document.root as MotionGroup, midway, [
      { before: source, after },
    ]);
  expect(reconciled.poses.a.velocity).toEqual({ x: 0, y: 0.2 });
  expect(reconciled.poses.a.frame).toEqual(midway.poses.a.frame);
  // Reset starts from the saved arrow.
  expect(createSpatialState(edited.document.root as MotionGroup).poses.a.velocity).toEqual({ x: 0, y: 0.2 });
});

test('a held mass stays put and still pulls; a launch sets the running velocity from the next step on', () => {
  const root = group('root', [
    leaf('sun', { gain: 2, frame: { x: 0.4, y: 0.5, size: 0.1, rotation: 0 } }),
    leaf('probe', { gain: 0.001, frame: { x: 0.6, y: 0.5, size: 0.02, rotation: 0 } }),
  ]) as MotionGroup;
  let state = createSpatialState(root);
  for (let frame = 0; frame < 10; frame++) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, undefined, 'root', { held: ['sun'] });
  }
  expect(state.poses.sun.frame).toEqual(root.children[0].frame);
  expect(state.poses.probe.frame.x).toBeLessThan(0.6);
  // An id the scene no longer has launches nothing.
  const launched = advanceSpatialState(root, state, 1 / 60, defaultSliceRate, undefined, 'root', {
    launch: { probe: { x: 0, y: 0.3 }, gone: { x: 1, y: 1 } },
  });
  expect(launched.poses.probe.frame.y).toBeCloseTo(0.5 + 0.3 / 60, 3);
  expect(launched.poses.gone).toBeUndefined();
});

test("the aim line steps at the scene's slice rate", () => {
  const root = group(
    'root',
    [
      leaf('sun', { gain: 2, motion: { mode: 'still' }, frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 } }),
      leaf('probe', { gain: 0.01, frame: { x: 0.8, y: 0.5, size: 0.02, rotation: 0 } }),
    ],
    { memberMotion: { mode: 'gravity', settings: defaultMotionSettings } },
  ) as MotionGroup;
  const start = createSpatialState(root),
    launch = { probe: { x: 0.1, y: -0.2 } };
  const at = (sliceRate?: number) =>
    planAimPaths({ root, sliceRate } as unknown as FieldDocument, start, 'root', launch).get('probe')!;
  const end = (path: { x: number; y: number }[]) => path[path.length - 1];
  expect(end(at(60))).not.toEqual(end(at(undefined)));
  // The same seconds stepped by hand at 60 slices a second land on the same point.
  let state = advanceSpatialState(root, start, 1 / 30, 60, undefined, 'root', { launch });
  for (let step = 1; step < at(60).length - 1; step++) {
    state = advanceSpatialState(root, state, 1 / 30, 60);
  }
  const probe = spatialWorldFrames(root, state).get('probe')!;
  expect(Math.hypot(end(at(60)).x - probe.x, end(at(60)).y - probe.y)).toBeLessThan(1e-9);
});

test('the slingshot aim line is the path the launched mass then takes', () => {
  const inner = group(
    'g',
    [
      leaf('sun', { gain: 2, motion: { mode: 'still' }, frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 } }),
      leaf('probe', { gain: 0.01, frame: { x: 0.8, y: 0.5, size: 0.02, rotation: 0 } }),
    ],
    { frame: { x: 0.5, y: 0.5, size: 0.8, rotation: 0 } },
  );
  const root = group('root', [inner], { memberMotion: { mode: 'still' } }) as MotionGroup;
  const document = { root } as unknown as FieldDocument;
  // Start part-way into a slice, as a release usually does.
  const start = advanceSpatialState(root, createSpatialState(root), 0.0123, defaultSliceRate);
  // Pulled down-left of the probe: launched up-right (in the group's units, as releaseLaunch hands it over).
  const launch = { probe: slingshotVelocity({ x: -0.05, y: 0.1 }) };
  expect(launch.probe).toEqual({ x: 0.1, y: -0.2 });
  const path = planAimPaths(document, start, 'root', launch).get('probe')!;
  expect(path).toHaveLength(91);

  let state = advanceSpatialState(root, start, 1 / 30, defaultSliceRate, undefined, 'root', { launch });
  const taken = [
    spatialWorldFrames(root, start).get('probe')!,
    spatialWorldFrames(root, state).get('probe')!,
  ];
  // The real scene runs at its own frame pace; slices on the scene clock make the path the same.
  while (taken.length < path.length) {
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
    state = advanceSpatialState(root, state, 1 / 60, defaultSliceRate);
    taken.push(spatialWorldFrames(root, state).get('probe')!);
  }
  for (const [index, point] of path.entries()) {
    expect(Math.hypot(point.x - taken[index].x, point.y - taken[index].y)).toBeLessThan(1e-9);
  }
  // It really curves around the sun rather than running straight.
  const straight = { x: path[0].x + 0.8 * 0.1 * 3, y: path[0].y - 0.8 * 0.2 * 3 };
  expect(Math.hypot(path[90].x - straight.x, path[90].y - straight.y)).toBeGreaterThan(0.05);
});

import { expect, test } from 'vite-plus/test';

import { defaultMotionSettings, type MotionMode } from '../field';
import { defaultSliceRate } from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import {
  advanceSpatialState,
  createSpatialState,
  drawnPoses,
  type MotionGroup,
  type MotionNode,
  type SpatialRuntimeState,
} from '../runtime/spatial-state';

// Every motion advances in whole slices of absolute scene time, so a scene time fixes the poses (fx-wfhdx).
const leaf = (id: string, overrides: Partial<MotionNode> = {}): MotionNode => ({
  ...scalarObjectDefaults(id),
  gain: 1,
  producer: { kind: 'influence', softness: 0.12 },
  ...overrides,
});
const scene = (mode: MotionMode): MotionGroup =>
  ({
    ...scalarObjectDefaults('root'),
    children: [
      leaf('a', {
        frame: { x: 0.3, y: 0.4, size: 0.08, rotation: 0 },
        initialVelocity: { x: 0.03, y: -0.02 },
      }),
      leaf('b', {
        frame: { x: 0.6, y: 0.5, size: 0.08, rotation: 0 },
        initialVelocity: { x: -0.01, y: 0.02 },
      }),
      leaf('c', { frame: { x: 0.5, y: 0.7, size: 0.08, rotation: 0 } }),
    ],
    memberMotion: { mode, settings: { ...defaultMotionSettings } },
  }) as MotionGroup;

const run = (root: MotionGroup, frames: readonly number[]): SpatialRuntimeState => {
  let state = createSpatialState(root);
  for (const seconds of frames) {
    state = advanceSpatialState(root, state, seconds, defaultSliceRate);
  }
  return state;
};
const repeat = (seconds: number, count: number) => Array.from({ length: count }, () => seconds);
const uneven = [0.013, 0.021, 1 / 60, 0.0089, 0.0431, 1 / 144, 0.0127];

for (const mode of [
  'drift',
  'attract',
  'repel',
  'vortex',
  'flow',
  'turbulent',
  'wander',
  'gravity',
  'coulomb',
] as const) {
  test(`${mode}: poses at a scene time do not depend on how frames split it`, () => {
    const root = scene(mode);
    const unevenFrames = Array.from({ length: 40 }, (_, i) => uneven[i % uneven.length]);
    const total = unevenFrames.reduce((sum, seconds) => sum + seconds, 0);
    // Whole frames of 1/60, then 1/144, then the uneven run, all to the same time.
    const target = Math.floor(total * defaultSliceRate) / defaultSliceRate + 1e-4;
    const split = (frames: readonly number[]) => {
      const taken: number[] = [];
      let time = 0;
      for (const seconds of frames) {
        if (time + seconds > target) {
          break;
        }
        taken.push(seconds);
        time += seconds;
      }
      taken.push(target - time);
      return run(
        root,
        taken.filter((seconds) => seconds > 0),
      );
    };
    const a = split(repeat(1 / 60, 200)),
      b = split(repeat(1 / 144, 400)),
      c = split(unevenFrames);
    for (const other of [b, c]) {
      expect(other.time).toBeCloseTo(a.time, 9);
      for (const id of ['a', 'b', 'c']) {
        expect(other.poses[id].frame.x).toBeCloseTo(a.poses[id].frame.x, 9);
        expect(other.poses[id].frame.y).toBeCloseTo(a.poses[id].frame.y, 9);
        expect(other.poses[id].velocity.x).toBeCloseTo(a.poses[id].velocity.x, 9);
        expect(other.poses[id].velocity.y).toBeCloseTo(a.poses[id].velocity.y, 9);
      }
    }
    expect(a.poses.a.frame).not.toEqual(createSpatialState(root).poses.a.frame);
  });
}

test('a step shorter than the leftover of a slice moves nothing; the slice lands when the clock crosses it', () => {
  const root = scene('drift');
  const start = createSpatialState(root);
  const half = advanceSpatialState(root, start, 0.5 / defaultSliceRate, defaultSliceRate);
  expect(half.time).toBeCloseTo(0.5 / defaultSliceRate, 12);
  expect(half.poses.a.frame).toEqual(start.poses.a.frame);
  const whole = advanceSpatialState(root, half, 0.5 / defaultSliceRate, defaultSliceRate);
  expect(whole.poses.a.frame.x).toBeCloseTo(0.3 + 0.03 / defaultSliceRate, 12);
});

const slice = 1 / defaultSliceRate;

test('the picture blends between the last two slices by the leftover fraction', () => {
  const root = scene('drift');
  const start = createSpatialState(root);
  // One slice of motion is 0.03 / 240 for a, so the pose after n slices is x0 + n * that.
  const at = (slices: number) => 0.3 + (slices * 0.03) / defaultSliceRate;
  for (const [fraction, slices] of [
    [0, 1],
    [0.5, 1.5],
    [0.999, 1.999],
  ] as const) {
    const state = advanceSpatialState(root, start, (2 + fraction) * slice, defaultSliceRate);
    expect(state.poses.a.frame.x).toBeCloseTo(at(2), 12);
    expect(drawnPoses(state).a.frame.x).toBeCloseTo(at(slices), 12);
    expect(drawnPoses(state).c.frame).toEqual(state.poses.c.frame);
  }
  // Time stands still on Pause, so the same state draws the same picture; a sub-slice step only moves the fraction.
  const paused = advanceSpatialState(root, start, 2.25 * slice, defaultSliceRate);
  expect(drawnPoses(paused)).toEqual(drawnPoses(paused));
  const later = advanceSpatialState(root, paused, 0.5 * slice, defaultSliceRate);
  expect(later.poses).toBe(paused.poses);
  expect(drawnPoses(later).a.frame.x).toBeCloseTo(at(1.75), 12);
});

test('a rate change mid-play moves no pose and holds the picture until the next slice', () => {
  const root = scene('drift'),
    dt = 0.001,
    speed = 0.03;
  for (const rate of [60, 960]) {
    let state = advanceSpatialState(root, createSpatialState(root), 0.1015, defaultSliceRate);
    const x = (s: typeof state) => drawnPoses(s).a.frame.x;
    let previous = x(state);
    for (let step = 0; step < 100; step++) {
      // The first step runs at the new rate: no slice is owed at once, so the drawn pose stays and then glides.
      state = advanceSpatialState(root, state, dt, rate);
      expect(x(state) - previous).toBeGreaterThanOrEqual(-1e-12);
      // At most the time passed plus the lag the old slice left, never a jump of a whole slice.
      expect(x(state) - previous).toBeLessThanOrEqual(speed * (dt + 1 / 240) + 1e-12);
      previous = x(state);
    }
    // Slices count from absolute time: the first 24 were 0.1 s at 240, then those from slice floor(0.1015 r) to floor(0.2015 r).
    const owed = (Math.floor(0.2015 * rate + 1e-6) - Math.floor(0.1015 * rate + 1e-6)) / rate;
    expect(state.poses.a.frame.x).toBeCloseTo(0.3 + speed * (0.1 + owed), 6);
  }
});

test('a dragged object snaps while the rest keeps gliding', () => {
  const root = scene('drift');
  let state = advanceSpatialState(root, createSpatialState(root), 2.5 * slice, defaultSliceRate);
  const dragged = { ...state.poses.a, frame: { ...state.poses.a.frame, x: 0.9 } };
  state = { ...state, poses: { ...state.poses, a: dragged } };
  const drawn = drawnPoses(state);
  expect(drawn.a.frame.x).toBe(0.9);
  expect(drawn.b.frame.x).not.toBe(state.poses.b.frame.x);
});

test('a merge snaps the survivor and the absorbed object is not blended', () => {
  const members = [
    leaf('a', {
      gain: 2,
      frame: { x: 0.45, y: 0.5, size: 0.2, rotation: 0 },
      initialVelocity: { x: 0.2, y: 0 },
    }),
    leaf('b', { gain: -0.5, frame: { x: 0.55, y: 0.5, size: 0.2, rotation: 0 } }),
  ];
  const root = {
    ...scalarObjectDefaults('root'),
    children: members,
    memberMotion: { mode: 'gravity', settings: { ...defaultMotionSettings, collision: 'merge', damping: 0 } },
  } as MotionGroup;
  let state = createSpatialState(root);
  for (let step = 0; step < 240 && !state.poses.b.removed; step++) {
    state = advanceSpatialState(root, state, slice, defaultSliceRate);
  }
  expect(state.poses.b.removed).toBe(true);
  const drawn = drawnPoses(state);
  expect(drawn.a.frame).toEqual(state.poses.a.frame);
  expect(drawn.b).toBe(state.poses.b);
});

test('a launch snaps the launched object to its stepped pose; the rest keeps gliding', () => {
  const root = scene('drift');
  const stepped = advanceSpatialState(root, createSpatialState(root), 2.25 * slice, defaultSliceRate);
  const launched = advanceSpatialState(root, stepped, 0.25 * slice, defaultSliceRate, undefined, root.id, {
    launch: { a: { x: 0.1, y: 0 } },
  });
  expect(launched.poses.a.velocity).toEqual({ x: 0.1, y: 0 });
  expect(drawnPoses(launched).a.frame).toEqual(launched.poses.a.frame);
  expect(drawnPoses(launched).b.frame).not.toEqual(launched.poses.b.frame);
});

test('an object whose motion epoch falls inside the slice (added mid-slice) steps from time zero', () => {
  const root = scene('wander');
  let state = advanceSpatialState(root, createSpatialState(root), 2.5 * slice, defaultSliceRate);
  state = { ...state, poses: { ...state.poses, a: { ...state.poses.a, motionEpochTime: state.time } } };
  expect(() => advanceSpatialState(root, state, 3 * slice, defaultSliceRate)).not.toThrow();
});

test('nodes with different motion epochs step as they would alone (a batch shares only an equal epoch)', () => {
  // Wander objects do not read each other, so a node's trajectory must not depend on its siblings' epochs.
  const root = scene('wander');
  const alone = (id: string, epoch: number): SpatialRuntimeState => {
    const only = { ...root, children: root.children.filter((node) => node.id === id) } as MotionGroup;
    let state = createSpatialState(only);
    state = {
      ...state,
      poses: { [id]: { ...state.poses[id], motionEpochTime: epoch }, root: state.poses.root },
    };
    for (let step = 0; step < 90; step++) {
      state = advanceSpatialState(only, state, slice, defaultSliceRate);
    }
    return state;
  };
  let together = createSpatialState(root);
  together = {
    ...together,
    poses: {
      ...together.poses,
      b: { ...together.poses.b, motionEpochTime: 0.3 },
      c: { ...together.poses.c, motionEpochTime: 0.1 },
    },
  };
  for (let step = 0; step < 90; step++) {
    together = advanceSpatialState(root, together, slice, defaultSliceRate);
  }
  for (const [id, epoch] of [
    ['a', 0],
    ['b', 0.3],
    ['c', 0.1],
  ] as const) {
    const expected = alone(id, epoch).poses[id].frame;
    expect(together.poses[id].frame.x).toBeCloseTo(expected.x, 12);
    expect(together.poses[id].frame.y).toBeCloseTo(expected.y, 12);
  }
});

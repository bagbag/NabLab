import { expect, test } from 'vite-plus/test';

import type { FieldGroupDefinition, ScalarFieldObject } from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { ObjectTrailHistory, trailSliceSamples } from '../runtime/object-trails';
import {
  advanceSpatialState,
  createSpatialState,
  drawnSpatialState,
  spatialWorldFrames,
} from '../runtime/spatial-state';

test('moving sources record fixed-slice positions, with bounded retention at high rates', () => {
  const source: ScalarFieldObject = {
      ...scalarObjectDefaults('mover'),
      kind: 'field',
      color: '#123456',
      gain: 1,
      offset: 0,
      producer: { kind: 'influence', formula: 'blob', code: '', softness: 1 },
      frame: { x: 0.2, y: 0.4, size: 0.08, rotation: 0 },
      initialVelocity: { x: 0.03, y: 0 },
    },
    root: FieldGroupDefinition = {
      ...scalarObjectDefaults('root'),
      kind: 'group',
      children: [source],
      memberMotion: { mode: 'drift' },
      aggregate: null,
    };
  const index = new Map([[source.id, source]]);
  const initial = createSpatialState(root);
  for (const rate of [1, 240, 10_000]) {
    const recording = trailSliceSamples(root, root.id, initial, rate, 30);
    const state = advanceSpatialState(root, initial, 1, rate, undefined, root.id, {}, recording.sample);
    const points = recording.paths.get(source.id)!;
    expect(points[0].time).toBe(0);
    const latest = points.at(-1)!;
    expect(latest.time).toBeCloseTo(1, 2);
    expect(latest.x).toBeCloseTo(state.poses[source.id].frame.x, 2);
    if (rate <= 240) {
      expect(points).toHaveLength(rate + 1);
      const frames = spatialWorldFrames(root, drawnSpatialState(state));
      const [presented] = new ObjectTrailHistory().advance(recording.paths, index, 1, 30, {
        sliceTime: 1,
        frames,
      });
      expect(presented.color).toBe(source.color);
      expect(presented.points.at(-1)!.x).toBe(frames.get(source.id)!.x);
    } else {
      expect(points.length).toBeLessThan(300);
      expect(points.length).toBeGreaterThan(200);
    }
  }
});

test('a source that stops adding samples keeps a fading path until the history expires', () => {
  const paths = new ObjectTrailHistory();
  const index = new Map(),
    points = [
      { x: 0.3, y: 0.2, time: 0.8 },
      { x: 0.4, y: 0.2, time: 1 },
    ];
  const before = paths.advance([['absorbed', points]], index, 1, 1);
  expect(before).toMatchObject([{ id: 'absorbed', points }]);
  expect(paths.advance([], index, 1.25, 1)).toEqual(before);
  expect(paths.advance([], index, 2.01, 1)).toEqual([]);
});

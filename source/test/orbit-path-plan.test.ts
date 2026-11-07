import { expect, test } from 'vite-plus/test';

import { planOrbitPaths, type OrbitPathPlanRequest } from '../app/orbit-path-plan';
import { sourceColorHex } from '../colors';
import { defaultMotionSettings, type OrbitPath } from '../field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import { scalarObjectDefaults } from '../model/scalar-document';
import { createSpatialState } from '../runtime/spatial-state';

const orbit: OrbitPath = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0.3, phase: 0.7, speed: 1 };
function fixture(
  leafPatch: Partial<ScalarFieldObject> = {},
  innerPatch: Partial<FieldGroupDefinition> = {},
): OrbitPathPlanRequest {
  const leaf: ScalarFieldObject = {
    ...scalarObjectDefaults('source'),
    kind: 'field',
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
    gain: 1,
    offset: 0,
    color: '#64b5f6',
    orbit: { ...orbit },
    ...leafPatch,
  };
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    aggregate: null,
    memberMotion: { mode: 'inherit' },
    children,
  });
  const inner = { ...group('inner', [leaf]), ...innerPatch },
    outer = group('outer', [inner]);
  const living = {
    ...group('living', [outer]),
    motion: { mode: 'still' as const },
    memberMotion: { mode: 'orbit' as const, settings: defaultMotionSettings },
  };
  const painted: ScalarFieldObject = {
    ...leaf,
    id: 'painted',
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
    motion: { mode: 'orbit' },
  };
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: { ...group('root', [painted, living]), motion: { mode: 'still' }, memberMotion: { mode: 'still' } },
  };
  return {
    document,
    spatial: createSpatialState(document.root),
    experiments: { active: 'living', living: 'living' },
  };
}

test('uses committed paths and nested committed parent frames, not authored orbit, leaf frame or domain twice', () => {
  const input = fixture({ domain: { x: 0.2, y: 0.8, size: 3, rotation: 0.9 } });
  const committedOrbit = { ...orbit, cx: 0.75, cy: 0.25 };
  const spatial = {
    ...input.spatial,
    update: 90,
    time: 1.5,
    poses: {
      ...input.spatial.poses,
      outer: { ...input.spatial.poses.outer, frame: { x: 0.6, y: 0.4, size: 2, rotation: Math.PI / 2 } },
      inner: { ...input.spatial.poses.inner, frame: { x: 0.75, y: 0.25, size: 0.5, rotation: Math.PI / 2 } },
      source: {
        ...input.spatial.poses.source,
        frame: { x: 0.9, y: 0.1, size: 0.3, rotation: 2 },
        orbit: committedOrbit,
      },
    },
  };
  const before = JSON.stringify({ document: input.document, spatial });
  const paths = planOrbitPaths({ ...input, spatial });
  expect(paths).toHaveLength(1);
  expect(paths[0].id).toBe('source');
  expect(paths[0].color).toBe('#64b5f670');
  expect(paths[0].orbit.cx).toBeCloseTo(0.85, 12);
  expect(paths[0].orbit.cy).toBeCloseTo(1.15, 12);
  expect(paths[0].orbit.rx).toBeCloseTo(0.2, 12);
  expect(paths[0].orbit.ry).toBeCloseTo(0.1, 12);
  expect(paths[0].orbit.angle).toBeCloseTo(0.3 + Math.PI, 12);
  expect(paths[0].orbit.phase).toBe(0.7);
  expect(paths[0].orbit.speed).toBe(1);
  expect(JSON.stringify({ document: input.document, spatial })).toBe(before);
});

test('resolves member inheritance separately from group own motion and respects leaf overrides', () => {
  expect(planOrbitPaths(fixture({}, { motion: { mode: 'still' } }))).toHaveLength(1);
  expect(planOrbitPaths(fixture({}, { memberMotion: { mode: 'still' } }))).toEqual([]);
  expect(
    planOrbitPaths(fixture({ motion: { mode: 'orbit' } }, { memberMotion: { mode: 'still' } })),
  ).toHaveLength(1);
  expect(planOrbitPaths(fixture({ motion: { mode: 'drift' } }))).toEqual([]);
  expect(planOrbitPaths(fixture({ motion: { mode: 'still' } }))).toEqual([]);
});

test('excludes disabled leaves and ancestors and retains only active Living descendants', () => {
  expect(planOrbitPaths(fixture({ enabled: false }))).toEqual([]);
  expect(planOrbitPaths(fixture({}, { enabled: false }))).toEqual([]);
  const input = fixture();
  expect(
    planOrbitPaths({
      ...input,
      document: { ...input.document, root: { ...input.document.root, enabled: false } },
    }),
  ).toEqual([]);
  expect(
    planOrbitPaths({
      ...input,
      document: {
        ...input.document,
        root: {
          ...input.document.root,
          children: input.document.root.children.map((node) =>
            node.id === 'living' ? { ...node, enabled: false } : node,
          ),
        },
      },
    }),
  ).toEqual([]);
  expect(planOrbitPaths(input).map((path) => path.id)).toEqual(['source']);
  expect(
    planOrbitPaths({
      ...input,
      experiments: { ...input.experiments, active: 'painted' },
      spatial: { ...input.spatial, poses: {} },
    }),
  ).toEqual([]);
});

test('requires a committed positive-radius orbit and never invents one from authored settings', () => {
  const input = fixture();
  for (const missingOrDegenerate of [undefined, { ...orbit, rx: 0 }, { ...orbit, ry: 0 }]) {
    const spatial = {
      ...input.spatial,
      poses: {
        ...input.spatial.poses,
        source: { ...input.spatial.poses.source, orbit: missingOrDegenerate },
      },
    };
    expect(planOrbitPaths({ ...input, spatial })).toEqual([]);
  }
  expect(() => planOrbitPaths({ ...input, spatial: { ...input.spatial, poses: {} } })).toThrow(
    /Missing runtime pose/,
  );
});

test('reuses canonical ID-based colors when a leaf has no authored color', () => {
  const input = fixture({ color: undefined });
  expect(planOrbitPaths(input)[0].color).toBe(sourceColorHex({ id: 'source' }) + '70');
});

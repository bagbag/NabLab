import { expect, test } from 'vite-plus/test';

import {
  causticsApply,
  copyLook,
  createLook,
  lookKeys,
  ribbonLook,
  type FlowAppearance,
  type LookSettings,
} from '../looks';
import { identityOrbitalOrientation, xyOrbitalSlice } from '../model/complex-field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import {
  breatheOffset,
  copyMainWorkspace,
  copyScalarPolicy,
  defaultBreathe,
  defaultMainWorkspace,
  defaultScalarPolicy,
  defaultViewSamples,
  validateMainWorkspace,
  validateMainWorkspaceBindings,
  viewSamples,
  withLoop,
  validateViewBinding,
  type MainWorkspace,
  type ScalarPolicy,
  type ViewBinding,
  type WorkspaceView,
} from '../model/field-workspace';
import { scalarObjectDefaults } from '../model/scalar-document';
import { convertSceneDefinition } from '../model/scene-document';
import { createScene, scenePresets } from '../scenes';

const scalar: FieldRef<ScalarSelection> = {
  object: 'orbital',
  kind: 'scalar',
  output: 'amplitude',
  projection: { kind: 'signed-amplitude', referencePhase: 0.12345678901234566 },
};
const flow: FlowAppearance = {
  arrows: true,
  arrowDensity: 3.123456789012345,
  arrowColor: '#123aBc',
};
function look(): LookSettings {
  return {
    shading: 'phase',
    cyclicIntensity: 'validity',
    palette: 'berlin',
    colorRange: 'fixed',
    fixedColorBounds: { min: -2.123456789012345, max: -0.12345678901234566 },
    levelCount: 13,
    arrowDensity: 5,
    colorBoost: 0.12345678901234566,
    coloredLevels: false,
    mixMode: 'oklab',
    levels: true,
    gradient: true,
    overlays: { contour: true, grid: true, points: false, values: true, markers: false, orbitPaths: true },
  };
}
function scalarBinding(output: FieldRef<ScalarSelection>, policy: Partial<ScalarPolicy> = {}): ViewBinding {
  return { kind: 'scalar', output, policy: { ...defaultScalarPolicy(), ...policy } };
}
function viewOf(id: number, binding: ViewBinding, extra: Partial<WorkspaceView> = {}): WorkspaceView {
  return { id, binding, look: look(), lookId: 'recommended', samples: defaultViewSamples, ...extra };
}
function workspace(): MainWorkspace {
  return defaultMainWorkspace(
    { painted: 'painted', living: 'living', scalarAggregate: 'field' },
    { painted: look(), living: look() },
  );
}
function richWorkspace(): MainWorkspace {
  const base = workspace();
  return {
    ...base,
    modes: {
      painted: {
        ...base.modes.painted,
        provenance: { kind: 'authored', origin: 'imported' },
        preset: 'saddle',
        brushValue: -0.12345678901234566,
        views: [
          viewOf(
            0,
            scalarBinding(scalar, {
              threshold: -0.12345678901234566,
              bounds: { min: -3, max: 2 },
              rangeMode: 'full',
              autoThreshold: true,
            }),
            { samples: 1024 },
          ),
          viewOf(3, scalarBinding(scalar), { lookId: 'custom', fixedGrid: true, xray: true }),
        ],
        inspectedCell: { view: 3, cell: [13, 21] },
      },
      living: {
        ...base.modes.living,
        provenance: { kind: 'preset', id: 'waves', seed: 0xffffffff },
        views: [
          viewOf(0, {
            kind: 'velocity',
            output: { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' },
            appearance: flow,
          }),
          viewOf(1, {
            kind: 'phase-density',
            output: { object: 'orbital', kind: 'complex', output: 'amplitude' },
            densityBounds: [0, 1.2345678901234567],
          }),
        ],
      },
    },
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
    camera: { x: 0.12345678901234566, y: 0.6543210987654321, zoom: 4.123456789012345 },
    playback: { playing: false, speed: 1.2345678901234567 },
    tool: 'line',
    selection: ['flow', 'orbital'],
    probes: {
      recording: true,
      point: { view: 0, position: [0.12345678901234566, 0.5] },
      line: { view: 1, start: [0.1, 0.2], end: [0.8, 0.9] },
    },
  };
}
function assertNoSharedObjects(a: unknown, b: unknown): void {
  if (a === null || typeof a !== 'object') {
    return;
  }
  expect(a).not.toBe(b);
  for (const key of Object.keys(a)) {
    assertNoSharedObjects((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]);
  }
}

test('defaults preserve every Look property and overlays independently across two modes', () => {
  const input = look();
  const result = defaultMainWorkspace(
    { painted: 'p', living: 'l', scalarAggregate: 's' },
    { painted: input, living: input },
  );
  for (const key of lookKeys) {
    expect(result.modes.painted.views[0].look[key]).toEqual(input[key]);
  }
  expect(result.modes.painted.views[0].look).toEqual(input);
  expect(result.modes.living.views[0].look).toEqual(input);
  assertNoSharedObjects(input, result.modes.painted.views[0].look);
  assertNoSharedObjects(result.modes.painted.views[0].look, result.modes.living.views[0].look);
  for (const mode of [result.modes.painted, result.modes.living]) {
    expect(mode.views).toHaveLength(1);
    expect(mode.views[0]).toMatchObject({ id: 0, samples: defaultViewSamples });
    expect(mode.views[0].binding).toMatchObject({ kind: 'scalar', policy: defaultScalarPolicy() });
  }
  expect(result.modes.painted.provenance).toEqual({ kind: 'authored', origin: 'authored' });
  expect(result.modes.living.provenance).toEqual({ kind: 'authored', origin: 'authored' });
  expect(result.modes.painted.views[0].binding.output.object).toBe('p');
  expect(result.modes.living.views[0].binding.output.object).toBe('s');
  expect(() => validateMainWorkspace(result)).not.toThrow();
});

test('level spacing and line style are optional, and every choice validates and survives a copy', () => {
  expect(look().levelSpacing).toBeUndefined();
  expect(() => validateMainWorkspace(workspace())).not.toThrow();
  for (const [levelSpacing, levelStyle] of [
    ['threshold', 'contrast'],
    ['log', 'strength'],
    ['log', 'thicker'],
  ] as const) {
    const chosen = { ...look(), levelSpacing, levelStyle };
    const state = defaultMainWorkspace(
      { painted: 'p', living: 'l', scalarAggregate: 's' },
      { painted: chosen, living: chosen },
    );
    expect(() => validateMainWorkspace(state)).not.toThrow();
    expect(copyMainWorkspace(state).modes.living.views[0].look).toMatchObject({ levelSpacing, levelStyle });
  }
});

test('relief strength is optional, and its range ends validate and survive a copy', () => {
  expect(look().reliefStrength).toBeUndefined();
  for (const reliefStrength of [0, 0.25, 2]) {
    const chosen = { ...look(), reliefStrength };
    const state = defaultMainWorkspace(
      { painted: 'p', living: 'l', scalarAggregate: 's' },
      { painted: chosen, living: chosen },
    );
    expect(() => validateMainWorkspace(state)).not.toThrow();
    expect(copyMainWorkspace(state).modes.living.views[0].look.reliefStrength).toBe(reliefStrength);
  }
});

test('caustics settings are optional, and their range ends validate and survive a copy', () => {
  expect(look().caustics).toBeUndefined();
  for (const caustics of [
    { caustics: true, causticDepth: 0.01, causticIndex: 1.05, causticStrength: 0 },
    { caustics: false, causticDepth: 1, causticIndex: 2.5, causticStrength: 2 },
  ]) {
    const chosen = { ...look(), ...caustics };
    const state = defaultMainWorkspace(
      { painted: 'p', living: 'l', scalarAggregate: 's' },
      { painted: chosen, living: chosen },
    );
    expect(() => validateMainWorkspace(state)).not.toThrow();
    expect(copyMainWorkspace(state).modes.living.views[0].look).toMatchObject(caustics);
  }
});

test('caustics apply to a scalar height, not a wrapped phase, a flow or a complex field', () => {
  const object = 'o';
  expect(causticsApply({ object, kind: 'scalar', output: 'value' })).toBe(true);
  expect(
    causticsApply({ object, kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } }),
  ).toBe(true);
  expect(causticsApply({ object, kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } })).toBe(
    false,
  );
  expect(causticsApply({ object, kind: 'vector', output: 'velocity', meaning: 'velocity' })).toBe(false);
  expect(causticsApply({ object, kind: 'complex', output: 'amplitude' })).toBe(false);
});

test('ribbon settings are optional, and a full set validates and survives a copy', () => {
  expect(look().ribbonSpeed).toBeUndefined();
  const ribbons = {
    ribbonFollow: 'fall',
    ribbonSpeed: 2,
    ribbonCount: 500,
    ribbonTail: 80,
    ribbonWidth: 3,
    ribbonOpacity: 0.9,
    ribbonLifetime: 5,
    ribbonColoring: 'single',
    ribbonColor: '#ff8800',
    ribbonGlow: 0.5,
    ribbonSwirl: 90,
    ribbonStrength: 20,
    ribbonStart: 'line',
    ribbonPoint: [0.25, 0.75],
    ribbonLine: [
      [0.1, 0.2],
      [0.9, 0.8],
    ],
  } as const;
  const chosen = { ...look(), ...ribbons };
  const state = defaultMainWorkspace(
    { painted: 'p', living: 'l', scalarAggregate: 's' },
    { painted: chosen, living: chosen },
  );
  expect(() => validateMainWorkspace(state)).not.toThrow();
  expect(copyMainWorkspace(state).modes.living.views[0].look).toMatchObject(ribbons);
  // A copied Look owns its positions, so placing a point in one view leaves the other's alone.
  assertNoSharedObjects(chosen, copyLook(chosen));
  // Bad values are put in after the workspace is built, so validation alone must refuse them.
  const good = defaultMainWorkspace(
    { painted: 'p', living: 'l', scalarAggregate: 's' },
    { painted: look(), living: look() },
  );
  for (const bad of [
    { ribbonStart: 'edge' },
    { ribbonPoint: [0, Infinity] },
    { ribbonLine: [[0, 0]] },
    {
      ribbonLine: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
    },
  ]) {
    const [first] = good.modes.living.views;
    const broken = {
      ...good,
      modes: {
        ...good.modes,
        living: { ...good.modes.living, views: [{ ...first, look: { ...first.look, ...bad } }] },
      },
    } as MainWorkspace;
    expect(() => validateMainWorkspace(broken), JSON.stringify(bad)).toThrow();
  }
  // Fall strength runs on a log scale, so it stays above 0.
  for (const [ribbonStrength, valid] of [
    [0.01, true],
    [100, true],
    [0, false],
  ] as const) {
    const strong = { ...look(), ribbonStrength },
      check = () =>
        validateMainWorkspace(
          defaultMainWorkspace(
            { painted: 'p', living: 'l', scalarAggregate: 's' },
            { painted: strong, living: strong },
          ),
        );
    if (valid) {
      expect(check).not.toThrow();
    } else {
      expect(check).toThrow();
    }
  }
});

test('ribbons start at random unless set, and sources in a scene without any fall back to random', () => {
  const flow = { object: 'f', kind: 'vector', output: 'velocity' } as FieldRef;
  expect(ribbonLook(look(), flow).start).toBe('random');
  for (const start of ['random', 'point', 'line'] as const) {
    expect(ribbonLook({ ...look(), ribbonStart: start }, flow, 0).start).toBe(start);
  }
  expect(ribbonLook({ ...look(), ribbonStart: 'sources' }, flow, 2).start).toBe('sources');
  expect(ribbonLook({ ...look(), ribbonStart: 'sources' }, flow, 0).start).toBe('random');
  expect(ribbonLook({ ...look(), ribbonStart: 'sources' }, flow).start).toBe('random');
  // Unplaced, the point and line sit where the probes start.
  expect(ribbonLook(look(), flow)).toMatchObject({
    point: [0.5, 0.5],
    line: [
      [0, 0.5],
      [1, 0.5],
    ],
  });
});

test('offset ring settings validate within their ranges and survive a copy', () => {
  const rings = {
    offsetRings: true,
    offsetRingSpacing: 0.05,
    offsetRingCount: 6,
    offsetRingWidth: 2,
    offsetRingGlow: 0.8,
  } as const;
  const workspace = (changes: object) => {
    const chosen = { ...look(), ...changes };
    return defaultMainWorkspace(
      { painted: 'p', living: 'l', scalarAggregate: 's' },
      { painted: chosen, living: chosen },
    );
  };
  const state = workspace(rings);
  expect(() => validateMainWorkspace(state)).not.toThrow();
  expect(copyMainWorkspace(state).modes.living.views[0].look).toMatchObject(rings);
  for (const wrong of [
    { offsetRings: 'yes' },
    { offsetRingSpacing: 0 },
    { offsetRingCount: 2.5 },
    { offsetRingWidth: 100 },
    { offsetRingGlow: -1 },
  ]) {
    expect(() => validateMainWorkspace(workspace(wrong))).toThrow();
  }
});

test('nullable scalar aggregate requires an explicit Living binding and only scalar views carry a policy', () => {
  const looks = { painted: look(), living: look() },
    experiments = { painted: 'p', living: 'l', scalarAggregate: null } as const;
  expect(() => defaultMainWorkspace(experiments, looks)).toThrow(/explicit Living output/);

  const scalarOutput: FieldRef<ScalarSelection> = { object: 'leaf', kind: 'scalar', output: 'value' },
    scalarWorkspace = defaultMainWorkspace(experiments, looks, scalarBinding(scalarOutput));
  expect(scalarWorkspace.modes.living.views[0].binding).toEqual(scalarBinding(scalarOutput));
  expect(() => validateMainWorkspace(scalarWorkspace)).not.toThrow();

  const velocityOutput: FieldRef = {
      object: 'flow',
      kind: 'vector',
      output: 'velocity',
      meaning: 'velocity',
    },
    flowWorkspace = defaultMainWorkspace(experiments, looks, {
      kind: 'velocity',
      output: velocityOutput,
      appearance: flow,
    });
  expect(flowWorkspace.modes.living.views[0].binding).toEqual({
    kind: 'velocity',
    output: velocityOutput,
    appearance: flow,
  });
  expect(flowWorkspace.modes.living.views[0].binding).not.toHaveProperty('policy');
  expect(() => validateMainWorkspace(flowWorkspace)).not.toThrow();
});

test('full Look and full precision workspace roundtrip preserves both modes/views without aliases', () => {
  const original = richWorkspace();
  validateMainWorkspace(original);
  const restored: MainWorkspace = JSON.parse(JSON.stringify(original));
  validateMainWorkspace(restored);
  expect(restored).toEqual(original);
  const copied = copyMainWorkspace(restored);
  expect(copied).toEqual(original);
  assertNoSharedObjects(restored, copied);
  expect(copied.modes.painted.views[0].look.fixedColorBounds?.max).toBe(-0.12345678901234566);
  expect(copied.modes.painted.views.map((view) => view.id)).toEqual([0, 3]);
  expect(copied.modes.painted.views[1]).toMatchObject({ fixedGrid: true, xray: true });
  expect(copied.modes.painted.views[0].binding).toMatchObject({
    policy: { threshold: -0.12345678901234566, rangeMode: 'full' },
  });
});

test('all existing Look presets, six mixes and shading choices remain supported', () => {
  for (const sceneId of ['waves', 'signed-terrain', 'droplets']) {
    const scene = createScene(sceneId, 1);
    for (const id of [
      'recommended',
      'outline',
      'filled',
      'color-field',
      'topographic',
      'source-colors',
      'slope',
      'slope-magnitude',
      'wave-phase',
      'phase-amplitude',
      'samples',
    ]) {
      const profile = createLook(id, scene);
      const state = defaultMainWorkspace(
        { painted: 'p', living: 'l', scalarAggregate: 's' },
        { painted: profile, living: profile },
      );
      validateMainWorkspace(state);
      expect(state.modes.living.views[0].look).toEqual(copyLook(profile));
    }
  }
  for (const mixMode of ['weighted', 'additive', 'linear', 'oklab', 'screen', 'dominant'] as const) {
    const state = workspace();
    state.modes.living.views[0].look.mixMode = mixMode;
    validateMainWorkspace(state);
  }
});

test('Auto level remains independent of every range mode of a view policy', () => {
  const base = workspace();
  for (const rangeMode of ['auto', 'full', 'estimated', 'stress', 'manual'] as const) {
    for (const autoThreshold of [true, false]) {
      validateMainWorkspace({
        ...base,
        modes: {
          ...base.modes,
          painted: {
            ...base.modes.painted,
            views: [viewOf(0, scalarBinding(scalar, { rangeMode, autoThreshold }))],
          },
        },
      });
    }
  }
});

test('views keep their own Look, and a copy does not alias them', () => {
  const original = richWorkspace();
  const copied = copyMainWorkspace(original);
  copied.modes.painted.views[0].look.shading = 'heatmap';
  expect(original.modes.painted.views[0].look.shading).toBe('phase');
  expect(copied.modes.painted.views[1].look.shading).toBe('phase');
});

test('a scene density wins over every view until it is cleared, and a view density validates', () => {
  const original = richWorkspace();
  const [a, b] = original.modes.painted.views;
  expect(a.samples).toBe(1024);
  expect(original.analysisPresetOverride?.samples).toBe(17);
  expect(viewSamples(original, a)).toBe(17);
  expect(viewSamples(original, b)).toBe(17);
  const { analysisPresetOverride: _cleared, ...cleared } = original;
  expect(viewSamples(cleared, a)).toBe(1024);
  expect(viewSamples(cleared, b)).toBe(defaultViewSamples);
  for (const samples of [1, 1025, 17.5, NaN, Infinity]) {
    expectInvalid(original, (candidate) => {
      candidate.modes.painted.views[0].samples = samples;
    });
  }
});

test('provenance retains explicit preset metadata and never guesses imported v1 identity', () => {
  const state = richWorkspace();
  const result = copyMainWorkspace(state);
  expect(result.modes.painted.provenance).toEqual({ kind: 'authored', origin: 'imported' });
  expect(result.modes.living.provenance).toEqual({ kind: 'preset', id: 'waves', seed: 0xffffffff });
  for (const provenance of [
    { kind: 'preset', id: 'waves' },
    { kind: 'preset', id: '', seed: 1 },
    { kind: 'preset', id: 'waves', seed: -1 },
    { kind: 'preset', id: 'waves', seed: 1.5 },
    { kind: 'preset', id: 'waves', seed: 0x100000000 },
    { kind: 'authored', origin: 'preset' },
    { kind: 'imported' },
  ]) {
    expectInvalid(state, (candidate) => {
      candidate.modes.living.provenance = provenance;
    });
  }
});

// Malformed input intentionally crosses the typed API, as JSON imports do.
function expectInvalid(state: MainWorkspace, mutate: (candidate: any) => void): void {
  const candidate = structuredClone(state);
  mutate(candidate);
  expect(() => validateMainWorkspace(candidate)).toThrow();
}

test('reject malformed port shapes, mismatched presentations and malformed workspace state', () => {
  const state = richWorkspace();
  for (const ref of [
    null,
    {},
    { object: '', kind: 'scalar', output: 'value' },
    { object: 'a', kind: 'vector', output: 'value' },
    {
      object: 'a',
      kind: 'scalar',
      output: 'amplitude',
      projection: { kind: 'signed-amplitude', referencePhase: Infinity },
    },
    { object: 'a', kind: 'scalar', output: 'amplitude' },
  ]) {
    expectInvalid(state, (candidate) => {
      candidate.modes.painted.views[0].binding.output = ref;
    });
  }
  const invalidViews: unknown[] = [
    null,
    {},
    { kind: 'unknown', output: scalar },
    { kind: 'velocity', output: scalar, appearance: flow },
    { kind: 'phase-density', output: scalar, densityBounds: [0, 1] },
    { kind: 'scalar', output: { object: 'a', kind: 'complex', output: 'amplitude' } },
    { kind: 'scalar', output: scalar },
    { ...scalarBinding(scalar), policy: { ...defaultScalarPolicy(), rangeMode: 'typical' } },
  ];
  for (const view of invalidViews) {
    expect(() => validateViewBinding(view as ViewBinding)).toThrow();
  }
  const mutations: ((candidate: any) => void)[] = [
    (c) => {
      c.experiments.active = 'other';
    },
    (c) => {
      c.experiments.painted = c.experiments.living;
    },
    (c) => {
      c.modes.painted.brushValue = NaN;
    },
    (c) => {
      c.modes.painted.inspectedCell.cell = [1.5, 2];
    },
    (c) => {
      c.modes.living = null;
    },
    (c) => {
      c.camera.zoom = 0;
    },
    (c) => {
      c.camera.x = Infinity;
    },
    (c) => {
      c.playback.speed = 101;
    },
    (c) => {
      c.playback.playing = 1;
    },
    (c) => {
      c.selection = ['same', 'same'];
    },
    (c) => {
      c.selection = [null];
    },
    (c) => {
      c.tool = 'paint';
    },
    (c) => {
      c.analysisPresetOverride.samples = 1.5;
    },
    (c) => {
      c.modes.painted.views[0].samples = 1.5;
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.autoThreshold = 'true';
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.autoFraction = -1;
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.attackSeconds = Infinity;
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.attackSeconds = 4;
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.holdSeconds = -1;
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.memorySeconds = 61;
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.rangeMode = 'typical';
    },
    (c) => {
      c.modes.painted.views[0].binding.policy.bounds = { min: 1, max: 1 };
    },
    (c) => {
      c.probes.point.position = [NaN, 0.5];
    },
    (c) => {
      c.probes.line.end = [0];
    },
    (c) => {
      c.probes.recording = 1;
    },
    (c) => {
      c.modes.painted.views[0].look.overlays.values = 1;
    },
    (c) => {
      c.modes.painted.views[0].look.palette = 'missing';
    },
    (c) => {
      c.modes.painted.views[0].look.mixMode = 'rgb';
    },
    (c) => {
      c.modes.painted.views[0].look.levelSpacing = 'across';
    },
    (c) => {
      c.modes.painted.views[0].look.levelStyle = 'bold';
    },
    (c) => {
      c.modes.painted.views[0].look.reliefStrength = 2.5;
    },
    (c) => {
      c.modes.painted.views[0].look.fadeUnresolved = 'yes';
    },
    (c) => {
      c.modes.painted.views[0].look.gridUpscale = 'lanczos';
    },
    (c) => {
      c.modes.painted.views[0].look.reliefStrength = -0.1;
    },
    (c) => {
      c.modes.painted.views[0].look.causticDepth = 0;
    },
    (c) => {
      c.modes.painted.views[0].look.causticIndex = 1;
    },
    (c) => {
      c.modes.painted.views[0].look.caustics = 1 as unknown as boolean;
    },
    (c) => {
      c.modes.painted.views[0].look.fixedColorBounds = { min: 0, max: 0 };
    },
    (c) => {
      c.modes.painted.views[0].look.fixedColorBounds = undefined;
    },
    (c) => {
      c.modes.painted.views[0].look.colorBoost = NaN;
    },
    (c) => {
      c.modes.living.views[0].binding.appearance.arrowColor = '#xyz';
    },
    (c) => {
      c.modes.living.views[0].binding.appearance.arrowColor = undefined;
    },
    (c) => {
      c.modes.living.views[0].binding.appearance.arrowDensity = 0;
    },
    (c) => {
      c.modes.living.views[1].binding.densityBounds = [-1, 1];
    },
  ];
  for (const mutation of mutations) {
    expectInvalid(state, mutation);
  }
  for (const candidate of [null, undefined, [], 1, {}]) {
    expect(() => validateMainWorkspace(candidate as MainWorkspace)).toThrow();
  }
});

test('structural validation does not pretend to resolve document availability', () => {
  const state = workspace();
  validateMainWorkspace({
    ...state,
    modes: {
      ...state.modes,
      living: {
        ...state.modes.living,
        views: [
          viewOf(0, scalarBinding({ object: 'lead-resolves-this-id', kind: 'scalar', output: 'density' })),
        ],
      },
    },
  });
});

test('view lists validate: non-empty, distinct whole ids, scalar inspected view, active probe views', () => {
  const state = richWorkspace();
  const mutations: ((candidate: any) => void)[] = [
    (c) => {
      c.modes.living.views = [];
    },
    (c) => {
      c.modes.living.views = undefined;
    },
    (c) => {
      c.modes.painted.views[1].id = 0;
    },
    (c) => {
      c.modes.painted.views[1].id = -1;
    },
    (c) => {
      c.modes.painted.views[1].id = 1.5;
    },
    (c) => {
      c.modes.painted.views[1].id = '1';
    },
    (c) => {
      c.modes.painted.views[0].binding = undefined;
    },
    (c) => {
      c.modes.painted.views[0].lookId = '';
    },
    (c) => {
      c.modes.painted.views[0].fixedGrid = false;
    },
    (c) => {
      c.modes.painted.views[0].xray = false;
    },
    // The inspected cell names a view that is missing or not scalar.
    (c) => {
      c.modes.painted.inspectedCell.view = 9;
    },
    (c) => {
      c.modes.painted.views[1].binding = c.modes.living.views[0].binding;
    },
    // Probes name a view of the active (Living) mode.
    (c) => {
      c.probes.point.view = 2;
    },
    (c) => {
      c.probes.line.view = -1;
    },
  ];
  for (const mutation of mutations) {
    expectInvalid(state, mutation);
  }
  // Ids repeat across modes, and a probe may name any view of the active mode.
  validateMainWorkspace({ ...state, probes: { ...state.probes, point: { view: 1, position: [0.5, 0.5] } } });
  expectInvalid({ ...state, experiments: { ...state.experiments, active: 'painted' } }, (c) => {
    c.probes.line.view = 1;
  });
  validateMainWorkspace({
    ...state,
    experiments: { ...state.experiments, active: 'painted' },
    probes: { ...state.probes, line: { view: 3, start: [0, 0], end: [1, 1] } },
  });
});

test('explicit copying excludes transient controller data and retains accepted serialized fields', () => {
  const state = { ...richWorkspace(), drafts: { invalid: '1e' }, history: [], baseline: { old: true } };
  const copy = copyMainWorkspace(state);
  expect(copy).not.toHaveProperty('drafts');
  expect(copy).not.toHaveProperty('history');
  expect(copy).not.toHaveProperty('baseline');
  expect(JSON.parse(JSON.stringify(copy))).toEqual(richWorkspace());
});

const jointGroup = (
  id: string,
  children: readonly FieldObjectDefinition[],
  aggregate: FieldGroupDefinition['aggregate'] = null,
): FieldGroupDefinition => ({
  ...scalarObjectDefaults(id),
  kind: 'group',
  motion: { mode: 'still' },
  memberMotion: { mode: 'still' },
  children,
  aggregate,
});
const jointScalar = (id: string): ScalarFieldObject => ({
  ...scalarObjectDefaults(id),
  kind: 'field',
  gain: 1,
  offset: 0,
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
});
const jointAggregate = { kind: 'scalar', method: 'sum', units: 'dimensionless', gain: 1, offset: 0 } as const;
function jointDocument(
  scalarRoot = jointGroup(
    'field',
    [jointGroup('nested', [jointScalar('a'), jointScalar('b')], jointAggregate), jointScalar('c')],
    jointAggregate,
  ),
  extra: readonly FieldObjectDefinition[] = [],
): FieldDocument {
  const painted: ScalarFieldObject = {
    ...scalarObjectDefaults('painted'),
    kind: 'field',
    motion: { mode: 'still' },
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 1, 1, 0] },
  };
  return {
    format: 'nablab',
    version: 2,
    root: jointGroup('document', [painted, jointGroup('living', [scalarRoot, ...extra])]),
  };
}
const jointFlow: FieldObjectDefinition = {
  ...scalarObjectDefaults('flow'),
  kind: 'vector-field',
  producer: { kind: 'velocity', kernel: 'vortex', strength: 1, scale: 1, seed: 7 },
};
const jointOrbital: FieldObjectDefinition = {
  ...scalarObjectDefaults('orbital'),
  kind: 'complex-field',
  producer: {
    kind: 'orbital',
    terms: [{ n: 2, l: 1, m: 0, coefficient: [1, 0] }],
    slice: xyOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: 1,
  },
};

test('joint admission accepts all 29 converted scene workspaces without changing retained settings', () => {
  expect(scenePresets).toHaveLength(30);
  for (const preset of scenePresets) {
    const scene = createScene(preset.id, 123);
    const converted = convertSceneDefinition(scene);
    const doc = jointDocument(converted.root);
    const state = defaultMainWorkspace(
      { painted: 'painted', living: 'living', scalarAggregate: converted.root.id },
      { painted: look(), living: copyLook(scene) },
    );
    const before = JSON.stringify({ doc, state });
    validateMainWorkspaceBindings(doc, state);
    validateMainWorkspaceBindings(doc, {
      ...state,
      experiments: { ...state.experiments, active: 'painted' },
    });
    expect(JSON.stringify({ doc, state })).toBe(before);
  }
});

test('joint admission checks every view output against its own retained mode', () => {
  const doc = jointDocument();
  const state = workspace();
  for (const mode of ['painted', 'living'] as const) {
    const own: FieldRef<ScalarSelection> = {
      object: mode === 'painted' ? 'painted' : 'a',
      kind: 'scalar',
      output: 'value',
    };
    const foreign: FieldRef<ScalarSelection> = { ...own, object: mode === 'painted' ? 'a' : 'painted' };
    const outputs: FieldRef<ScalarSelection>[] = [
      own,
      foreign,
      { ...own, object: 'dangling' },
      { ...own, output: 'density' },
    ];
    for (const output of outputs) {
      for (const views of [
        [viewOf(0, scalarBinding(output))],
        [viewOf(0, scalarBinding(own)), viewOf(1, scalarBinding(output))],
      ]) {
        const updated: MainWorkspace = {
          ...state,
          modes: { ...state.modes, [mode]: { ...state.modes[mode], views } },
        };
        // Also checks inactive mode bindings; active mode is always Living in this fixture.
        if (output === own) {
          expect(() => validateMainWorkspaceBindings(doc, updated)).not.toThrow();
        } else {
          expect(() => validateMainWorkspaceBindings(doc, updated)).toThrow();
        }
      }
    }
  }
  for (const object of ['document', 'living']) {
    const candidate = {
      ...state,
      modes: {
        ...state.modes,
        living: {
          ...state.modes.living,
          views: [viewOf(0, scalarBinding({ object, kind: 'scalar', output: 'value' }))],
        },
      },
    };
    expect(() => validateMainWorkspaceBindings(doc, candidate)).toThrow(/Organization/);
  }
});

test('joint admission resolves real family ports for views and the inspected cell', () => {
  const doc = jointDocument(undefined, [jointFlow, jointOrbital]);
  const base = workspace();
  const livingWith = (
    views: readonly WorkspaceView[],
    inspectedCell: MainWorkspace['modes']['living']['inspectedCell'] = null,
  ) =>
    ({
      ...base,
      modes: { ...base.modes, living: { ...base.modes.living, views, inspectedCell } },
    }) satisfies MainWorkspace;
  const phase = (object: string): WorkspaceView =>
    viewOf(1, {
      kind: 'phase-density',
      output: { object, kind: 'complex', output: 'amplitude' },
      densityBounds: [0, 2],
    });
  const flowView = (object: string): WorkspaceView =>
    viewOf(0, {
      kind: 'velocity',
      output: { object, kind: 'vector', output: 'velocity', meaning: 'velocity' },
      appearance: flow,
    });
  const state = {
    ...livingWith(
      [
        flowView('flow'),
        phase('orbital'),
        viewOf(2, scalarBinding(scalar)),
        viewOf(
          3,
          scalarBinding({
            object: 'flow',
            kind: 'scalar',
            output: 'velocity',
            projection: { kind: 'magnitude' },
          }),
        ),
      ],
      { view: 2, cell: [0, 0] },
    ),
    probes: {
      point: { view: 2, position: [0.1, 0.2] },
      line: { view: 0, start: [0, 0], end: [1, 1] },
      recording: true,
    },
  } satisfies MainWorkspace;
  const before = JSON.stringify(state);
  validateMainWorkspaceBindings(doc, state);
  expect(JSON.stringify(state)).toBe(before);
  for (const object of ['a', 'orbital', 'missing']) {
    expect(() => validateMainWorkspaceBindings(doc, livingWith([flowView(object)]))).toThrow();
  }
  for (const object of ['a', 'flow']) {
    expect(() => validateMainWorkspaceBindings(doc, livingWith([flowView('flow'), phase(object)]))).toThrow();
  }
});

test('joint admission rejects unavailable scalar ports in any view, inactive mode included', () => {
  const doc = jointDocument(undefined, [jointOrbital]);
  const state = workspace();
  const withLiving = (output: FieldRef<ScalarSelection>, active: 'painted' | 'living'): MainWorkspace => ({
    ...state,
    experiments: { ...state.experiments, active },
    modes: {
      ...state.modes,
      living: { ...state.modes.living, views: [viewOf(0, scalarBinding(output))] },
    },
  });
  const phaseOutput: FieldRef<ScalarSelection> = {
    object: 'orbital',
    kind: 'scalar',
    output: 'amplitude',
    projection: { kind: 'phase' },
  };
  for (const active of ['painted', 'living'] as const) {
    for (const output of [scalar, phaseOutput]) {
      validateMainWorkspaceBindings(doc, withLiving(output, active));
    }
    for (const output of [
      { object: 'missing', kind: 'scalar', output: 'value' },
      { object: 'orbital', kind: 'scalar', output: 'density' },
      { object: 'a', kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } },
      { object: 'living', kind: 'scalar', output: 'value' },
    ] as const) {
      expect(() => validateMainWorkspaceBindings(doc, withLiving(output, active))).toThrow();
    }
  }
});

test('joint selection preserves empty, group, designated aggregate and disabled selections as antichains', () => {
  const doc = jointDocument(undefined, [
    { ...jointScalar('disabled'), enabled: false },
    jointGroup('empty', []),
  ]);
  const state = workspace();
  for (const selection of [
    [],
    ['field'],
    ['living'],
    ['nested'],
    ['a', 'b', 'c'],
    ['nested', 'c'],
    ['disabled'],
    ['empty'],
  ]) {
    validateMainWorkspaceBindings(doc, { ...state, selection });
  }
  for (const selection of [
    ['field', 'a'],
    ['a', 'nested'],
    ['nested', 'field'],
    ['living', 'disabled'],
    ['document'],
    ['painted'],
    ['missing'],
  ]) {
    expect(() => validateMainWorkspaceBindings(doc, { ...state, selection })).toThrow();
  }
  const paintedState: MainWorkspace = { ...state, experiments: { ...state.experiments, active: 'painted' } };
  validateMainWorkspaceBindings(doc, { ...paintedState, selection: ['painted'] });
  for (const selection of [['a'], ['field'], ['living'], ['document']]) {
    expect(() => validateMainWorkspaceBindings(doc, { ...paintedState, selection })).toThrow();
  }
});

test('joint admission delegates dimensional compatibility and definition validity to the shared owner', () => {
  const state = workspace();
  const dimensional = jointGroup('density', [jointOrbital], {
    kind: 'scalar',
    method: 'sum',
    units: 'a0^-3',
    gain: 1,
    offset: 0,
    childOutputs: { orbital: { kind: 'scalar', output: 'amplitude', projection: { kind: 'density' } } },
  });
  validateMainWorkspaceBindings(jointDocument(undefined, [dimensional]), state);
  const relabelled = {
    ...dimensional,
    aggregate: { ...dimensional.aggregate!, units: 'radian' },
  } as FieldGroupDefinition;
  expect(() => validateMainWorkspaceBindings(jointDocument(undefined, [relabelled]), state)).toThrow(
    /incompatible/,
  );
  const wrongOperand = {
    ...dimensional,
    aggregate: { ...dimensional.aggregate!, childOutputs: {} },
  } as FieldGroupDefinition;
  expect(() => validateMainWorkspaceBindings(jointDocument(undefined, [wrongOperand]), state)).toThrow(
    /incompatible/,
  );
  expect(() =>
    validateMainWorkspaceBindings(jointDocument(), {
      ...state,
      experiments: { ...state.experiments, scalarAggregate: 'missing' },
    }),
  ).toThrow(/designated/);
});

test('joint admission leaves effective cell bounds to runtime and paint data independent of view density', () => {
  const doc = jointDocument();
  const state = workspace();
  const originalPaint = (doc.root.children[0] as ScalarFieldObject).producer;
  const candidate: MainWorkspace = {
    ...state,
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
    modes: {
      ...state.modes,
      painted: {
        ...state.modes.painted,
        brushValue: -0.12345678901234566,
        inspectedCell: { view: 0, cell: [1000, 1000] },
      },
    },
  };
  const before = JSON.stringify({ doc, candidate });
  validateMainWorkspaceBindings(doc, candidate);
  expect((doc.root.children[0] as ScalarFieldObject).producer).toBe(originalPaint);
  expect(originalPaint.kind === 'painted' && originalPaint.samples).toBe(2);
  expect(JSON.stringify({ doc, candidate })).toBe(before);
  expect(() =>
    validateMainWorkspaceBindings(doc, { ...candidate, camera: { ...candidate.camera, zoom: Infinity } }),
  ).toThrow();
  const invalidPaint: FieldDocument = {
    ...doc,
    root: {
      ...doc.root,
      children: [
        {
          ...doc.root.children[0],
          producer: { kind: 'painted', samples: 17, values: [0, 1, 1, 0] },
        } as ScalarFieldObject,
        doc.root.children[1],
      ],
    },
  };
  expect(() => validateMainWorkspaceBindings(invalidPaint, candidate)).toThrow(/painted sample layout/i);
});

test('Breathe sweeps from the centre by amount, once per period, and is off when absent', () => {
  const off = defaultScalarPolicy(),
    on = { ...off, breathe: { amount: 0.5, period: 8 } };
  expect(breatheOffset(off, 3)).toBe(0);
  expect(breatheOffset(on, 0)).toBe(0);
  expect(breatheOffset(on, 2)).toBeCloseTo(0.5, 12);
  expect(breatheOffset(on, 6)).toBeCloseTo(-0.5, 12);
  expect(breatheOffset(on, 8)).toBeCloseTo(0, 12);
  expect(breatheOffset(on, 1e6 + 2)).toBeCloseTo(0.5, 9);
});

test('a Breathe policy validates, copies and rejects out-of-range values', () => {
  const policy = { ...defaultScalarPolicy(), breathe: defaultBreathe };
  expect(copyScalarPolicy(policy).breathe).toEqual(defaultBreathe);
  expect(copyScalarPolicy(policy).breathe).not.toBe(policy.breathe);
  expect('breathe' in copyScalarPolicy({ ...policy, breathe: undefined })).toBe(false);
  const binding = (breathe: ScalarPolicy['breathe']): ViewBinding => ({
    kind: 'scalar',
    output: scalar,
    policy: { ...defaultScalarPolicy(), breathe },
  });
  expect(() => validateViewBinding(binding(defaultBreathe))).not.toThrow();
  expect(() => validateViewBinding(binding(undefined))).not.toThrow();
  for (const bad of [
    { amount: 1.5, period: 7 },
    { amount: -0.1, period: 7 },
    { amount: 0.5, period: 0 },
    { amount: 0.5, period: Number.NaN },
  ]) {
    expect(() => validateViewBinding(binding(bad))).toThrow();
  }
});

test('Loop is a lap in seconds, absent or 0 = off, and validates its range', () => {
  const base = workspace();
  expect(base.playback.loop).toBeUndefined();
  expect(() => validateMainWorkspace(withLoop(base, 10))).not.toThrow();
  expect(withLoop(base, 10).playback).toEqual({ ...base.playback, loop: 10 });
  expect(copyMainWorkspace(withLoop(base, 10)).playback.loop).toBe(10);
  expect(() => validateMainWorkspace(withLoop(base, 0))).not.toThrow();
  expect(() => validateMainWorkspace(withLoop(base, -1))).toThrow();
  expect(() => validateMainWorkspace(withLoop(base, Number.NaN))).toThrow();
});

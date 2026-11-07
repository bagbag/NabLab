import { expect, test } from 'vite-plus/test';

import { copyLook, createLook, lookKeys, type FlowAppearance, type LookSettings } from '../looks';
import { identityOrbitalOrientation, xyOrbitalSlice } from '../model/complex-field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import {
  copyMainWorkspace,
  defaultMainWorkspace,
  defaultScalarOutputPolicy,
  requestedAnalysisSamples,
  validateMainWorkspace,
  validateMainWorkspaceBindings,
  validateViewBinding,
  withPreferredAnalysisSamples,
  type MainWorkspace,
  type ViewBinding,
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
        primary: { kind: 'scalar', output: scalar },
        comparison: { kind: 'scalar', output: scalar, shadingOverride: 'solid' },
        inspectedCell: { output: scalar, cell: [13, 21] },
      },
      living: {
        ...base.modes.living,
        provenance: { kind: 'preset', id: 'waves', seed: 0xffffffff },
        primary: {
          kind: 'velocity',
          output: { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' },
          appearance: flow,
        },
        comparison: {
          kind: 'phase-density',
          output: { object: 'orbital', kind: 'complex', output: 'amplitude' },
          densityBounds: [0, 1.2345678901234567],
        },
      },
    },
    scalarPolicies: [
      {
        ...defaultScalarOutputPolicy(scalar),
        threshold: -0.12345678901234566,
        bounds: { min: -3, max: 2 },
        rangeMode: 'full',
        autoThreshold: true,
      },
    ],
    preferredAnalysisSamples: 1024,
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
    camera: { x: 0.12345678901234566, y: 0.6543210987654321, zoom: 4.123456789012345 },
    playback: { playing: false, speed: 1.2345678901234567 },
    tool: 'line',
    selection: ['flow', 'orbital'],
    probes: {
      recording: true,
      point: { output: scalar, position: [0.12345678901234566, 0.5] },
      line: { output: scalar, start: [0.1, 0.2], end: [0.8, 0.9] },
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
    expect(result.modes.painted.look[key]).toEqual(input[key]);
  }
  expect(result.modes.painted.look).toEqual(input);
  expect(result.modes.living.look).toEqual(input);
  assertNoSharedObjects(input, result.modes.painted.look);
  assertNoSharedObjects(result.modes.painted.look, result.modes.living.look);
  expect(result.modes.painted.provenance).toEqual({ kind: 'authored', origin: 'authored' });
  expect(result.modes.living.provenance).toEqual({ kind: 'authored', origin: 'authored' });
  expect(result.scalarPolicies.map((policy) => policy.output.object)).toEqual(['p', 's']);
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
    expect(copyMainWorkspace(state).modes.living.look).toMatchObject({ levelSpacing, levelStyle });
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
    expect(copyMainWorkspace(state).modes.living.look.reliefStrength).toBe(reliefStrength);
  }
});

test('ribbon settings are optional, and a full set validates and survives a copy', () => {
  expect(look().ribbonSpeed).toBeUndefined();
  const ribbons = {
    ribbonFollow: 'true',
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
  } as const;
  const chosen = { ...look(), ...ribbons };
  const state = defaultMainWorkspace(
    { painted: 'p', living: 'l', scalarAggregate: 's' },
    { painted: chosen, living: chosen },
  );
  expect(() => validateMainWorkspace(state)).not.toThrow();
  expect(copyMainWorkspace(state).modes.living.look).toMatchObject(ribbons);
});

test('nullable scalar aggregate requires an explicit Living binding and only scalar outputs get policies', () => {
  const looks = { painted: look(), living: look() },
    experiments = { painted: 'p', living: 'l', scalarAggregate: null } as const;
  expect(() => defaultMainWorkspace(experiments, looks)).toThrow(/explicit Living output/);

  const scalarOutput: FieldRef<ScalarSelection> = { object: 'leaf', kind: 'scalar', output: 'value' },
    scalarWorkspace = defaultMainWorkspace(experiments, looks, { kind: 'scalar', output: scalarOutput });
  expect(scalarWorkspace.modes.living.primary).toEqual({ kind: 'scalar', output: scalarOutput });
  expect(scalarWorkspace.scalarPolicies.map((policy) => policy.output.object)).toEqual(['p', 'leaf']);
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
  expect(flowWorkspace.modes.living.primary).toEqual({
    kind: 'velocity',
    output: velocityOutput,
    appearance: flow,
  });
  expect(flowWorkspace.scalarPolicies.map((policy) => policy.output.object)).toEqual(['p']);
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
  expect(copied.modes.painted.look.fixedColorBounds?.max).toBe(-0.12345678901234566);
  expect(copied.scalarPolicies[0].output).toEqual(scalar);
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
      expect(state.modes.living.look).toEqual(copyLook(profile));
    }
  }
  for (const mixMode of ['weighted', 'additive', 'linear', 'oklab', 'screen', 'dominant'] as const) {
    const state = workspace();
    state.modes.living.look.mixMode = mixMode;
    validateMainWorkspace(state);
  }
});

test('Auto level remains independent of every range mode and policy identity includes projection', () => {
  for (const rangeMode of ['auto', 'full', 'estimated', 'stress', 'manual'] as const) {
    for (const autoThreshold of [true, false]) {
      validateMainWorkspace({
        ...workspace(),
        scalarPolicies: [
          { ...defaultScalarOutputPolicy(scalar), rangeMode, autoThreshold },
          defaultScalarOutputPolicy({
            object: scalar.object,
            kind: 'scalar',
            output: 'amplitude',
            projection: { kind: 'density' },
          }),
          defaultScalarOutputPolicy({
            ...scalar,
            projection: { kind: 'signed-amplitude', referencePhase: 0.2 },
          }),
        ],
      });
    }
  }
  expect(() =>
    validateMainWorkspace({
      ...workspace(),
      scalarPolicies: [
        defaultScalarOutputPolicy(scalar),
        defaultScalarOutputPolicy({
          projection: { kind: 'signed-amplitude', referencePhase: 0.12345678901234566 },
          output: 'amplitude',
          kind: 'scalar',
          object: 'orbital',
        }),
      ],
    }),
  ).toThrow('Duplicate');
});

test('comparison shading is retained separately while primary shading comes from Look', () => {
  const original = richWorkspace();
  const copied = copyMainWorkspace(original);
  copied.modes.painted.look.shading = 'heatmap';
  expect(copied.modes.painted.comparison).toEqual(original.modes.painted.comparison);
  expect(() => validateViewBinding({ kind: 'scalar', output: scalar, shadingOverride: 'solid' })).toThrow(
    'Primary',
  );
  expect(() =>
    validateViewBinding({ kind: 'scalar', output: scalar, shadingOverride: 'solid' }, true),
  ).not.toThrow();
});

test('analysis override retains preference and explicit sample edit clears it without touching paint', () => {
  const original = richWorkspace();
  expect(requestedAnalysisSamples(original)).toBe(17);
  expect(original.preferredAnalysisSamples).toBe(1024);
  const edited = withPreferredAnalysisSamples(original, 512);
  expect(requestedAnalysisSamples(edited)).toBe(512);
  expect('analysisPresetOverride' in edited).toBe(false);
  expect(edited.modes).toBe(original.modes);
  expect(original.analysisPresetOverride?.samples).toBe(17);
  for (const samples of [1, 1025, 17.5, NaN, Infinity]) {
    expect(() => withPreferredAnalysisSamples(original, samples)).toThrow();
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
      candidate.modes.painted.primary.output = ref;
    });
    expectInvalid(state, (candidate) => {
      candidate.scalarPolicies[0].output = ref;
    });
    expectInvalid(state, (candidate) => {
      candidate.probes.line.output = ref;
    });
  }
  const invalidViews: unknown[] = [
    null,
    {},
    { kind: 'unknown', output: scalar },
    { kind: 'velocity', output: scalar, appearance: flow },
    { kind: 'phase-density', output: scalar, densityBounds: [0, 1] },
    { kind: 'scalar', output: { object: 'a', kind: 'complex', output: 'amplitude' } },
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
      c.modes.painted.comparison.shadingOverride = 'fill';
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
      c.preferredAnalysisSamples = 1.5;
    },
    (c) => {
      c.scalarPolicies[0].autoThreshold = 'true';
    },
    (c) => {
      c.scalarPolicies[0].autoFraction = -1;
    },
    (c) => {
      c.scalarPolicies[0].attackSeconds = Infinity;
    },
    (c) => {
      c.scalarPolicies[0].attackSeconds = 4;
    },
    (c) => {
      c.scalarPolicies[0].holdSeconds = -1;
    },
    (c) => {
      c.scalarPolicies[0].memorySeconds = 61;
    },
    (c) => {
      c.scalarPolicies[0].rangeMode = 'typical';
    },
    (c) => {
      c.scalarPolicies[0].bounds = { min: 1, max: 1 };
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
      c.modes.painted.look.overlays.values = 1;
    },
    (c) => {
      c.modes.painted.look.palette = 'missing';
    },
    (c) => {
      c.modes.painted.look.mixMode = 'rgb';
    },
    (c) => {
      c.modes.painted.look.levelSpacing = 'across';
    },
    (c) => {
      c.modes.painted.look.levelStyle = 'bold';
    },
    (c) => {
      c.modes.painted.look.reliefStrength = 2.5;
    },
    (c) => {
      c.modes.painted.look.reliefStrength = -0.1;
    },
    (c) => {
      c.modes.painted.look.fixedColorBounds = { min: 0, max: 0 };
    },
    (c) => {
      c.modes.painted.look.fixedColorBounds = undefined;
    },
    (c) => {
      c.modes.painted.look.colorBoost = NaN;
    },
    (c) => {
      c.modes.living.primary.appearance.arrowColor = '#xyz';
    },
    (c) => {
      c.modes.living.primary.appearance.arrowColor = undefined;
    },
    (c) => {
      c.modes.living.primary.appearance.arrowDensity = 0;
    },
    (c) => {
      c.modes.living.comparison.densityBounds = [-1, 1];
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
        primary: {
          kind: 'scalar',
          output: { object: 'lead-resolves-this-id', kind: 'scalar', output: 'density' },
        },
      },
    },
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
    format: 'field-explorer',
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

test('joint admission accepts all 27 converted scene workspaces without changing retained settings', () => {
  expect(scenePresets).toHaveLength(27);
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

test('joint admission checks primary, comparison and inspected refs against each retained mode', () => {
  const doc = jointDocument();
  const state = workspace();
  for (const mode of ['painted', 'living'] as const) {
    const own: FieldRef<ScalarSelection> = {
      object: mode === 'painted' ? 'painted' : 'a',
      kind: 'scalar',
      output: 'value',
    };
    const foreign: FieldRef<ScalarSelection> = { ...own, object: mode === 'painted' ? 'a' : 'painted' };
    for (const output of [own, foreign, { ...own, object: 'dangling' }, { ...own, output: 'density' }]) {
      for (const slot of ['primary', 'comparison', 'inspectedCell'] as const) {
        const candidate = copyMainWorkspace(state);
        const value =
          slot === 'inspectedCell' ? { output, cell: [0, 0] as const } : { kind: 'scalar' as const, output };
        const updated: MainWorkspace = {
          ...candidate,
          modes: { ...candidate.modes, [mode]: { ...candidate.modes[mode], [slot]: value } },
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
          primary: {
            kind: 'scalar' as const,
            output: { object, kind: 'scalar' as const, output: 'value' as const },
          },
        },
      },
    };
    expect(() => validateMainWorkspaceBindings(doc, candidate)).toThrow(/Organization/);
  }
});

test('joint admission resolves real family ports for views, policies and probes', () => {
  const doc = jointDocument(undefined, [jointFlow, jointOrbital]);
  const base = workspace();
  const state: MainWorkspace = {
    ...base,
    modes: {
      ...base.modes,
      living: {
        ...base.modes.living,
        primary: {
          kind: 'velocity',
          output: { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' },
          appearance: flow,
        },
        comparison: {
          kind: 'phase-density',
          output: { object: 'orbital', kind: 'complex', output: 'amplitude' },
          densityBounds: [0, 2],
        },
        inspectedCell: { output: scalar, cell: [0, 0] },
      },
    },
    scalarPolicies: [
      ...base.scalarPolicies,
      defaultScalarOutputPolicy(scalar),
      defaultScalarOutputPolicy({
        object: 'flow',
        kind: 'scalar',
        output: 'velocity',
        projection: { kind: 'magnitude' },
      }),
    ],
    probes: {
      point: { output: scalar, position: [0.1, 0.2] },
      line: {
        output: { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' },
        start: [0, 0],
        end: [1, 1],
      },
      recording: true,
    },
  };
  const before = JSON.stringify(state);
  validateMainWorkspaceBindings(doc, state);
  expect(JSON.stringify(state)).toBe(before);
  for (const object of ['a', 'orbital', 'missing']) {
    const candidate = {
      ...state,
      modes: {
        ...state.modes,
        living: {
          ...state.modes.living,
          primary: {
            kind: 'velocity' as const,
            output: {
              object,
              kind: 'vector' as const,
              output: 'velocity' as const,
              meaning: 'velocity' as const,
            },
            appearance: flow,
          },
        },
      },
    };
    expect(() => validateMainWorkspaceBindings(doc, candidate)).toThrow();
  }
  for (const object of ['a', 'flow']) {
    expect(() =>
      validateMainWorkspaceBindings(doc, {
        ...state,
        modes: {
          ...state.modes,
          living: {
            ...state.modes.living,
            comparison: {
              kind: 'phase-density',
              output: { object, kind: 'complex', output: 'amplitude' },
              densityBounds: [0, 1],
            },
          },
        },
      }),
    ).toThrow();
  }
});

test('joint policies accept inactive scalar refs but reject unavailable ports and duplicate source projections', () => {
  const doc = jointDocument(undefined, [jointOrbital]);
  const state = workspace();
  const policy = defaultScalarOutputPolicy(scalar);
  const phase = defaultScalarOutputPolicy({
    object: 'orbital',
    kind: 'scalar',
    output: 'amplitude',
    projection: { kind: 'phase' },
  });
  validateMainWorkspaceBindings(doc, {
    ...state,
    experiments: { ...state.experiments, active: 'painted' },
    scalarPolicies: [...state.scalarPolicies, policy, phase],
  });
  for (const output of [
    { object: 'missing', kind: 'scalar', output: 'value' },
    { object: 'orbital', kind: 'scalar', output: 'density' },
    { object: 'a', kind: 'scalar', output: 'amplitude', projection: { kind: 'phase' } },
    { object: 'living', kind: 'scalar', output: 'value' },
  ] as const) {
    expect(() =>
      validateMainWorkspaceBindings(doc, { ...state, scalarPolicies: [defaultScalarOutputPolicy(output)] }),
    ).toThrow();
  }
  expect(() =>
    validateMainWorkspaceBindings(doc, {
      ...state,
      scalarPolicies: [policy, { ...policy, output: { ...scalar } }],
    }),
  ).toThrow(/Duplicate/);
});

test('joint probes are active-branch scoped and reject dangling or unavailable outputs', () => {
  const doc = jointDocument();
  for (const active of ['painted', 'living'] as const) {
    const base = workspace();
    const state = { ...base, experiments: { ...base.experiments, active } };
    for (const object of ['painted', 'a', 'missing', 'document', 'living']) {
      const output = { object, kind: 'scalar', output: 'value' } as const;
      const probes = [
        { recording: false, point: { output, position: [0.5, 0.5] as const }, line: null },
        { recording: false, point: null, line: { output, start: [0, 0] as const, end: [1, 1] as const } },
      ];
      for (const probe of probes) {
        const run = () => validateMainWorkspaceBindings(doc, { ...state, probes: probe });
        if (object === (active === 'painted' ? 'painted' : 'a')) {
          expect(run).not.toThrow();
        } else {
          expect(run).toThrow();
        }
      }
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

test('joint admission leaves effective cell bounds to runtime and paint data independent of analysis preference', () => {
  const doc = jointDocument();
  const state = workspace();
  const originalPaint = (doc.root.children[0] as ScalarFieldObject).producer;
  const candidate: MainWorkspace = {
    ...state,
    preferredAnalysisSamples: 1024,
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
    modes: {
      ...state.modes,
      painted: {
        ...state.modes.painted,
        brushValue: -0.12345678901234566,
        inspectedCell: { output: { object: 'painted', kind: 'scalar', output: 'value' }, cell: [1000, 1000] },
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

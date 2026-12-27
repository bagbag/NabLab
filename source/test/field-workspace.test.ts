import { expect, test } from 'vite-plus/test';

import {
  copyLook,
  createLook,
  layerOf,
  layerReason,
  passLook,
  patchLook,
  ribbonLook,
  type CausticsLayer,
  type Look,
  type LookPatch,
} from '../looks';
import { identityOrbitalOrientation, defaultOrbitalSlice } from '../model/complex-field';
import type {
  FieldDocument,
  FieldGroupDefinition,
  FieldObjectDefinition,
  ScalarFieldObject,
} from '../model/field-document';
import { fieldDocumentVersion } from '../model/field-document';
import type { FieldRef, ScalarSelection } from '../model/field-output';
import { sceneLookReference } from '../model/field-scenes';
import {
  breatheOffset,
  validateWorkspaceLook,
  copyMainWorkspace,
  copyScalarPolicy,
  defaultBreathe,
  defaultMainWorkspace,
  defaultScalarPolicy,
  defaultViewSamples,
  subjectPolicy,
  validateMainWorkspace,
  validateMainWorkspaceBindings,
  validateViewQuantities,
  viewQuantities,
  viewSamples,
  withLoop,
  type MainWorkspace,
  type ScalarPolicy,
  type ViewQuantities,
  type WorkspaceView,
} from '../model/field-workspace';
import { scalarObjectDefaults } from '../model/scalar-document';

const scalar: FieldRef<ScalarSelection> = {
  object: 'orbital',
  output: 'amplitude',
  derive: [{ op: 'signed-amplitude', referencePhase: 0.12345678901234566 }],
};
const flowOutput: FieldRef = { object: 'flow', output: 'velocity', meaning: 'velocity' };
const phaseQuantity = { from: 'view', derive: [{ op: 'phase' }] } as const;
/** A Look with a setting in most layers, effects and the frame, at full precision. */
function look(): Look {
  return {
    layers: [
      {
        kind: 'field',
        draw: 'wave-phase',
        cyclicWeight: 'none',
        mixMode: 'oklab',
        relief: { strength: 0.5 },
      },
      { kind: 'contours', threshold: {}, levels: { count: 13, colored: false } },
      { kind: 'arrows', quantity: { from: 'view', derive: [{ op: 'gradient' }] }, density: 5 },
      { kind: 'analysis', grid: true, values: true },
    ],
    scales: [
      {
        quantity: { from: 'view' },
        palette: 'berlin',
        colorRange: 'fixed',
        fixedBounds: { min: -2.123456789012345, max: -0.12345678901234566 },
        boost: 0.12345678901234566,
      },
    ],
    effects: { brightness: { value: 1.5 } },
    frame: { orbitPaths: true },
  };
}
/** `look()` with a phase scale, as a complex subject's phase x density view draws. */
function phaseLook(): Look {
  return patchLook(look(), { scale: { quantity: phaseQuantity, weightBounds: [0, 1.2345678901234567] } });
}
const withLayer = (state: Look, patch: LookPatch['layers']): Look => patchLook(state, { layers: patch });
function scalarQuantities(
  output: FieldRef<ScalarSelection>,
  policy: Partial<ScalarPolicy> = {},
): ViewQuantities {
  return viewQuantities(output, { ...defaultScalarPolicy(), ...policy });
}
function viewOf(id: number, quantities: ViewQuantities, extra: Partial<WorkspaceView> = {}): WorkspaceView {
  return { id, ...quantities, look: look(), lookId: 'recommended', samples: defaultViewSamples, ...extra };
}
/** A workspace whose views all show `chosen`. */
function workspaceWith(chosen: Look): MainWorkspace {
  return defaultMainWorkspace('s', chosen);
}
function workspace(): MainWorkspace {
  return defaultMainWorkspace('field', look());
}
function richWorkspace(): MainWorkspace {
  const base = workspace();
  return {
    ...base,
    viewState: {
      ...base.viewState,
      provenance: { kind: 'authored', origin: 'imported' },
      views: [
        viewOf(
          0,
          scalarQuantities(scalar, {
            threshold: -0.12345678901234566,
            bounds: { min: -3, max: 2 },
            rangeMode: 'full',
            autoThreshold: true,
          }),
          { samples: 1024 },
        ),
        viewOf(3, scalarQuantities(scalar), {
          look: phaseLook(),
          lookId: 'custom',
          fixedGrid: true,
          xray: true,
        }),
      ],
      inspectedCell: { view: 3, cell: [13, 21] },
    },
    brushValue: -0.12345678901234566,
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
    camera: { x: 0.12345678901234566, y: 0.6543210987654321, zoom: 4.123456789012345 },
    playback: { playing: false, speed: 1.2345678901234567 },
    tool: 'line',
    selection: ['flow', 'orbital'],
    probes: {
      recording: true,
      point: { view: 0, position: [0.12345678901234566, 0.5] },
      line: { view: 3, start: [0.1, 0.2], end: [0.8, 0.9] },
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

test('defaults preserve a Look and its settings without aliases', () => {
  const input = look();
  const result = defaultMainWorkspace('s', input);
  expect(result.viewState.views[0].look).toEqual(input);
  assertNoSharedObjects(input, result.viewState.views[0].look);
  expect(result.viewState.views).toHaveLength(1);
  expect(result.viewState.views[0]).toMatchObject({ id: 0, samples: defaultViewSamples });
  expect(result.viewState.views[0].policies).toEqual([]);
  expect(subjectPolicy(result.viewState.views[0])).toEqual(defaultScalarPolicy());
  expect(result.viewState.provenance).toEqual({ kind: 'authored', origin: 'authored' });
  expect(result.viewState.views[0].subject.object).toBe('s');
  expect(() => validateMainWorkspace(result)).not.toThrow();
});

test('level spacing and line style are optional, and every choice validates and survives a copy', () => {
  expect(layerOf(look(), 'contours')!.levels!.spacing).toBeUndefined();
  expect(() => validateMainWorkspace(workspace())).not.toThrow();
  for (const [spacing, style] of [
    ['threshold', 'contrast'],
    ['log', 'strength'],
    ['log', 'thicker'],
  ] as const) {
    const state = workspaceWith(withLayer(look(), { contours: { levels: { spacing, style } } }));
    expect(() => validateMainWorkspace(state)).not.toThrow();
    expect(layerOf(copyMainWorkspace(state).viewState.views[0].look, 'contours')!.levels).toMatchObject({
      spacing,
      style,
    });
  }
});

test('relief strength is optional, and its range ends validate and survive a copy', () => {
  expect(layerOf(createLook('color-field'), 'field')!.relief).toBeUndefined();
  for (const strength of [0, 0.25, 2]) {
    const state = workspaceWith(withLayer(look(), { field: { relief: { strength } } }));
    expect(() => validateMainWorkspace(state)).not.toThrow();
    expect(layerOf(copyMainWorkspace(state).viewState.views[0].look, 'field')!.relief?.strength).toBe(
      strength,
    );
  }
});

test('caustics settings are optional, and their range ends validate and survive a copy', () => {
  expect(layerOf(look(), 'caustics')).toBeUndefined();
  for (const caustics of [
    { depth: 0.01, index: 1.05, strength: 0 },
    { hidden: true, depth: 1, index: 2.5, strength: 2 },
  ] as const) {
    const state = workspaceWith(withLayer(look(), { caustics }));
    expect(() => validateMainWorkspace(state)).not.toThrow();
    expect(layerOf(copyMainWorkspace(state).viewState.views[0].look, 'caustics')).toMatchObject(caustics);
  }
});

test('caustics apply to a scalar height, not a wrapped phase, a flow or a complex field', () => {
  const object = 'o',
    caustics: CausticsLayer = { kind: 'caustics' };
  const applies = (subject: FieldRef) => layerReason(caustics, subject) === undefined;
  expect(applies({ object, output: 'value' })).toBe(true);
  expect(applies({ object, output: 'amplitude', derive: [{ op: 'density' }] })).toBe(true);
  expect(applies({ object, output: 'amplitude', derive: [{ op: 'phase' }] })).toBe(false);
  expect(applies({ object, output: 'velocity', meaning: 'velocity' })).toBe(false);
  expect(applies({ object, output: 'amplitude' })).toBe(false);
});

test('ribbon settings are optional, and a full set validates and survives a copy', () => {
  expect(layerOf(look(), 'ribbons')?.speed).toBeUndefined();
  const ribbons = {
    follow: 'fall',
    speed: 2,
    count: 500,
    tail: 80,
    width: 3,
    opacity: 0.9,
    lifetime: 5,
    coloring: 'single',
    color: '#ff8800',
    glow: 0.5,
    swirl: 90,
    strength: 20,
    start: 'line',
    point: [0.25, 0.75],
    line: [
      [0.1, 0.2],
      [0.9, 0.8],
    ],
  } as const;
  const chosen = withLayer(look(), { ribbons });
  const state = workspaceWith(chosen);
  expect(() => validateMainWorkspace(state)).not.toThrow();
  expect(layerOf(copyMainWorkspace(state).viewState.views[0].look, 'ribbons')).toMatchObject(ribbons);
  // A copied Look owns its positions, so placing a point in one view leaves the other's alone.
  assertNoSharedObjects(chosen, copyLook(chosen));
  // Bad values are put in after the workspace is built, so validation alone must refuse them.
  const good = workspaceWith(look());
  for (const bad of [
    { start: 'edge' },
    { point: [0, Infinity] },
    { line: [[0, 0]] },
    {
      line: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
    },
  ]) {
    const [first] = good.viewState.views;
    const broken = {
      ...good,
      viewState: {
        ...good.viewState,
        views: [{ ...first, look: withLayer(first.look, { ribbons: bad as never }) }],
      },
    } as MainWorkspace;
    expect(() => validateMainWorkspace(broken), JSON.stringify(bad)).toThrow();
  }
  // Fall strength runs on a log scale, so it stays above 0.
  for (const [strength, valid] of [
    [0.01, true],
    [100, true],
    [0, false],
  ] as const) {
    const check = () => validateMainWorkspace(workspaceWith(withLayer(look(), { ribbons: { strength } })));
    if (valid) {
      expect(check).not.toThrow();
    } else {
      expect(check).toThrow();
    }
  }
});

test('ribbons start at random unless set, and sources in a scene without any fall back to random', () => {
  const flow = { object: 'f', output: 'velocity' } as FieldRef;
  const ribbons = (change: object = {}, sources?: number) =>
    ribbonLook(passLook(withLayer(look(), { ribbons: change }), flow).look, flow, sources);
  expect(ribbons().start).toBe('random');
  for (const start of ['random', 'point', 'line'] as const) {
    expect(ribbons({ start }, 0).start).toBe(start);
  }
  expect(ribbons({ start: 'sources' }, 2).start).toBe('sources');
  expect(ribbons({ start: 'sources' }, 0).start).toBe('random');
  expect(ribbons({ start: 'sources' }).start).toBe('random');
  // Unplaced, the point and line sit where the probes start.
  expect(ribbons()).toMatchObject({
    point: [0.5, 0.5],
    line: [
      [0, 0.5],
      [1, 0.5],
    ],
  });
});

test('offset ring settings validate within their ranges and survive a copy', () => {
  const rings = { spacing: 0.05, count: 6, width: 2, glow: 0.8 } as const;
  const withRings = (change: object) => workspaceWith(withLayer(look(), { contours: { rings: change } }));
  const state = withRings(rings);
  expect(() => validateMainWorkspace(state)).not.toThrow();
  expect(layerOf(copyMainWorkspace(state).viewState.views[0].look, 'contours')!.rings).toMatchObject(rings);
  for (const wrong of [{ hidden: 'yes' }, { spacing: 0 }, { count: 2.5 }, { width: 100 }, { glow: -1 }]) {
    expect(() => validateMainWorkspace(withRings(wrong))).toThrow();
  }
});

test('a scene without a scalar aggregate requires an explicit subject and only scalar views carry a policy', () => {
  const scalarOutput: FieldRef<ScalarSelection> = { object: 'leaf', output: 'value' },
    scalarWorkspace = defaultMainWorkspace(null, look(), scalarQuantities(scalarOutput));
  expect(scalarWorkspace.viewState.views[0]).toMatchObject(scalarQuantities(scalarOutput));
  expect(() => validateMainWorkspace(scalarWorkspace)).not.toThrow();

  const velocityOutput: FieldRef = { object: 'flow', output: 'velocity', meaning: 'velocity' },
    flowWorkspace = defaultMainWorkspace(null, look(), viewQuantities(velocityOutput));
  expect(flowWorkspace.viewState.views[0]).toMatchObject({ subject: velocityOutput, policies: [] });
  expect(subjectPolicy(flowWorkspace.viewState.views[0])).toBeUndefined();
  expect(() => validateMainWorkspace(flowWorkspace)).not.toThrow();
});

test('full Look and precision roundtrip preserves views without aliases', () => {
  const original = richWorkspace();
  validateMainWorkspace(original);
  const restored: MainWorkspace = JSON.parse(JSON.stringify(original));
  validateMainWorkspace(restored);
  expect(restored).toEqual(original);
  const copied = copyMainWorkspace(restored);
  expect(copied).toEqual(original);
  assertNoSharedObjects(restored, copied);
  expect(copied.viewState.views[0].look.scales?.[0].fixedBounds?.max).toBe(-0.12345678901234566);
  expect(copied.viewState.views.map((view) => view.id)).toEqual([0, 3]);
  expect(copied.viewState.views[1]).toMatchObject({ fixedGrid: true, xray: true });
  expect(subjectPolicy(copied.viewState.views[0])).toMatchObject({
    threshold: -0.12345678901234566,
    rangeMode: 'full',
  });
});

test('all existing Look presets, six mixes and draw choices remain supported', () => {
  for (const sceneId of ['waves', 'signed-terrain', 'droplets']) {
    const reference = sceneLookReference(sceneId, 1);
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
      const profile = createLook(id, reference);
      const state = workspaceWith(profile);
      validateMainWorkspace(state);
      expect(state.viewState.views[0].look).toEqual(copyLook(profile));
    }
  }
  for (const mixMode of ['weighted', 'additive', 'linear', 'oklab', 'screen', 'dominant'] as const) {
    validateMainWorkspace(workspaceWith(withLayer(look(), { field: { mixMode } })));
  }
  for (const draw of ['palette', 'cyclic', 'threshold-fill', 'source-colors', 'wave-phase'] as const) {
    validateMainWorkspace(workspaceWith(withLayer(look(), { field: { draw } })));
  }
});

test('Auto level remains independent of every range mode of a view policy', () => {
  const base = workspace();
  for (const rangeMode of ['auto', 'full', 'estimated', 'stress', 'manual'] as const) {
    for (const autoThreshold of [true, false]) {
      validateMainWorkspace({
        ...base,
        viewState: {
          ...base.viewState,
          views: [viewOf(0, scalarQuantities(scalar, { rangeMode, autoThreshold }))],
        },
      });
    }
  }
});

test('views keep their own Look, and a copy does not alias them', () => {
  const original = richWorkspace();
  const copied = copyMainWorkspace(original);
  const drawOf = (state: MainWorkspace, view: number) =>
    layerOf(state.viewState.views[view].look, 'field')!.draw;
  (layerOf(copied.viewState.views[0].look, 'field') as { draw: string }).draw = 'palette';
  expect(drawOf(original, 0)).toBe('wave-phase');
  expect(drawOf(copied, 1)).toBe('wave-phase');
});

test('a scene density wins over every view until it is cleared, and a view density validates', () => {
  const original = richWorkspace();
  const [a, b] = original.viewState.views;
  expect(a.samples).toBe(1024);
  expect(original.analysisPresetOverride?.samples).toBe(17);
  expect(viewSamples(original, a)).toBe(17);
  expect(viewSamples(original, b)).toBe(17);
  const { analysisPresetOverride: _cleared, ...cleared } = original;
  expect(viewSamples(cleared, a)).toBe(1024);
  expect(viewSamples(cleared, b)).toBe(defaultViewSamples);
  for (const samples of [1, 1025, 17.5, NaN, Infinity]) {
    expectInvalid(original, (candidate) => {
      candidate.viewState.views[0].samples = samples;
    });
  }
});

test('a tilt survives a copy, stays within its range and needs a scene that offers it', () => {
  const tilted = (id: string, tilt = { turn: -0.42, pitch: 0.86, height: 1.4 }) => {
    const base = workspace();
    return {
      ...base,
      camera: { ...base.camera, tilt },
      viewState: { ...base.viewState, provenance: { kind: 'preset' as const, id, seed: 17 } },
    };
  };
  const copy = copyMainWorkspace(tilted('water-beach'));
  expect(copy).toEqual(tilted('water-beach'));
  expect(() => validateMainWorkspace(copy)).not.toThrow();
  expect(() => validateMainWorkspace(tilted('city'))).toThrow();
  expect(() => validateMainWorkspace(tilted('water-beach', { turn: 0, pitch: 2, height: 1 }))).toThrow();
});

test('provenance retains explicit preset metadata and never guesses imported v1 identity', () => {
  const state = richWorkspace();
  const result = copyMainWorkspace(state);
  expect(result.viewState.provenance).toEqual({ kind: 'authored', origin: 'imported' });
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
      candidate.viewState.provenance = provenance;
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
    { object: '', output: 'value' },
    { object: 'a', kind: 'vector', output: 'value' },
    {
      object: 'a',
      output: 'amplitude',
      derive: [{ op: 'signed-amplitude', referencePhase: Infinity }],
    },
    { object: 'a', kind: 'scalar', output: 'amplitude' },
  ]) {
    expectInvalid(state, (candidate) => {
      candidate.viewState.views[0].subject = ref;
    });
  }
  const flowEntry = { quantity: flowOutput, policy: defaultScalarPolicy() },
    scalarEntry = { quantity: scalar, policy: defaultScalarPolicy() };
  const invalidViews: unknown[] = [
    null,
    {},
    { subject: scalar },
    { subject: flowOutput, policies: [flowEntry] },
    { subject: { object: 'orbital', output: 'amplitude' }, policies: [flowEntry] },
    { subject: scalar, policies: [scalarEntry, scalarEntry] },
    {
      subject: scalar,
      policies: [{ ...scalarEntry, policy: { ...defaultScalarPolicy(), rangeMode: 'typical' } }],
    },
    { ...scalarQuantities(scalar), contourMode: 'bogus' },
  ];
  for (const view of invalidViews) {
    expect(() => validateViewQuantities(view as WorkspaceView)).toThrow();
  }
  // Each scalar quantity a view draws keeps its own policy, the subject's or another output's (stage 3).
  expect(() =>
    validateViewQuantities({
      subject: scalar,
      policies: [scalarEntry, { ...scalarEntry, quantity: { object: 'other', output: 'value' } }],
    } as unknown as WorkspaceView),
  ).not.toThrow();
  const mutations: ((candidate: any) => void)[] = [
    (c) => {
      c.brushValue = NaN;
    },
    (c) => {
      c.viewState.inspectedCell.cell = [1.5, 2];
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
      c.tool = 'magic';
    },
    (c) => {
      c.analysisPresetOverride.samples = 1.5;
    },
    (c) => {
      c.viewState.views[0].samples = 1.5;
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.autoThreshold = 'true';
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.autoFraction = -1;
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.attackSeconds = Infinity;
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.attackSeconds = 4;
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.holdSeconds = -1;
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.memorySeconds = 61;
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.rangeMode = 'typical';
    },
    (c) => {
      c.viewState.views[0].policies[0].policy.bounds = { min: 1, max: 1 };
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
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'analysis').values = 1;
    },
    (c) => {
      c.viewState.views[0].look.scales[0].palette = 'missing';
    },
    (c) => {
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'field').mixMode = 'rgb';
    },
    (c) => {
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'contours').levels.spacing =
        'across';
    },
    (c) => {
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'contours').levels.style = 'bold';
    },
    (c) => {
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'field').relief.strength = 2.5;
    },
    (c) => {
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'field').fadeUnresolved = 'yes';
    },
    (c) => {
      c.viewState.views[0].look.frame = { gridUpscale: 'lanczos' };
    },
    (c) => {
      c.viewState.views[0].look.layers.find((layer: any) => layer.kind === 'field').relief.strength = -0.1;
    },
    (c) => {
      c.viewState.views[0].look.layers.splice(3, 0, { kind: 'caustics', depth: 0 });
    },
    (c) => {
      c.viewState.views[0].look.layers.splice(3, 0, { kind: 'caustics', index: 1 });
    },
    (c) => {
      c.viewState.views[0].look.layers.splice(3, 0, { kind: 'caustics', hidden: 1 });
    },
    (c) => {
      c.viewState.views[0].look.scales[0].fixedBounds = { min: 0, max: 0 };
    },
    (c) => {
      c.viewState.views[0].look.scales[0].fixedBounds = undefined;
    },
    (c) => {
      c.viewState.views[0].look.scales[0].boost = NaN;
    },
    (c) => {
      c.viewState.views[0].look.layers[2].color = '#xyz';
    },
    (c) => {
      c.viewState.views[0].look.layers[2].density = 2.5;
    },
    (c) => {
      c.viewState.views[0].look.layers[2].density = 0;
    },
    (c) => {
      c.viewState.views[1].look.scales[1].weightBounds = [-1, 1];
    },
    // The old flat Look shape is refused, never converted.
    (c) => {
      c.viewState.views[0].look = { shading: 'heatmap', palette: 'viridis', colorRange: 'field' };
    },
    (c) => {
      c.viewState.views[0].look.overlays = { contour: true };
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
    viewState: {
      ...state.viewState,
      views: [viewOf(0, scalarQuantities({ object: 'lead-resolves-this-id', output: 'density' }))],
    },
  });
});

test('view lists validate: non-empty, distinct whole ids, scalar inspected view, active probe views', () => {
  const state = richWorkspace();
  const mutations: ((candidate: any) => void)[] = [
    (c) => {
      c.viewState.views = [];
    },
    (c) => {
      c.viewState.views = undefined;
    },
    (c) => {
      c.viewState.views[1].id = 0;
    },
    (c) => {
      c.viewState.views[1].id = -1;
    },
    (c) => {
      c.viewState.views[1].id = 1.5;
    },
    (c) => {
      c.viewState.views[1].id = '1';
    },
    (c) => {
      c.viewState.views[0].subject = undefined;
    },
    (c) => {
      c.viewState.views[0].lookId = '';
    },
    (c) => {
      c.viewState.views[0].fixedGrid = false;
    },
    (c) => {
      c.viewState.views[0].xray = false;
    },
    // The inspected cell names a view that is missing or not scalar.
    (c) => {
      c.viewState.inspectedCell.view = 9;
    },
    (c) => {
      c.viewState.views[1].policies = [
        { quantity: { object: 'flow', output: 'velocity' }, policy: defaultScalarPolicy() },
      ];
    },
    // Probes must name an existing view.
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
  // A probe may name any retained view.
  validateMainWorkspace({ ...state, probes: { ...state.probes, point: { view: 3, position: [0.5, 0.5] } } });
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
  producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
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
    version: fieldDocumentVersion,
    root: jointGroup('document', [painted, scalarRoot, ...extra]),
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
    slice: defaultOrbitalSlice,
    orientation: identityOrbitalOrientation,
    modelTimeRate: 1,
  },
};

test('scene admission resolves scalar, Flow and complex outputs across its direct root children', () => {
  const doc = jointDocument(undefined, [jointFlow, jointOrbital]);
  const base = workspace();
  const withOutput = (output: FieldRef): MainWorkspace => ({
    ...base,
    viewState: { ...base.viewState, views: [viewOf(0, viewQuantities(output))] },
  });
  for (const output of [
    { object: 'a', output: 'value' },
    { object: 'painted', output: 'value' },
    { object: 'flow', output: 'velocity', meaning: 'velocity' },
    { object: 'orbital', output: 'amplitude' },
  ] as const) {
    expect(() => validateMainWorkspaceBindings(doc, withOutput(output))).not.toThrow();
  }
  for (const output of [
    { object: 'missing', output: 'value' },
    { object: 'orbital', output: 'density' },
  ] as const) {
    expect(() => validateMainWorkspaceBindings(doc, withOutput(output))).toThrow();
  }
});

test('scene selection preserves empty and nested antichains', () => {
  const doc = jointDocument(undefined, [
    { ...jointScalar('disabled'), enabled: false },
    jointGroup('empty', []),
  ]);
  const state = workspace();
  for (const selection of [
    [],
    ['field'],
    ['nested'],
    ['a', 'b', 'c'],
    ['nested', 'c'],
    ['disabled'],
    ['empty'],
  ]) {
    validateMainWorkspaceBindings(doc, { ...state, selection });
  }
  for (const selection of [['field', 'a'], ['a', 'nested'], ['nested', 'field'], ['document'], ['missing']]) {
    expect(() => validateMainWorkspaceBindings(doc, { ...state, selection })).toThrow();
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
    childOutputs: { orbital: { output: 'amplitude', derive: [{ op: 'density' }] } },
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
      scalarAggregate: 'missing',
    }),
  ).toThrow(/scalar aggregate/);
});

test('scene admission leaves effective cell bounds to runtime and validates paint data', () => {
  const doc = jointDocument();
  const state = workspace();
  const originalPaint = (doc.root.children[0] as ScalarFieldObject).producer;
  const candidate: MainWorkspace = {
    ...state,
    analysisPresetOverride: { preset: 'contour-lab', samples: 17 },
    brushValue: -0.12345678901234566,
    viewState: {
      ...state.viewState,
      inspectedCell: { view: 0, cell: [1000, 1000] },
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
  const view = (breathe: ScalarPolicy['breathe']): WorkspaceView =>
    viewOf(0, scalarQuantities(scalar, { breathe }));
  expect(() => validateViewQuantities(view(defaultBreathe))).not.toThrow();
  expect(() => validateViewQuantities(view(undefined))).not.toThrow();
  for (const bad of [
    { amount: 1.5, period: 7 },
    { amount: -0.1, period: 7 },
    { amount: 0.5, period: 0 },
    { amount: 0.5, period: Number.NaN },
  ]) {
    expect(() => validateViewQuantities(view(bad))).toThrow();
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

test('a Look holds one layer per kind in canonical order and one scale per quantity', () => {
  const field = { kind: 'field', draw: 'palette' } as const,
    contours = { kind: 'contours' } as const;
  expect(() => validateWorkspaceLook({ layers: [field, contours] })).not.toThrow();
  expect(() => validateWorkspaceLook({ layers: [contours, field] })).toThrow(/canonical order/);
  expect(() => validateWorkspaceLook({ layers: [field, field] })).toThrow(/canonical order/);
  const phase = { from: 'view', derive: [{ op: 'phase' }] } as const;
  expect(() =>
    validateWorkspaceLook({ layers: [], scales: [{ quantity: { from: 'view' } }, { quantity: phase }] }),
  ).not.toThrow();
  expect(() =>
    validateWorkspaceLook({
      layers: [],
      scales: [{ quantity: phase }, { quantity: phase, palette: 'berlin' }],
    }),
  ).toThrow(/One scale per quantity/);
});

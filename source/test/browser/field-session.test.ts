import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createLook } from '../../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { defaultMainWorkspace, type MainWorkspace } from '../../model/field-workspace';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { convertSceneDefinition } from '../../model/scene-document';
import { CustomInputSupervisor } from '../../runtime/custom-supervisor';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';
import { createScene } from '../../scenes';

const sessions: FieldSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  vi.restoreAllMocks();
});
function fixture(withTracers = false) {
  const preset = createScene('droplets', 17),
    scalar = convertSceneDefinition(preset).root;
  const leaf: FieldObjectDefinition = {
    ...scalarObjectDefaults('moving'),
    kind: 'field',
    gain: 1,
    offset: 0,
    frame: { x: 0.5, y: 0.5, size: 0.2, rotation: 0 },
    initialVelocity: { x: 0.1, y: 0.04 },
    motion: { mode: 'drift' },
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
  };
  const group = (id: string, children: readonly FieldObjectDefinition[]): FieldGroupDefinition => ({
    ...scalarObjectDefaults(id),
    kind: 'group',
    motion: { mode: 'still' },
    memberMotion: { mode: 'still' },
    aggregate: null,
    children,
  });
  const document: FieldDocument = {
    format: 'field-explorer',
    version: 2,
    root: group('$document', [
      {
        ...scalarObjectDefaults('$painted'),
        kind: 'field',
        motion: { mode: 'still' },
        gain: 1,
        offset: 0,
        producer: { kind: 'painted', samples: 2, values: [1, 0, 0, 1] },
      },
      group('$living', [
        { ...scalar, children: [leaf] },
        {
          ...scalarObjectDefaults('flow'),
          kind: 'vector-field',
          motion: { mode: 'still' },
          producer: { kind: 'velocity', kernel: 'vortex', strength: 0.4, scale: 1, seed: 17 },
          ...(withTracers
            ? { tracers: { tracerCount: 16, seed: 42, lifetime: 4, boundary: 'wrap' as const, substeps: 2 } }
            : {}),
        },
        {
          ...scalarObjectDefaults('wave'),
          kind: 'complex-field',
          motion: { mode: 'still' },
          producer: {
            kind: 'complex-wave',
            geometry: 'plane',
            coefficient: [1, 0],
            wavenumber: 2,
            angularFrequency: 1,
          },
        },
      ]),
    ]),
  };
  const look = createLook('color-field', preset);
  const workspace = {
    ...defaultMainWorkspace(
      { painted: '$painted', living: '$living', scalarAggregate: scalar.id },
      { painted: look, living: look },
    ),
    preferredAnalysisSamples: 17,
  };
  return { document, workspace, leaf };
}
async function setup(options: ConstructorParameters<typeof FieldSession>[1] = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const session = new FieldSession(canvas, options);
  sessions.push(session);
  await session.ready;
  return session;
}
test('experiment activation and its first edit publish together without losing the clock or bypassing ownership', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const stepped = await session.advance(2);
  const painted: MainWorkspace = {
    ...source.workspace,
    experiments: { ...source.workspace.experiments, active: 'painted' },
  };
  const stroke = [
    {
      kind: 'patch-painted-values',
      target: '$painted',
      patches: [
        { address: { column: 0, row: 0 }, before: 1, after: 0.731 },
        { address: { column: 1, row: 0 }, before: 0, after: 0.731 },
      ],
    },
  ] as const;
  await expect(session.edit(stroke)).rejects.toThrow(/outside.*living/);
  const accepted = await session.edit(stroke, false, painted);
  expect(accepted.time).toBe(stepped.time);
  expect(accepted.generation.tick).toBe(stepped.generation.tick);
  const output = accepted.outputs.find((entry) => entry.descriptor.ref.object === '$painted')!.descriptor;
  const values = await session.gather(output.ref, output.lattice.id, [
    [0, 0],
    [1, 0],
  ]);
  expect(values.samples.map((sample) => sample.components[0])).toEqual([
    expect.closeTo(0.731, 6),
    expect.closeTo(0.731, 6),
  ]);
  const nodes = await session.gatherNodes(output.ref, output.lattice.id, [
    [0, 0],
    [output.lattice.samples - 1, 0],
  ]);
  expect(nodes.samples).toEqual(values.samples);
  await expect(
    session.edit(
      [
        {
          kind: 'patch-painted-values',
          target: '$painted',
          patches: [{ address: { column: 0, row: 0 }, before: 0.731, after: 0.5 }],
        },
      ],
      false,
      { ...painted, experiments: { ...painted.experiments, living: '$painted' } },
    ),
  ).rejects.toThrow(/ownership/);
  const resumed = await session.edit(
    [{ kind: 'patch-scalar-values', targets: ['moving'], patch: { gain: 1.4 } }],
    false,
    source.workspace,
  );
  expect(resumed.time).toBe(stepped.time);
  expect(resumed.generation.document).toBe(accepted.generation.document + 1);
});
test('real mixed worker loads, draws, steps, edits and observes without native CPU inputs', async () => {
  const connects = vi.spyOn(CustomInputSupervisor.prototype, 'connect'),
    events: FieldSessionEvent[] = [];
  const session = await setup({ onEvent: (event) => events.push(event) }),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false);
  expect(first.kind).toBe('commit');
  expect(first.drawErrors).toEqual([]);
  await vi.waitFor(() => {
    const controls = events.find((event) => event.kind === 'scalar-controls');
    expect(controls?.kind === 'scalar-controls' && controls.observation.statistics.validCount).toBe(17 ** 2);
  });
  expect(first.diagnostics.inputUploadBytes).toBe(0);
  expect(connects).not.toHaveBeenCalled();
  const moved = await session.advance(2);
  expect(moved.time).toBe(2 / 60);
  expect(moved.poses.moving.frame.x).toBeGreaterThan(first.poses.moving.frame.x);
  const movedDescriptor = moved.outputs[0].descriptor;
  const movedCapture = await session.observe({
    kind: 'samples',
    coordinates: 'lattice',
    output: movedDescriptor.ref,
    latticeId: movedDescriptor.lattice.id,
    policyRevision: 0,
    geometryRevision: 1,
    points: Array.from({ length: 17 ** 2 }, (_, index) => [index % 17, Math.floor(index / 17)] as const),
  });
  if (movedCapture.kind !== 'samples') {
    throw Error('Expected the explicit moved-field sample capture');
  }
  expect(movedCapture.generation).toEqual(moved.generation);
  const movedMaximum = Math.max(...movedCapture.samples.map((sample) => sample.components[0]));
  const edited = await session.edit([
    { kind: 'patch-scalar-values', targets: ['moving'], patch: { gain: 0.5 } },
  ]);
  expect(edited.time).toBe(moved.time);
  expect(edited.poses).toEqual(moved.poses);
  const descriptor = edited.outputs[0].descriptor;
  const editedCapture = await session.observe({
    kind: 'samples',
    coordinates: 'lattice',
    output: descriptor.ref,
    latticeId: descriptor.lattice.id,
    policyRevision: 0,
    geometryRevision: 1,
    points: Array.from({ length: 17 ** 2 }, (_, index) => [index % 17, Math.floor(index / 17)] as const),
  });
  if (editedCapture.kind !== 'samples') {
    throw Error('Expected the explicit edited-field sample capture');
  }
  expect(Math.max(...editedCapture.samples.map((sample) => sample.components[0]))).toBeCloseTo(
    movedMaximum * 0.5,
    6,
  );
  const observed = await session.gather(descriptor.ref, descriptor.lattice.id, [
    [0.5, 0.5],
    [0.5, 0.5],
  ]);
  expect(observed.samples).toHaveLength(2);
  expect(observed.samples[0]).toEqual(observed.samples[1]);
  expect(observed.generation).toEqual(edited.generation);
  const viewOnly = await session.setWorkspace({ ...source.workspace, camera: { x: 0.4, y: 0.5, zoom: 2 } });
  expect(viewOnly.generation).toEqual(edited.generation);
  expect(viewOnly.drawErrors).toEqual([]);
  expect(events.filter((event) => event.kind === 'commit')).toHaveLength(3);
});
test('mode switch retains authored paint and actual cell decisions without resetting scene time', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const moved = await session.advance();
  const painted: MainWorkspace = {
    ...source.workspace,
    experiments: { ...source.workspace.experiments, active: 'painted' },
    preferredAnalysisSamples: 2,
  };
  const switched = await session.setWorkspace(painted),
    output = switched.outputs[0].descriptor;
  expect(switched.generation).toEqual(moved.generation);
  expect(output.ref.object).toBe('$painted');
  const values = await session.gather(output.ref, output.lattice.id, [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]);
  expect(values.samples.map((sample) => sample.components[0])).toEqual([1, 0, 0, 1]);
  const cell = await session.inspectCell(output.ref, output.lattice.id, [0, 0], 0.5, 'center');
  expect(cell.observation.available).toBe(true);
  expect(cell.observation.segmentCount).toBe(2);
  await expect(session.advance(2)).rejects.toMatchObject({
    code: 'capability',
    message: 'Painted does not advance the simulation clock',
  });
  const living = await session.setWorkspace(source.workspace);
  expect(living.generation).toEqual(moved.generation);
  const resumed = await session.advance();
  expect(resumed.time).toBe(2 / 60);
  await expect(session.gather(output.ref, output.lattice.id, [[0.5, 0.5]])).rejects.toMatchObject({
    code: 'stale-basis',
  });
});
test('a value past the numeric limit is accepted, counted as rejected and shown unavailable', async () => {
  const events: FieldSessionEvent[] = [],
    session = await setup({ onEvent: (event) => events.push(event) }),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false),
    output = first.outputs[0].descriptor;
  const edited = await session.edit([
    { kind: 'patch-scalar-values', targets: ['moving'], patch: { gain: 2e6 } },
  ]);
  expect(edited.generation.document).toBe(first.generation.document + 1);
  const rejected = () => {
    const last = events.filter((event) => event.kind === 'scalar-controls').at(-1);
    return last?.kind === 'scalar-controls' ? last.observation.statistics.numericRejectCount : 0;
  };
  await vi.waitFor(() => expect(rejected()).toBeGreaterThan(0));
  // A probe still reports the rejected sample instead of fabricating a value.
  await expect(session.gather(output.ref, output.lattice.id, [[0.5, 0.5]])).rejects.toThrow(/numeric/);
  const step = await session.advance();
  expect(step.generation).toEqual({ ...edited.generation, tick: 1 });
});
test('custom evaluation is isolated, explicitly activated, transformed and recoverable after invalid code', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const operations = [
    {
      kind: 'patch-scalar-influence' as const,
      targets: ['moving'],
      patch: { formula: 'custom', customCode: '(x,y,t,s) => Math.exp(-(x*x+y*y))+t+s' },
    },
  ];
  await expect(session.edit(operations, false)).rejects.toThrow(/explicit activation/);
  const activated = await session.edit(operations, true),
    output = activated.outputs[0].descriptor;
  const center = await session.gather(output.ref, output.lattice.id, [[0.5, 0.5]]);
  expect(center.samples[0].components[0]).toBeCloseTo(1.2, 6);
  await expect(
    session.edit(
      [{ kind: 'patch-scalar-influence', targets: ['moving'], patch: { customCode: '(x,y) => Infinity' } }],
      true,
    ),
  ).rejects.toThrow(/finite/);
  expect((await session.gather(output.ref, output.lattice.id, [[0.5, 0.5]])).samples).toEqual(center.samples);
  expect((await session.advance()).generation).toEqual({ ...activated.generation, tick: 1 });
});
test('activating one edited source never activates unreviewed disabled custom code', async () => {
  const session = await setup();
  const source = fixture();
  const hidden = {
    ...source.leaf,
    id: 'unreviewed',
    enabled: false,
    producer: { kind: 'influence' as const, formula: 'custom', code: '() => .75', softness: 0.2 },
  };
  const incoming: FieldDocument = {
    ...source.document,
    root: {
      ...source.document.root,
      children: source.document.root.children.map((node) =>
        node.id === '$living' && node.kind === 'group'
          ? {
              ...node,
              children: node.children.map((child) =>
                child.kind === 'group' ? { ...child, children: [...child.children, hidden] } : child,
              ),
            }
          : node,
      ),
    },
  };
  await session.replace(incoming, source.workspace, false);
  await session.edit([{ kind: 'rename-object', target: hidden.id, name: 'A label edit only' }], true);
  await expect(
    session.edit([{ kind: 'set-enabled', targets: [hidden.id], enabled: true }]),
  ).rejects.toMatchObject({
    code: 'capability',
    message: 'Custom JavaScript requires explicit activation before execution',
  });
  await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [source.leaf.id],
        patch: { formula: 'custom', customCode: '() => .25' },
      },
    ],
    true,
  );
  await expect(
    session.edit([{ kind: 'set-enabled', targets: ['unreviewed'], enabled: true }]),
  ).rejects.toMatchObject({
    code: 'capability',
    message: 'Custom JavaScript requires explicit activation before execution',
  });
  await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: ['unreviewed'],
        patch: { customCode: hidden.producer.code },
      },
    ],
    true,
  );
  await expect(
    session.edit([{ kind: 'set-enabled', targets: ['unreviewed'], enabled: true }]),
  ).resolves.toMatchObject({ kind: 'commit' });
});

test('exact history grants restore an approved source atomically without approving a disabled sibling', async () => {
  const session = await setup(),
    source = fixture(),
    hidden = {
      ...source.leaf,
      id: 'unreviewed',
      enabled: false,
      producer: { kind: 'influence' as const, formula: 'custom', code: '() => .75', softness: 0.2 },
    },
    incoming: FieldDocument = {
      ...source.document,
      root: {
        ...source.document.root,
        children: source.document.root.children.map((node) =>
          node.id === '$living' && node.kind === 'group'
            ? {
                ...node,
                children: node.children.map((child) =>
                  child.kind === 'group' ? { ...child, children: [...child.children, hidden] } : child,
                ),
              }
            : node,
        ),
      },
    };
  await session.replace(incoming, source.workspace, false);
  const approvedCode = '() => .25',
    newerCode = '() => .5';
  const approved = await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [source.leaf.id],
        patch: { formula: 'custom', customCode: approvedCode },
      },
    ],
    true,
  );
  const output = await session.gather(
    approved.outputs[0].descriptor.ref,
    approved.outputs[0].descriptor.lattice.id,
    [[0.5, 0.5]],
  );
  await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [source.leaf.id],
        patch: { customCode: newerCode },
      },
    ],
    true,
  );
  const restored = await session.edit(
    [
      {
        kind: 'patch-scalar-influence',
        targets: [source.leaf.id],
        patch: { customCode: approvedCode },
      },
      {
        kind: 'patch-scalar-influence',
        targets: [hidden.id],
        patch: { customCode: '() => .6' },
      },
    ],
    false,
    undefined,
    [{ id: source.leaf.id, code: approvedCode }],
  );
  const restoredValues = await session.gather(
    restored.outputs[0].descriptor.ref,
    restored.outputs[0].descriptor.lattice.id,
    [[0.5, 0.5]],
  );
  expect(restoredValues.samples).toEqual(output.samples);
  await expect(
    session.edit([{ kind: 'set-enabled', targets: [hidden.id], enabled: true }]),
  ).rejects.toMatchObject({
    code: 'capability',
    message: 'Custom JavaScript requires explicit activation before execution',
  });
});

test('invalid exact history grants reject atomically and do not publish candidate permissions', async () => {
  const session = await setup(),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false),
    outputRef = source.workspace.modes.living.primary.output,
    initial = await session.gather(outputRef, first.outputs[0].descriptor.lattice.id, [[0.5, 0.5]]),
    candidate = [
      {
        kind: 'patch-scalar-influence' as const,
        targets: [source.leaf.id],
        patch: { formula: 'custom', customCode: '() => .35' },
      },
    ];
  await expect(
    session.edit(candidate, false, undefined, [{ id: source.leaf.id, code: '() => .99' }]),
  ).rejects.toMatchObject({ code: 'capability', message: /does not match edited candidate/ });
  const afterMismatch = await session.gather(outputRef, first.outputs[0].descriptor.lattice.id, [[0.5, 0.5]]);
  expect(afterMismatch).toEqual(initial);
  await expect(session.edit(candidate, false)).rejects.toMatchObject({
    code: 'capability',
    message: 'Custom JavaScript requires explicit activation before execution',
  });
  await expect(session.edit(candidate, true)).resolves.toMatchObject({ kind: 'commit' });
});

test('Flow state and complex projections share the worker publication clock', async () => {
  const session = await setup(),
    source = fixture(true);
  const phase = {
    object: 'wave',
    kind: 'scalar',
    output: 'amplitude',
    projection: { kind: 'phase' },
  } as const;
  const workspace: MainWorkspace = {
    ...source.workspace,
    probes: {
      point: {
        output: { object: 'flow', kind: 'vector', output: 'velocity', meaning: 'velocity' },
        position: [0.5, 0.5],
      },
      line: { output: phase, start: [0.2, 0.5], end: [0.8, 0.5] },
      recording: false,
    },
  };
  const first = await session.replace(source.document, workspace, false);
  const firstPhase = first.outputs.find((output) => output.descriptor.ref.object === 'wave')!.descriptor;
  const initial = await session.gather(phase, firstPhase.lattice.id, [[0.5, 0.5]]);
  const next = await session.advance(2);
  expect(next.time).toBe(2 / 60);
  expect(next.drawErrors).toEqual([]);
  const evolved = await session.gather(phase, firstPhase.lattice.id, [[0.5, 0.5]]);
  expect(evolved.samples[0].components[0] - initial.samples[0].components[0]).toBeCloseTo(-2 / 60, 5);
  expect(evolved.generation).toEqual(next.generation);
  expect(next.diagnostics.readbackBytes).toBeGreaterThan(first.diagnostics.readbackBytes);
});

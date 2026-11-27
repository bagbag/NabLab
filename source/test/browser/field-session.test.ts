import { afterEach, expect, test, vi } from 'vite-plus/test';

import { createLook } from '../../looks';
import type { FieldDocument, FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { applyFieldEdits, type FieldEditOperation } from '../../model/field-edits';
import {
  defaultMainWorkspace,
  viewQuantities,
  withViewSamples,
  type MainWorkspace,
} from '../../model/field-workspace';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { convertSceneDefinition } from '../../model/scene-document';
import { CustomInputSupervisor } from '../../runtime/custom-supervisor';
import { FieldSession, type FieldPalettePreview, type FieldSessionEvent } from '../../runtime/field-session';
import { WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { nodeWorld, observeCell, observeSamples, TrackedSession } from '../fixtures/observe';

const sessions: FieldSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  vi.restoreAllMocks();
});
function fixture() {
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
    format: 'nablab',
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
  const base = defaultMainWorkspace(
      { painted: '$painted', living: '$living', scalarAggregate: scalar.id },
      { painted: look, living: look },
    ),
    at17 = <M extends MainWorkspace['modes']['living']>(mode: M): M => ({
      ...mode,
      views: mode.views.map((view) => ({ ...view, samples: 17 })),
    });
  const workspace: MainWorkspace = {
    ...base,
    modes: { painted: at17(base.modes.painted), living: at17(base.modes.living) },
  };
  return { document, workspace, leaf };
}
async function setup(options: ConstructorParameters<typeof FieldSession>[1] = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const session = new TrackedSession(canvas, options);
  sessions.push(session);
  await session.ready;
  return session;
}
test('a cancelled palette preview cannot submit after render preparation has started', async () => {
  let preview: FieldPalettePreview | undefined;
  const session = await setup({ readPalettePreview: () => preview });
  const { document, workspace } = fixture();
  await session.replace(document, workspace, false);
  expect((await session.draw())?.views).toHaveLength(1);

  let entered!: () => void;
  let resume!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  const unblocked = new Promise<void>((resolve) => (resume = resolve));
  const run = WebGpuContext.prototype.run;
  vi.spyOn(WebGpuContext.prototype, 'run').mockImplementationOnce(async function <T>(
    this: WebGpuContext,
    body: () => Promise<T>,
  ) {
    entered();
    await unblocked;
    return run.call(this, body) as Promise<T>;
  });

  preview = { views: [0], quantity: { from: 'view' }, palette: 'magma' };
  const pending = session.draw();
  await started;
  preview = undefined;
  resume();
  expect(await pending).toMatchObject({ views: [], drawErrors: [] });
  expect((await session.draw())?.views).toHaveLength(1);
});
test('experiment activation and its first edit publish together without losing the clock or bypassing ownership', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const stepped = await session.advance(2 / 60);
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
  const accepted = await session.edit(stroke, false, painted);
  expect(accepted.time).toBe(stepped.time);
  expect(accepted.generation.update).toBe(stepped.generation.update);
  const output = accepted.outputs.find((entry) => entry.descriptor.ref.object === '$painted')!.descriptor;
  const values = await observeSamples(session, output.ref, output.lattice.id, [
    [0, 0],
    [1, 0],
  ]);
  expect(values.samples.map((sample) => sample.components[0])).toEqual([
    expect.closeTo(0.731, 6),
    expect.closeTo(0.731, 6),
  ]);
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
test('real mixed session loads, draws, steps, edits and observes without native CPU inputs', async () => {
  const connects = vi.spyOn(CustomInputSupervisor.prototype, 'connect'),
    events: FieldSessionEvent[] = [];
  const session = await setup({ onEvent: (event) => events.push(event) }),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false);
  expect(first.kind).toBe('commit');
  expect((await session.draw())?.drawErrors).toEqual([]);
  // Auto measures the fixed 64 by 64 statistics grid, whatever the density.
  await vi.waitFor(() => {
    const controls = events.find((event) => event.kind === 'scalar-controls');
    expect(controls?.kind === 'scalar-controls' && controls.observation.statistics.validCount).toBe(64 ** 2);
  });
  expect(first.diagnostics.inputUploadBytes).toBe(0);
  expect(connects).not.toHaveBeenCalled();
  const moved = await session.advance(2 / 60);
  expect(moved.time).toBe(2 / 60);
  expect(moved.poses.moving.frame.x).toBeGreaterThan(first.poses.moving.frame.x);
  const movedDescriptor = moved.outputs[0].descriptor;
  const movedCapture = await session.observe(
    {
      view: 0,
      kind: 'samples',
      output: movedDescriptor.ref,
      latticeId: movedDescriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 1,
      points: Array.from({ length: 17 ** 2 }, (_, index) =>
        nodeWorld({ i0: 0, j0: 0, h: movedDescriptor.lattice.h }, [index % 17, Math.floor(index / 17)]),
      ),
    },
    session.document,
  );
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
  const editedCapture = await session.observe(
    {
      view: 0,
      kind: 'samples',
      output: descriptor.ref,
      latticeId: descriptor.lattice.id,
      policyRevision: 0,
      geometryRevision: 1,
      points: Array.from({ length: 17 ** 2 }, (_, index) =>
        nodeWorld({ i0: 0, j0: 0, h: descriptor.lattice.h }, [index % 17, Math.floor(index / 17)]),
      ),
    },
    session.document,
  );
  if (editedCapture.kind !== 'samples') {
    throw Error('Expected the explicit edited-field sample capture');
  }
  expect(Math.max(...editedCapture.samples.map((sample) => sample.components[0]))).toBeCloseTo(
    movedMaximum * 0.5,
    6,
  );
  const observed = await observeSamples(session, descriptor.ref, descriptor.lattice.id, [
    [0.5, 0.5],
    [0.5, 0.5],
  ]);
  expect(observed.samples).toHaveLength(2);
  expect(observed.samples[0]).toEqual(observed.samples[1]);
  expect(observed.generation).toEqual(edited.generation);
  const viewOnly = await session.setWorkspace({ ...source.workspace, camera: { x: 0.4, y: 0.5, zoom: 2 } });
  expect(viewOnly.generation).toEqual(edited.generation);
  expect((await session.draw())?.drawErrors).toEqual([]);
});
test('mode switch retains authored paint and actual cell decisions without resetting scene time', async () => {
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const moved = await session.advance(1 / 60);
  // Density 3 has one cell around the checkerboard's center, which keeps both of its saddle segments.
  const painted: MainWorkspace = withViewSamples(
    { ...source.workspace, experiments: { ...source.workspace.experiments, active: 'painted' } },
    [0],
    3,
  );
  const switched = await session.setWorkspace(painted),
    output = switched.outputs[0].descriptor;
  expect(switched.generation).toEqual(moved.generation);
  expect(output.ref.object).toBe('$painted');
  const values = await observeSamples(session, output.ref, output.lattice.id, [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]);
  expect(values.samples.map((sample) => sample.components[0])).toEqual([1, 0, 0, 1]);
  const cell = await observeCell(session, output.ref, output.lattice.id, [1, 1], 0.5, 'center');
  expect(cell.observation.available).toBe(true);
  expect(cell.observation.segmentCount).toBe(2);
  await expect(session.advance(2 / 60)).rejects.toMatchObject({
    code: 'capability',
    message: 'Painted does not advance the simulation clock',
  });
  const living = await session.setWorkspace(source.workspace);
  expect(living.generation).toEqual(moved.generation);
  const resumed = await session.advance(1 / 60);
  expect(resumed.time).toBe(2 / 60);
  await expect(observeSamples(session, output.ref, output.lattice.id, [[0.5, 0.5]])).rejects.toMatchObject({
    code: 'stale-basis',
  });
});
test('a gain far past the old value limit is accepted and probed like any other value', async () => {
  const session = await setup(),
    source = fixture();
  const first = await session.replace(source.document, source.workspace, false),
    output = first.outputs[0].descriptor;
  const edited = await session.edit([
    { kind: 'patch-scalar-values', targets: ['moving'], patch: { gain: 2e6 } },
  ]);
  expect(edited.generation.document).toBe(first.generation.document + 1);
  const { samples } = await observeSamples(session, output.ref, output.lattice.id, [[0.5, 0.5]]);
  const sample = samples[0];
  expect(sample.nativeValid).toBe(true);
  expect(Math.abs(sample.components[0])).toBeGreaterThan(1e6);
  const step = await session.advance(1 / 60);
  expect(step.generation).toEqual({ ...edited.generation, update: 1 });
});
test('custom evaluation is isolated, explicitly activated, transformed and recoverable after invalid code', async () => {
  const session = await setup(),
    source = fixture();
  // Density 16 puts a node at the center; 17 puts a cell there (fx-5zkl).
  await session.replace(source.document, withViewSamples(source.workspace, [0], 16), false);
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
  const center = await observeSamples(session, output.ref, output.lattice.id, [[0.5, 0.5]]);
  expect(center.samples[0].components[0]).toBeCloseTo(1.2, 6);
  await expect(
    session.edit(
      [{ kind: 'patch-scalar-influence', targets: ['moving'], patch: { customCode: '(x,y) => Infinity' } }],
      true,
    ),
  ).rejects.toThrow(/finite/);
  expect((await observeSamples(session, output.ref, output.lattice.id, [[0.5, 0.5]])).samples).toEqual(
    center.samples,
  );
  expect((await session.advance(1 / 60)).generation).toEqual({ ...activated.generation, update: 1 });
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
  const output = await observeSamples(
    session,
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
  const restoredValues = await observeSamples(
    session,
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
    outputRef = source.workspace.modes.living.views[0].subject,
    initial = await observeSamples(session, outputRef, first.outputs[0].descriptor.lattice.id, [[0.5, 0.5]]),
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
  const afterMismatch = await observeSamples(session, outputRef, first.outputs[0].descriptor.lattice.id, [
    [0.5, 0.5],
  ]);
  expect(afterMismatch.samples).toEqual(initial.samples);
  await expect(session.edit(candidate, false)).rejects.toMatchObject({
    code: 'capability',
    message: 'Custom JavaScript requires explicit activation before execution',
  });
  await expect(session.edit(candidate, true)).resolves.toMatchObject({ kind: 'commit' });
});

test('a probe read between nodes and far outside the unit square is the true field value', async () => {
  const session = await setup(),
    source = fixture();
  const phase = {
    object: 'wave',
    output: 'amplitude',
    derive: [{ op: 'phase' }],
  } as const;
  const living = source.workspace.modes.living,
    workspace: MainWorkspace = {
      ...source.workspace,
      modes: {
        ...source.workspace.modes,
        living: { ...living, views: [{ ...living.views[0], ...viewQuantities(phase) }] },
      },
      probes: { point: { view: 0, position: [0.5, 0.5] }, line: null, recording: false },
    };
  const first = await session.replace(source.document, workspace, false);
  const lattice = first.outputs.find((output) => output.descriptor.ref.object === 'wave')!.descriptor.lattice;
  // The plane wave has wavenumber 2 along x and no dependence on y, so phase is 2 * (x - 0.5) at time 0.
  const points = [
    [0.5 + 0.0131, 0.5],
    [1.7, -2.3],
    [-0.9, 4.1],
  ] as const;
  const { samples } = await observeSamples(session, phase, lattice.id, points);
  samples.forEach((sample, index) => {
    expect(sample.nativeValid).toBe(true);
    expect(sample.components[0]).toBeCloseTo(2 * (points[index][0] - 0.5), 4);
  });
});
test('Flow and complex projections share the session publication clock', async () => {
  const session = await setup(),
    source = fixture();
  const phase = {
    object: 'wave',
    output: 'amplitude',
    derive: [{ op: 'phase' }],
  } as const;
  const living = source.workspace.modes.living,
    flow = { object: 'flow', output: 'velocity', meaning: 'velocity' } as const,
    workspace: MainWorkspace = {
      ...source.workspace,
      modes: {
        ...source.workspace.modes,
        living: {
          ...living,
          views: [
            { ...living.views[0], ...viewQuantities(flow) },
            { ...living.views[0], id: 1, ...viewQuantities(phase) },
          ],
        },
      },
      probes: {
        point: { view: 0, position: [0.5, 0.5] },
        line: { view: 1, start: [0.2, 0.5], end: [0.8, 0.5] },
        recording: false,
      },
    };
  const first = await session.replace(source.document, workspace, false);
  const firstPhase = first.outputs.find((output) => output.descriptor.ref.object === 'wave')!.descriptor;
  const initial = await observeSamples(session, phase, firstPhase.lattice.id, [[0.5, 0.5]], 1);
  const next = await session.advance(2 / 60);
  expect(next.time).toBe(2 / 60);
  expect((await session.draw())?.drawErrors).toEqual([]);
  const evolved = await observeSamples(session, phase, firstPhase.lattice.id, [[0.5, 0.5]], 1);
  expect(evolved.samples[0].components[0] - initial.samples[0].components[0]).toBeCloseTo(-2 / 60, 5);
  expect(evolved.generation).toEqual(next.generation);
  expect(next.diagnostics.readbackBytes).toBeGreaterThan(first.diagnostics.readbackBytes);
});

/** Counts devices this page holds: one a disposed session leaves behind outlives the test on the shared GPU. */
function trackDevices(onRequest?: () => void) {
  const live = new Set<GPUDevice>();
  let created = 0;
  const request = GPUAdapter.prototype.requestDevice,
    destroy = GPUDevice.prototype.destroy;
  vi.spyOn(GPUAdapter.prototype, 'requestDevice').mockImplementation(async function (
    this: GPUAdapter,
    ...args
  ) {
    const pending = request.apply(this, args);
    onRequest?.();
    const device = await pending;
    created++;
    live.add(device);
    return device;
  });
  vi.spyOn(GPUDevice.prototype, 'destroy').mockImplementation(function (this: GPUDevice) {
    live.delete(this);
    destroy.call(this);
  });
  return { live: () => live.size, created: () => created };
}
test('a session disposed before it is ready destroys the device it was still creating', async () => {
  let session: FieldSession | undefined;
  const devices = trackDevices(() => session!.dispose());
  session = new FieldSession(document.createElement('canvas'));
  await expect(session.ready).rejects.toThrow(/disposed/);
  await expect.poll(() => devices.created()).toBe(1);
  await expect.poll(() => devices.live()).toBe(0);
});
test('a session disposed during an operation destroys its device once the operation ends', async () => {
  const devices = trackDevices();
  const session = await setup(),
    source = fixture();
  await session.replace(source.document, source.workspace, false);
  const advancing = session.advance(4 / 60);
  session.dispose();
  await expect(advancing).rejects.toThrow(/disposed/);
  await expect.poll(() => devices.live()).toBe(0);
});

for (const count of [64, 128]) {
  test(`a scene of ${count} droplets loads, edits and undoes`, async () => {
    const session = await setup(),
      { document, workspace, leaf } = fixture(),
      living = document.root.children[1] as FieldGroupDefinition,
      scalar = living.children[0] as FieldGroupDefinition,
      many: FieldDocument = {
        ...document,
        root: {
          ...document.root,
          children: [
            document.root.children[0],
            {
              ...living,
              children: [
                {
                  ...scalar,
                  children: Array.from({ length: count }, (_, i) => ({
                    ...leaf,
                    id: `drop-${i}`,
                    frame: { ...leaf.frame, x: (i % 16) / 16 + 0.03, y: Math.floor(i / 16) / 16 + 0.03 },
                  })),
                },
                ...living.children.slice(1),
              ],
            },
          ],
        },
      };
    await session.replace(many, workspace, false);
    expect((await session.advance(2 / 60)).outputs.length).toBeGreaterThan(0);
    const operations: FieldEditOperation[] = [
      { kind: 'patch-scalar-values', targets: ['drop-3'], patch: { gain: 0.5 } },
    ];
    await session.edit(operations);
    const { inverse } = applyFieldEdits(many, operations);
    await session.edit(inverse);
    expect((await session.advance(1 / 60)).outputs.length).toBeGreaterThan(0);
  }, 60_000);
}

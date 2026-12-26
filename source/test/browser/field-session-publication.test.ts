import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { createLook } from '../../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import { fieldRefKey } from '../../model/field-output';
import {
  scalarChannelKey,
  subjectPolicy,
  viewQuantities,
  withAddedView,
  withViewLookChanges,
  withViewPolicy,
  withViewSamples,
} from '../../model/field-workspace';
import { kindOf } from '../../model/quantity';
import { FIELD_GPU_SCALAR_FRAME_ABI } from '../../runtime/field-gpu-layout';
import { FieldSession, type FieldSessionEvent, type FieldSessionOutput } from '../../runtime/field-session';
import { instantAutoTimes, stepAuto } from '../fixtures/auto-threshold';

const sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [],
  restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) {
    restore();
  }
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const canvas of canvases.splice(0)) {
    canvas.remove();
  }
});
function canvas() {
  const result = document.createElement('canvas');
  result.width = result.height = 64;
  document.body.append(result);
  canvases.push(result);
  return result;
}

test('a composed capture rejects panes whose visibility or raster changes while queued', async () => {
  const session = new FieldSession(canvas());
  sessions.push(session);
  await session.ready;
  const initial = recipe();
  const added = withAddedView(initial.workspace, 0)!;
  await session.attachView(added.id, canvas());
  await session.replace(initial.document, added.workspace);
  const destination = canvas();
  const capture = () => session.captureNextDraw(destination, { accept: () => true });
  session.setViewVisible(added.id, false);
  const staleLayout = capture();
  session.setViewVisible(added.id, true);
  expect(await staleLayout).toBe(false);
  session.setViewCoverage(added.id, true, true);
  expect(await session.captureNextDraw(destination, { surface: added.id, accept: () => true })).toBe(true);
  const staleRaster = capture();
  session.resizeView(0, { cssWidth: 72, cssHeight: 64, width: 72, height: 64 });
  expect(await staleRaster).toBe(false);
  expect(await capture()).toBe(true);
});

/**
 * Holds real staging maps on the actual GPU: the one-word controls read of a scalar frame (44 bytes) from the
 * start, and the whole 289-sample plan (4624 bytes) once asked. Everything else maps as usual.
 */
function holdMaps() {
  const prototype = GPUBuffer.prototype,
    original = prototype.mapAsync;
  let controlsGate: Promise<void> | undefined,
    releaseControls!: () => void,
    samplesGate: Promise<void> | undefined,
    releaseSamples!: () => void;
  const hooks = {
    maps: 0,
    controlsHeld: false,
    samplesHeld: false,
    holdControls() {
      controlsGate = new Promise<void>((resolve) => (releaseControls = resolve));
    },
    holdSamples() {
      samplesGate = new Promise<void>((resolve) => (releaseSamples = resolve));
    },
    releaseControls() {
      releaseControls();
    },
    releaseSamples() {
      samplesGate = undefined;
      releaseSamples();
    },
  };
  prototype.mapAsync = function (mode, offset, size) {
    hooks.maps++;
    const result = original.call(this, mode, offset, size);
    if (samplesGate && this.size === 289 * 16) {
      const gate = samplesGate;
      return result.then(() => {
        hooks.samplesHeld = true;
        return gate;
      });
    }
    if (controlsGate && this.size === FIELD_GPU_SCALAR_FRAME_ABI.controlsWithHistogramBytes) {
      const gate = controlsGate;
      return result.then(() => {
        hooks.controlsHeld = true;
        return gate;
      });
    }
    return result;
  };
  restores.push(() => {
    prototype.mapAsync = original;
    releaseControls?.();
    releaseSamples?.();
  });
  return hooks;
}
function recipe() {
  const initial = initialMainRecipe(),
    living = initial.workspace.viewState,
    view = living.views[0];
  const policy = subjectPolicy(view);
  if (!policy) {
    throw Error('Scalar fixture required');
  }
  initial.workspace = {
    ...initial.workspace,
    viewState: {
      ...living,
      views: [
        {
          ...view,
          samples: 17,
          look: createLook('source-colors'),
          ...viewQuantities(view.subject, {
            ...policy,
            // The Droplets opening policy is manual; this test reads Auto's own result.
            autoThreshold: true,
            rangeMode: 'auto',
            autoRule: 'relative',
            autoFraction: 0.5,
            attackSeconds: 0,
            memorySeconds: 0,
          }),
        },
      ],
    },
  };
  return initial;
}

test('the actual native session advances and renders two GPU views while a real controls map remains unresolved', async () => {
  const hooks = holdMaps();
  hooks.holdControls();
  const events: FieldSessionEvent[] = [];
  const session = new FieldSession(canvas(), { onEvent: (event) => events.push(event) });
  sessions.push(session);
  await session.ready;
  const controls = () =>
    events.flatMap((event) => (event.kind === 'scalar-controls' ? [event.observation] : []));
  const initial = recipe();
  const loaded = await session.replace(initial.document, initial.workspace);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await vi.waitFor(() => expect(hooks.controlsHeld).toBe(true));
  const added = withAddedView(initial.workspace, 0)!,
    workspace = added.workspace;
  await session.attachView(added.id, canvas());
  await session.setWorkspace(workspace);
  expect((await session.draw())?.drawErrors).toEqual([]);
  const mapsBefore = hooks.maps;
  let frame = loaded;
  for (let step = 0; step < 3; step++) {
    frame = await session.advance(1 / 60);
    expect((await session.draw())?.drawErrors).toEqual([]);
    expect(frame.outputs.every((output) => !('summary' in output))).toBe(true);
    expect(frame.diagnostics.readbackBytes).toBe(loaded.diagnostics.readbackBytes);
  }
  expect(frame.generation.update).toBe(3);
  expect(hooks.maps).toBe(mapsBefore);
  expect(controls()).toEqual([]);
  hooks.releaseControls();
  await vi.waitFor(() => expect(controls().length).toBeGreaterThan(0));
  expect(controls()[0].identity.generation.update).toBe(0);
  const next = await session.advance(1 / 60);
  expect(next.generation.update).toBe(4);
  await vi.waitFor(() =>
    expect(controls().some((value) => value.identity.generation.update === 4)).toBe(true),
  );
  const observation = controls().find((value) => value.identity.generation.update === 4)!,
    stats = observation.statistics;
  expect(stats.available).toBe(true);
  // The relative rule reads the range alone, so any one-bin histogram stands for the frame.
  const reference = stepAuto(
    null,
    { min: stats.min!, max: stats.max!, bins: [1, ...Array.from({ length: 63 }, () => 0)] },
    0,
    'relative',
    0.5,
    instantAutoTimes,
  );
  for (const [actual, expected] of [
    [observation.effective.threshold, reference.level],
    [observation.effective.bounds.min, reference.bounds.min],
    [observation.effective.bounds.max, reference.bounds.max],
  ]) {
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(3e-6 * Math.max(1, Math.abs(expected)));
  }
  const output = workspace.viewState.views[0].subject,
    channel = scalarChannelKey(0, output),
    descriptor = loaded.outputs.find((entry) => entry.descriptor.ref.object === output.object)!.descriptor,
    points = Array.from({ length: 289 }, (_, i) => [i % 17, Math.floor(i / 17)] as const);
  const spec = {
    view: 0,
    kind: 'samples' as const,
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: 0,
    geometryRevision: 4,
    coordinates: 'lattice' as const,
    points,
  };
  const pausedSamples = await session.observe(spec, next.generation.document);
  if (pausedSamples.kind !== 'samples') {
    throw Error('Missing paused samples');
  }
  hooks.holdSamples();
  const holding = session.observe(spec, next.generation.document);
  await vi.waitFor(() => expect(hooks.samplesHeld).toBe(true));
  const advanced = await session.advance(1 / 60);
  const advancedAgain = await session.advance(1 / 60);
  expect(advancedAgain.generation.update).toBe(6);
  await expect(session.observe(spec, next.generation.document)).rejects.toMatchObject({ code: 'busy' });
  hooks.releaseSamples();
  const captured = await holding;
  if (captured.kind !== 'samples') {
    throw Error('Missing captured samples');
  }
  expect(advanced.generation.update).toBe(5);
  expect(captured.generation).toEqual(next.generation);
  expect(captured.time).toBe(next.time);
  expect(captured.geometryRevision).toBe(4);
  expect(captured.samples).toEqual(pausedSamples.samples);
  if (kindOf(output) !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const manual = withViewPolicy(workspace, [0, added.id], (policy) => ({
    ...policy,
    autoThreshold: false,
  }));
  await session.setWorkspace(manual, [{ channel, revision: 1, threshold: 0.42 }]);
  const cell = {
    view: 0,
    kind: 'cell' as const,
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: 1,
    geometryRevision: 5,
    cell: [7, 7] as const,
    ambiguity: 'center' as const,
    thresholdPolicy: { kind: 'effective' as const },
  };
  expect(await session.observe(cell, next.generation.document)).toMatchObject({
    kind: 'cell',
    generation: advancedAgain.generation,
    threshold: Math.fround(0.42),
    policyRevision: 1,
    geometryRevision: 5,
  });
  expect(
    await session.observe(
      { ...cell, thresholdPolicy: { kind: 'explicit', threshold: 0.31 } },
      next.generation.document,
    ),
  ).toMatchObject({ threshold: Math.fround(0.31) });
  expect(events.some((event) => event.kind === 'error' || event.kind === 'context-lost')).toBe(false);
});

test('views on one density share a published output and a second density publishes its own grid', async () => {
  const session = new FieldSession(canvas());
  sessions.push(session);
  await session.ready;
  const initial = recipe(),
    shown = initial.workspace.viewState.views[0].subject,
    added = withAddedView(initial.workspace, 0)!;
  const ofView = (outputs: readonly FieldSessionOutput[]) =>
    outputs.filter((entry) => fieldRefKey(entry.descriptor.ref) === fieldRefKey(shown));
  const shared = await session.replace(initial.document, added.workspace);
  expect(ofView(shared.outputs).map((entry) => entry.grid)).toEqual(['17']);
  const split = await session.setWorkspace(withViewSamples(added.workspace, [added.id], 33));
  const published = ofView(split.outputs);
  expect(published.map((entry) => entry.grid).sort()).toEqual(['17', '33']);
  expect(new Set(published.map((entry) => entry.descriptor.lattice.id)).size).toBe(2);
});

test('actual GPU policy controls threshold pixels, camera reuse and explicit unchanged-number updates', async () => {
  const initial = recipe(),
    aggregateId = initial.workspace.scalarAggregate!;
  let sourceFound = false;
  const visit = (node: FieldObjectDefinition): FieldObjectDefinition => {
    if (node.id === aggregateId && node.kind === 'group') {
      const source = node.children.find((child) => child.kind === 'field');
      if (!source || source.kind !== 'field') {
        throw Error('Missing scalar source fixture');
      }
      sourceFound = true;
      return {
        ...node,
        memberMotion: { mode: 'still' },
        motion: { mode: 'still' },
        children: [
          {
            ...source,
            frame: { x: 0.5, y: 0.5, size: 0.2, rotation: 0 },
            gain: 1,
            offset: 0,
            motion: { mode: 'still' },
            initialVelocity: { x: 0, y: 0 },
          },
        ],
      };
    }
    return node.kind === 'group' ? { ...node, children: node.children.map(visit) } : node;
  };
  initial.document = { ...initial.document, root: visit(initial.document.root) as FieldGroupDefinition };
  expect(sourceFound).toBe(true);
  initial.workspace = withViewLookChanges(initial.workspace, [0], {
    layers: { field: { draw: 'threshold-fill' }, contours: null, analysis: null },
  });
  const target = canvas(),
    events: FieldSessionEvent[] = [];
  const session = new FieldSession(target, {
    onEvent: (event) => {
      events.push(event);
    },
  });
  sessions.push(session);
  await session.ready;
  await session.replace(initial.document, initial.workspace);
  const frame = await session.advance(1 / 60);
  expect(frame.kind).toBe('commit');
  expect((await session.draw())?.drawErrors).toEqual([]);
  const scratch = document.createElement('canvas');
  scratch.width = scratch.height = 64;
  const context = scratch.getContext('2d')!;
  const pixel = () => {
    context.drawImage(target, 0, 0);
    return Array.from(context.getImageData(32, 32, 1, 1).data);
  };
  const background = [16, 23, 37, 255];
  await expect.poll(pixel).not.toEqual(background);
  const channel = scalarChannelKey(0, initial.workspace.viewState.views[0].subject);
  const manual = withViewPolicy(initial.workspace, [0], (policy) => ({
    ...policy,
    autoThreshold: false,
    rangeMode: 'manual',
  }));
  await session.setWorkspace(manual, [{ channel, revision: 1, threshold: 1.1, bounds: { min: 0, max: 2 } }]);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await expect.poll(pixel).toEqual(background);
  const staleNumbers = {
    ...withViewPolicy(manual, [0], (policy) => ({ ...policy, threshold: 0.1 })),
    camera: { ...manual.camera, x: 0.49 },
  };
  await session.setWorkspace(staleNumbers);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await expect.poll(pixel).toEqual(background);
  await session.setWorkspace(staleNumbers, [{ channel, revision: 2, threshold: 0.1 }]);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await expect.poll(pixel).not.toEqual(background);
  expect(events.some((event) => event.kind === 'scalar-controls-error')).toBe(false);
});

// Firefox's GPU process crashed (fx-8w45, fx-3rzt) when a configured canvas left the document before unconfigure.
async function disposeDuringAttach(surface: number) {
  const primary = canvas(),
    comparison = canvas(),
    session = new FieldSession(primary, { onEvent: () => undefined });
  sessions.push(session);
  const target = surface === 0 ? primary : comparison;
  if (surface !== 0) {
    await session.ready;
  }
  const connected: boolean[] = [],
    configure = GPUCanvasContext.prototype.configure,
    unconfigure = GPUCanvasContext.prototype.unconfigure;
  restores.push(() => {
    GPUCanvasContext.prototype.configure = configure;
    GPUCanvasContext.prototype.unconfigure = unconfigure;
  });
  GPUCanvasContext.prototype.configure = function (this: GPUCanvasContext, configuration) {
    configure.call(this, configuration);
    if (this.canvas === target) {
      // The attach is now awaiting its view: dispose, then remove the canvas as unmounting does.
      queueMicrotask(() => {
        session.dispose();
        target.remove();
      });
    }
  };
  GPUCanvasContext.prototype.unconfigure = function (this: GPUCanvasContext) {
    if (this.canvas === target) {
      connected.push((this.canvas as HTMLCanvasElement).isConnected);
    }
    unconfigure.call(this);
  };
  if (surface !== 0) {
    await expect(session.attachView(surface, comparison)).rejects.toThrow();
  } else {
    await expect(session.ready).rejects.toThrow();
  }
  return connected;
}

test.each([0, 1])(
  'dispose during the view %i attach unconfigures its canvas while it is still in the document',
  async (surface) => {
    expect(await disposeDuringAttach(surface)).toEqual([true]);
  },
);

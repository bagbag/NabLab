import { afterEach, expect, test } from 'vite-plus/test';

import { initialMainRecipe } from '../../app/main-controller';
import { updateAutoThresholdObservation } from '../../auto-threshold';
import { createLook } from '../../looks';
import type { FieldGroupDefinition, FieldObjectDefinition } from '../../model/field-document';
import type { FieldGeneration } from '../../model/field-generation';
import { FieldSession, type FieldSessionEvent } from '../../runtime/field-session';
import type {
  FieldSessionCommand,
  FieldSessionReply,
  FieldSessionRequest,
} from '../../runtime/field-session-protocol';
import NativeWorkerHost from '../fixtures/field-native-worker-host.ts?worker';

const workers: Worker[] = [],
  sessions: FieldSession[] = [],
  canvases: HTMLCanvasElement[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  for (const worker of workers.splice(0)) {
    worker.postMessage({ kind: 'dispose', session: 1 });
    worker.terminate();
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
function recipe() {
  const initial = initialMainRecipe();
  initial.workspace = {
    ...initial.workspace,
    preferredAnalysisSamples: 17,
    scalarPolicies: initial.workspace.scalarPolicies.map((policy) => ({
      ...policy,
      autoRule: 'relative',
      autoFraction: 0.5,
      averagingSeconds: 0,
    })),
    modes: {
      ...initial.workspace.modes,
      living: { ...initial.workspace.modes.living, look: createLook('source-colors') },
    },
  };
  return initial;
}

test('actual native worker advances and renders two GPU views while a real controls map remains unresolved', async () => {
  const worker = new NativeWorkerHost();
  workers.push(worker);
  const messages: (
    | FieldSessionReply
    | { kind: 'test-host-ready' | 'test-controls-held' | 'test-samples-held' }
    | { kind: 'test-map'; bytes: number }
  )[] = [];
  const errors: string[] = [];
  const waiting = new Set<() => void>();
  worker.onmessage = (event) => {
    messages.push(event.data);
    for (const check of waiting) {
      check();
    }
  };
  worker.onerror = (event) => {
    errors.push(event.message);
    for (const check of waiting) {
      check();
    }
  };
  function waitReply(
    predicate: (message: (typeof messages)[number]) => boolean,
    label: string,
  ): Promise<(typeof messages)[number]> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, message?: (typeof messages)[number]) => {
        clearTimeout(timer);
        waiting.delete(check);
        if (error) {
          reject(error);
        } else {
          resolve(message!);
        }
      };
      const check = () => {
        const fatal = messages.find(
          (message) => message.kind === 'init-error' || message.kind === 'context-lost',
        );
        if (errors.length || fatal) {
          finish(Error(`${label}: ${JSON.stringify({ errors, fatal })}`));
          return;
        }
        const found = messages.find(predicate);
        if (found) {
          finish(undefined, found);
        }
      };
      // Existing FieldSession lifecycle watchdog, not a cold-compilation latency claim.
      const timer = setTimeout(
        () => finish(Error(`${label}: command watchdog; ${JSON.stringify({ errors, messages })}`)),
        15000,
      );
      waiting.add(check);
      check();
    });
  }
  await waitReply((value) => value.kind === 'test-host-ready', 'host startup');
  function post(message: FieldSessionRequest, transfer: Transferable[] = []) {
    worker.postMessage(message, transfer);
  }
  async function command(id: number, basis: FieldGeneration, value: FieldSessionCommand) {
    post({ kind: 'command', session: 1, id, basis, command: value });
    const result = await waitReply((message) => 'id' in message && message.id === id, `command ${id}`);
    if (result?.kind !== 'result') {
      throw Error(`Worker command failed: ${JSON.stringify(result)}`);
    }
    return result.result;
  }
  const primary = canvas().transferControlToOffscreen();
  post({ kind: 'init', session: 1, canvas: primary }, [primary]);
  await waitReply((value) => value.kind === 'ready', 'GPU startup');
  const initial = recipe();
  const loaded = await command(
    1,
    { session: 1, document: 0, tick: 0 },
    { kind: 'replace', ...initial, activateCustomCode: false },
  );
  if (loaded.kind !== 'commit') {
    throw Error('Replacement must remain strict');
  }
  expect(loaded.drawErrors).toEqual([]);
  await waitReply((value) => value.kind === 'test-controls-held', 'actual controls map');
  const initialAck = messages.findIndex((value) => value.kind === 'result' && value.id === 1);
  const held = messages.findIndex((value) => value.kind === 'test-controls-held');
  expect(held).toBeGreaterThan(initialAck);
  const comparison = canvas().transferControlToOffscreen();
  post({ kind: 'attach-view', session: 1, id: 2, surface: 'comparison', canvas: comparison }, [comparison]);
  await waitReply((value) => value.kind === 'view-ready' && value.id === 2, 'comparison attachment');
  const workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: { ...initial.workspace.modes.living, comparison: initial.workspace.modes.living.primary },
    },
  };
  const compared = await command(3, loaded.generation, { kind: 'workspace', workspace });
  if (compared.kind !== 'workspace') {
    throw Error('Missing comparison workspace');
  }
  expect(compared.drawErrors).toEqual([]);
  const mapsBefore = messages.filter((value) => value.kind === 'test-map').length;
  let basis = loaded.generation;
  for (const id of [4, 5, 6]) {
    const frame = await command(id, basis, { kind: 'advance', ticks: 1 });
    if (frame.kind !== 'frame-submitted') {
      throw Error('Admitted stateless advance must use native submission');
    }
    expect(frame.drawErrors).toEqual([]);
    expect(frame.outputs.every((output) => !('summary' in output))).toBe(true);
    expect(frame.diagnostics.readbackBytes).toBe(loaded.diagnostics.readbackBytes);
    basis = frame.generation;
  }
  expect(basis.tick).toBe(3);
  expect(messages.filter((value) => value.kind === 'test-map')).toHaveLength(mapsBefore);
  expect(messages.some((value) => value.kind === 'scalar-controls')).toBe(false);
  worker.postMessage({ kind: 'test-release-controls' });
  await waitReply((value) => value.kind === 'scalar-controls', 'held controls delivery');
  const old = messages.find((value) => value.kind === 'scalar-controls');
  if (old?.kind !== 'scalar-controls') {
    throw Error('Missing captured controls');
  }
  expect(old.observation.identity.generation.tick).toBe(0);
  const next = await command(7, basis, { kind: 'advance', ticks: 1 });
  if (next.kind !== 'frame-submitted') {
    throw Error('Stateless advance must publish a native frame');
  }
  expect(next.generation.tick).toBe(4);
  await waitReply(
    (value) => value.kind === 'scalar-controls' && value.observation.identity.generation.tick === 4,
    'current controls delivery',
  );
  const current = messages.find(
    (value) => value.kind === 'scalar-controls' && value.observation.identity.generation.tick === 4,
  );
  if (current?.kind !== 'scalar-controls') {
    throw Error('Missing current controls');
  }
  const observation = current.observation,
    stats = observation.statistics;
  expect(stats.available).toBe(true);
  const reference = updateAutoThresholdObservation(
    null,
    { min: stats.min!, max: stats.max!, level: (stats.min! + stats.max!) / 2 },
    0,
    'relative',
    0.5,
    { averagingSeconds: 0 },
  );
  for (const [actual, expected] of [
    [observation.effective.threshold, reference.level],
    [observation.effective.bounds.min, reference.bounds.min],
    [observation.effective.bounds.max, reference.bounds.max],
  ]) {
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(3e-6 * Math.max(1, Math.abs(expected)));
  }
  const output = workspace.modes.living.primary.output,
    descriptor = loaded.outputs.find((entry) => entry.descriptor.ref.object === output.object)!.descriptor,
    points = Array.from({ length: 289 }, (_, i) => [i % 17, Math.floor(i / 17)] as const);
  const first = await command(8, next.generation, {
    kind: 'gather',
    output,
    latticeId: descriptor.lattice.id,
    coordinates: 'lattice',
    points: points.slice(0, 256),
  });
  const last = await command(9, next.generation, {
    kind: 'gather',
    output,
    latticeId: descriptor.lattice.id,
    coordinates: 'lattice',
    points: points.slice(256),
  });
  if (first.kind !== 'gather' || last.kind !== 'gather') {
    throw Error('Missing paused reference samples');
  }
  worker.postMessage({ kind: 'test-hold-samples' });
  const spec = {
    kind: 'samples' as const,
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: 0,
    geometryRevision: 4,
    coordinates: 'lattice' as const,
    points,
  };
  post({ kind: 'observe', session: 1, id: 10, basisDocument: next.generation.document, spec });
  await waitReply((value) => value.kind === 'test-samples-held', 'whole-plan staging map');
  const advanced = await command(11, next.generation, { kind: 'advance', ticks: 1 });
  const advancedAgain = await command(12, advanced.generation, { kind: 'advance', ticks: 1 });
  expect(advancedAgain.generation.tick).toBe(6);
  expect(messages.some((value) => value.kind === 'observation-result' && value.id === 10)).toBe(false);
  post({ kind: 'observe', session: 1, id: 13, basisDocument: next.generation.document, spec });
  const overflow = await waitReply(
    (value) => value.kind === 'observation-error' && value.id === 13,
    'bounded observation capacity',
  );
  expect(overflow).toMatchObject({ kind: 'observation-error', failure: { code: 'busy' } });
  worker.postMessage({ kind: 'test-release-samples' });
  const captured = await waitReply(
    (value) => value.kind === 'observation-result' && value.id === 10,
    'whole-plan observation',
  );
  if (captured.kind !== 'observation-result' || captured.observation.kind !== 'samples') {
    throw Error('Missing captured samples');
  }
  expect(captured.observation.generation).toEqual(next.generation);
  expect(captured.observation.time).toBe(next.time);
  expect(captured.observation.geometryRevision).toBe(4);
  expect(captured.observation.samples).toEqual([...first.samples, ...last.samples]);
  if (output.kind !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const manual = {
    ...workspace,
    scalarPolicies: workspace.scalarPolicies.map((policy) => ({ ...policy, autoThreshold: false })),
  };
  await command(14, advancedAgain.generation, {
    kind: 'workspace',
    workspace: manual,
    policyUpdates: [{ output, revision: 1, threshold: 0.42 }],
  });
  const cell = {
    kind: 'cell' as const,
    output,
    latticeId: descriptor.lattice.id,
    policyRevision: 1,
    geometryRevision: 5,
    cell: [7, 7] as const,
    ambiguity: 'center' as const,
    thresholdPolicy: { kind: 'effective' as const },
  };
  post({ kind: 'observe', session: 1, id: 15, basisDocument: next.generation.document, spec: cell });
  const effective = await waitReply(
    (value) => value.kind === 'observation-result' && value.id === 15,
    'effective cell threshold',
  );
  expect(effective).toMatchObject({
    observation: {
      kind: 'cell',
      generation: advancedAgain.generation,
      threshold: Math.fround(0.42),
      policyRevision: 1,
      geometryRevision: 5,
    },
  });
  post({
    kind: 'observe',
    session: 1,
    id: 16,
    basisDocument: next.generation.document,
    spec: { ...cell, thresholdPolicy: { kind: 'explicit', threshold: 0.31 } },
  });
  const explicit = await waitReply(
    (value) => value.kind === 'observation-result' && value.id === 16,
    'explicit cell threshold',
  );
  expect(explicit).toMatchObject({ observation: { threshold: Math.fround(0.31) } });
  expect(errors).toEqual([]);
});

test('actual GPU policy controls threshold pixels, camera reuse and explicit unchanged-number updates', async () => {
  const initial = recipe(),
    aggregateId = initial.workspace.experiments.scalarAggregate!;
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
  const mode = initial.workspace.modes.living;
  initial.workspace = {
    ...initial.workspace,
    modes: {
      ...initial.workspace.modes,
      living: {
        ...mode,
        look: {
          ...mode.look,
          shading: 'solid',
          levels: false,
          overlays: { ...mode.look.overlays, contour: false, grid: false, points: false },
        },
      },
    },
  };
  const target = canvas(),
    events: FieldSessionEvent[] = [];
  const session = new FieldSession(target, {
    onEvent: (event) => {
      events.push(event);
    },
  });
  sessions.push(session);
  await session.ready;
  await session.replace(initial.document, initial.workspace, false);
  const frame = await session.advance(1);
  expect(frame.kind).toBe('frame-submitted');
  expect(frame.drawErrors).toEqual([]);
  const scratch = document.createElement('canvas');
  scratch.width = scratch.height = 64;
  const context = scratch.getContext('2d')!;
  const pixel = () => {
    context.drawImage(target, 0, 0);
    return Array.from(context.getImageData(32, 32, 1, 1).data);
  };
  const background = [16, 23, 37, 255];
  await expect.poll(pixel).not.toEqual(background);
  const output = initial.workspace.modes.living.primary.output;
  if (output.kind !== 'scalar') {
    throw Error('Scalar fixture required');
  }
  const manual = {
    ...initial.workspace,
    scalarPolicies: initial.workspace.scalarPolicies.map((policy) => ({
      ...policy,
      autoThreshold: false,
      rangeMode: 'manual' as const,
    })),
  };
  const changed = await session.setWorkspace(manual, [
    { output, revision: 1, threshold: 1.1, bounds: { min: 0, max: 2 } },
  ]);
  expect(changed.drawErrors).toEqual([]);
  await expect.poll(pixel).toEqual(background);
  const staleNumbers = {
    ...manual,
    camera: { ...manual.camera, x: 0.49 },
    scalarPolicies: manual.scalarPolicies.map((policy) => ({ ...policy, threshold: 0.1 })),
  };
  const moved = await session.setWorkspace(staleNumbers);
  expect(moved.drawErrors).toEqual([]);
  await expect.poll(pixel).toEqual(background);
  const explicit = await session.setWorkspace(staleNumbers, [{ output, revision: 2, threshold: 0.1 }]);
  expect(explicit.drawErrors).toEqual([]);
  await expect.poll(pixel).not.toEqual(background);
  expect(events.some((event) => event.kind === 'scalar-controls-error')).toBe(false);
});

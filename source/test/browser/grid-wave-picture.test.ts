// What a wave grid shows on the page: its picture by Look, walls and phase, and its panel. The rest is in chip/grid-wave.test.ts.
import { createElement, render } from 'preact';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { GridPanel } from '../../app/grid-panel';
import { createLook, type Look } from '../../looks';
import type { EmitterProducer } from '../../model/complex-field';
import {
  type FieldDocument,
  type FieldGroupDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { fieldRefKey, type FieldRef } from '../../model/field-output';
import {
  defaultMainWorkspace,
  viewQuantities,
  withViewLookChanges,
  type MainWorkspace,
} from '../../model/field-workspace';
import { defaultGridDefinition, waveSpeed } from '../../model/grid-field';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { FIELD_GPU_SAMPLE_ABI } from '../../runtime/field-gpu-layout';
import {
  FieldSession,
  type FieldSessionCommit,
  type FieldSessionEvent,
  type FieldSessionRecordingBatchEvent,
} from '../../runtime/field-session';
import { createGridAdapter } from '../../runtime/grid-webgpu';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { drop, grid, group, openWaveSession, scene } from '../fixtures/wave-session';

const sessions: FieldSession[] = [];
afterEach(() => sessions.splice(0).forEach((session) => session.dispose()));

const openSession = (
  source: FieldDocument,
  workspace: MainWorkspace,
  onEvent?: (event: FieldSessionEvent) => void,
) => openWaveSession(pageCanvas(), sessions, source, workspace, onEvent);
function pageCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  document.body.append(canvas);
  return canvas;
}

async function canvasPixels(source: HTMLCanvasElement): Promise<Uint8ClampedArray> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const image = new Image();
  image.src = source.toDataURL();
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, source.width, source.height).data;
}

test('the Look picks the grid upscale: absent and b-spline draw the same smooth picture, catmull-rom the faceted one', async () => {
  const pond = grid({ size: 64, params: { ...defaultGridDefinition('wave').params, dropWidth: 1.5 / 64 } }),
    { source, pond: showPond } = scene(pond),
    { session, canvas, track } = await openSession(source, showPond);
  await track(session.gridInput('pond', { pokes: drop }));
  const withUpscale = (gridUpscale?: 'b-spline' | 'catmull-rom') =>
    // Zoomed in so a node spans 8 pixels and the two reconstructions part by more than a colour step.
    ({
      ...withViewLookChanges(showPond, [0], { frame: { gridUpscale } }),
      camera: { x: 0.5, y: 0.5, zoom: 8 },
    });
  // The frame reaches the page canvas through the compositor later than the draw resolves: take it once two reads agree.
  const drawn = async (workspace: MainWorkspace) => {
    await session.setWorkspace(workspace);
    expect((await session.draw())?.drawErrors).toEqual([]);
    let latest = await canvasPixels(canvas);
    await expect
      .poll(async () => {
        const before = latest;
        latest = await canvasPixels(canvas);
        return before.every((value, k) => value === latest[k]);
      })
      .toBe(true);
    return latest;
  };
  const smooth = await drawn(withUpscale()),
    explicit = await drawn(withUpscale('b-spline')),
    faceted = await drawn(withUpscale('catmull-rom'));
  const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
    a.reduce((sum, v, k) => sum + Math.abs(v - b[k]), 0);
  expect(new Set(smooth).size).toBeGreaterThan(8);
  expect(apart(smooth, explicit)).toBe(0);
  expect(apart(smooth, faceted)).toBeGreaterThan(0);
});

test('a walls input masks the published value: art draws the wall as a solid and probes read no value there', async () => {
  // A disc wall of radius 0.083 (exp(−r²/0.01) above the level 0.5) in the middle of a half-unit pond.
  const wall: ScalarFieldObject = {
    ...scalarObjectDefaults('wall'),
    frame: { x: 0.5, y: 0.5, size: 0.1, rotation: 0 },
    motion: { mode: 'still' },
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', softness: 0.12 },
  };
  const walled = grid({
      size: 256,
      extent: { width: 0.5, height: 0.5 },
      inputs: { walls: { object: 'wall', mapping: { level: 0.5 } } },
    }),
    { source, pond: showPond } = scene(walled);
  const living = source.root.children[1] as FieldGroupDefinition,
    withWall = {
      ...source,
      root: {
        ...source.root,
        children: [source.root.children[0], { ...living, children: [...living.children, wall] }],
      },
    };
  const { session, canvas, samples, cell, track } = await openSession(withWall, showPond);
  const valid = async () =>
    (
      await samples([
        [0.5, 0.5],
        [0.65, 0.5],
      ])
    ).map((sample) => sample.nativeValid);
  expect(await valid()).toEqual([false, true]);
  // The published lattice, which contours and Auto read, holds no value inside the wall either.
  expect((await cell(0.5, 0.5)).available).toBe(false);
  expect((await cell(0.65, 0.5)).available).toBe(true);
  // Centre (the wall, in the solid's slate), a node of open water and a corner outside the pond.
  const pixel = (pixels: Uint8ClampedArray, x: number, y: number) =>
    pixels.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 3);
  const near = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
    a.every((value, k) => Math.abs(value - b[k]) <= 3);
  // The frame reaches the page canvas through the compositor later than the draw resolves, so poll for it.
  const presented = async (accept: (pixels: Uint8ClampedArray) => boolean) => {
    let latest: Uint8ClampedArray = new Uint8ClampedArray(0);
    await expect
      .poll(async () => {
        latest = await canvasPixels(canvas);
        return accept(latest);
      })
      .toBe(true);
    return latest;
  };
  expect((await session.draw())?.drawErrors).toEqual([]);
  const walledPixels = await presented((pixels) => !near(pixel(pixels, 42, 32), pixel(pixels, 2, 2)));
  expect(near(pixel(walledPixels, 32, 32), Uint8ClampedArray.of(66, 75, 92))).toBe(true);

  // Unbound, the wall's pixels show the water again.
  await track(
    session.edit([{ kind: 'replace-grid', target: 'pond', grid: { ...walled.grid, inputs: {} } }], showPond),
  );
  expect(await valid()).toEqual([true, true]);
  expect((await session.draw())?.drawErrors).toEqual([]);
  await presented((pixels) => near(pixel(pixels, 32, 32), pixel(pixels, 42, 32)));
});

test('typing a Size in the grid panel commits once, so the running grid resamples once and Undo has one step', async () => {
  const pond = grid({ size: 512, extent: { width: 0.25, height: 0.25 } }),
    context = await createWebGpuContext(),
    wave = await createGridAdapter(context, pond, 0);
  const edits: unknown[] = [],
    host = document.createElement('div');
  let applied: Promise<void> | undefined;
  document.body.append(host);
  render(
    createElement(GridPanel, {
      grid: pond,
      root: pond,
      nodes: [pond],
      onEdit: (operation) => {
        // One edit is one history step; each update that moves the nodes is one resample submit.
        edits.push(operation);
        if (operation.kind === 'replace-grid') {
          const next = { ...pond, grid: operation.grid };
          applied = wave.reserve(next).then(() => wave.update(next));
        }
      },
      onRestart: () => undefined,
    }),
    host,
  );
  const submits = vi.spyOn(context, 'submit');
  try {
    const size = host.querySelector('input')!;
    // 102 lies in range on the way to 1024; committing on input would Refine to it and back.
    for (const text of ['1', '10', '102', '1024']) {
      size.value = text;
      size.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expect(edits).toEqual([]);
    size.dispatchEvent(new Event('change', { bubbles: true }));
    expect(edits).toHaveLength(1);
    await applied;
    expect(submits).toHaveBeenCalledTimes(1);
    expect(wave.nodes).toEqual([256, 256]);
  } finally {
    wave.dispose();
    context.dispose();
    submits.mockRestore();
    render(null, host);
    host.remove();
  }
});

const tone = (frequency: number, patch: Partial<EmitterProducer> = {}): EmitterProducer => ({
  kind: 'emitter',
  waveform: { kind: 'steady' },
  frequency,
  amplitude: [1, 0],
  phaseRate: 0,
  start: 0,
  detail: 16,
  ...patch,
});

test('a phase view of a grid with no steady emitter says so and draws no phase, and a steady emitter brings it back', async () => {
  const router = (id: string, producer: EmitterProducer, enabled: boolean) => ({
      ...scalarObjectDefaults(id),
      frame: { x: 0.5, y: 0.5, size: 1, rotation: 0 },
      motion: { mode: 'still' as const },
      kind: 'complex-field' as const,
      enabled,
      producer,
    }),
    wavelength = 12 / 128;
  const antennas: FieldGroupDefinition = {
      ...group('antennas', [
        router('drop', tone(waveSpeed / wavelength, { waveform: { kind: 'pulse' } }), true),
        router('hum', tone(waveSpeed / wavelength), false),
      ]),
      aggregate: { kind: 'coherent-amplitude', units: 'dimensionless' },
    },
    pond = grid({ size: 128, edges: 'open', inputs: { emitters: { object: 'antennas', mapping: {} } } }),
    { source } = scene(pond),
    living = source.root.children[1] as FieldGroupDefinition,
    document: FieldDocument = {
      ...source,
      root: {
        ...source.root,
        children: [source.root.children[0], { ...living, children: [...living.children, antennas] }],
      },
    },
    amplitudeRef: FieldRef = { object: 'pond', output: 'amplitude' },
    phaseRef: FieldRef = { ...amplitudeRef, derive: [{ op: 'phase' }] },
    densityRef: FieldRef = { ...amplitudeRef, derive: [{ op: 'density' }] },
    look: Look = {
      ...createLook('color-field'),
      layers: [
        { kind: 'field', quantity: phaseRef, draw: 'cyclic' },
        { kind: 'contours', quantity: densityRef, at: 1e30, threshold: {} },
      ],
    },
    phase = defaultMainWorkspace(null, look, viewQuantities({ object: 'pond', output: 'amplitude' }));
  const recordingEvents: FieldSessionEvent[] = [],
    recordingWorkspace: MainWorkspace = {
      ...phase,
      probes: { point: { view: 0, position: [0.5, 0.5] }, line: null, recording: true },
    },
    { session, canvas, observe, samples, track } = await openSession(document, recordingWorkspace, (event) =>
      recordingEvents.push(event),
    );
  const phaseless = (commit: FieldSessionCommit) =>
    commit.outputs.find((item) => item.descriptor.ref.object === 'pond')!.phaseless;
  // One uniform colour over the whole canvas means no phase is drawn.
  const blank = async (target = session, targetCanvas = canvas) => {
    expect((await target.draw())?.drawErrors).toEqual([]);
    // The frame reaches the page canvas later than the draw resolves: take it once two reads agree.
    let latest = await canvasPixels(targetCanvas);
    await expect
      .poll(async () => {
        const before = latest;
        latest = await canvasPixels(targetCanvas);
        return before.every((value, k) => value === latest[k]);
      })
      .toBe(true);
    return latest.every((value, k) => Math.abs(value - latest[k % 4]) <= 3);
  };
  const pulses = await track(session.advance(0.25));
  expect(phaseless(pulses)).toBe(true);
  expect(pulses.outputs.find((item) => item.phaseless)!.note).toContain('No steady emitter to lock onto');
  expect(await blank()).toBe(true);
  const capturedPhase = await observe(phaseRef),
    capturedDensity = await observe(densityRef),
    capturedAmplitude = (await samples([[0.5, 0.5]], amplitudeRef))[0]!;
  expect(capturedPhase.nativeValid).toBe(false);
  expect(capturedPhase.flags & FIELD_GPU_SAMPLE_ABI.nativeValid).toBe(0);
  expect(capturedDensity.nativeValid).toBe(true);
  expect(capturedAmplitude.kind).toBe(FIELD_GPU_SAMPLE_ABI.complexKind);
  expect(capturedAmplitude.nativeValid).toBe(true);
  expect(capturedAmplitude.flags & FIELD_GPU_SAMPLE_ABI.nativeValid).toBe(FIELD_GPU_SAMPLE_ABI.nativeValid);
  expect(Number.isFinite(capturedAmplitude.components[0])).toBe(true);
  expect(capturedAmplitude.components[0]).toBeGreaterThan(0);
  await track(session.advance(0.25));
  const beforeEmitterBatches = recordingEvents.filter(
      (event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch',
    ),
    beforeEmitter = beforeEmitterBatches.flatMap((event) => event.observations);
  expect(beforeEmitter.length).toBeGreaterThan(0);
  expect(
    beforeEmitterBatches.every((event) => fieldRefKey(event.stream.output) === fieldRefKey(phaseRef)),
  ).toBe(true);
  const recordingStreamId = beforeEmitterBatches[0]!.stream.streamId;
  expect(beforeEmitterBatches.every((event) => event.stream.streamId === recordingStreamId)).toBe(true);
  expect(beforeEmitter.every((entry) => entry.value === null)).toBe(true);
  // A steady emitter brings the phase back.
  await track(session.edit([{ kind: 'set-enabled', targets: ['hum'], enabled: true }], recordingWorkspace));
  for (let t = 0; t < 2; t += 0.5) {
    await track(session.advance(0.5));
  }
  expect(phaseless(await track(session.advance(0.25)))).toBeUndefined();
  expect((await observe(phaseRef)).nativeValid).toBe(true);
  await track(session.advance(0.25));
  const withEmitterBatches = recordingEvents.filter(
      (event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch',
    ),
    withEmitter = withEmitterBatches.flatMap((event) => event.observations);
  expect(withEmitterBatches.every((event) => event.stream.streamId === recordingStreamId)).toBe(true);
  expect(withEmitter.some((entry) => entry.value !== null)).toBe(true);
  for (const entry of withEmitter) {
    if (entry.value !== null) {
      expect(entry.value).toBeGreaterThanOrEqual(-Math.PI);
      expect(entry.value).toBeLessThanOrEqual(Math.PI);
    }
  }
  expect(await blank()).toBe(false);
  // Removing it again keeps the view and its reason.
  const quiet = await track(
    session.edit([{ kind: 'set-enabled', targets: ['hum'], enabled: false }], recordingWorkspace),
  );
  expect(phaseless(quiet)).toBe(true);
  expect((await observe(phaseRef)).nativeValid).toBe(false);
  expect(await blank()).toBe(true);
  await track(session.advance(0.25));
  await session.setWorkspace({
    ...recordingWorkspace,
    probes: { ...recordingWorkspace.probes, recording: false },
  });
  await expect
    .poll(
      () =>
        recordingEvents
          .filter((event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch')
          .flatMap((event) => event.observations)
          .at(-1)?.value,
    )
    .toBeNull();
  expect(
    recordingEvents
      .filter((event): event is FieldSessionRecordingBatchEvent => event.kind === 'recording-batch')
      .every((event) => event.stream.streamId === recordingStreamId),
  ).toBe(true);

  // The same phaseless complex output still has drawable density; only phase-reading layers should disappear.
  const densityLook: Look = {
      ...createLook('color-field'),
      layers: [{ kind: 'field', quantity: { from: 'view', derive: [{ op: 'density' }] }, draw: 'palette' }],
    },
    densityWorkspace = defaultMainWorkspace(
      null,
      densityLook,
      viewQuantities({ object: 'pond', output: 'amplitude' }),
    ),
    {
      session: densitySession,
      canvas: densityCanvas,
      track: trackDensity,
    } = await openSession(document, densityWorkspace);
  await trackDensity(densitySession.advance(0.25));
  expect(await blank(densitySession, densityCanvas)).toBe(false);

  const signedLook: Look = {
      ...createLook('color-field'),
      layers: [
        {
          kind: 'field',
          quantity: { from: 'view', derive: [{ op: 'signed-amplitude', referencePhase: 0 }] },
          draw: 'threshold-fill',
        },
      ],
    },
    signedWorkspace = defaultMainWorkspace(
      null,
      signedLook,
      viewQuantities({ object: 'pond', output: 'amplitude' }),
    ),
    {
      session: signedSession,
      canvas: signedCanvas,
      track: trackSigned,
    } = await openSession(document, signedWorkspace);
  await trackSigned(signedSession.advance(0.25));
  expect(await blank(signedSession, signedCanvas)).toBe(true);
}, 60_000);

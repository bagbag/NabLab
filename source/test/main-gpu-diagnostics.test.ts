import { afterEach, expect, test, vi } from 'vite-plus/test';

import { initialMainRecipe, MainController } from '../app/main-controller';
import type { MainWorkspace } from '../model/field-workspace';
import type { FieldSessionOptions, FieldSessionCommit } from '../runtime/field-session';
import type { WebGpuProfilerSample } from '../runtime/webgpu-profiler';

const wire = vi.hoisted(() => ({
  event: undefined as FieldSessionOptions['onEvent'],
  supported: true,
  withheld: false,
  toggles: [] as boolean[],
}));
vi.mock('../runtime/field-session', () => ({
  FieldSession: class {
    setDisplay() {}
    ready = Promise.resolve({ gpuTimingSupported: wire.supported, gpuTimingWithheld: wire.withheld });
    constructor(_canvas: HTMLCanvasElement, options: FieldSessionOptions) {
      wire.event = options.onEvent;
    }
    async replace(_document: unknown, _workspace: MainWorkspace): Promise<FieldSessionCommit> {
      return {
        kind: 'commit',
        generation: { session: 1, document: 1, update: 0 },
        time: 0,
        poses: {},
        outputs: [],
        diagnostics: {
          updateMs: 1,
          parameterUploadBytes: 0,
          inputUploadBytes: 0,
          readbackBytes: 0,
          liveBuffers: 0,
        },
      };
    }
    setProfiling(enabled: boolean) {
      wire.toggles.push(enabled);
    }
    dispose() {}
  },
}));
let controller: MainController | undefined;
afterEach(() => {
  controller?.dispose();
  controller = undefined;
  wire.event = undefined;
  wire.supported = true;
  wire.withheld = false;
  wire.toggles = [];
});
async function setup() {
  const initial = initialMainRecipe();
  initial.workspace = { ...initial.workspace, playback: { playing: false, speed: 1 } };
  controller = new MainController({} as HTMLCanvasElement, initial);
  await controller.ready;
  return controller;
}
function sample(sequence: number, label: string, milliseconds: number): WebGpuProfilerSample {
  return {
    sequence,
    stamp: { generation: { session: 1, document: 1, update: sequence }, time: sequence / 60 },
    spans: [{ label, milliseconds }],
    droppedPasses: 0,
    droppedSamples: 0,
    status: 'complete',
  };
}

test('profiling is opt-in and late captures never advance the scene or overwrite newer pass measurements', async () => {
  const c = await setup();
  expect(c.gpuTimingSupported.value).toBe(true);
  expect(c.gpuProfiling.value).toBe(false);
  expect(wire.toggles).toEqual([]);
  const field = c.committed.value;
  const workspace = c.workspace.value;
  c.setGpuProfiling(true);
  wire.event?.({ kind: 'gpu-timing', sample: sample(5, 'field.evaluate', 0.123456) });
  wire.event?.({ kind: 'gpu-timing', sample: sample(3, 'field.evaluate', 10) });
  wire.event?.({ kind: 'gpu-timing', sample: sample(4, 'view.render.primary', 1.234567) });
  expect(c.gpuPassTimings.value.get('field.evaluate')?.milliseconds).toBe(0.123456);
  expect(c.gpuPassTimings.value.get('view.render.primary')?.stamp.time).toBe(4 / 60);
  expect(c.gpuTimingStatus.value?.sequence).toBe(5);
  expect(c.committed.value).toBe(field);
  expect(c.workspace.value).toBe(workspace);
  c.setGpuProfiling(false);
  wire.event?.({ kind: 'gpu-timing', sample: sample(6, 'field.evaluate', 9) });
  expect(c.gpuPassTimings.value.size).toBe(0);
  expect(c.gpuTimingStatus.value).toBeNull();
  expect(wire.toggles).toEqual([true, false]);
});

test('an unsupported device cannot enable profiling', async () => {
  wire.supported = false;
  wire.withheld = true;
  const c = await setup();
  c.setGpuProfiling(true);
  expect(c.gpuTimingSupported.value).toBe(false);
  expect(c.gpuTimingWithheld.value).toBe(true);
  expect(c.gpuProfiling.value).toBe(false);
  expect(wire.toggles).toEqual([]);
});

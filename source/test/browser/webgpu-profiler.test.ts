import { createMockGPUDevice, getMockGPUDeviceInstrumentation } from 'vgpu/core';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import type { FieldGeneration } from '../../model/field-generation';
import { squareLattice } from '../../model/lattice';
import type { PreparedFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu } from '../../runtime/field-webgpu';
import { createFieldWebGpuQueries } from '../../runtime/field-webgpu-queries';
import { prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfilerSample } from '../../runtime/webgpu-profiler';

const contexts: WebGpuContext[] = [];
const generation: FieldGeneration = { session: 1, document: 1, update: 1 };

function nativeProgram(): PreparedFieldProgram {
  const frame = { ...identityCompositionFrame },
    output = { nativeKind: 'scalar', units: 'dimensionless' } as const;
  return {
    program: {
      branch: 'living',
      instructions: [{ id: 'native', kind: 'native-scalar', formula: 'blob', output }],
      roots: [
        {
          instruction: 0,
          object: 'native',
          nativeOutput: output,
          nativeSelection: { kind: 'scalar', output: 'value' },
          lattice: squareLattice(3),
          sampleOffset: 0,
          sampleCount: 9,
          closure: [0],
        },
      ],
      requests: [
        {
          nativeRoot: 0,
          object: 'native',
          selection: { kind: 'scalar', output: 'value' },
          outputUnits: output.units,
        },
      ],
      jobs: [
        {
          nativeRoot: 0,
          lattice: squareLattice(3),
          invocationOffset: 0,
          invocationCount: 9,
          closure: [0],
        },
      ],
      bound: [],
      closure: [0],
    },
    descriptors: [
      {
        instruction: 0,
        id: 'native',
        kind: 'native-scalar',
        frame,
        gain: 1,
        offset: 0,
        softness: 0.2,
        time: 0,
      },
    ],
    residentInputs: [],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const context of contexts.splice(0)) {
    context.dispose();
  }
});

async function withNavigatorGpu(value: unknown, run: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(navigator, 'gpu');
  try {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value });
    await run();
  } finally {
    if (original) {
      Object.defineProperty(navigator, 'gpu', original);
    } else {
      Reflect.deleteProperty(navigator, 'gpu');
    }
  }
}

function mockDevice(features: readonly GPUFeatureName[] = []) {
  const gpu = createMockGPUDevice({ features });
  Object.assign(gpu, {
    addEventListener() {},
    removeEventListener() {},
    lost: new Promise<GPUDeviceLostInfo>(() => undefined),
  });
  return gpu;
}

test('requests timestamp-query only when the adapter advertises it and leaves unsupported startup usable', async () => {
  const limits = {
      maxBufferSize: 2 ** 30,
      maxStorageBufferBindingSize: 2 ** 29,
      maxStorageBuffersPerShaderStage: 10,
    },
    requiredLimits = limits;
  const supportedGpu = mockDevice(['timestamp-query']),
    unsupportedGpu = mockDevice(),
    supportedRequest = vi.fn(async () => supportedGpu),
    unsupportedRequest = vi.fn(async () => unsupportedGpu);
  const userAgent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/140.0');
  await withNavigatorGpu(
    {
      requestAdapter: async () => ({
        features: new Set(['timestamp-query']),
        limits,
        requestDevice: supportedRequest,
      }),
      getPreferredCanvasFormat: () => 'rgba8unorm',
    },
    async () => {
      const context = await createWebGpuContext();
      contexts.push(context);
      expect(context.profiling.status).toBe('disabled');
      expect(context.capabilities.timestampsWithheld).toBe(false);
      expect(supportedRequest).toHaveBeenCalledWith({
        requiredFeatures: ['timestamp-query'],
        requiredLimits,
      });
      expect(getMockGPUDeviceInstrumentation(supportedGpu).calls.createQuerySet).toBe(0);
      expect(getMockGPUDeviceInstrumentation(supportedGpu).calls.createBuffer).toBe(0);
    },
  );
  // Firefox reports pass timestamps one submission late, so it is never asked for them.
  userAgent.mockReturnValue('Mozilla/5.0 Firefox/140.0');
  const firefoxRequest = vi.fn(async () => mockDevice());
  await withNavigatorGpu(
    {
      requestAdapter: async () => ({
        features: new Set(['timestamp-query']),
        limits,
        requestDevice: firefoxRequest,
      }),
      getPreferredCanvasFormat: () => 'rgba8unorm',
    },
    async () => {
      const context = await createWebGpuContext();
      contexts.push(context);
      expect(context.profiling.status).toBe('unsupported');
      expect(context.capabilities.timestampsWithheld).toBe(true);
      expect(firefoxRequest).toHaveBeenCalledWith({ requiredLimits });
    },
  );
  userAgent.mockRestore();
  await withNavigatorGpu(
    {
      requestAdapter: async () => ({ features: new Set(), limits, requestDevice: unsupportedRequest }),
      getPreferredCanvasFormat: () => 'rgba8unorm',
    },
    async () => {
      const context = await createWebGpuContext();
      contexts.push(context);
      expect(context.profiling.status).toBe('unsupported');
      expect(context.capabilities.timestampsWithheld).toBe(false);
      expect(unsupportedRequest).toHaveBeenCalledWith({ requiredLimits });
      expect(getMockGPUDeviceInstrumentation(unsupportedGpu).calls.createQuerySet).toBe(0);
      expect(getMockGPUDeviceInstrumentation(unsupportedGpu).calls.createBuffer).toBe(0);
    },
  );
});

test('records an actual supported compute-pass GPU timestamp', async ({ skip }) => {
  const context = await createWebGpuContext();
  contexts.push(context);
  if (context.profiling.status === 'unsupported') {
    skip('Adapter does not advertise timestamp-query; no GPU timing result was measured.');
  }
  context.profiling.setEnabled(true);
  context.profiling.setStamp({ generation, time: 0.5, commandId: 1 });
  const sampleResult = new Promise<WebGpuProfilerSample>((resolve) => context.profiling.onSample(resolve)),
    encoder = context.device.gpu.createCommandEncoder(),
    timestampWrites = context.profiling.timestampWrites(encoder, 'field.evaluate');
  expect(timestampWrites).toBeDefined();
  const pass = encoder.beginComputePass({ timestampWrites });
  pass.end();
  context.submit(encoder);
  const sample = await sampleResult;
  expect(sample.sequence).toBe(1);
  expect(sample.stamp).toEqual({ generation, time: 0.5, commandId: 1 });
  expect(sample.status).toBe('complete');
  expect(sample.spans).toHaveLength(1);
  expect(sample.spans[0].label).toBe('field.evaluate');
  expect(Number.isFinite(sample.spans[0].milliseconds)).toBe(true);
  expect(sample.spans[0].milliseconds).toBeGreaterThanOrEqual(0);
});

test('field evaluator publishes a finite field.evaluate GPU span with its accepted-operation stamp', async ({
  skip,
}) => {
  const context = await createWebGpuContext();
  contexts.push(context);
  if (context.profiling.status === 'unsupported') {
    skip('Adapter does not advertise timestamp-query; no GPU timing result was measured.');
  }
  context.profiling.setEnabled(true);
  const stamp = { generation, time: 0.75, commandId: 8 },
    sampleResult = new Promise<WebGpuProfilerSample>((resolve) => context.profiling.onSample(resolve)),
    evaluator = createFieldWebGpu(context);
  context.profiling.setStamp(stamp);
  await evaluator.evaluate(prepareFieldWgsl(nativeProgram()));
  const sample = await sampleResult;
  expect(sample.stamp).toEqual(stamp);
  expect(sample.status).toBe('complete');
  expect(sample.spans).toEqual([
    expect.objectContaining({ label: 'field.evaluate', milliseconds: expect.any(Number) }),
  ]);
  expect(Number.isFinite(sample.spans[0].milliseconds)).toBe(true);
  evaluator.dispose();
});

test('scalar frame statistics expose separate finite reduction and histogram spans', async ({ skip }) => {
  const context = await createWebGpuContext();
  contexts.push(context);
  if (context.profiling.status === 'unsupported') {
    skip('Adapter does not advertise timestamp-query; no GPU timing result was measured.');
  }
  context.profiling.setEnabled(true);
  const stamp = { generation, time: 0.875, commandId: 9 },
    samples: WebGpuProfilerSample[] = [],
    evaluator = createFieldWebGpu(context),
    queries = await createFieldWebGpuQueries(context);
  context.profiling.setStamp(stamp);
  context.profiling.onSample((sample) => samples.push(sample));
  try {
    await evaluator.evaluate(prepareFieldWgsl(nativeProgram()));
    const input = {
      root: evaluator.output(0),
      selection: { kind: 'scalar', output: 'value' } as const,
    };
    const frame = await queries.updateScalarFrame(
      input,
      {
        rule: 'relative',
        fraction: 0.5,
        autoRange: true,
        autoLevel: true,
        sceneSeconds: 0,
        attackSeconds: 0,
        holdSeconds: 0,
        memorySeconds: 0,
        threshold: 0.5,
        bounds: { min: 0, max: 1 },
      },
      {
        channel: 'living/0/scalar',
        generation,
        time: 0.875,
        output: { object: 'scalar', kind: 'scalar', output: 'value' },
        latticeId: 1,
        policyRevision: 0,
      },
    );
    queries.releaseScalarFrame(frame);
    await vi.waitFor(() =>
      expect(samples.flatMap((sample) => sample.spans).map((span) => span.label)).toEqual(
        expect.arrayContaining(['query.reduce', 'query.histogram']),
      ),
    );
    expect(samples.every((sample) => sample.stamp?.commandId === stamp.commandId)).toBe(true);
    expect(
      samples.flatMap((sample) => sample.spans).every((span) => Number.isFinite(span.milliseconds)),
    ).toBe(true);
    expect(samples.flatMap((sample) => sample.spans).map((span) => span.label)).toEqual(
      expect.arrayContaining(['field.evaluate', 'query.reduce', 'query.histogram']),
    );
  } finally {
    queries.dispose();
    evaluator.dispose();
  }
});

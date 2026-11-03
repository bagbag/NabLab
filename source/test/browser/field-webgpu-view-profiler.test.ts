import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { createLook } from '../../looks';
import { FIELD_GPU_SAMPLE_ABI } from '../../runtime/field-gpu-layout';
import {
  createFieldWebGpuView,
  type FieldWebGpuView,
  type FieldViewRequest,
} from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfilerSample } from '../../runtime/webgpu-profiler';
import { createScene } from '../../scenes';

let context: WebGpuContext | undefined,
  view: FieldWebGpuView | undefined,
  rootBuffer: Buffer | undefined,
  target: Texture | undefined;

afterEach(() => {
  view?.dispose();
  view = undefined;
  rootBuffer?.destroy();
  rootBuffer = undefined;
  target?.destroy();
  target = undefined;
  context?.dispose();
  context = undefined;
});

test('actual native view render publishes its own finite surface-stamped GPU span', async ({ skip }) => {
  context = await createWebGpuContext();
  if (context.profiling.status === 'unsupported') {
    skip('Adapter does not advertise timestamp-query; no GPU timing result was measured.');
  }

  const n = 2,
    bytes = new ArrayBuffer(n * n * FIELD_GPU_SAMPLE_ABI.sampleStrideBytes),
    samples = new DataView(bytes);
  for (let index = 0; index < n * n; index++) {
    samples.setFloat32(index * 16, (index - 1.5) / 2, true);
    samples.setFloat32(index * 16 + 4, 0, true);
    samples.setUint32(index * 16 + 8, FIELD_GPU_SAMPLE_ABI.nativeValid, true);
    samples.setUint32(index * 16 + 12, FIELD_GPU_SAMPLE_ABI.scalarKind, true);
  }
  rootBuffer = context.device.createBuffer({
    size: bytes.byteLength,
    usage: ['storage', 'copy_dst'],
  });
  rootBuffer.write(bytes);
  target = context.device.createTexture({
    kind: '2d',
    size: [16, 16],
    format: context.capabilities.canvasFormat,
    usage: ['render_attachment'],
  });
  view = await createFieldWebGpuView(context);
  context.profiling.setEnabled(true);
  const stamp = { generation: { session: 1, document: 1, tick: 1 }, time: 0.5, commandId: 1 },
    result = new Promise<WebGpuProfilerSample>((resolve) => context!.profiling.onSample(resolve));
  context.profiling.setStamp(stamp);

  const request: FieldViewRequest = {
    surface: 'primary',
    output: { object: 'source', kind: 'scalar', output: 'value' },
    look: createLook('color-field', createScene('droplets', 1)),
    colorBounds: { min: -1, max: 1 },
    numericBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: 16, cssHeight: 16, width: 16, height: 16 },
  };
  await view.renderNative(
    {
      buffer: rootBuffer.gpu,
      sampleOffset: 0,
      n,
      kind: FIELD_GPU_SAMPLE_ABI.scalarKind,
      frame: identityCompositionFrame,
    },
    request,
    () => target!.gpu,
  );

  const sample = await result;
  expect(sample.stamp).toEqual(stamp);
  expect(sample.status).toBe('complete');
  expect(sample.droppedPasses).toBe(0);
  expect(sample.spans).toHaveLength(1);
  expect(sample.spans[0].label).toBe('view.render.primary');
  expect(Number.isFinite(sample.spans[0].milliseconds)).toBe(true);
  expect(sample.spans[0].milliseconds).toBeGreaterThanOrEqual(0);
});

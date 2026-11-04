import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook } from '../../looks';
import {
  createFieldWebGpuView,
  type FieldWebGpuView,
  type FieldViewRequest,
} from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfilerSample } from '../../runtime/webgpu-profiler';
import { createScene } from '../../scenes';
import { paintedScalar, type AnalyticField } from '../fixtures/field-analytic-view';

let context: WebGpuContext | undefined,
  view: FieldWebGpuView | undefined,
  field: AnalyticField | undefined,
  target: Texture | undefined;

afterEach(() => {
  view?.dispose();
  view = undefined;
  field?.dispose();
  field = undefined;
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

  field = await paintedScalar(context, [-0.75, -0.25, 0.25, 0.75]);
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
    output: field.ref,
    analyticDisplay: field.analyticDisplay,
    look: createLook('color-field', createScene('droplets', 1)),
    colorBounds: { min: -1, max: 1 },
    numericBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: 16, cssHeight: 16, width: 16, height: 16 },
  };
  await view.renderNative(field.root, request, () => target!.gpu);

  const sample = await result;
  expect(sample.stamp).toEqual(stamp);
  expect(sample.status).toBe('complete');
  expect(sample.droppedPasses).toBe(0);
  expect(sample.spans).toHaveLength(1);
  expect(sample.spans[0].label).toBe('view.render.primary');
  expect(Number.isFinite(sample.spans[0].milliseconds)).toBe(true);
  expect(sample.spans[0].milliseconds).toBeGreaterThanOrEqual(0);
});

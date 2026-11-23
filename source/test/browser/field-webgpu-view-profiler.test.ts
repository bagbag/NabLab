import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook } from '../../looks';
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
  if (/Firefox\//.test(navigator.userAgent)) {
    // Firefox reports pass timestamps one submission late; it must offer no per-pass number at all.
    expect(context.profiling.status).toBe('unsupported');
    return;
  }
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
  const stamp = { generation: { session: 1, document: 1, update: 1 }, time: 0.5, commandId: 1 },
    result = new Promise<WebGpuProfilerSample>((resolve) => context!.profiling.onSample(resolve));
  context.profiling.setStamp(stamp);

  const request: FieldViewRequest = {
    surface: 0,
    output: field.ref,
    analyticDisplay: field.analyticDisplay,
    look: passLook(createLook('color-field', createScene('droplets', 1)), field.ref).look,
    colorBounds: { min: -1, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: 16, cssHeight: 16, width: 16, height: 16 },
  };
  await view.render(field.root, request, () => target!.gpu);

  const sample = await result;
  expect(sample.stamp).toEqual(stamp);
  // The art pass (view.render) and the compose pass each publish a span. Firefox's timestamp clock can
  // report a pass end before its start; the profiler then counts that pass as dropped instead of publishing it.
  expect(sample.status).toBe(sample.droppedPasses === 0 ? 'complete' : 'partial');
  expect(sample.spans.length + sample.droppedPasses).toBe(2);
  const labels = sample.spans.map((span) => span.label);
  expect(labels).toContain('view.render.0');
  expect(labels.every((label) => ['view.render.0', 'view.compose.0'].includes(label))).toBe(true);
  for (const span of sample.spans) {
    expect(Number.isFinite(span.milliseconds)).toBe(true);
    expect(span.milliseconds).toBeGreaterThanOrEqual(0);
  }
});

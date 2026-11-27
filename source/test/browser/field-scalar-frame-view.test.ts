import type { Buffer, Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook } from '../../looks';
import { FIELD_GPU_SCALAR_FRAME_ABI } from '../../runtime/field-gpu-layout';
import type { FieldGpuScalarFrame } from '../../runtime/field-webgpu-queries';
import { createFieldWebGpuView, type FieldWebGpuView } from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { paintedScalar, expectPaletteBlend, type AnalyticField } from '../fixtures/field-analytic-view';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  field: AnalyticField | undefined;
const buffers: Buffer[] = [],
  textures: Texture[] = [];
afterEach(() => {
  renderer?.dispose();
  renderer = undefined;
  field?.dispose();
  field = undefined;
  for (const buffer of buffers.splice(0)) {
    buffer.destroy();
  }
  for (const texture of textures.splice(0)) {
    texture.destroy();
  }
  context?.dispose();
  context = undefined;
});

test('GPU scalar policy patches field/threshold ranges and preserves fixed palette boost', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  field = await paintedScalar(context, [0.3, 0.3, 0.3, 0.3]);
  const root = field.root;
  const effectiveBytes = new ArrayBuffer(FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes),
    effectiveView = new DataView(effectiveBytes);
  effectiveView.setFloat32(0, 0.5, true);
  effectiveView.setFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.level, 0.5, true);
  effectiveView.setFloat32(4, -1, true);
  effectiveView.setFloat32(8, 1, true);
  effectiveView.setFloat32(12, 2 / 64, true);
  const effectiveBuffer = context.device.createBuffer({
    size: effectiveBytes.byteLength,
    usage: ['storage', 'copy_dst'],
  });
  effectiveBuffer.write(effectiveBytes);
  buffers.push(effectiveBuffer);
  const statisticsBytes = new ArrayBuffer(FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes),
    statisticsView = new DataView(statisticsBytes);
  // Puts 0.3 at palette position 100.45, between entries where the nearest one is a visible step off the blend.
  const statisticsMax = 0.2 + (0.1 * 255) / 100.45;
  statisticsView.setFloat32(0, 0.2, true);
  statisticsView.setFloat32(4, statisticsMax, true);
  statisticsView.setUint32(8, 4, true);
  statisticsView.setUint32(FIELD_GPU_SCALAR_FRAME_ABI.statistics.histogram, 4, true);
  const statisticsBuffer = context.device.createBuffer({
    size: statisticsBytes.byteLength,
    usage: ['storage', 'copy_dst'],
  });
  statisticsBuffer.write(statisticsBytes);
  buffers.push(statisticsBuffer);
  const output = field.ref,
    scalarFrame: FieldGpuScalarFrame = {
      input: { root, selection: { kind: 'scalar', output: 'value' } },
      effective: effectiveBuffer.gpu,
      statistics: statisticsBuffer.gpu,
      revision: 1,
      identity: {
        channel: 'living/0/scalar',
        generation: { session: 1, document: 1, update: 1 },
        time: 0,
        output,
        latticeId: 1,
        policyRevision: 1,
      },
    },
    raster = { cssWidth: 33, cssHeight: 33, width: 33, height: 33 },
    base = {
      output,
      analyticDisplay: field.analyticDisplay,
      look: ((look) => ({
        ...look,
        fieldScale: { ...look.fieldScale, palette: 'inferno' },
        lineScale: { ...look.lineScale, palette: 'inferno' },
      }))(passLook(createLook('color-field', createScene('droplets', 1)), output).look),
      scalarPolicy: { output, threshold: 0, bounds: { min: -1, max: 1 }, ambiguity: 'high' as const },
      colorBounds: { min: -1, max: 1 },
      camera: { x: 0.5, y: 0.5, zoom: 1 },
      raster,
      scalarFrame,
    },
    target = context.device.createTexture({
      kind: '2d',
      size: [33, 33],
      format: context.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
  textures.push(target);
  const center = async () => {
    const pixels = await target.read({ mipLevel: 0, region: { origin: [16, 16, 0], size: [1, 1, 1] } });
    return Array.from(pixels.slice(0, 4));
  };
  await renderer.render(root, base, () => target.gpu);
  const fieldColor = await center();
  expectPaletteBlend(fieldColor, 'inferno', (0.1 / (statisticsMax - 0.2)) * 255);

  // Fit field takes the remembered field range the policy keeps, not this frame's own range.
  const remembered = new ArrayBuffer(effectiveBytes.byteLength),
    rememberedView = new DataView(remembered);
  new Uint8Array(remembered).set(new Uint8Array(effectiveBytes));
  rememberedView.setFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.fieldMinimum, 0.2, true);
  rememberedView.setFloat32(
    FIELD_GPU_SCALAR_FRAME_ABI.effective.fieldMaximum,
    0.2 + (statisticsMax - 0.2) * 2,
    true,
  );
  effectiveBuffer.write(remembered);
  await renderer.render(root, { ...base, scalarFrame: { ...scalarFrame, revision: 9 } }, () => target.gpu);
  expectPaletteBlend(await center(), 'inferno', (0.1 / ((statisticsMax - 0.2) * 2)) * 255);
  effectiveBuffer.write(effectiveBytes);

  await renderer.render(
    root,
    {
      ...base,
      look: {
        ...base.look,
        fieldScale: { ...base.look.fieldScale, colorRange: 'threshold' },
        lineScale: { ...base.look.lineScale, colorRange: 'threshold' },
      },
    },
    () => target.gpu,
  );
  const thresholdRangeColor = await center();
  expect(thresholdRangeColor).not.toEqual(fieldColor);

  await renderer.render(
    root,
    {
      ...base,
      look: { ...base.look, shading: 'solid' },
    },
    () => target.gpu,
  );
  const belowPolicyThreshold = await center();
  expect(belowPolicyThreshold).toEqual([16, 23, 37, 255]);

  await renderer.render(
    root,
    {
      ...base,
      scalarFrame: { ...scalarFrame, revision: 2 },
      scalarPolicy: { ...base.scalarPolicy, threshold: 0.6 },
      look: { ...base.look, shading: 'solid' },
    },
    () => target.gpu,
  );
  expect(await center()).toEqual(belowPolicyThreshold);

  const changedThreshold = new ArrayBuffer(effectiveBytes.byteLength);
  new DataView(changedThreshold).setFloat32(0, 0.1, true);
  new DataView(changedThreshold).setFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.level, 0.1, true);
  new DataView(changedThreshold).setFloat32(4, -1, true);
  new DataView(changedThreshold).setFloat32(8, 1, true);
  effectiveBuffer.write(changedThreshold);
  await renderer.render(
    root,
    {
      ...base,
      scalarFrame: { ...scalarFrame, revision: 3 },
      look: { ...base.look, shading: 'solid' },
    },
    () => target.gpu,
  );
  expect(await center()).not.toEqual(belowPolicyThreshold);

  const fixedScale = { colorRange: 'fixed' as const, fixedBounds: { min: -1, max: 1 }, boost: 0.43 },
    fixedLook = {
      ...base.look,
      fieldScale: { ...base.look.fieldScale, ...fixedScale },
      lineScale: { ...base.look.lineScale, ...fixedScale },
    };
  await renderer.render(root, { ...base, look: fixedLook }, () => target.gpu);
  const boost = 10 ** (2 * 0.43) - 1;
  expectPaletteBlend(await center(), 'inferno', (Math.asinh(boost * 0.65) / Math.asinh(boost)) * 255);
  const fixedImage = new Uint8Array(await target.read({ mipLevel: 0, region: 'all' }));
  const tooSmall = context.device.createTexture({
    kind: '2d',
    size: [32, 33],
    format: context.capabilities.canvasFormat,
    usage: ['copy_src', 'render_attachment'],
  });
  textures.push(tooSmall);
  await expect(renderer.render(root, base, () => tooSmall.gpu)).rejects.toThrow(/match raster\/format/);
  expect(new Uint8Array(await target.read({ mipLevel: 0, region: 'all' }))).toEqual(fixedImage);
  expect((await tooSmall.read({ mipLevel: 0, region: { origin: [0, 0, 0], size: [1, 1, 1] } })).length).toBe(
    4,
  );
  expect(context.status).toBe('alive');
  const acceptedPixels = await center();
  await expect(
    renderer.render(root, { ...base, look: { ...base.look, shading: 'mix' } }, () => target.gpu),
  ).rejects.toThrow(/authored diagnostic membership/);
  expect(await center()).toEqual(acceptedPixels);
});

test('an authored contour level ignores the effective policy level in both geometry modes', async () => {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  field = await paintedScalar(context, [1, -1, 1, -1]);
  const { root, ref: output, analyticDisplay } = field;
  const effective = new ArrayBuffer(FIELD_GPU_SCALAR_FRAME_ABI.effectiveBytes);
  const level = new DataView(effective);
  const effectiveBuffer = context.device.createBuffer({
    size: effective.byteLength,
    usage: ['storage', 'copy_dst'],
  });
  const statisticsBuffer = context.device.createBuffer({
    size: FIELD_GPU_SCALAR_FRAME_ABI.statisticsBytes,
    usage: ['storage'],
  });
  buffers.push(effectiveBuffer, statisticsBuffer);
  const size = 129;
  const target = context.device.createTexture({
    kind: '2d',
    size: [size, size],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  textures.push(target);
  const look = passLook({ layers: [{ kind: 'contours', threshold: { color: '#ff00ff' } }] }, output).look;
  const bounds = { min: -1, max: 1 };
  level.setFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.minimum, bounds.min, true);
  level.setFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.maximum, bounds.max, true);
  const render = async (
    contourMode: 'field' | 'marching-squares',
    policyLevel: number,
    contourAt?: number,
  ) => {
    level.setFloat32(FIELD_GPU_SCALAR_FRAME_ABI.effective.level, policyLevel, true);
    effectiveBuffer.write(effective);
    await renderer!.render(
      root,
      {
        output,
        analyticDisplay,
        look,
        contourMode,
        contourAt,
        scalarPolicy: { output, threshold: 0, bounds, ambiguity: 'high' },
        colorBounds: bounds,
        camera: { x: 0.5, y: 0.5, zoom: 1 },
        raster: { cssWidth: size, cssHeight: size, width: size, height: size },
        scalarFrame: {
          input: { root, selection: { kind: 'scalar', output: 'value' } },
          effective: effectiveBuffer.gpu,
          statistics: statisticsBuffer.gpu,
          revision: policyLevel > 0 ? 2 : 1,
          identity: {
            channel: 'living/0/scalar',
            generation: { session: 1, document: 1, update: 1 },
            time: 0,
            output,
            latticeId: 1,
            policyRevision: 1,
          },
        },
      },
      () => target.gpu,
    );
    return target.read({ mipLevel: 0, region: { origin: [0, 64, 0], size: [size, 1, 1] } });
  };
  for (const mode of ['field', 'marching-squares'] as const) {
    const fixed = await render(mode, -0.4, 0);
    expect(fixed.slice(64 * 4, 65 * 4)).toEqual(Uint8Array.of(255, 0, 255, 255));
    expect(await render(mode, 0.4, 0)).toEqual(fixed);
    expect(await render(mode, 0.4)).not.toEqual(fixed);
    expect(await render(mode, -0.4)).not.toEqual(await render(mode, 0.4));
  }
});

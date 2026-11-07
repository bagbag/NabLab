import { expect, test } from 'vite-plus/test';

import { resolveOutput } from '../runtime/webgpu-context';

const display = { wideGamut: true, highDynamicRange: true };

test('SDR is the 8-bit sRGB canvas whatever the display reports', () => {
  expect(resolveOutput(false, 'bgra8unorm', true, display)).toEqual({
    requested: 'sdr',
    format: 'bgra8unorm',
    colorSpace: 'srgb',
    toneMapping: 'standard',
  });
});

test('HDR is a float16 canvas, taking Display P3 and extended tone mapping only where the display reports them', () => {
  expect(resolveOutput(true, 'bgra8unorm', true, display)).toEqual({
    requested: 'hdr',
    format: 'rgba16float',
    colorSpace: 'display-p3',
    toneMapping: 'extended',
  });
  expect(resolveOutput(true, 'bgra8unorm', true, { wideGamut: false, highDynamicRange: false })).toEqual({
    requested: 'hdr',
    format: 'rgba16float',
    colorSpace: 'srgb',
    toneMapping: 'standard',
  });
});

test('HDR in a browser that rejects a float16 canvas keeps the 8-bit canvas and says it is unavailable', () => {
  expect(resolveOutput(true, 'bgra8unorm', false, display)).toEqual({
    requested: 'hdr',
    unavailable: 'float16-canvas',
    format: 'bgra8unorm',
    colorSpace: 'srgb',
    toneMapping: 'standard',
  });
});

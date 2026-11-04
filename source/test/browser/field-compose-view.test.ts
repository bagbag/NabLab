import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook } from '../../looks';
import {
  validateFieldDocument,
  type FieldDocument,
  type FieldGroupDefinition,
  type FieldObjectDefinition,
  type ScalarFieldObject,
} from '../../model/field-document';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import { fieldPalette } from '../../palettes';
import { createOrderedFieldProgram, prepareFieldProgram } from '../../runtime/field-plan';
import { createFieldWebGpu, type FieldWebGpu } from '../../runtime/field-webgpu';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { prepareFieldDisplayWgsl, prepareFieldWgsl } from '../../runtime/field-wgsl';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';

let context: WebGpuContext | undefined,
  renderer: FieldWebGpuView | undefined,
  evaluator: FieldWebGpu | undefined;
const owned: Texture[] = [];
afterEach(() => {
  renderer?.dispose();
  evaluator?.dispose();
  owned.splice(0).forEach((texture) => texture.destroy());
  context?.dispose();
  context = renderer = evaluator = undefined;
});

const base = (id: string) => ({ ...scalarObjectDefaults(id), motion: { mode: 'still' as const } });
const blobSize = 1.5,
  blobGain = 0.3;
function document(): FieldDocument {
  const group = (id: string, children: readonly FieldObjectDefinition[], aggregate: boolean) =>
    ({
      ...base(id),
      kind: 'group',
      children,
      memberMotion: { mode: 'still' },
      aggregate: aggregate
        ? { kind: 'scalar', units: 'legacy-value', method: 'sum', gain: 1, offset: 0 }
        : null,
    }) as FieldGroupDefinition;
  const painted: ScalarFieldObject = {
    ...base('painted'),
    kind: 'field',
    gain: 1,
    offset: 0,
    producer: { kind: 'painted', samples: 2, values: [0, 0, 0, 0] },
  };
  const blob = {
    ...base('blob'),
    frame: { x: 0.5, y: 0.5, size: blobSize, rotation: 0 },
    kind: 'field',
    gain: blobGain,
    offset: 0,
    producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.12 },
  } as ScalarFieldObject;
  return {
    format: 'field-explorer',
    version: 2,
    root: group('document', [painted, group('living', [group('aggregate', [blob], true)], false)], false),
  };
}
const value = (u: number, v: number) =>
  blobGain * Math.exp(-(((u - 0.5) / blobSize) ** 2 + ((v - 0.5) / blobSize) ** 2));
const decode = (encoded: number) =>
  encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
const encode = (linear: number) =>
  linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
function viridis(at: number, channel: number) {
  const position = Math.min(1, Math.max(0, at)) * 255,
    low = Math.min(254, Math.floor(position)),
    { rgba } = fieldPalette('viridis');
  return (
    255 *
    encode(
      decode(rgba[low * 4 + channel] / 255) * (low + 1 - position) +
        decode(rgba[(low + 1) * 4 + channel] / 255) * (position - low),
    )
  );
}

const size = 256;
async function setup() {
  context = await createWebGpuContext();
  renderer = await createFieldWebGpuView(context);
  evaluator = createFieldWebGpu(context);
  const fields = document(),
    roles = { painted: 'painted', living: 'living', scalarAggregate: 'aggregate' },
    index = validateFieldDocument(fields, roles),
    ref = { object: 'aggregate', kind: 'scalar', output: 'value' } as const,
    frame = { x: 0.5, y: 0.5, size: 1, rotation: 0 },
    program = createOrderedFieldProgram(fields, index, roles, 'living', [{ ref, samples: 9, frame }], {
      samples: 9,
      frame,
    }),
    prepared = prepareFieldProgram(program, fields, createSpatialState(fields.root), []);
  evaluator.accept(await evaluator.stage(prepareFieldWgsl(prepared)));
  const root = evaluator.committedOutput(0),
    preparation = prepareFieldDisplayWgsl(prepared, 0);
  const look = createLook('color-field');
  const request = (dither: boolean, raster = size, grid = false): FieldViewRequest => ({
    output: ref,
    look: {
      ...look,
      shading: 'heatmap',
      palette: 'viridis',
      colorBoost: 0,
      overlays: { ...look.overlays, grid, points: false, contour: false },
    },
    colorBounds: { min: 0, max: 1 },
    numericBounds: { min: 0, max: 1 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: raster, cssHeight: raster, width: raster, height: raster },
    dither,
    analyticDisplay: { root, preparation, parameters: evaluator!.committedParameters(), sources: [] },
  });
  const draw = async (input: FieldViewRequest) => {
    const texture = context!.device.createTexture({
      kind: '2d',
      size: [input.raster.width, input.raster.height],
      format: context!.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
    owned.push(texture);
    await renderer!.render(root, input, () => texture.gpu);
    return new Uint8Array(await texture.read({ mipLevel: 0, region: 'all' }));
  };
  return { request, draw };
}

test('dither brings a slow ramp close to its true value on average, and repeats exactly', async () => {
  const { request, draw } = await setup();
  const transform = createViewTransform(request(false).camera, request(false).raster);
  const blockError = (bytes: Uint8Array) => {
    let worst = 0;
    for (let by = 0; by + 16 <= size; by += 16) {
      for (let bx = 0; bx + 16 <= size; bx += 16) {
        for (let channel = 0; channel < 3; channel++) {
          let sum = 0;
          for (let y = by; y < by + 16; y++) {
            for (let x = bx; x < bx + 16; x++) {
              const world = viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 });
              sum += bytes[(y * size + x) * 4 + channel] - viridis(value(world.x, world.y), channel);
            }
          }
          worst = Math.max(worst, Math.abs(sum / 256));
        }
      }
    }
    return worst;
  };
  const plain = await draw(request(false)),
    dithered = await draw(request(true)),
    again = await draw(request(true));
  expect(blockError(plain)).toBeGreaterThan(0.3);
  expect(blockError(dithered)).toBeLessThan(0.2);
  expect(dithered).toEqual(again);
  // Never more than a step from the undithered picture.
  plain.forEach((byte, i) => expect(Math.abs(byte - dithered[i])).toBeLessThanOrEqual(1));
});

test('one scene frame serves every draw until the raster changes', async () => {
  const { request, draw } = await setup();
  const allocations = () => renderer!.stats.composeSceneAllocations;
  await draw(request(false));
  expect(allocations()).toBe(1);
  await draw(request(true));
  await draw(request(false));
  expect(allocations()).toBe(1);
  await draw(request(false, 128));
  expect(allocations()).toBe(2);
});

test('dither leaves a color already on a byte value there', async () => {
  const { request, draw } = await setup();
  const { rgba } = fieldPalette('viridis');
  for (const [colorBounds, entry] of [
    [{ min: 10, max: 20 }, 0],
    [{ min: -20, max: -10 }, 255],
  ] as const) {
    const bytes = await draw({ ...request(true), colorBounds });
    for (let i = 0; i < bytes.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) {
        if (bytes[i + channel] !== rgba[entry * 4 + channel]) {
          expect(`pixel ${i / 4} channel ${channel}: ${bytes[i + channel]}`).toBe(
            `${rgba[entry * 4 + channel]}`,
          );
        }
      }
    }
  }
});

test('overlays draw over the encoded frame, leaving the rest of it alone', async () => {
  const { request, draw } = await setup();
  const art = await draw(request(true)),
    overlaid = await draw(request(true, size, true));
  let changed = 0;
  art.forEach((byte, i) => {
    if (byte !== overlaid[i]) {
      changed++;
    }
  });
  expect(changed).toBeGreaterThan(100);
  // Lines of a 9 by 9 grid cover a small part of the frame: a cleared frame would change nearly all of it.
  expect(changed).toBeLessThan(art.length / 2);
});

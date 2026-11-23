// Offset rings through the real view: the contour pass's segments, the flood, and art drawing the rings, with a saddle.
import type { Texture } from 'vgpu/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook } from '../../looks';
import { squareLattice } from '../../model/lattice';
import { createViewTransform, viewCssToWorld } from '../../model/view-transform';
import {
  createFieldWebGpuView,
  type FieldViewRequest,
  type FieldWebGpuView,
} from '../../runtime/field-webgpu-view';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import type { WebGpuProfilerSample } from '../../runtime/webgpu-profiler';
import { paintedScalar, type AnalyticField } from '../fixtures/field-analytic-view';

let context: WebGpuContext | undefined,
  view: FieldWebGpuView | undefined,
  field: AnalyticField | undefined,
  target: Texture | undefined;
afterEach(() => {
  view?.dispose();
  field?.dispose();
  target?.destroy();
  context?.dispose();
  context = view = field = target = undefined;
});

type Segment = readonly [number, number, number, number];
function distance(segments: readonly Segment[], x: number, y: number): number {
  let best = Infinity;
  for (const [ax, ay, bx, by] of segments) {
    const dx = bx - ax,
      dy = by - ay,
      t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

// Bilinear [1, 0, 0, 1] over three by three cells is 0.5 on x = 0.5 and y = 0.5. Marching squares follows both lines
// exactly, except in the centre cell: a saddle, whose two pieces join the edge midpoints in one of two pairings.
const third = 1 / 3,
  arms: Segment[] = [
    [0.5, 0, 0.5, third],
    [0.5, 2 * third, 0.5, 1],
    [0, 0.5, third, 0.5],
    [2 * third, 0.5, 1, 0.5],
  ],
  pairings: Segment[][] = [
    [...arms, [third, 0.5, 0.5, third], [0.5, 2 * third, 2 * third, 0.5]],
    [...arms, [third, 0.5, 0.5, 2 * third], [0.5, third, 2 * third, 0.5]],
  ];
const size = 160,
  spacing = 0.04,
  count = 3,
  background = [16, 23, 37];

async function setup() {
  context = await createWebGpuContext();
  view = await createFieldWebGpuView(context);
  field = await paintedScalar(context, [1, 0, 0, 1], squareLattice(4));
  target = context.device.createTexture({
    kind: '2d',
    size: [size, size],
    format: context.capabilities.canvasFormat,
    usage: ['render_attachment', 'copy_src'],
  });
  const look = {
    ...passLook(createLook('outline'), field.ref).look,
    shading: 'shadingNone' as const,
    levels: false,
  };
  return (
    changes: Partial<FieldViewRequest> & { rings?: boolean; contour?: boolean } = {},
  ): FieldViewRequest => {
    const { rings = true, contour = false, ...rest } = changes;
    return {
      surface: 0,
      output: field!.ref,
      analyticDisplay: field!.analyticDisplay,
      look: {
        ...look,
        overlays: { ...look.overlays, contour },
        offsetRings: rings,
        offsetRingSpacing: spacing,
        offsetRingCount: count,
      },
      scalarPolicy: { output: field!.ref, threshold: 0.5, bounds: { min: 0, max: 1 }, ambiguity: 'center' },
      colorBounds: { min: 0, max: 1 },
      camera: { x: 0.5, y: 0.5, zoom: 1 },
      raster: { cssWidth: size, cssHeight: size, width: size, height: size },
      ...rest,
    };
  };
}

async function render(request: FieldViewRequest) {
  await view!.render(field!.root, request, () => target!.gpu);
  expect(context!.failure?.message).toBeUndefined();
  const bytes = await target!.read({ mipLevel: 0, region: 'all' });
  return (x: number, y: number) => Array.from(bytes.slice((y * size + x) * 4, (y * size + x) * 4 + 3));
}

/** Pixels that disagree with rings at whole spacings from `segments`: unlit on a ring, or lit well clear of one. */
function mismatches(
  read: (x: number, y: number) => number[],
  request: FieldViewRequest,
  segments: readonly Segment[],
  clear: number,
) {
  const transform = createViewTransform(request.camera, request.raster),
    perWorld = transform.pixelsPerWorld;
  let wrong = 0,
    lit = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const world = viewCssToWorld(transform, { x: x + 0.5, y: y + 0.5 });
      if (world.x < 0 || world.x > 1 || world.y < 0 || world.y > 1) {
        continue;
      }
      const d = distance(segments, world.x, world.y),
        ring = Math.round(d / spacing),
        away = Math.abs(d - ring * spacing) * perWorld,
        shown = Math.max(...read(x, y).map((channel, i) => Math.abs(channel - background[i])));
      if (ring >= 1 && ring <= count && away < 0.2) {
        lit++;
        wrong += shown > 20 ? 0 : 1;
      } else if (d > spacing / 2 && (ring < 1 || ring > count || away > clear)) {
        wrong += shown > 2 ? 1 : 0;
      }
    }
  }
  expect(lit).toBeGreaterThan(200);
  return wrong;
}

test('rings sit at whole spacings from the real contour pass, around both pieces of a saddle, in every mode', async () => {
  const request = await setup();
  for (const changes of [
    {},
    { supersampling: 2 as const },
    { contour: true, contourMode: 'marching-squares' as const, supersampling: 4 as const },
  ]) {
    const input = request(changes),
      read = await render(input),
      clear = 'supersampling' in changes ? 1.6 : 1.2,
      [a, b] = pairings.map((segments) => mismatches(read, input, segments, clear));
    // One pairing matches every pixel; the other is off around the saddle, so both of its pieces drew.
    expect(Math.min(a, b), JSON.stringify(changes)).toBe(0);
    expect(Math.max(a, b)).toBeGreaterThan(20);
  }
});

test('the flood reruns only when the outline moves, and turning rings off stops the contour pass', async () => {
  const request = await setup();
  const counts = () => [view!.stats.contourComputeCount, view!.stats.ringFloodCount];
  await render(request());
  expect(counts()).toEqual([1, 1]);
  await render(request({ camera: { x: 0.45, y: 0.5, zoom: 1.5 } }));
  expect(counts()).toEqual([1, 1]);
  await render(request({ scalarPolicy: { ...request().scalarPolicy!, threshold: 0.45 } }));
  expect(counts()).toEqual([2, 2]);
  const off = await render(request({ rings: false }));
  expect(counts()).toEqual([2, 2]);
  for (let y = 0; y < size; y += 7) {
    for (let x = 0; x < size; x += 7) {
      expect(off(x, y).every((channel, i) => Math.abs(channel - background[i]) <= 2)).toBe(true);
    }
  }
  await render(request());
  expect(counts()).toEqual([3, 3]);
});

test('rings add about the same art cost at 4x4 as at 1x (drawn once per pixel)', async () => {
  const request = await setup();
  if (/Firefox\//.test(navigator.userAgent)) {
    // Firefox withholds per-pass timestamps (webgpu-view-profiler test); the cost is measured in Chromium.
    expect(context!.profiling.status).toBe('unsupported');
    return;
  }
  const wide = context!.device.createTexture({
    kind: '2d',
    size: [1400, 900],
    format: context!.capabilities.canvasFormat,
    usage: ['render_attachment'],
  });
  context!.profiling.setEnabled(true);
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const costs: Record<string, number> = {};
  for (const rings of [false, true]) {
    for (const supersampling of [1, 4] as const) {
      const arts: number[] = [];
      for (let frame = 0; frame < 24; frame++) {
        let stop = () => {};
        const sample = new Promise<WebGpuProfilerSample>(
          (resolve) => (stop = context!.profiling.onSample(resolve)),
        );
        context!.profiling.setStamp({
          generation: { session: 1, document: 1, update: frame },
          time: 0,
          commandId: frame,
        });
        await view!.render(
          field!.root,
          {
            ...request({ rings, supersampling }),
            raster: { cssWidth: 1400, cssHeight: 900, width: 1400, height: 900 },
          },
          () => wide.gpu,
        );
        const art = (await sample).spans.find((span) => span.label === 'view.render.0');
        stop();
        if (art && frame >= 4) {
          arts.push(art.milliseconds);
        }
      }
      costs[`${rings ? 'rings' : 'plain'} ${supersampling}x${supersampling}`] = median(arts);
    }
  }
  wide.destroy();
  // A record, not a gate: under shared-GPU load plain 4x4 alone swings 1.25 to 2.03 ms (fx-7jlla review).
  console.info(`offset rings art cost 1400x900 (ms, median): ${JSON.stringify(costs)}`);
});

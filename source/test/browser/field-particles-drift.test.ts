// Ribbons step by classic RK4 off fall (fx-pzs1t): paths on a Flow's vortex and on a contour-following slope hold
// their radius, where the simple step drifted 30% (Flow) and 31% (slope) a second at r = 0.05 (fx-l2tw1).
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { createLook, type LookSettings } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import type { FieldRef, ScalarSelection } from '../../model/field-output';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createFieldWebGpuView, type FieldViewRequest } from '../../runtime/field-webgpu-view';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { scalarLeaves, uniformVector, type AnalyticField } from '../fixtures/field-analytic-view';

const disposers: (() => void)[] = [];
afterEach(() => disposers.splice(0).forEach((dispose) => dispose()));

const peak = {
  ...scalarObjectDefaults('peak'),
  motion: { mode: 'still' as const },
  kind: 'field',
  gain: 1,
  offset: 0,
  frame: { x: 0.5, y: 0.5, size: 0.4, rotation: 0 },
  initialVelocity: { x: 0, y: 0 },
  producer: { kind: 'influence', formula: 'blob', code: '', softness: 0.2 },
} as FieldObjectDefinition;

const bins = [0.05, 0.1, 0.2];
// Births along a line out from the centre; each path's radius now against one second (60 steps) ago, in percent.
test.each([
  ['the field-vortex Flow', 'flow', {}],
  ['a 90-degree swirl slope', 'peak', { ribbonSwirl: 90 }],
] as const)(
  'ribbons hold their radius around %s',
  async (_name, which, extra) => {
    const context = await createWebGpuContext();
    disposers.push(() => context.dispose());
    // The field-vortex scene's Flow: vortex kernel, strength 1.2, scale 0.9, centred on world (0.5, 0.5).
    const field: AnalyticField<FieldRef> =
      which === 'flow'
        ? await uniformVector(context, identityCompositionFrame, 1.2, undefined, {
            kernel: 'vortex',
            scale: 0.9,
            seed: 17,
          })
        : await scalarLeaves(context, [peak]);
    disposers.push(field.dispose);
    const view = await createFieldWebGpuView(context);
    disposers.push(() => view.dispose());
    const look = createLook('color-field', createScene('droplets', 1)),
      { ribbonSwirl: _plain, ...defaultLook } = look;
    const texture = context.device.createTexture({
      kind: '2d',
      size: [1024, 1024],
      format: context.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
    disposers.push(() => texture.destroy());
    const request = (time: number): FieldViewRequest => ({
      output: field.ref,
      analyticDisplay: field.analyticDisplay,
      look: {
        ...defaultLook,
        shading: 'shadingNone',
        particles: true,
        ribbonStart: 'line',
        ribbonLine: [
          [0.51, 0.5],
          [0.76, 0.5],
        ],
        ribbonTail: 120,
        ribbonLifetime: 10,
        ...extra,
      } as LookSettings,
      scalarPolicy:
        field.ref.kind === 'scalar'
          ? {
              output: field.ref as FieldRef<ScalarSelection>,
              threshold: 0.5,
              bounds: { min: 0, max: 1 },
              ambiguity: 'high',
            }
          : undefined,
      colorBounds: { min: 0, max: 1 },
      camera: { x: 0.5, y: 0.5, zoom: 1 },
      raster: { cssWidth: 512, cssHeight: 512, width: 1024, height: 1024 },
      simulationTime: time,
    });
    // 4 steps a frame for 80 frames: paths of 320 steps, long past the 60 a comparison needs.
    for (let i = 1; i <= 80; i++) {
      await view.render(field.root, request((i * 4) / 60), () => texture.gpu);
    }
    const { ring, count, points, head } = view.inspectParticles()!;
    const staging = context.device.createBuffer({ size: ring.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = context.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(ring, 0, staging.gpu, 0, ring.size);
    context.device.gpu.queue.submit([encoder.finish()]);
    const values = new Float32Array(await staging.read(ring.size));
    staging.destroy();
    const perBin: Record<number, number[]> = Object.fromEntries(bins.map((bin) => [bin, []]));
    let moved = 0;
    for (let id = 0; id < count; id++) {
      const now = (id * points + head) * 4,
        then = (id * points + ((head + points - 60) % points)) * 4;
      if (values[now + 3] < 61) {
        continue;
      }
      const r0 = Math.hypot(values[then] - 0.5, values[then + 1] - 0.5),
        r1 = Math.hypot(values[now] - 0.5, values[now + 1] - 0.5);
      // A stalled step holds every radius too: the paths must have travelled.
      moved += Math.hypot(values[now] - values[then], values[now + 1] - values[then + 1]) > 0.01 ? 1 : 0;
      for (const bin of bins) {
        if (Math.abs(r0 - bin) <= bin * 0.1) {
          perBin[bin].push((r1 / r0 - 1) * 100);
        }
      }
    }
    expect(moved).toBeGreaterThan(count / 20);
    for (const bin of bins) {
      const drift = perBin[bin].toSorted((a, b) => a - b);
      expect(drift.length).toBeGreaterThan(5);
      // Measured at most 0.0002% in the spike; the simple step drifts 30%, 16% and 6% on the Flow.
      expect(Math.abs(drift[Math.floor(drift.length / 2)])).toBeLessThan(0.002);
    }
  },
  120_000,
);

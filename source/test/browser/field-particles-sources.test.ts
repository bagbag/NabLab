// Ribbons started from sources cover every source, not only the first 64 (fx-t7xaf).
import { afterEach, expect, test } from 'vite-plus/test';

import { createLook, passLook, type PassLook } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import type { FieldRef, ScalarSelection } from '../../model/field-output';
import { scalarObjectDefaults } from '../../model/scalar-document';
import { createFieldWebGpuView, type FieldViewRequest } from '../../runtime/field-webgpu-view';
import { createWebGpuContext } from '../../runtime/webgpu-context';
import { createScene } from '../../scenes';
import { scalarLeaves } from '../fixtures/field-analytic-view';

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

test.each([100, 300])(
  'ribbon starts from sources reach all %i sources',
  async (total) => {
    const context = await createWebGpuContext();
    disposers.push(() => context.dispose());
    const field = await scalarLeaves(context, [peak]);
    disposers.push(field.dispose);
    const view = await createFieldWebGpuView(context);
    disposers.push(() => view.dispose());
    const texture = context.device.createTexture({
      kind: '2d',
      size: [256, 256],
      format: context.capabilities.canvasFormat,
      usage: ['copy_dst', 'copy_src', 'render_attachment'],
    });
    disposers.push(() => texture.destroy());
    // A grid wider apart than the spawn ring (0.02), so a birth belongs to its nearest source.
    const side = Math.ceil(Math.sqrt(total)),
      sources = Array.from(
        { length: total },
        (_, i) => [0.05 + 0.9 * ((i % side) / side), 0.05 + 0.9 * (Math.floor(i / side) / side)] as const,
      );
    const request = (time: number): FieldViewRequest => ({
      output: field.ref,
      analyticDisplay: field.analyticDisplay,
      look: {
        ...passLook(createLook('color-field', createScene('droplets', 1)), field.ref).look,
        particles: true,
        ribbonStart: 'sources',
        ribbonCount: 10000,
      } as PassLook,
      scalarPolicy: {
        output: field.ref as FieldRef<ScalarSelection>,
        threshold: 0.5,
        bounds: { min: 0, max: 1 },
        ambiguity: 'high',
      },
      colorBounds: { min: 0, max: 1 },
      camera: { x: 0.5, y: 0.5, zoom: 1 },
      raster: { cssWidth: 256, cssHeight: 256, width: 256, height: 256 },
      simulationTime: time,
      sources,
    });
    // The first step births every particle; one frame holds only those births.
    await view.render(field.root, request(1 / 60), () => texture.gpu);
    const { ring, count, points, head } = view.inspectParticles()!;
    const staging = context.device.createBuffer({ size: ring.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = context.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(ring, 0, staging.gpu, 0, ring.size);
    context.device.gpu.queue.submit([encoder.finish()]);
    const values = new Float32Array(await staging.read(ring.size));
    staging.destroy();
    const reached = new Set<number>();
    for (let id = 0; id < count; id++) {
      const at = (id * points + head) * 4;
      let nearest = 0,
        best = Infinity;
      sources.forEach(([x, y], index) => {
        const distance = Math.hypot(values[at] - x, values[at + 1] - y);
        if (distance < best) {
          [nearest, best] = [index, distance];
        }
      });
      // Every birth sits in some source's ring.
      expect(best).toBeLessThan(0.03);
      reached.add(nearest);
    }
    expect(reached.size).toBe(total);
  },
  120_000,
);

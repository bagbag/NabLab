import { afterEach, expect, test } from 'vite-plus/test';

import cloudWgsl from '../../fields/field-cloud.wgsl?raw';
import { createOrbitalBeatScene } from '../../model/field-scenes';
import { measureCloud } from '../../model/orbital-cloud';
import { createViewTransform } from '../../model/view-transform';
import { complexComputeWgsl } from '../../runtime/complex-compute';
import { cloudNumbers, fieldCloud } from '../../runtime/field-cloud';
import { createSpatialState } from '../../runtime/spatial-state';
import { createWebGpuContext, type WebGpuContext } from '../../runtime/webgpu-context';
import { orbitalReference } from '../fixtures/orbital-reference';

let context: WebGpuContext | undefined;
afterEach(async () => {
  await context?.dispose();
  context = undefined;
});

const size = 384;
/** The orbital beat's atom in one state of its own, its axis turned up in the picture so that a side view holds it. */
function single(n: number, l: number, m: number) {
  const text = JSON.stringify(createOrbitalBeatScene().document, (key, value: unknown) =>
    key === 'terms' ? [{ n, l, m, coefficient: [1, 0] }] : value,
  );
  return JSON.parse(text) as ReturnType<typeof createOrbitalBeatScene>['document'];
}
/** How often a row of numbers changes its sign, tiny ones aside. */
function changes(values: readonly number[], tiny: number) {
  const signs = values.filter((value) => Math.abs(value) > tiny).map(Math.sign);
  return signs.filter((sign, i) => i > 0 && sign !== signs[i - 1]).length;
}

test('the cloud is made of the exact states, with their number of nodes', async () => {
  context = await createWebGpuContext();
  const { gpu } = context.device,
    module = context.device.createShader(`${complexComputeWgsl}\n${cloudWgsl}`).gpu,
    pipeline = await gpu.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'cloud_vertex' },
      fragment: { module, entryPoint: 'cloud_values', targets: [{ format: 'rgba32float' }] },
    }),
    target = gpu.createTexture({ size: [size, size], format: 'rgba32float', usage: 0x11 });
  for (let n = 1; n <= 4; n++) {
    for (let l = 0; l < n; l++) {
      for (let m = 0; m <= l; m++) {
        const document = single(n, l, m),
          field = fieldCloud(document, createSpatialState(document.root)),
          reach = 0.05 * n * n,
          view = createViewTransform(
            {
              x: 0.5,
              y: 0.5,
              zoom: 1,
              tilt: { turn: 0, pitch: Math.PI / 2, height: 1, cloud: { reach, share: 0.8 } },
            },
            { cssWidth: size, cssHeight: size, width: size, height: size },
          ),
          { numbers, records } = cloudNumbers(view, field, measureCloud(field.states)),
          uniform = gpu.createBuffer({ size: numbers.byteLength, usage: 0x48 }),
          storage = gpu.createBuffer({ size: records.byteLength, usage: 0x88 }),
          read = gpu.createBuffer({ size: 16 * size * size, usage: 9 });
        gpu.queue.writeBuffer(uniform, 0, numbers);
        gpu.queue.writeBuffer(storage, 0, records);
        const encoder = gpu.createCommandEncoder(),
          pass = encoder.beginRenderPass({
            colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
          });
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          gpu.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [uniform, storage].map((buffer, binding) => ({ binding, resource: { buffer } })),
          }),
        );
        pass.draw(3);
        pass.end();
        encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: 16 * size }, [
          size,
          size,
        ]);
        gpu.queue.submit([encoder.finish()]);
        await read.mapAsync(1);
        const drawn = new Float32Array(read.getMappedRange()),
          // The flat picture's scale is 64 a0 a unit, and the reach takes 0.4 of the window.
          bohr = (64 * reach) / (0.4 * size),
          at = (i: number, j: number) => {
            const x = (i + 0.5 - size / 2) * bohr,
              z = (size / 2 - j - 0.5) * bohr,
              offset = 4 * (j * size + i);
            return { x, z, value: [drawn[offset], drawn[offset + 1]] as const };
          },
          near = (r: number, angle: number) =>
            at(
              Math.round((r * Math.sin(angle)) / bohr + size / 2 - 0.5),
              Math.round(size / 2 - 0.5 - (r * Math.cos(angle)) / bohr),
            );
        let peak = 0,
          error = 0,
          dense = { r: 0, size: 0 };
        for (let j = 0; j < size; j += 5) {
          for (let i = 0; i < size; i += 5) {
            const { x, z, value } = at(i, j),
              exact = orbitalReference([x, 0, z], [n, l, m]),
              r = Math.hypot(x, z),
              strength = Math.hypot(...exact);
            peak = Math.max(peak, strength);
            error = Math.max(error, Math.hypot(value[0] - exact[0], value[1] - exact[1]));
            if (r > 0.3 * n * n && r < size * bohr * 0.45 && strength > dense.size) {
              dense = { r, size: strength };
            }
          }
        }
        const name = `${n}, ${l}, ${m}`,
          steps = (count: number, of: (share: number) => number) =>
            Array.from({ length: count }, (_, i) => of(i / count));
        expect(error / peak, `${name}: amplitudes`).toBeLessThan(1e-4);
        expect(
          changes(
            steps(400, (share) => near((4 + share * (size / 2 - 6)) * bohr, 0.31).value[0]),
            1e-6 * peak,
          ),
          `${name}: shells`,
        ).toBe(n - l - 1);
        expect(
          changes(
            steps(600, (share) => near(dense.r, 0.01 + share * (Math.PI - 0.02)).value[0]),
            1e-4 * peak,
          ),
          `${name}: surfaces through the middle`,
        ).toBe(l - m);
        [uniform, storage, read].forEach((buffer) => buffer.destroy());
      }
    }
  }
  target.destroy();
}, 60_000);

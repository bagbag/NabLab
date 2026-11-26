// Ribbons step by classic RK4 off fall (fx-pzs1t): paths on a Flow's vortex and on a contour-following slope hold
// their radius, where the simple step drifted 30% (Flow) and 31% (slope) a second at r = 0.05 (fx-l2tw1).
import { afterEach, expect, test } from 'vite-plus/test';

import { identityCompositionFrame } from '../../composition';
import { gravityConstant } from '../../field';
import { createLook, passLook, type PassLook } from '../../looks';
import type { FieldObjectDefinition } from '../../model/field-document';
import type { FieldRef, ScalarSelection } from '../../model/field-output';
import { createFieldScene } from '../../model/field-scenes';
import { kindOf } from '../../model/quantity';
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
    const look = passLook(createLook('color-field', createScene('droplets', 1)), field.ref).look,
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
      } as PassLook,
      scalarPolicy:
        kindOf(field.ref) === 'scalar'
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

// Rutherford scattering (fx-zyjcb): the scene's beam of falling ribbons past its repelling nucleus. Tallied over 5 s of
// scene time as distinct born runs, sampled every tenth of a second: a head-on ribbon turns at 0.02 and a beam of 0.6
// holds about 3.3% of such ribbons (impact parameter under 0.01, either side), the rest bending slightly past.
test('the Rutherford beam passes mostly and turns a rare few straight back', async () => {
  const context = await createWebGpuContext();
  disposers.push(() => context.dispose());
  const scene = createFieldScene('gravity-rutherford'),
    living = scene.document.root.children.find((node) => node.id === scene.workspace.experiments.living),
    nucleus = (living as Extract<FieldObjectDefinition, { kind: 'group' }>).children[0],
    look = scene.workspace.modes.living.views[0].look;
  const field = await scalarLeaves(context, [nucleus]);
  disposers.push(field.dispose);
  expect(passLook(look, field.ref).look.ribbonCount).toBe(400);
  const view = await createFieldWebGpuView(context);
  disposers.push(() => view.dispose());
  const texture = context.device.createTexture({
    kind: '2d',
    size: [512, 512],
    format: context.capabilities.canvasFormat,
    usage: ['copy_dst', 'copy_src', 'render_attachment'],
  });
  disposers.push(() => texture.destroy());
  const request = (time: number): FieldViewRequest => ({
    output: field.ref,
    analyticDisplay: field.analyticDisplay,
    look: { ...passLook(look, field.ref).look, ribbonCount: 3000 } as PassLook,
    scalarPolicy: {
      output: field.ref as FieldRef<ScalarSelection>,
      threshold: 0.5,
      bounds: { min: 0, max: 0.5 },
      ambiguity: 'high',
    },
    colorBounds: { min: 0, max: 0.5 },
    camera: { x: 0.5, y: 0.5, zoom: 1 },
    raster: { cssWidth: 512, cssHeight: 512, width: 512, height: 512 },
    simulationTime: time,
  });
  const beam = Math.sqrt((2 * gravityConstant) / 0.02),
    seen = new Map<string, { reached: number; last: number; drift: number }>();
  for (let frame = 1; frame <= 300; frame++) {
    await view.render(field.root, request(frame / 60), () => texture.gpu);
    if (frame % 6 !== 0) {
      continue;
    }
    const { ring, count, points, head } = view.inspectParticles()!;
    const staging = context.device.createBuffer({ size: ring.size, usage: ['copy_dst', 'copy_src'] }),
      encoder = context.device.gpu.createCommandEncoder();
    encoder.copyBufferToBuffer(ring, 0, staging.gpu, 0, ring.size);
    context.device.gpu.queue.submit([encoder.finish()]);
    const values = new Float32Array(await staging.read(ring.size));
    staging.destroy();
    for (let id = 0; id < count; id++) {
      const at = (back: number) => (id * points + ((head - back + points) % points)) * 4;
      const x = values[at(0)];
      let reached = x,
        birth = [0, 0],
        born = false;
      for (let back = 0; back < points && !born; back++) {
        if (back > 0 && values[at(back) + 3] !== values[at(back - 1) + 3] - 1) {
          break;
        }
        reached = Math.max(reached, values[at(back)]);
        born = values[at(back) + 3] === 1;
        birth = [values[at(back)], values[at(back) + 1]];
      }
      if (born) {
        // Kinetic plus the nucleus's potential G/r (the chord at its midpoint) against the same at the birth.
        const energy = (speed: number, from: readonly number[]) =>
            0.5 * speed ** 2 + gravityConstant / Math.hypot(from[0] - 0.5, from[1] - 0.5),
          y = values[at(0) + 1],
          chord = Math.hypot(x - values[at(1)], y - values[at(1) + 1]) * 60;
        seen.set(`${id}:${birth[1]}`, {
          reached,
          last: x,
          drift:
            energy(chord, [(x + values[at(1)]) / 2, (y + values[at(1) + 1]) / 2]) / energy(beam, birth) - 1,
        });
      }
    }
  }
  const runs = [...seen.values()],
    turned = runs.filter(({ reached, last }) => reached - last > 0.05).length,
    passed = runs.filter(({ last }) => last > 0.6).length;
  expect(runs.length).toBeGreaterThan(300);
  expect(turned / runs.length).toBeGreaterThan(0.003);
  expect(turned / runs.length).toBeLessThan(0.05);
  expect(passed / runs.length).toBeGreaterThan(0.8);
  // The turned ribbons keep the energy they were born with wherever they are on the way out: the core adds none.
  const turnedDrift = runs
    .filter(({ reached, last }) => reached - last > 0.05)
    .map(({ drift }) => Math.abs(drift));
  expect(Math.max(...turnedDrift)).toBeLessThan(0.01);
}, 120_000);

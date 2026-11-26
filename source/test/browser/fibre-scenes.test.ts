import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser';

import { createFieldScene } from '../../model/field-scenes';
import { FieldSession, type FieldSessionCommit } from '../../runtime/field-session';

const size = 320;
const step = 0.125;
const finish = 10;
const captureTime = 5.75;
const halfWidth = 0.03;
const outletY = 0.68;
const variants = [
  { id: 'grid-fibre-gentle', radius: 0.25, target: 0.8 },
  { id: 'grid-fibre-tight', radius: 0.055, target: 0.5 },
] as const;

async function visibleFrame(session: FieldSession, canvas: HTMLCanvasElement, pulse: boolean) {
  const overlay = document.createElement('canvas');
  overlay.style.cssText = canvas.style.cssText;
  document.body.append(overlay);
  try {
    expect(await session.captureNextDraw(overlay)).toBe(true);
    const pixels = overlay.getContext('2d')!.getImageData(0, 0, overlay.width, overlay.height).data;
    let outline = 0;
    let wave = 0;
    for (let pixel = 0; pixel < pixels.length; pixel += 4) {
      const red = pixels[pixel];
      const green = pixels[pixel + 1];
      const blue = pixels[pixel + 2];
      if (blue > 70 && green > red + 20 && blue > red + 35) {
        outline++;
      }
      if (red > 60 && red > green + 20) {
        wave++;
      }
    }
    expect(outline, 'the whole fibre outline is visible').toBeGreaterThan(500);
    if (pulse) {
      expect(wave, 'the live pulse is visible').toBeGreaterThan(500);
    } else {
      expect(wave, 'the resting wave is dark').toBe(0);
    }
  } finally {
    overlay.remove();
  }
}

test.each(variants)(
  '$id is visible and keeps its measured core share in the mounted scene',
  async ({ id, radius, target }) => {
    await page.viewport(1280, 810);
    const browser = navigator.userAgent.includes('Firefox') ? 'firefox' : 'chromium';
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 810;
    canvas.style.cssText = 'position:fixed;inset:0;display:block;width:1280px;height:810px';
    document.body.append(canvas);
    const session = new FieldSession(canvas, {});
    try {
      await session.ready;
      const scene = createFieldScene(id);
      let commit: FieldSessionCommit = await session.replace(scene.document, scene.workspace, false);
      expect((await session.draw())?.drawErrors).toEqual([]);
      await visibleFrame(session, canvas, false);

      const gridId = `${id}-grid`;
      const centerX = 0.5 + radius;
      const samples = Array.from({ length: 189 }, (_, i) => {
        const x = 0.03 + 0.005 * i;
        return { point: [x, outletY] as const, core: Math.abs(x - centerX) < halfWidth - 1e-9 };
      });
      const points = samples.map(({ point }) => point);
      let coreSignal = 0;
      let totalSignal = 0;
      while (commit.time < finish) {
        commit = await session.advance(step);
        if (commit.time === captureTime) {
          await visibleFrame(session, canvas, true);
        }
        if (commit.time < 3.25 || commit.time > 8.75) {
          continue;
        }
        const outputDescriptor = commit.outputs.find(
          ({ descriptor: candidate }) =>
            candidate.ref.object === gridId && candidate.ref.output === 'density',
        )?.descriptor;
        if (!outputDescriptor) {
          throw Error('Missing native wave-grid density output');
        }
        const reading = await session.observe(
          {
            kind: 'samples',
            view: 0,
            output: outputDescriptor.ref,
            latticeId: outputDescriptor.lattice.id,
            policyRevision: 0,
            geometryRevision: 0,
            points,
          },
          commit.generation.document,
        );
        if (reading.kind !== 'samples' || reading.samples.length !== samples.length) {
          throw Error('Missing fibre cut samples');
        }
        reading.samples.forEach((sample, i) => {
          const value = sample.components[0];
          if (!sample.nativeValid || !Number.isFinite(value)) {
            throw Error('Invalid native fibre cut sample');
          }
          totalSignal += value;
          if (samples[i].core) {
            coreSignal += value;
          }
        });
      }
      const coreShare = coreSignal / totalSignal;
      if (target === 0.8) {
        expect(coreShare).toBeGreaterThan(0.8);
      } else {
        expect(coreShare).toBeLessThan(0.5);
      }
      console.info('FIBRE_SCENE', JSON.stringify({ browser, id, size, coreShare }));
    } finally {
      session.dispose();
      canvas.remove();
    }
  },
  120_000,
);
